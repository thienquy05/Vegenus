-- Concurrency of Member sign-up (T3.6b; token flow §10.3; E44): two registrations on one code at once, two confirmations
-- of one link at once. Each second call waits on the page row lock and then sees what the first committed: one address
-- holds the code, the other gets the generic invalid; one confirmation goes ahead, the other is in progress. Real
-- sessions run through dblink (as invites_race.test.sql); their rows are committed, so the test removes them at the
-- start and at the end. Placeholder data.
begin;
create extension if not exists dblink with schema extensions;
select plan(8);

select extensions.dblink_connect(c, 'host=supabase_db_vegenus dbname=postgres user=postgres password=postgres')
from unnest(array['setup', 'first', 'second']) c;
create temp table race (pid int);
insert into race select * from extensions.dblink('second', 'select pg_backend_pid()') as t(pid int);

create temp table cleanup (stmt text);
insert into cleanup values ($$
  delete from public.pages where id = '00000000-0000-0000-0000-0000000000a8';
  delete from public.auth_deletion_outbox where page_id = '00000000-0000-0000-0000-0000000000a8';
  delete from public.rate_limit_hits where scope like 'join\_register%' and key_hash in (sha256('race-ip'), sha256('race-addr-a'), sha256('race-addr-b')) $$);
select extensions.dblink_exec('setup', (select stmt from cleanup));
select extensions.dblink_exec('setup', $$
  insert into public.pages (id, theme, default_lang, visibility, timezone, label_a, label_b, copy_published_at, setup_completed_at)
    values ('00000000-0000-0000-0000-0000000000a8', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now());
  insert into public.invite_codes (page_id, code_hash) values ('00000000-0000-0000-0000-0000000000a8', sha256('race-code')) $$);

create function pg_temp.wait_for_lock() returns boolean language plpgsql as $$
declare
  blocked boolean := false;
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    blocked := exists (select 1 from pg_stat_activity a join race r on a.pid = r.pid where a.wait_event_type = 'Lock');
    exit when blocked;
    perform pg_sleep(0.05);
  end loop;
  return blocked;
end
$$;

-- Two addresses register the same code at once.
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.join_register(sha256('race-code'), sha256('race-addr-a'), 'race-a@example.test',
  null, 'en', sha256('race-secret-a'), sha256('race-ip')) $$) as t(r jsonb);
select extensions.dblink_send_query('second', $$ select public.join_register(sha256('race-code'), sha256('race-addr-b'), 'race-b@example.test',
  null, 'en', sha256('race-secret-b'), sha256('race-ip')) $$);
select ok(pg_temp.wait_for_lock(), 'the second registration waited behind the first');
select extensions.dblink_exec('first', 'commit');
create temp table outcome as select * from extensions.dblink_get_result('second') as t(r jsonb);
select * from extensions.dblink_get_result('second') as t(r jsonb); -- the empty end of the async query
select is((select r from outcome), '{"status": "invalid"}'::jsonb, 'the second address gets the generic invalid');
select is((select count(*) from public.pending_registrations where page_id = '00000000-0000-0000-0000-0000000000a8'), 1::bigint,
  'one registration');
select is((select reserved_for_hash from public.invite_codes where code_hash = sha256('race-code')), sha256('race-addr-a'),
  'reserved for the first address');

-- Two confirmations of the same link at once.
select extensions.dblink_exec('first', 'begin');
create temp table first_go as
  select * from extensions.dblink('first', $$ select public.join_verify_start(sha256('race-secret-a'), true, false, 2) $$) as t(r jsonb);
select extensions.dblink_send_query('second', $$ select public.join_verify_start(sha256('race-secret-a'), true, true, 2) $$);
select ok(pg_temp.wait_for_lock(), 'the second confirmation waited behind the first');
select extensions.dblink_exec('first', 'commit');
create temp table second_go as select * from extensions.dblink_get_result('second') as t(r jsonb);
select * from extensions.dblink_get_result('second') as t(r jsonb);
select is((select r ->> 'status' from first_go), 'go', 'the first goes ahead');
select is((select r from second_go), '{"status": "in_progress"}'::jsonb, 'the second is in progress');
select ok((select r.updates_opt_in = false and r.auth_user_id = (f.r ->> 'auth_user_id')::uuid
  from public.pending_registrations r, first_go f where r.page_id = '00000000-0000-0000-0000-0000000000a8'),
  'one Auth id, and the second request changed no consent');

select extensions.dblink_exec('setup', (select stmt from cleanup));
select extensions.dblink_disconnect(c) from unnest(array['setup', 'first', 'second']) c;

select * from finish();
rollback;
