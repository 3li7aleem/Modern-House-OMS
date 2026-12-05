-- Isolated pilot only. Install in an empty test database.
create table public.pilot_order_staff (
  firebase_uid text primary key,
  role text not null check (role in ('Admin', 'Seller'))
);

create table public.pilot_store_requests (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique check (order_number like 'WEB-%'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);

alter table public.pilot_order_staff enable row level security;
alter table public.pilot_store_requests enable row level security;
revoke all on public.pilot_order_staff, public.pilot_store_requests from public, anon, authenticated;
grant insert (order_number, payload) on public.pilot_store_requests to anon, authenticated;
grant select, delete on public.pilot_store_requests to authenticated;

create function public.pilot_has_order_role(admin_required boolean)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select
    auth.jwt()->>'iss' = 'https://securetoken.google.com/demo-modernhouse'
    and auth.jwt()->>'aud' = 'demo-modernhouse'
    and exists (
      select 1 from public.pilot_order_staff staff
      where staff.firebase_uid = auth.jwt()->>'sub'
      and (not admin_required or staff.role = 'Admin')
    );
$$;

revoke all on function public.pilot_has_order_role(boolean) from public;
grant execute on function public.pilot_has_order_role(boolean) to authenticated;

create policy pilot_guest_checkout on public.pilot_store_requests
  for insert to anon, authenticated
  with check (
    payload->>'source' = 'website'
    and payload->>'requestType' = 'store_order'
    and payload->>'status' = 'Pending'
  );

create policy pilot_staff_inbox on public.pilot_store_requests
  for select to authenticated
  using (public.pilot_has_order_role(false));

create policy pilot_admin_delete on public.pilot_store_requests
  for delete to authenticated
  using (public.pilot_has_order_role(true));
