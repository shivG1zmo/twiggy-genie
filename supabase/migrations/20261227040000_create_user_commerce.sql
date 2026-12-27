create table public.carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  restaurant_id text not null check (restaurant_id ~ '^R[0-9]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.cart_items (
  id uuid primary key default gen_random_uuid(),
  cart_id uuid not null references public.carts (id) on delete cascade,
  dish_id text not null check (dish_id ~ '^D[0-9]{4}$'),
  quantity integer not null check (quantity between 1 and 99),
  unique (cart_id, dish_id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cart_id uuid references public.carts (id) on delete set null,
  restaurant_id text not null check (restaurant_id ~ '^R[0-9]{3}$'),
  status text not null default 'placed' check (
    status in (
      'placed',
      'confirmed',
      'preparing',
      'out_for_delivery',
      'delivered',
      'cancelled'
    )
  ),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  total numeric(12, 2) not null check (total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cart_id uuid not null references public.carts (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  cart_snapshot jsonb not null check (jsonb_typeof(cart_snapshot) = 'object'),
  order_items jsonb not null check (jsonb_typeof(order_items) = 'array'),
  total numeric(12, 2) not null check (total >= 0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index orders_user_created_at_idx
  on public.orders (user_id, created_at desc);

create index order_confirmations_user_expiry_idx
  on public.order_confirmations (user_id, expires_at);

alter table public.carts enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_confirmations enable row level security;

create policy "Users can access their own carts"
  on public.carts for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can access items in their own carts"
  on public.cart_items for all to authenticated
  using (
    exists (
      select 1
      from public.carts
      where carts.id = cart_items.cart_id
        and carts.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.carts
      where carts.id = cart_items.cart_id
        and carts.user_id = (select auth.uid())
    )
  );

create policy "Users can read their own orders"
  on public.orders for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.carts, public.cart_items, public.orders,
  public.order_confirmations from public, anon, authenticated;

grant select, insert, update, delete on table public.carts,
  public.cart_items to authenticated;
grant select on table public.orders to authenticated;

create function public.lock_cart_for_item_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_cart_id uuid;
begin
  if tg_op = 'DELETE' then
    v_cart_id := old.cart_id;
  else
    v_cart_id := new.cart_id;
  end if;

  perform 1
  from public.carts
  where id = v_cart_id
  for update;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger cart_items_lock_cart
  before insert or update or delete on public.cart_items
  for each row execute function public.lock_cart_for_item_mutation();

create function public.current_cart_snapshot(p_cart_id uuid, p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'restaurant_id', carts.restaurant_id,
    'items', coalesce(
      jsonb_agg(
        jsonb_build_object('dish_id', cart_items.dish_id, 'quantity', cart_items.quantity)
        order by cart_items.dish_id
      ) filter (where cart_items.id is not null),
      '[]'::jsonb
    )
  )
  from public.carts
  left join public.cart_items on cart_items.cart_id = carts.id
  where carts.id = p_cart_id
    and carts.user_id = p_user_id
  group by carts.id;
$$;

revoke all on function public.current_cart_snapshot(uuid, uuid)
  from public, anon, authenticated;

create function public.issue_order_confirmation(
  p_user_id uuid,
  p_token_hash text,
  p_cart_id uuid,
  p_cart_snapshot jsonb,
  p_order_items jsonb,
  p_total numeric
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_snapshot jsonb;
  v_lines jsonb;
  v_calculated_total numeric;
  v_valid_lines boolean;
  v_expiry timestamptz;
begin
  if p_user_id is null then
    raise exception 'User scope is required' using errcode = '22004';
  end if;

  v_snapshot := public.current_cart_snapshot(p_cart_id, p_user_id);
  if v_snapshot is null
    or jsonb_array_length(v_snapshot -> 'items') = 0
    or p_cart_snapshot is distinct from v_snapshot
    or jsonb_typeof(p_order_items) <> 'array'
    or p_total < 0
  then
    raise exception 'Cart cannot be confirmed' using errcode = 'P0001';
  end if;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_object('dish_id', lines.dish_id, 'quantity', lines.quantity)
        order by lines.dish_id
      ),
      '[]'::jsonb
    ),
    coalesce(sum(lines.unit_price * lines.quantity), 0),
    coalesce(bool_and(
      lines.dish_id is not null
      and lines.quantity between 1 and 99
      and lines.name is not null
      and lines.unit_price >= 0
      and lines.line_total = lines.unit_price * lines.quantity
    ), false)
  into v_lines, v_calculated_total, v_valid_lines
  from jsonb_to_recordset(p_order_items) as lines(
    dish_id text,
    quantity integer,
    name text,
    unit_price numeric,
    line_total numeric
  );

  if v_lines <> (v_snapshot -> 'items')
    or not v_valid_lines
    or v_calculated_total <> p_total
  then
    raise exception 'Order preview does not match the cart' using errcode = 'P0001';
  end if;

  v_expiry := now() + interval '5 minutes';
  insert into public.order_confirmations (
    user_id,
    cart_id,
    token_hash,
    cart_snapshot,
    order_items,
    total,
    expires_at
  )
  values (
    p_user_id,
    p_cart_id,
    p_token_hash,
    p_cart_snapshot,
    p_order_items,
    p_total,
    v_expiry
  );

  return jsonb_build_object('expires_at', v_expiry);
end;
$$;

create function public.place_confirmed_order(p_user_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_confirmation public.order_confirmations%rowtype;
  v_snapshot jsonb;
  v_order public.orders%rowtype;
begin
  if p_user_id is null then
    raise exception 'User scope is required' using errcode = '22004';
  end if;

  select *
  into v_confirmation
  from public.order_confirmations
  where token_hash = p_token_hash
    and user_id = p_user_id
  for update;

  if not found
    or v_confirmation.consumed_at is not null
    or v_confirmation.expires_at <= now()
  then
    raise exception 'Confirmation is invalid or expired' using errcode = 'P0001';
  end if;

  perform 1
  from public.carts
  where id = v_confirmation.cart_id
    and user_id = p_user_id
  for update;
  if not found then
    raise exception 'Confirmed cart is unavailable' using errcode = 'P0001';
  end if;

  v_snapshot := public.current_cart_snapshot(
    v_confirmation.cart_id,
    p_user_id
  );
  if v_snapshot is distinct from v_confirmation.cart_snapshot
    or jsonb_array_length(v_snapshot -> 'items') = 0
  then
    raise exception 'Cart changed after confirmation' using errcode = 'P0001';
  end if;

  update public.order_confirmations
  set consumed_at = now()
  where id = v_confirmation.id;

  insert into public.orders (
    user_id,
    cart_id,
    restaurant_id,
    items,
    total
  )
  values (
    p_user_id,
    v_confirmation.cart_id,
    v_snapshot ->> 'restaurant_id',
    v_confirmation.order_items,
    v_confirmation.total
  )
  returning * into v_order;

  delete from public.cart_items
  where cart_id = v_confirmation.cart_id;

  return to_jsonb(v_order);
end;
$$;

create function public.guard_order_status_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if old.status = new.status then
    return new;
  end if;

  if not (
    (old.status = 'placed' and new.status in ('confirmed', 'cancelled'))
    or (old.status = 'confirmed' and new.status in ('preparing', 'cancelled'))
    or (old.status = 'preparing' and new.status = 'out_for_delivery')
    or (old.status = 'out_for_delivery' and new.status = 'delivered')
  ) then
    raise exception 'Invalid order status transition: % to %', old.status, new.status
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger orders_status_transition
  before update of status on public.orders
  for each row execute function public.guard_order_status_transition();

create function public.cancel_user_order(p_user_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.orders%rowtype;
begin
  if p_user_id is null then
    raise exception 'User scope is required' using errcode = '22004';
  end if;

  update public.orders
  set status = 'cancelled', updated_at = now()
  where id = p_order_id
    and user_id = p_user_id
    and status in ('placed', 'confirmed')
  returning * into v_order;

  if not found then
    raise exception 'Order cannot be cancelled' using errcode = 'P0001';
  end if;

  return to_jsonb(v_order);
end;
$$;

revoke all on function public.issue_order_confirmation(uuid, text, uuid, jsonb, jsonb, numeric)
  from public, anon, authenticated;
revoke all on function public.place_confirmed_order(uuid, text)
  from public, anon, authenticated;
revoke all on function public.cancel_user_order(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.issue_order_confirmation(uuid, text, uuid, jsonb, jsonb, numeric)
  to service_role;
grant execute on function public.place_confirmed_order(uuid, text)
  to service_role;
grant execute on function public.cancel_user_order(uuid, uuid)
  to service_role;
