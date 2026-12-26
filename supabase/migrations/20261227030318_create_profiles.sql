create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  diet text not null check (diet in ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens text[] not null default '{}',
  city text not null check (
    city in ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')
  ),
  budget numeric not null default 500 check (budget >= 0),
  address text,
  latitude double precision,
  longitude double precision,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

revoke all on table public.profiles from public, anon, authenticated, service_role;
grant select, update on table public.profiles to authenticated;
grant insert on table public.profiles to service_role;
