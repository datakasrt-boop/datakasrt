-- KasRT Digital - Supabase setup
-- Run once in Supabase SQL Editor. Never expose service_role keys in the frontend.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'warga')),
  created_at timestamptz not null default now()
);

create table if not exists public.kasrt_state (
  id text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.kasrt_state enable row level security;

create or replace function public.is_kasrt_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;


-- A user can only read their own role record.
drop policy if exists "profiles_read_own" on public.profiles;
create policy "profiles_read_own"
on public.profiles for select to authenticated
using ((select auth.uid()) = id);

-- Residents can view the shared RT ledger. Only admins may change it.
drop policy if exists "kasrt_read_authenticated" on public.kasrt_state;
create policy "kasrt_read_authenticated"
on public.kasrt_state for select to authenticated
using (true);

drop policy if exists "kasrt_admin_insert" on public.kasrt_state;
create policy "kasrt_admin_insert"
on public.kasrt_state for insert to authenticated
with check (public.is_kasrt_admin());

drop policy if exists "kasrt_admin_update" on public.kasrt_state;
create policy "kasrt_admin_update"
on public.kasrt_state for update to authenticated
using (public.is_kasrt_admin())
with check (public.is_kasrt_admin());

drop policy if exists "kasrt_admin_delete" on public.kasrt_state;
create policy "kasrt_admin_delete"
on public.kasrt_state for delete to authenticated
using (public.is_kasrt_admin());

grant execute on function public.is_kasrt_admin() to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.kasrt_state to authenticated;

-- Enable realtime for the shared ledger (safe if already added).
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'kasrt_state'
  ) then
    alter publication supabase_realtime add table public.kasrt_state;
  end if;
end $$;

-- IMPORTANT: create users first in Authentication > Users, then assign roles:
-- update public.profiles p set role = 'admin'
-- from auth.users u where p.id = u.id and u.email = 'ADMIN_EMAIL';
-- insert into public.profiles (id, role)
-- select id, 'admin' from auth.users where email = 'ADMIN_EMAIL'
-- on conflict (id) do update set role = excluded.role;
-- Repeat with role 'warga' for each resident account.
