-- Run against a disposable database after the AI usage migration. Fixtures roll back.
begin;

do $$
declare role_name text;
begin
  foreach role_name in array array['anon', 'authenticated'] loop
    if has_table_privilege(role_name, 'public.ai_explanation_requests', 'SELECT')
      or has_table_privilege(role_name, 'public.ai_explanation_requests', 'INSERT')
      or has_function_privilege(role_name, 'public.reserve_ai_explanation(text,uuid)', 'EXECUTE')
      or has_function_privilege(role_name, 'public.settle_ai_explanation(uuid,boolean)', 'EXECUTE')
      or has_function_privilege(role_name, 'public.ai_explanation_usage(text,date)', 'EXECUTE') then
      raise exception 'Client roles can access private quotas';
    end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.ai_explanation_requests'::regclass) then raise exception 'RLS not enabled'; end if;
end $$;

set local role service_role;
do $$
declare
  guest text := 'guest:a0000000-0000-4000-8000-000000000001';
  member text := 'user:a0000000-0000-4000-8000-000000000001';
  response jsonb;
  request_id uuid;
  first_id uuid;
  today date := (clock_timestamp() at time zone 'UTC')::date;
begin
  for i in 1..3 loop
    request_id := gen_random_uuid();
    if i = 1 then first_id := request_id; end if;
    response := public.reserve_ai_explanation(guest, request_id);
    if not (response->>'allowed')::boolean or (response->'usage'->>'remaining')::int <> 3 - i then raise exception 'Guest limit wrong'; end if;
  end loop;
  response := public.reserve_ai_explanation(guest, gen_random_uuid());
  if (response->>'allowed')::boolean then raise exception 'Guest exceeded three concurrent reservations'; end if;
  if (response->'usage'->>'resetsAt')::timestamptz <> ((today + 1)::timestamp at time zone 'UTC') then raise exception 'Reset is not midnight UTC'; end if;
  -- Same ID retries are idempotent; a failed generation releases its slot.
  response := public.reserve_ai_explanation(guest, first_id);
  if not (response->>'allowed')::boolean or (response->'usage'->>'used')::int <> 3 then raise exception 'Reserve retry charged twice'; end if;
  response := public.settle_ai_explanation(first_id, false);
  if (response->'usage'->>'used')::int <> 2 then raise exception 'Failure did not refund'; end if;
  request_id := gen_random_uuid();
  response := public.reserve_ai_explanation(guest, request_id);
  response := public.settle_ai_explanation(request_id, true);
  if not (response->>'settled')::boolean then raise exception 'Success not committed'; end if;
  response := public.settle_ai_explanation(request_id, false);
  if (response->'usage'->>'used')::int <> 3 then raise exception 'Completed credit could be refunded by retry'; end if;
  -- Signing in uses a separate verified-user bucket (ten credits).
  for i in 1..10 loop
    request_id := gen_random_uuid();
    response := public.reserve_ai_explanation(member, request_id);
    if not (response->>'allowed')::boolean then raise exception 'Signed-in quota below ten'; end if;
    response := public.settle_ai_explanation(request_id, true);
  end loop;
  response := public.reserve_ai_explanation(member, gen_random_uuid());
  if (response->>'allowed')::boolean or (response->'usage'->>'limit')::int <> 10 then raise exception 'Signed-in quota exceeded ten'; end if;
  response := public.reserve_ai_explanation('guest:a0000000-0000-4000-8000-000000000002', gen_random_uuid());
  if not (response->>'allowed')::boolean then raise exception 'Another guest was blocked'; end if;
end $$;

reset role;
-- Old days and crashed reservations do not exhaust today's credits.
insert into public.ai_explanation_requests(id, subject, usage_day, status, created_at) values
  ('b0000000-0000-4000-8000-000000000001', 'guest:a0000000-0000-4000-8000-000000000003', (now() at time zone 'UTC')::date, 'reserved', now() - interval '3 minutes'),
  ('b0000000-0000-4000-8000-000000000002', 'guest:a0000000-0000-4000-8000-000000000003', (now() at time zone 'UTC')::date - 1, 'completed', now() - interval '1 day');
set local role service_role;
do $$ declare response jsonb; begin
  response := public.reserve_ai_explanation('guest:a0000000-0000-4000-8000-000000000003', gen_random_uuid());
  if (response->'usage'->>'used')::int <> 1 then raise exception 'Old day/crashed request counted'; end if;
  response := public.settle_ai_explanation('b0000000-0000-4000-8000-000000000001', true);
  if (response->>'settled')::boolean then raise exception 'Expired reservation could commit'; end if;
end $$;
reset role;
rollback;
