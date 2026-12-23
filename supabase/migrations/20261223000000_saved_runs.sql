-- Reproducible editor configuration, saved only after an explicit Save Run action.
begin;

create table if not exists public.saved_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  language text not null check (language in ('python', 'javascript')),
  code text not null check (octet_length(code) between 1 and 100000),
  stdin text not null default '' check (octet_length(stdin) <= 16000),
  inputs jsonb not null default '{}'::jsonb
    check (jsonb_typeof(inputs) = 'object' and octet_length(inputs::text) <= 64000),
  created_at timestamptz not null default now()
);

-- The configured project already has the other columns. Preserve its rows.
alter table public.saved_runs add column if not exists inputs jsonb not null default '{}'::jsonb;
-- NOT VALID preserves legacy rows; these bounds apply to all new writes.
alter table public.saved_runs add constraint runx_saved_runs_payload_limits check (
  char_length(btrim(title)) between 1 and 120
  and language in ('python', 'javascript')
  and octet_length(code) between 1 and 100000
  and octet_length(stdin) <= 16000
  and jsonb_typeof(inputs) = 'object'
  and octet_length(inputs::text) <= 64000
) not valid;

create index if not exists saved_runs_owner_created_idx on public.saved_runs (user_id, created_at desc);
alter table public.saved_runs enable row level security;
alter table public.saved_runs force row level security;

-- Remove any project default grants. No anonymous access or client update/delete.
revoke all on table public.saved_runs from public, anon, authenticated;
grant select, insert on table public.saved_runs to authenticated;

create policy "runx_saved_runs_select" on public.saved_runs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "runx_saved_runs_insert" on public.saved_runs
  for insert to authenticated with check ((select auth.uid()) = user_id);

-- Restrictive policies also constrain any older permissive policies in this project.
create policy "runx_saved_runs_owner_guard" on public.saved_runs
  as restrictive for all to public
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
