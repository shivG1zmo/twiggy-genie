drop trigger if exists orders_status_transition on public.orders;

alter table public.orders
  drop constraint if exists orders_status_check;

update public.orders
set status = 'accepted'
where status = 'confirmed';

alter table public.orders
  add constraint orders_status_check check (
    status in (
      'placed',
      'accepted',
      'preparing',
      'out_for_delivery',
      'delivered',
      'cancelled'
    )
  );

create or replace function public.guard_order_status_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if old.status = new.status then
    return new;
  end if;

  if not (
    (old.status = 'placed' and new.status in ('accepted', 'cancelled'))
    or (old.status = 'accepted' and new.status in ('preparing', 'cancelled'))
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

create or replace function public.simulate_user_order_progress(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order public.orders%rowtype;
  v_now timestamptz := now();
begin
  if p_user_id is null then
    raise exception 'User scope is required' using errcode = '22004';
  end if;

  for v_order in
    select *
    from public.orders
    where user_id = p_user_id
      and status in ('placed', 'accepted', 'preparing', 'out_for_delivery')
    order by created_at
    for update
  loop
    if v_order.status = 'placed'
      and v_now >= v_order.created_at + interval '5 seconds'
    then
      update public.orders
      set status = 'accepted', updated_at = v_now
      where id = v_order.id;
      v_order.status := 'accepted';
    end if;

    if v_order.status = 'accepted'
      and v_now >= v_order.created_at + interval '15 seconds'
    then
      update public.orders
      set status = 'preparing', updated_at = v_now
      where id = v_order.id;
      v_order.status := 'preparing';
    end if;

    if v_order.status = 'preparing'
      and v_now >= v_order.created_at + interval '45 seconds'
    then
      update public.orders
      set status = 'out_for_delivery', updated_at = v_now
      where id = v_order.id;
      v_order.status := 'out_for_delivery';
    end if;

    if v_order.status = 'out_for_delivery'
      and v_now >= v_order.created_at + interval '75 seconds'
    then
      update public.orders
      set status = 'delivered', updated_at = v_now
      where id = v_order.id;
    end if;
  end loop;
end;
$$;

create or replace function public.cancel_user_order(p_user_id uuid, p_order_id uuid)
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
    and status in ('placed', 'accepted')
  returning * into v_order;

  if not found then
    raise exception 'Order cannot be cancelled' using errcode = 'P0001';
  end if;

  return to_jsonb(v_order);
end;
$$;

revoke all on function public.simulate_user_order_progress(uuid)
  from public, anon, authenticated;
grant execute on function public.simulate_user_order_progress(uuid)
  to service_role;

notify pgrst, 'reload schema';
