-- The digest's dispatch gate under concurrency (T3.7; token flow §10.5; E50). The claim re-checks the recipient under the
-- page row (FOR SHARE); an unsubscribe and the Private switch lock that row FOR UPDATE. An unsubscribe that holds the row
-- first makes the waiting claim see it (nothing claimed); a claim that holds it first is claimed (a submission already
-- begun is not recalled), the Private switch waits for it, and the gate then refuses the retry and fails the queued row.
-- Real sessions run through dblink (as member_signup_race.test.sql); their rows are committed, so the test removes them
-- at the start and at the end. Placeholder data.
begin;
create extension if not exists dblink with schema extensions;
select plan(10);

select extensions.dblink_connect(c, 'host=supabase_db_vegenus dbname=postgres user=postgres password=postgres')
from unnest(array['setup', 'first', 'second']) c;
create temp table race (pid int);
insert into race select * from extensions.dblink('second', 'select pg_backend_pid()') as t(pid int);

create temp table cleanup (stmt text);
insert into cleanup values ($$ delete from public.pages where id = '00000000-0000-0000-0000-0000000000a9' $$);
select extensions.dblink_exec('setup', (select stmt from cleanup));
select extensions.dblink_exec('setup', $$
  insert into public.pages (id, theme, default_lang, visibility, timezone, label_a, label_b, copy_published_at, setup_completed_at)
    values ('00000000-0000-0000-0000-0000000000a9', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now());
  update public.page_sections set enabled = true where page_id = '00000000-0000-0000-0000-0000000000a9' and section = 'memories';
  insert into public.page_email_settings (page_id, notify_subscribers, last_digest_at)
    values ('00000000-0000-0000-0000-0000000000a9', true, now() - interval '1 day');
  insert into public.items (page_id, kind, lang, title, event_date, date_precision, status, published, published_at)
    values ('00000000-0000-0000-0000-0000000000a9', 'memory', 'en', '[MEMORY]', '2023-07-01', 'day', 'published', '{}', now() - interval '1 hour');
  insert into public.email_subscriptions (id, page_id, email, address_hash, state, confirm_secret_hash, confirm_expires_at, lang, source,
      consent_version, confirmed_at)
    values ('00000000-0000-0000-0000-0000000005a1', '00000000-0000-0000-0000-0000000000a9', 'race-1@example.test', sha256('race-addr-1'),
        'active', sha256('race-secret-1'), now(), 'en', 'settings', 2, now()),
      ('00000000-0000-0000-0000-0000000005a2', '00000000-0000-0000-0000-0000000000a9', 'race-2@example.test', sha256('race-addr-2'),
        'active', sha256('race-secret-2'), now(), 'en', 'settings', 2, now()) $$);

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

-- An unsubscribe holds the page row; the claim waits, then sees it.
select extensions.dblink_exec('first', 'begin');
select * from extensions.dblink('first', $$ select public.email_unsubscribe('s', '00000000-0000-0000-0000-0000000005a1',
  (select floor(extract(epoch from confirmed_at))::bigint from public.email_subscriptions where id = '00000000-0000-0000-0000-0000000005a1')) $$) as t(r text);
select extensions.dblink_send_query('second', $$ select public.worker_updates_claim('00000000-0000-0000-0000-0000000000a9',
  sha256('race-addr-1'), 'race-1@example.test') $$);
select ok(pg_temp.wait_for_lock(), 'the claim waited behind the unsubscribe');
select extensions.dblink_exec('first', 'commit');
create temp table outcome as select * from extensions.dblink_get_result('second') as t(r jsonb);
select * from extensions.dblink_get_result('second') as t(r jsonb); -- the empty end of the async query
select is((select r from outcome), '{"status": "ineligible"}'::jsonb, 'and claims nothing for the unsubscribed address');
select is((select count(*) from public.email_log where page_id = '00000000-0000-0000-0000-0000000000a9'), 0::bigint, 'no row, no send');

