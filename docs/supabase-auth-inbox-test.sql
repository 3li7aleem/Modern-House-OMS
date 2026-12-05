-- Apply only in the isolated Supabase test project. Uses separate tables from the Firebase pilot.
begin;

create table public.test_inbox_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  legacy_staff_id text not null unique,
  role text not null check (role in ('Admin', 'Seller'))
);

create table public.test_inbox_orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique check (order_number ~ '^WEB-[A-Z0-9-]{1,60}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.test_inbox_staff enable row level security;
alter table public.test_inbox_orders enable row level security;
revoke all on public.test_inbox_staff, public.test_inbox_orders from public, anon, authenticated;
grant insert (order_number, payload) on public.test_inbox_orders to anon, authenticated;
grant select, delete on public.test_inbox_orders to authenticated;

create function public.test_inbox_staff_role()
returns text
language sql stable security definer
set search_path = ''
as $$
  select staff.role
  from public.test_inbox_staff as staff
  where staff.user_id = auth.uid();
$$;

revoke all on function public.test_inbox_staff_role() from public, anon, authenticated;
grant execute on function public.test_inbox_staff_role() to authenticated;

create policy test_inbox_guest_submit on public.test_inbox_orders
  for insert to anon, authenticated
  with check (
    payload->>'source' = 'website'
    and payload->>'requestType' = 'store_order'
    and payload->>'status' = 'Pending'
  );

create policy test_inbox_staff_read on public.test_inbox_orders
  for select to authenticated
  using ((select public.test_inbox_staff_role()) in ('Admin', 'Seller'));

create policy test_inbox_admin_delete on public.test_inbox_orders
  for delete to authenticated
  using ((select public.test_inbox_staff_role()) = 'Admin' and approved_at is null);

create table public.test_inbox_stock (
  product_id text primary key,
  stock integer not null check (stock >= 0)
);

create table public.test_inbox_sales (
  request_id uuid primary key references public.test_inbox_orders(id),
  order_number text not null unique,
  approved_by uuid not null,
  approved_at timestamptz not null
);

alter table public.test_inbox_stock enable row level security;
alter table public.test_inbox_sales enable row level security;
revoke all on public.test_inbox_stock, public.test_inbox_sales from public, anon, authenticated;
grant select on public.test_inbox_sales to authenticated;
create policy test_inbox_staff_sales on public.test_inbox_sales
  for select to authenticated using ((select public.test_inbox_staff_role()) in ('Admin', 'Seller'));

-- Only the isolated approval transaction. Checkout validation and sale totals belong in the full adapter.
create function public.test_inbox_approve(request_id uuid)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  pending public.test_inbox_orders%rowtype;
  line record;
begin
  if public.test_inbox_staff_role() is distinct from 'Admin' then
    raise insufficient_privilege;
  end if;
  select * into strict pending from public.test_inbox_orders where id = request_id for update;
  if pending.approved_at is not null then
    return pending.order_number;
  end if;
  if jsonb_typeof(pending.payload->'items') is distinct from 'array' then
    raise exception 'Order items required';
  end if;
  if jsonb_array_length(pending.payload->'items') = 0 or exists (
    select 1 from jsonb_to_recordset(pending.payload->'items') as item("productId" text, quantity integer)
    where nullif(item."productId", '') is null or item.quantity is null or item.quantity <= 0
  ) then
    raise exception 'Invalid order items';
  end if;
  for line in
    select item."productId" as product_id, sum(item.quantity) as quantity
    from jsonb_to_recordset(pending.payload->'items') as item("productId" text, quantity integer)
    group by item."productId" order by item."productId"
  loop
    update public.test_inbox_stock stock_row set stock = stock_row.stock - line.quantity
    where stock_row.product_id = line.product_id and stock_row.stock >= line.quantity;
    if not found then
      raise exception 'Insufficient stock';
    end if;
  end loop;
  pending.approved_at := now();
  insert into public.test_inbox_sales values (pending.id, pending.order_number, auth.uid(), pending.approved_at);
  update public.test_inbox_orders
    set approved_at = pending.approved_at, payload = jsonb_set(payload, '{status}', '"Completed"')
    where id = pending.id;
  return pending.order_number;
end;
$$;

revoke all on function public.test_inbox_approve(uuid) from public, anon, authenticated;
grant execute on function public.test_inbox_approve(uuid) to authenticated;

commit;
