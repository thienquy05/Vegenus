-- Owner email (T3.10; data model §3.7, §7; token flow §11; S18, E39, E58, Q37, Q42). O14's settings read and save,
-- the daily job's due work (anniversary reminders, the new-wish digest), the send claim (dedupe key, suppression, the
-- daily cap, the test-send limit), the result record (one retry in the same run), the sweep of leftover rows and
-- bounces. email_log holds a keyed hash of
-- the address, never the address, a subject or a body. now() is fixed inside this transaction, so time passing is
-- simulated by moving created_at. Placeholder data only.
begin;
select plan(81);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@example.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'nopage@example.test'),
  ('00000000-0000-0000-0000-0000000000e3', 'early@example.test'),
  ('00000000-0000-0000-0000-0000000000e4', 'other@example.test');
insert into public.pages (id, theme, default_lang, visibility, timezone, label_a, label_b, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a_dreamy', 'vi', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000b', 'a_dreamy', 'en', 'private', 'UTC', null, null, null, null),
  ('00000000-0000-0000-0000-00000000000c', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000e1', 'owner'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000e3', 'owner'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000e4', 'owner');

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
-- A 32-byte value standing in for the server's HMAC of an address.
create function pg_temp.k(label text) returns bytea language sql as $$ select sha256(convert_to(label, 'UTF8')) $$;
create function pg_temp.page_a() returns jsonb language sql as $$
  select p from jsonb_array_elements(public.worker_email_pages()) p where p ->> 'page_id' = '00000000-0000-0000-0000-00000000000a'
$$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'UTC')::date $$;
create function pg_temp.claim(key text, tpl text, page uuid = '00000000-0000-0000-0000-00000000000a', who text = 'owner') returns jsonb
language sql as $$ select public.worker_email_claim(key, page, tpl::public.email_template, pg_temp.k(who)) $$;
create function pg_temp.status(key text) returns text language sql as $$
  select status::text from public.email_log where dedupe_key = key
$$;

-- Access: the owner functions for authenticated, the worker functions for vegenus_server, nothing for anon.
select ok((select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('vegenus_server', f, 'execute'))
  from unnest(array['public.owner_email_get()', 'public.owner_email_save(int, boolean, int, boolean)', 'public.owner_email_target()']) f),
  'only authenticated calls the owner email functions');
select ok((select bool_and(has_function_privilege('vegenus_server', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('authenticated', f, 'execute'))
  from unnest(array['public.worker_email_pages()', 'public.worker_email_claim(text, uuid, public.email_template, bytea)',
    'public.worker_email_result(uuid, text)', 'public.worker_email_sweep()',
    'public.worker_email_suppress(bytea, public.suppression_reason)']) f),
  'only vegenus_server calls the email worker functions');
select columns_are('public', 'email_log',
  array['id', 'page_id', 'dedupe_key', 'template', 'recipient_hash', 'status', 'attempts', 'wish_count', 'provider_id', 'created_at', 'sent_at'],
  'email_log has no column for an address, a subject or a body');
select col_type_is('public', 'email_suppressions', 'address_hash', 'bytea', 'suppressions keep a hash, not an address');

-- No page, or before Finish.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select throws_ok($$ select public.owner_email_get() $$, '42501', null, 'an account without a page cannot read');
select throws_ok($$ select public.owner_email_save(7, true, 1) $$, '42501', null, 'an account without a page cannot save');
select throws_ok($$ select public.owner_email_target() $$, '42501', null, 'an account without a page has no target');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
select throws_ok($$ select public.owner_email_get() $$, '55000', null, 'reading waits for Finish');
select throws_ok($$ select public.owner_email_save(7, true, 1) $$, '55000', null, 'saving waits for Finish');
select throws_ok($$ select public.owner_email_target() $$, '55000', null, 'the target waits for Finish');

-- Read: the defaults before any save.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_email_get(), jsonb_build_object('address', 'owner@example.test', 'reminder_lead_days', 7,
  'digest_enabled', true, 'version', 1, 'sent_today', 0, 'daily_cap', 90, 'sends', '[]'::jsonb,
  'subscribers', jsonb_build_object('notify', false, 'active', 0, 'cap', 50, 'last_digest_at', null)),
  'the defaults: 7 days, digest on, version 1, nothing sent, the sign-in address; T3.7: the subscriber digest off');
