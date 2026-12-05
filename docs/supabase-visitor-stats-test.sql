-- Isolated migration test. Apply after supabase-auth-inbox-test.sql.
begin;

create table public.test_store_visits (
  day date not null,
  browser_id uuid not null,
  primary key (day, browser_id)
);

-- Import the historical daily counts here, then increment for new visits.
create table public.test_store_visit_totals (
  day date primary key,
  visits bigint not null check (visits >= 0)
);

alter table public.test_store_visits enable row level security;
alter table public.test_store_visit_totals enable row level security;
revoke all on public.test_store_visits, public.test_store_visit_totals from public, anon, authenticated;

create function public.test_record_store_visit(browser_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  bahrain_day date := (statement_timestamp() at time zone 'Asia/Bahrain')::date;
begin
  insert into public.test_store_visits values (bahrain_day, browser_id) on conflict do nothing;
  if found then
    insert into public.test_store_visit_totals values (bahrain_day, 1)
    on conflict (day) do update set visits = test_store_visit_totals.visits + 1;
  end if;
end;
$$;

create function public.test_get_store_visit_stats()
returns table (total bigint, today bigint)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if public.test_inbox_staff_role() is null then
    raise insufficient_privilege;
  end if;
  return query
    select coalesce(sum(visits), 0)::bigint,
           coalesce(sum(visits) filter (where day = (statement_timestamp() at time zone 'Asia/Bahrain')::date), 0)::bigint
    from public.test_store_visit_totals;
end;
$$;

revoke all on function public.test_record_store_visit(uuid), public.test_get_store_visit_stats() from public, anon, authenticated;
grant execute on function public.test_record_store_visit(uuid) to anon, authenticated;
grant execute on function public.test_get_store_visit_stats() to authenticated;

commit;
