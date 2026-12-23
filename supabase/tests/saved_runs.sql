-- Run on a disposable/local database after the migration, as its admin role.
-- All fixture rows and the deliberately broad legacy policy are rolled back.
begin;

insert into auth.users (id, email) values
  ('fe000000-0000-4000-8000-000000000001', 'runx-rls-a@example.invalid'),
  ('fe000000-0000-4000-8000-000000000002', 'runx-rls-b@example.invalid');

create policy runx_test_legacy_allow_all on public.saved_runs
  for all to public using (true) with check (true);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'fe000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"fe000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
insert into public.saved_runs (id, user_id, title, language, code, stdin, inputs) values
  ('fe100000-0000-4000-8000-000000000001', 'fe000000-0000-4000-8000-000000000001', 'RLS fixture A', 'python', 'print(1)', '', '{}');

do $$ begin
  if (select count(*) from public.saved_runs where id = 'fe100000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'Owner could not read their run';
  end if;
  begin
    insert into public.saved_runs (user_id, title, language, code, stdin) values
      ('fe000000-0000-4000-8000-000000000002', 'Forged owner', 'python', 'print(2)', '');
    raise exception 'Cross-user insert unexpectedly succeeded';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub', 'fe000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"fe000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
do $$ begin
  if exists (select from public.saved_runs where id = 'fe100000-0000-4000-8000-000000000001') then
    raise exception 'Another user could read the run';
  end if;
  begin
    update public.saved_runs set title = 'Modified' where id = 'fe100000-0000-4000-8000-000000000001';
    raise exception 'Client update unexpectedly permitted';
  exception when insufficient_privilege then null; end;
end $$;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{}', true);
do $$ begin
  begin
    perform * from public.saved_runs limit 1;
    raise exception 'Anonymous reads unexpectedly permitted';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
rollback;
