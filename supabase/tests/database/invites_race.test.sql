-- Two codes created at once with 49 of 50 places used (T3.6a; data model §3.6 cap rule, E38): the second create waits
-- on the first one's page row lock and, once the first commits, sees 50 and refuses, so the cap is never passed. One
-- transaction cannot interleave sessions, so real sessions run through dblink, as owner_items_race.test.sql does.
-- Their rows are committed, so the test removes them at the start (an interrupted run) and at the end. Placeholder data.
-- Second race (data model §3.2, E33): a Member row and a membership for the same account inserted at once; the
-- exclusivity triggers serialize on the account, so exactly one commits. A Member row goes only with its Auth id
-- enqueued (guest_accounts_deletable), so cleanup enqueues one first.
begin;
create extension if not exists dblink with schema extensions;
select plan(8);

select extensions.dblink_connect(c, 'host=supabase_db_vegenus dbname=postgres user=postgres password=postgres')
from unnest(array['setup', 'first', 'second']) c;
create temp table race (pid int);
insert into race select * from extensions.dblink('second', 'select pg_backend_pid()') as t(pid int);

select extensions.dblink_exec('setup', $$
  insert into public.auth_deletion_outbox (user_id, page_id, source) select g.user_id, g.page_id, 'member'
    from public.guest_accounts g where g.user_id = '00000000-0000-0000-0000-0000000000f8'
    on conflict (user_id) where state = 'pending' do nothing;
  delete from public.pages where id = '00000000-0000-0000-0000-0000000000a9';
  delete from auth.users where id in ('00000000-0000-0000-0000-0000000000f9', '00000000-0000-0000-0000-0000000000f8');
  delete from public.auth_deletion_outbox where user_id = '00000000-0000-0000-0000-0000000000f8';
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f8', 'race-member@example.test');
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f9', 'race-invites@example.test');
  insert into public.pages (id, theme, default_lang, timezone, label_a, label_b, copy_published_at, setup_completed_at)
    values ('00000000-0000-0000-0000-0000000000a9', 'a_dreamy', 'en', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now());
  insert into public.memberships (page_id, user_id, role)
    values ('00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-0000000000f9', 'owner');
  insert into public.invite_codes (page_id, code_hash)
    select '00000000-0000-0000-0000-0000000000a9', sha256(('race-fill' || n)::bytea) from generate_series(1, 49) n $$);

select x from unnest(array['first', 'second']) c, extensions.dblink(c, $$ select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000f9","role":"authenticated"}', false) $$) as t(x text);

select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.owner_create_invite_code(null, null, encode(sha256('race-a'), 'hex')) $$) as t(r jsonb);
select extensions.dblink_send_query('second', $$ select public.owner_create_invite_code(null, null, encode(sha256('race-b'), 'hex')) $$);

create temp table waited (blocked boolean);
do $$
declare
  blocked boolean := false;
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    blocked := exists (select 1 from pg_stat_activity a join race r on a.pid = r.pid where a.wait_event_type = 'Lock');
    exit when blocked;
    perform pg_sleep(0.05);
  end loop;
  insert into waited values (blocked);
end
$$;
select ok((select w.blocked from waited w), 'the second create waited behind the first');

select extensions.dblink_exec('first', 'commit');
create temp table outcome as select * from extensions.dblink_get_result('second') as t(r jsonb);
select * from extensions.dblink_get_result('second') as t(r jsonb); -- the empty end of the async query

select is((select count(*) from outcome), 1::bigint, 'the second create finished');
select is((select r from outcome), '{"error": "cap_reached"}'::jsonb, 'and was refused at the cap');
select is((select count(*) from public.invite_codes where page_id = '00000000-0000-0000-0000-0000000000a9'), 50::bigint,
  'exactly 50 places are used');

-- A Member row and a membership for one account at once: the membership waits on the account's lock, then is refused.
select extensions.dblink_exec('first', 'begin');
select extensions.dblink_exec('first', $$ insert into public.guest_accounts (user_id, page_id)
  values ('00000000-0000-0000-0000-0000000000f8', '00000000-0000-0000-0000-0000000000a9') $$);
select extensions.dblink_send_query('second', $$ insert into public.memberships (page_id, user_id, role)
  values ('00000000-0000-0000-0000-0000000000a9', '00000000-0000-0000-0000-0000000000f8', 'co_editor') returning 'inserted' $$);
create temp table waited_member (blocked boolean);
do $$
declare
  blocked boolean := false;
begin
  for i in 1..100 loop
    perform pg_stat_clear_snapshot();
    blocked := exists (select 1 from pg_stat_activity a join race r on a.pid = r.pid where a.wait_event_type = 'Lock');
    exit when blocked;
    perform pg_sleep(0.05);
  end loop;
  insert into waited_member values (blocked);
end
$$;
select ok((select w.blocked from waited_member w), 'the membership insert waited behind the Member insert');
select extensions.dblink_exec('first', 'commit');
create temp table member_outcome as select * from extensions.dblink_get_result('second', false) as t(r text);
select * from extensions.dblink_get_result('second', false) as t(r text); -- the empty end of the async query
select is((select count(*) from member_outcome), 0::bigint, 'the membership insert did not go through');
select matches(extensions.dblink_error_message('second'), 'a Member cannot hold a membership', 'it was refused by the exclusivity rule');
select is((select count(*) from public.guest_accounts where user_id = '00000000-0000-0000-0000-0000000000f8')
  + (select count(*) from public.memberships where user_id = '00000000-0000-0000-0000-0000000000f8'), 1::bigint,
  'exactly one of the two committed');

select extensions.dblink_exec('setup', $$
  insert into public.auth_deletion_outbox (user_id, page_id, source) select g.user_id, g.page_id, 'member'
    from public.guest_accounts g where g.user_id = '00000000-0000-0000-0000-0000000000f8'
    on conflict (user_id) where state = 'pending' do nothing;
  delete from public.pages where id = '00000000-0000-0000-0000-0000000000a9';
  delete from auth.users where id in ('00000000-0000-0000-0000-0000000000f9', '00000000-0000-0000-0000-0000000000f8');
  delete from public.auth_deletion_outbox where user_id = '00000000-0000-0000-0000-0000000000f8' $$);
select extensions.dblink_disconnect(c) from unnest(array['setup', 'first', 'second']) c;

select * from finish();
rollback;
