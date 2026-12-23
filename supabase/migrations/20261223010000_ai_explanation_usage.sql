-- Apply in Supabase before enabling AI Explanation. Stores quota metadata, never code.
begin;

create table public.ai_explanation_requests (
  id uuid primary key,
  subject text not null check (subject ~ '^(guest|user):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  usage_day date not null,
  status text not null check (status in ('reserved', 'completed', 'released')),
  created_at timestamptz not null default now()
);
create index ai_explanation_usage_idx on public.ai_explanation_requests (subject, usage_day, status);
alter table public.ai_explanation_requests enable row level security;
revoke all on public.ai_explanation_requests from public, anon, authenticated;

create function public.ai_explanation_usage(p_subject text, p_day date)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'tier', case when p_subject like 'user:%' then 'signed-in' else 'guest' end,
    'limit', limits.daily_limit,
    'used', counts.used,
    'remaining', greatest(0, limits.daily_limit - counts.used),
    'resetsAt', to_char((p_day + 1)::timestamp, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  )
  from (select case when p_subject like 'user:%' then 10 else 3 end as daily_limit) limits
  cross join lateral (
    select count(*)::int as used from public.ai_explanation_requests
    where subject = p_subject and usage_day = p_day
      and (status = 'completed' or (status = 'reserved' and created_at > clock_timestamp() - interval '2 minutes'))
  ) counts;
$$;

create function public.reserve_ai_explanation(p_subject text, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  today date := (clock_timestamp() at time zone 'UTC')::date;
  usage jsonb;
  existing public.ai_explanation_requests%rowtype;
begin
  if p_subject is null or p_subject !~ '^(guest|user):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or p_request_id is null then
    raise exception 'Invalid quota subject';
  end if;
  -- Serialize all reservations/settlements for this subject/day across instances.
  perform pg_advisory_xact_lock(hashtextextended(p_subject || ':' || today::text, 0));
  select * into existing from public.ai_explanation_requests where id = p_request_id;
  if found then
    if existing.subject <> p_subject or existing.usage_day <> today then raise exception 'Invalid reservation'; end if;
    return jsonb_build_object('allowed', existing.status = 'reserved' and existing.created_at > clock_timestamp() - interval '2 minutes',
      'usage', public.ai_explanation_usage(p_subject, today));
  end if;
  usage := public.ai_explanation_usage(p_subject, today);
  if (usage->>'remaining')::int = 0 then return jsonb_build_object('allowed', false, 'usage', usage); end if;
  -- Active identities discard old history; no content or permanent usage history.
  delete from public.ai_explanation_requests where subject = p_subject and usage_day < today - 7;
  insert into public.ai_explanation_requests(id, subject, usage_day, status) values (p_request_id, p_subject, today, 'reserved');
  return jsonb_build_object('allowed', true, 'usage', public.ai_explanation_usage(p_subject, today));
end;
$$;

create function public.settle_ai_explanation(p_request_id uuid, p_success boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reservation public.ai_explanation_requests%rowtype;
begin
  select * into reservation from public.ai_explanation_requests where id = p_request_id;
  if not found or p_success is null then raise exception 'Invalid reservation'; end if;
  perform pg_advisory_xact_lock(hashtextextended(reservation.subject || ':' || reservation.usage_day::text, 0));
  -- Re-read after taking the lock: retries must never release a completed credit.
  select * into reservation from public.ai_explanation_requests where id = p_request_id;
  if reservation.status = 'reserved' then
    update public.ai_explanation_requests set status = case
      when p_success and created_at > clock_timestamp() - interval '2 minutes' then 'completed' else 'released' end
    where id = p_request_id returning * into reservation;
  end if;
  return jsonb_build_object('settled', reservation.status = 'completed',
    'usage', public.ai_explanation_usage(reservation.subject, reservation.usage_day));
end;
$$;

-- RLS alone does not protect security-definer RPCs. Only our server admin may call them.
revoke all on function public.ai_explanation_usage(text, date) from public, anon, authenticated;
revoke all on function public.reserve_ai_explanation(text, uuid) from public, anon, authenticated;
revoke all on function public.settle_ai_explanation(uuid, boolean) from public, anon, authenticated;
grant execute on function public.ai_explanation_usage(text, date) to service_role;
grant execute on function public.reserve_ai_explanation(text, uuid) to service_role;
grant execute on function public.settle_ai_explanation(uuid, boolean) to service_role;

commit;