-- A claim holds the page row; the Private switch waits for it.
select extensions.dblink_exec('first', 'begin');
create temp table claimed as select * from extensions.dblink('first', $$ select public.worker_updates_claim('00000000-0000-0000-0000-0000000000a9',
  sha256('race-addr-2'), 'race-2@example.test') $$) as t(r jsonb);
select extensions.dblink_send_query('second', $$ update public.pages set visibility = 'private' where id = '00000000-0000-0000-0000-0000000000a9' $$);
select ok(pg_temp.wait_for_lock(), 'the Private switch waited behind the claim');
select extensions.dblink_exec('first', 'commit');
select * from extensions.dblink_get_result('second') as t(r text);
select * from extensions.dblink_get_result('second') as t(r text);
select is((select r ->> 'status' from claimed), 'claimed', 'the claim that came first went ahead (not recalled)');
select is((select visibility::text from public.pages where id = '00000000-0000-0000-0000-0000000000a9'), 'private', 'then the page went Private');
-- Through a session of its own: the retry's page row lock in this transaction would hold up the cleanup at the end.
select is((select r from extensions.dblink('first', format('select public.worker_updates_retry(%L, %L)',
    (select r ->> 'id' from claimed), 'race-2@example.test')) as t(r boolean)), false, 'the gate refuses the retry');
select is((select status::text from public.email_log where id = (select (r ->> 'id')::uuid from claimed)), 'failed',
  'and the queued row is failed, never resent');

-- L7: two confirmations at 49 of 50 at once: the page row lock lets exactly one in, the other answers full.
select extensions.dblink_exec('setup', $$
  update public.pages set visibility = 'token_only' where id = '00000000-0000-0000-0000-0000000000a9';
  update public.email_subscriptions set state = 'unsubscribed', unsubscribed_at = now() where page_id = '00000000-0000-0000-0000-0000000000a9';
  insert into public.email_subscriptions (page_id, email, address_hash, state, confirm_secret_hash, confirm_expires_at, lang, source, consent_version, confirmed_at)
    select '00000000-0000-0000-0000-0000000000a9', 'fill' || n || '@example.test', sha256(('race-fill-' || n)::bytea), 'active',
      sha256(('race-fill-secret-' || n)::bytea), now(), 'en', 'settings', 2, now() from generate_series(1, 49) n;
  insert into public.email_subscriptions (page_id, email, address_hash, confirm_secret_hash, confirm_expires_at, lang, source, consent_version)
    values ('00000000-0000-0000-0000-0000000000a9', 'race-3@example.test', sha256('race-addr-3'), sha256('race-secret-3'), now() + interval '1 day', 'en', 'wish', 2),
      ('00000000-0000-0000-0000-0000000000a9', 'race-4@example.test', sha256('race-addr-4'), sha256('race-secret-4'), now() + interval '1 day', 'en', 'wish', 2) $$);
select extensions.dblink_exec('first', 'begin');
create temp table confirmed1 as select * from extensions.dblink('first', $$ select public.subscribe_confirm(sha256('race-secret-3')) $$) as t(r text);
select extensions.dblink_send_query('second', $$ select public.subscribe_confirm(sha256('race-secret-4')) $$);
select ok(pg_temp.wait_for_lock(), 'the second confirmation waited behind the first');
select extensions.dblink_exec('first', 'commit');
create temp table confirmed2 as select * from extensions.dblink_get_result('second') as t(r text);
select * from extensions.dblink_get_result('second') as t(r text);
select is(array[(select r from confirmed1), (select r from confirmed2),
    (select count(*)::text from public.email_subscriptions where page_id = '00000000-0000-0000-0000-0000000000a9' and state = 'active')],
  array['ok', 'full', '50'], 'exactly one confirmation took the last place; the other is full');

select extensions.dblink_exec('setup', (select stmt from cleanup));
select extensions.dblink_disconnect(c) from unnest(array['setup', 'first', 'second']) c;

select * from finish();
rollback;