select is(public.owner_email_target(), jsonb_build_object('page_id', '00000000-0000-0000-0000-00000000000a',
  'address', 'owner@example.test', 'lang', 'vi'),
  'the target: the page, the sign-in address and the default language (owner mail has no guest-facing greeting)');

-- Save: the version check, a retry of a committed save, bad values.
select is(public.owner_email_save(10, false, 1) - 'sends', jsonb_build_object('address', 'owner@example.test',
  'reminder_lead_days', 10, 'digest_enabled', false, 'version', 2, 'sent_today', 0, 'daily_cap', 90,
  'subscribers', jsonb_build_object('notify', false, 'active', 0, 'cap', 50, 'last_digest_at', null)), 'a save answers the new settings');
select is(public.owner_email_save(12, true, 1), null, 'a save naming an old version is a conflict');
select is((public.owner_email_get() ->> 'reminder_lead_days')::int, 10, 'and writes nothing');
select is((public.owner_email_save(10, false, 1) ->> 'version')::int, 2, 'a retry of the committed save answers saved');
select throws_ok($$ select public.owner_email_save(0, true, 2) $$, '22023', null, 'a lead of 0 days is refused');
select throws_ok($$ select public.owner_email_save(31, true, 2) $$, '22023', null, 'a lead over 30 days is refused');
select throws_ok($$ select public.owner_email_save(7, null, 2) $$, '22023', null, 'a missing switch is refused');
select throws_ok($$ select public.owner_email_save(7, true, null) $$, '22023', null, 'a missing version is refused');

-- Reminders: anniversaries marked remind_owner whose next occurrence falls within today .. today + lead days.
insert into public.items (id, page_id, kind, lang, title, event_date, date_precision, recurs_yearly, remind_owner) values
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-00000000000a', 'anniversary', 'en', 'Due', pg_temp.today() + 3 - interval '5 years', 'day', true, true),
  ('00000000-0000-0000-0000-0000000001a2', '00000000-0000-0000-0000-00000000000a', 'anniversary', 'en', 'Later', pg_temp.today() + 20 - interval '2 years', 'day', true, true),
  ('00000000-0000-0000-0000-0000000001a3', '00000000-0000-0000-0000-00000000000a', 'anniversary', 'en', 'Quiet', pg_temp.today() + 2, 'day', false, false),
  ('00000000-0000-0000-0000-0000000001a4', '00000000-0000-0000-0000-00000000000c', 'anniversary', 'en', 'Other', pg_temp.today() + 1, 'day', false, true);
select is(pg_temp.page_a() -> 'reminders', jsonb_build_array(jsonb_build_object(
    'key', 'reminder:00000000-0000-0000-0000-0000000001a1:' || to_char(pg_temp.today() + 3, 'YYYY-MM-DD'),
    'date', to_char(pg_temp.today() + 3, 'YYYY-MM-DD'))),
  'one reminder is due: in 3 days, inside the 10-day lead; a draft counts; not one 20 days out or without remind_owner');
select is(pg_temp.page_a() - 'reminders' - 'digest', jsonb_build_object('page_id', '00000000-0000-0000-0000-00000000000a',
  'address', 'owner@example.test', 'lang', 'vi', 'pending', 0), 'the page comes with its target and pending count');
select ok(not exists (select 1 from jsonb_array_elements(public.worker_email_pages()) p
  where p ->> 'page_id' = '00000000-0000-0000-0000-00000000000b'), 'a page before Finish gets no mail');
select is(jsonb_array_length((select p -> 'reminders' from jsonb_array_elements(public.worker_email_pages()) p
  where p ->> 'page_id' = '00000000-0000-0000-0000-00000000000c')), 1, 'a one-off anniversary ahead is due on its own page');
select is((public.owner_email_save(30, false, 2) ->> 'version')::int, 3, 'the lead goes to 30 days');
select is(jsonb_array_length(pg_temp.page_a() -> 'reminders'), 2, 'a longer lead catches up the later anniversary');

-- 29 February falls on 28 February in a common year (Q42); a one-off anniversary only once.
select is(public.email_next_occurrence('2024-02-29', true, '2027-02-01'), '2027-02-28'::date, '29 Feb lands on 28 Feb in 2027');
select is(public.email_next_occurrence('2024-02-29', true, '2027-03-01'), '2028-02-29'::date, 'and on 29 Feb in 2028');
select is(public.email_next_occurrence('2024-02-29', true, '2027-02-28'), '2027-02-28'::date, 'the day itself is still due');
select is(public.email_next_occurrence('2020-06-10', true, '2026-06-11'), '2027-06-10'::date, 'a passed day comes next year');
select is(public.email_next_occurrence('2030-06-10', true, '2026-06-11'), '2030-06-10'::date, 'nothing recurs before the first date');
select is(public.email_next_occurrence('2026-06-10', false, '2026-06-11'), null, 'a passed one-off anniversary has none');

-- The new-wish digest: only when the switch is on and a wish arrived since the last digest.
select is(pg_temp.page_a() -> 'digest', 'null'::jsonb, 'no digest while the switch is off');
select is((public.owner_email_save(30, true, 3) ->> 'version')::int, 4, 'the digest switch goes on');
select is(pg_temp.page_a() -> 'digest', 'null'::jsonb, 'no digest without a pending wish (E58)');
insert into public.guestbook_entries (page_id, display_name, body, lang, submission_id, author_kind, consent_version) values
  ('00000000-0000-0000-0000-00000000000a', '[GUEST]', 'Congratulations', 'en', gen_random_uuid(), 'visitor', 1),
  ('00000000-0000-0000-0000-00000000000a', '[GUEST]', 'Best wishes', 'en', gen_random_uuid(), 'visitor', 1);
select is(pg_temp.page_a() ->> 'digest', 'wish_digest:00000000-0000-0000-0000-00000000000a:' || to_char(pg_temp.today(), 'YYYY-MM-DD'),
  'a pending wish makes a digest due, keyed by the page and its local day');
select is((pg_temp.page_a() ->> 'pending')::int, 2, 'with the pending count');

-- The claim: a well-formed key matching its template, a 32-byte hash.
select throws_ok($$ select pg_temp.claim('reminder:x', 'reminder') $$, '22023', null, 'a malformed key is refused');
select throws_ok($$ select pg_temp.claim('test:' || gen_random_uuid(), 'reminder') $$, '22023', null, 'a key of another template is refused');
select throws_ok($$ select public.worker_email_claim('test:' || gen_random_uuid(), '00000000-0000-0000-0000-00000000000a', 'test', '\x00'::bytea) $$,
  '22023', null, 'a hash that is not 32 bytes is refused');

-- A reminder: claimed once, then sent.
select is(pg_temp.claim(pg_temp.page_a() #>> '{reminders,0,key}', 'reminder') ->> 'status', 'claimed', 'a due reminder is claimed');
select is((select array[status::text, attempts::text] from public.email_log where template = 'reminder'), array['queued', '0'],
  'it waits as queued, not yet attempted');
select is(pg_temp.claim('reminder:00000000-0000-0000-0000-0000000001a1:' || to_char(pg_temp.today() + 3, 'YYYY-MM-DD'), 'reminder'),
  '{"status": "duplicate"}'::jsonb, 'the same key again is a duplicate');
select is(jsonb_array_length(pg_temp.page_a() -> 'reminders'), 1, 'and is no longer due');
select is(public.worker_email_result((select id from public.email_log where template = 'reminder'), 'provider-1'), 'sent',
  'the provider accepted it: sent');
select ok((select sent_at is not null and attempts = 1 and provider_id = 'provider-1' from public.email_log where template = 'reminder'),
  'with the time, one attempt and the provider id');
select is(public.worker_email_result((select id from public.email_log where template = 'reminder'), null), null,
  'a sent row is not changed again');

-- The digest: claimed with the count, then the one retry in the same run (E39).
select is(pg_temp.claim(pg_temp.page_a() ->> 'digest', 'wish_digest') - 'id', '{"status": "claimed", "wish_count": 2}'::jsonb,
  'the digest is claimed with the pending count');
select is(pg_temp.page_a() -> 'digest', 'null'::jsonb, 'no second digest until a new wish arrives');
select is(public.worker_email_result((select id from public.email_log where template = 'wish_digest'), null), 'queued',
  'a first failure leaves it queued for the retry in the same run');
select is(public.worker_email_result((select id from public.email_log where template = 'wish_digest'), null), 'failed',
  'a second failure is final');
select is((select attempts from public.email_log where template = 'wish_digest'), 2::smallint, 'after two attempts');

-- The sweep: a row still queued from an earlier run (a run that crashed, or a reply lost on the retry) is never resent:
-- after the 10-minute guard it is failed. Sent and failed rows stay as they are.
select is(pg_temp.claim(pg_temp.page_a() #>> '{reminders,0,key}', 'reminder') ->> 'status', 'claimed', 'the later reminder is claimed');
select is(public.worker_email_result((select id from public.email_log where dedupe_key like 'reminder:%01a2:%'), null), 'queued', 'and fails once');
update public.email_log set created_at = now() - interval '9 minutes' where dedupe_key like 'reminder:%01a2:%';
select is(public.worker_email_sweep(), 0, 'a queued row within 10 minutes of its claim is left (its run may still be sending)');
select is(pg_temp.status((select dedupe_key from public.email_log where dedupe_key like 'reminder:%01a2:%')), 'queued', 'still queued');
update public.email_log set created_at = now() - interval '11 minutes' where dedupe_key like 'reminder:%01a2:%';
update public.email_log set created_at = now() - interval '1 day' where template in ('reminder', 'wish_digest') and dedupe_key not like 'reminder:%01a2:%';
select is(public.worker_email_sweep(), 1, 'an older queued row is closed');
select is((select array_agg(status::text order by dedupe_key) from public.email_log), array['sent', 'failed', 'failed'],
  'as failed, never resent; the older sent reminder and failed digest are unchanged');
update public.email_log set created_at = now() where dedupe_key not like 'reminder:%01a2:%';
select is(public.worker_email_result((select id from public.email_log where dedupe_key like 'reminder:%01a2:%'), 'provider-late'), null,
  'a late result for a closed row changes nothing');

-- Bounces: a suppressed address gets a suppressed row and no send.
select lives_ok($$ select public.worker_email_suppress(pg_temp.k('bounced'), 'bounce') $$, 'a bounce suppresses the hash');
select lives_ok($$ select public.worker_email_suppress(pg_temp.k('bounced'), 'complaint') $$, 'a second report is ignored');
select is(pg_temp.claim('test:00000000-0000-0000-0000-000000000701', 'test', who => 'bounced'), '{"status": "suppressed"}'::jsonb,
  'a send to a suppressed address is refused');
select is(pg_temp.status('test:00000000-0000-0000-0000-000000000701'), 'suppressed', 'and logged as suppressed');

-- Test sends: 3 per page per rolling 24 hours, counted in the shared rate-limit table; a refusal charges nothing.
select is(pg_temp.claim('test:00000000-0000-0000-0000-000000000702', 'test') ->> 'status', 'claimed', 'the second test send');
select is(pg_temp.claim('test:00000000-0000-0000-0000-000000000703', 'test') ->> 'status', 'claimed', 'the third test send');
select is(pg_temp.claim('test:00000000-0000-0000-0000-000000000704', 'test'), '{"status": "rate_limited", "retry_after": 86400}'::jsonb,
  'the fourth is refused with the seconds until the window ends');
select is((select count from public.rate_limit_hits where scope = 'email_test'), 3, 'the refusal is not charged');
select is(pg_temp.status('test:00000000-0000-0000-0000-000000000704'), null, 'and logs nothing');

-- The daily cap and sent_today share one definition: today's (UTC) queued or sent rows of every page; a suppressed or
-- failed row, or yesterday's, uses no slot.
select is((public.owner_email_get() ->> 'sent_today')::int, 3, 'sent_today counts the sent reminder and two queued tests');
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, created_at)
select '00000000-0000-0000-0000-00000000000c', 'test:' || gen_random_uuid(), 'test', pg_temp.k('other'), s::public.email_status, at
from (select 'sent', now() from generate_series(1, 86)
  union all select 'failed', now() union all select 'suppressed', now()
  union all select 'sent', now() - interval '1 day' from generate_series(1, 5)) x(s, at);
select is((public.owner_email_get() ->> 'sent_today')::int, 89, 'other pages count; failed, suppressed and yesterday''s do not');
select is(pg_temp.claim('test:' || gen_random_uuid(), 'test', '00000000-0000-0000-0000-00000000000c', 'other') ->> 'status', 'claimed',
  'at 89 a send still fits');
select is(pg_temp.claim('test:' || gen_random_uuid(), 'test', '00000000-0000-0000-0000-00000000000c', 'other'), '{"status": "cap_reached"}'::jsonb,
  'at 90 the cap is reached');
select is((public.owner_email_get() ->> 'sent_today')::int, 90, 'and sent_today shows the same 90');

-- O14's last sends: this page's newest rows, never an address, a key or a provider id.
select is((select array_agg(distinct k order by k) from jsonb_array_elements(public.owner_email_get() -> 'sends') s, jsonb_object_keys(s) k),
  array['attempts', 'created_at', 'sent_at', 'status', 'template'], 'each send shows only its template, status, attempts and times');
select is(jsonb_array_length(public.owner_email_get() -> 'sends'), 6, 'only this page''s sends');

-- Retention (data model §7): 90 days, and ended test-send windows.
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status, created_at)
values ('00000000-0000-0000-0000-00000000000a', 'test:00000000-0000-0000-0000-000000000799', 'test', pg_temp.k('owner'), 'sent', now() - interval '91 days');
insert into public.rate_limit_hits (scope, key_hash, window_start, count)
values ('email_test', pg_temp.k('ended'), now() - interval '25 hours', 3), ('login', pg_temp.k('ended'), now() - interval '25 hours', 1);
select is(public.worker_email_sweep(), 0, 'the daily sweep has nothing queued to close');
select is(pg_temp.status('test:00000000-0000-0000-0000-000000000799'), null, 'and removes rows older than 90 days');
select is((select array_agg(scope order by scope) from public.rate_limit_hits where key_hash = pg_temp.k('ended')), array['login'],
  'and ended test-send windows, no other limiter''s rows');
select is((select count from public.rate_limit_hits where scope = 'email_test'
  and key_hash = sha256(uuid_send('00000000-0000-0000-0000-00000000000a'::uuid))), 3, 'the current test-send window stays');

-- The page's zone decides its day: Kiritimati (UTC+14) and Pago Pago (UTC-11) are 25 hours apart, so their local dates
-- always differ, and each digest is keyed by its own page's day.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e5', 'east@example.test'), ('00000000-0000-0000-0000-0000000000e6', 'west@example.test');
insert into public.pages (id, theme, default_lang, visibility, timezone, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000e', 'a_dreamy', 'en', 'token_only', 'Pacific/Kiritimati', now(), now()),
  ('00000000-0000-0000-0000-00000000000f', 'a_dreamy', 'en', 'token_only', 'Pacific/Pago_Pago', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000e', '00000000-0000-0000-0000-0000000000e5', 'owner'),
  ('00000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000e6', 'owner');
insert into public.guestbook_entries (page_id, display_name, body, lang, submission_id, author_kind, consent_version) values
  ('00000000-0000-0000-0000-00000000000e', '[GUEST]', 'Congratulations', 'en', gen_random_uuid(), 'visitor', 1),
  ('00000000-0000-0000-0000-00000000000f', '[GUEST]', 'Congratulations', 'en', gen_random_uuid(), 'visitor', 1);
select is((select array_agg(p ->> 'digest' order by p ->> 'page_id') from jsonb_array_elements(public.worker_email_pages()) p
    where p ->> 'page_id' in ('00000000-0000-0000-0000-00000000000e', '00000000-0000-0000-0000-00000000000f')),
  array['wish_digest:00000000-0000-0000-0000-00000000000e:' || to_char((now() at time zone 'Pacific/Kiritimati')::date, 'YYYY-MM-DD'),
    'wish_digest:00000000-0000-0000-0000-00000000000f:' || to_char((now() at time zone 'Pacific/Pago_Pago')::date, 'YYYY-MM-DD')],
  'each digest is keyed by its page''s local day');
select isnt((now() at time zone 'Pacific/Kiritimati')::date, (now() at time zone 'Pacific/Pago_Pago')::date,
  'and the two days differ, so one of them is not the UTC date');

select * from finish();
rollback;
