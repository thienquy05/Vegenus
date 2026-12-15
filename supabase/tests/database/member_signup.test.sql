-- Member sign-up, sign-in reads and posting (T3.6b; token flow §5.1, §10.3; data model §3.5-§3.9, §7; privacy design
-- §4.2, §4.3, §7, §8 tests 3 and 8; E33, E36, E38, E44, E45, E48). The code check, registration (reserve or reuse under
-- the page row lock, resend rules), the three verification phases' database steps, the worker that finishes or cleans
-- up stuck confirmations, the account_* reads and post keyed by auth.uid(), "Keep me signed in" rows, and the invite and
-- session purges. Hash arguments stand in for the app's HMACs. now() is fixed inside this transaction, so time moves
-- by editing rows. Placeholder data only.
begin;
select plan(156);
-- Committed rows from an E2E run would skew the whole-table checks.
delete from public.auth_deletion_outbox;
delete from public.rate_limit_hits where scope like 'join\_%' or scope = 'wish_account';

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000e4', 'other@example.test', '{}'),
  ('00000000-0000-0000-0000-0000000000d1', 'member1@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d2', 'member2@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d5', 'removed@example.test', '{"member": true}'),
  ('00000000-0000-0000-0000-0000000000d6', 'member6@example.test', '{"member": true}'),
  -- Waits for Auth cleanup with no account, but was never a Member (backstop: never reused or deleted).
  ('00000000-0000-0000-0000-0000000000f8', 'unmarked@example.test', '{}');
insert into public.pages (id, theme, default_lang, visibility, timezone, label_a, label_b, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'b_cosmic', 'vi', 'token_only', 'Asia/Ho_Chi_Minh', '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000b', 'a_dreamy', 'en', 'private', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000c', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000d', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000e1', 'owner'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000e4', 'owner');
insert into public.guest_accounts (user_id, page_id, display_name) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', '[GUEST_1]'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000000c', '[GUEST_2]'),
  ('00000000-0000-0000-0000-0000000000d6', '00000000-0000-0000-0000-00000000000b', '[GUEST_6]');
-- A removed Member whose Auth user still waits for cleanup.
insert into public.auth_deletion_outbox (user_id, page_id, source)
  values ('00000000-0000-0000-0000-0000000000d5', '00000000-0000-0000-0000-00000000000a', 'member'),
    ('00000000-0000-0000-0000-0000000000f8', '00000000-0000-0000-0000-00000000000a', 'member');
update public.page_sections set enabled = true where page_id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000c')
  and section in ('memories', 'guestbook');
insert into public.items (id, page_id, kind, lang, title, event_date, date_precision, status, sort_order) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000a', 'memory', 'en', '[MEMORY]', '2023-07-01', 'day', 'draft', 1);
update public.items i set status = 'published', published = public.item_snapshot(i) where i.id = '00000000-0000-0000-0000-0000000000b1';
insert into public.guestbook_entries (id, page_id, display_name, body, lang, submission_id, author_kind, status, consent_version) values
  ('00000000-0000-0000-0000-0000000001e1', '00000000-0000-0000-0000-00000000000a', '[GUEST]', '[WISH_TEXT]', 'en', gen_random_uuid(), 'visitor', 'approved', 1),
  ('00000000-0000-0000-0000-0000000001e2', '00000000-0000-0000-0000-00000000000a', '[GUEST]', '[WISH_TEXT]', 'en', gen_random_uuid(), 'visitor', 'pending', 1),
  ('00000000-0000-0000-0000-0000000001e3', '00000000-0000-0000-0000-00000000000c', '[GUEST]', '[WISH_TEXT]', 'en', gen_random_uuid(), 'visitor', 'approved', 1);

create function pg_temp.h(label text) returns bytea language sql as $$ select sha256(convert_to(label, 'UTF8')) $$;
create function pg_temp.act_as(id uuid, session uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'session_id', session)::text, true)
$$;
create function pg_temp.reg(secret text) returns public.pending_registrations language sql as $$
  select * from public.pending_registrations r where r.link_secret_hash = pg_temp.h(secret)
$$;
create function pg_temp.code(which text) returns public.invite_codes language sql as $$
  select * from public.invite_codes c where c.code_hash = pg_temp.h(which)
$$;
create function pg_temp.register(code text, address text, secret text, ip text default 'ip-reg', name text default '[GUEST_NAME]')
returns jsonb language sql as $$
  select public.join_register(pg_temp.h(code), pg_temp.h('addr:' || address), address, name, 'en', pg_temp.h(secret), pg_temp.h(ip))
$$;

insert into public.invite_codes (page_id, code_hash, state, expires_at, redeemed_at, redeemed_user_id) values
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open1'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('revoked1'), 'revoked', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('expired1'), 'open', now() - interval '1 minute', null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('redeemed1'), 'redeemed', null, now(), '00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('soon1'), 'open', now() + interval '10 minutes', null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open2'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open3'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open4'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open5'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open6'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open7'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open8'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open9'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open10'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open11'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000a', pg_temp.h('open12'), 'open', null, null, null),
  ('00000000-0000-0000-0000-00000000000d', pg_temp.h('page-d'), 'open', null, null, null);

-- Access (E36, design 3 §3.9): the unauthenticated steps for vegenus_server only, the account_* functions for
-- authenticated only, and no table for anyone.
select ok((select bool_and(has_function_privilege('vegenus_server', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('authenticated', f, 'execute'))
  from unnest(array['public.join_code(bytea, bytea, bytea)',
    'public.join_register(bytea, bytea, text, text, public.lang, bytea, bytea)', 'public.join_verify_open(bytea)',
    'public.join_verify_start(bytea, boolean, boolean, int)', 'public.join_verify_release(bytea)',
    'public.join_verify_finish(bytea, uuid)', 'public.join_stale_user(bytea)', 'public.member_reset_target(text)',
    'public.session_keep_add(uuid, uuid)', 'public.session_keep_reset(uuid, uuid)', 'public.worker_member_sweep()']) f),
  'only vegenus_server calls the sign-up, reset, keep and sweep functions; anon and authenticated are denied');
select ok((select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('vegenus_server', f, 'execute'))
  from unnest(array['public.account_open()', 'public.account_list(public.section_id, numeric, uuid)',
    'public.account_guestbook_list(timestamptz, uuid)', 'public.account_item(uuid)',
    'public.account_media(uuid[], public.media_variant)',
    'public.account_guestbook_post(uuid, text, text, public.lang, int)', 'public.session_keep_until()',
    'public.session_keep_end()']) f),
  'only authenticated calls the account_* functions and reads or ends its own kept session');
select ok((select bool_and(not has_table_privilege(r, t, 'select, insert, update, delete, truncate, references, trigger'))
  from unnest(array['public.pending_registrations', 'public.email_prefs', 'public.session_keep']) t,
    unnest(array['anon', 'authenticated', 'vegenus_server']) r),
  'nobody holds a privilege on the three new tables');
select ok(not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'account\_%'
    and coalesce(array_length(p.proargnames, 1), 0) > 0 and p.proargnames && array['user_id', 'account_id', 'uid']),
  'no account_* function takes a user id (E33)');
select has_column('public', 'guestbook_entries', 'account_id', 'a wish can carry its Member');
select has_column('public', 'guest_accounts', 'account_consent_version', 'a Member keeps the account consent version');

-- join_code (E38): one answer for wrong, revoked, expired and used codes; wrong tries are limited per IP and device.
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip1'), pg_temp.h('dev0')), 'ok', 'a valid code is ok');
select is(public.join_code(pg_temp.h('nope'), pg_temp.h('ip1'), pg_temp.h('dev1')), 'invalid', 'a wrong code is invalid');
select is(public.join_code(pg_temp.h('revoked1'), pg_temp.h('ip1'), pg_temp.h('dev2')), 'invalid', 'a revoked code is the same invalid');
select is(public.join_code(pg_temp.h('expired1'), pg_temp.h('ip1'), pg_temp.h('dev3')), 'invalid', 'an expired code is the same invalid');
select is(public.join_code(pg_temp.h('redeemed1'), pg_temp.h('ip1'), pg_temp.h('dev4')), 'invalid', 'a used code is the same invalid');
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip1'), pg_temp.h('dev9')), 'ok', 'four wrong tries from one IP still pass');
select is(public.join_code(pg_temp.h('nope'), pg_temp.h('ip1'), pg_temp.h('dev5')), 'invalid', 'the fifth wrong try is invalid');
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip1'), pg_temp.h('dev9')), 'rate_limited', 'then the IP is locked out, even with a valid code');
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip2'), pg_temp.h('dev9')), 'ok', 'another IP is not');
select is((select count(*) from public.rate_limit_hits h where h.scope like 'join\_code%' and octet_length(h.key_hash) <> 32), 0::bigint,
  'the buckets hold 32-byte keys only');
select is((select count(*) from public.invite_codes c where c.code_hash = pg_temp.h('open1') and c.state = 'open'), 1::bigint,
  'a code check reserves nothing');
update public.rate_limit_hits set window_start = now() - interval '61 minutes' where scope = 'join_code_ip' and key_hash = pg_temp.h('ip1');
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip1'), pg_temp.h('dev9')), 'ok', 'the lockout ends an hour after the fifth wrong try');
select public.join_code(pg_temp.h('nope'), pg_temp.h('ip' || n), pg_temp.h('dev-x')) from generate_series(3, 7) n;
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip8'), pg_temp.h('dev-x')), 'rate_limited', 'five wrong tries from one device lock it out across IPs');
insert into public.rate_limit_hits (scope, key_hash, window_start, count)
  values ('join_code_day', sha256('join_code_day'::bytea), date_trunc('day', now() at time zone 'UTC') at time zone 'UTC', 499)
  on conflict (scope, key_hash, window_start) do update set count = 499;
select is(public.join_code(pg_temp.h('nope'), pg_temp.h('ip-edge'), pg_temp.h('dev-edge')), 'invalid',
  'the day''s 500th wrong answer is still answered invalid');
select is(public.join_code(pg_temp.h('open1'), pg_temp.h('ip-fresh'), pg_temp.h('dev-fresh')), 'ok',
  'a spent daily budget still lets a valid code through (T6.2: wrong answers from others cannot block invitees)');
select is(public.join_code(pg_temp.h('nope'), pg_temp.h('ip-fresh'), pg_temp.h('dev-fresh')), 'rate_limited',
  'a wrong answer once the daily budget is spent is refused');
select is((select count from public.rate_limit_hits where scope = 'join_code_ip' and key_hash = pg_temp.h('ip-fresh')), 1,
  'and still counts against its own IP, so the per-caller lockout keeps working');
delete from public.rate_limit_hits where scope = 'join_code_day';

-- join_register: reserve, retry and resend (E44, E45).
select is(pg_temp.register('open1', 'new1@example.test', 's1') - 'registration_id' - 'page_id',
  jsonb_build_object('status', 'send', 'resend', 0, 'expires_at', public.iso_utc(now() + interval '30 minutes'),
    'email', 'new1@example.test', 'lang', 'en', 'timezone', 'Asia/Ho_Chi_Minh'),
  'a new address reserves the code for 30 minutes and asks for a mail');
select ok((select c.state = 'reserved' and c.reserved_for_hash = pg_temp.h('addr:new1@example.test') and c.reserved_until = now() + interval '30 minutes'
  from pg_temp.code('open1') c), 'the code is reserved for that address');
select ok((select r.email = 'new1@example.test' and r.display_name = '[GUEST_NAME]' and r.state = 'pending' and r.resend_count = 0
    and r.auth_user_id is null and r.updates_opt_in is null and r.account_consent_version is null
  from pg_temp.reg('s1') r), 'one pending registration with no consent and no Auth id');
select is(pg_temp.register('open1', 'new1@example.test', 's1b', 'ip-reg', '[OTHER_NAME]'),
  jsonb_build_object('status', 'quiet', 'expires_at', public.iso_utc(now() + interval '30 minutes')),
  'a retry within 60 seconds sends nothing and shows the same expiry');
select ok((select r.link_secret_hash = pg_temp.h('s1') from pending_registrations r where r.invite_code_id = (pg_temp.code('open1')).id),
  'and keeps the first link');
update public.pending_registrations set last_sent_at = now() - interval '2 minutes', expires_at = now() + interval '20 minutes'
  where link_secret_hash = pg_temp.h('s1');
update public.invite_codes set reserved_until = now() + interval '20 minutes' where code_hash = pg_temp.h('open1');
select is((pg_temp.register('open1', 'new1@example.test', 's2', 'ip-reg', '[OTHER_NAME]') - 'registration_id' - 'page_id')
    ->> 'expires_at', public.iso_utc(now() + interval '20 minutes'), 'a resend keeps the original expiry (not 30 minutes again)');
select ok((select r.resend_count = 1 and r.display_name = '[GUEST_NAME]' and r.expires_at = now() + interval '20 minutes'
  from pg_temp.reg('s2') r), 'one resend counted; the name is unchanged');
select is(public.join_verify_open(pg_temp.h('s1')), null, 'the replaced link no longer opens');
select is(public.join_verify_open(pg_temp.h('s2')) - 'expires_at', '{"display_name": "[GUEST_NAME]", "theme": "b_cosmic", "lang": "en", "consent_recorded": false}'::jsonb,
  'the new link opens with the name, the theme, the language and no consent recorded yet');
update public.pending_registrations set last_sent_at = now() - interval '2 minutes' where link_secret_hash = pg_temp.h('s2');
select is(pg_temp.register('open1', 'new1@example.test', 's3') ->> 'resend', '2', 'second resend');
update public.pending_registrations set last_sent_at = now() - interval '2 minutes' where link_secret_hash = pg_temp.h('s3');
select is(pg_temp.register('open1', 'new1@example.test', 's4') ->> 'resend', '3', 'third resend');
update public.pending_registrations set last_sent_at = now() - interval '2 minutes' where link_secret_hash = pg_temp.h('s4');
select is(pg_temp.register('open1', 'new1@example.test', 's5') ->> 'status', 'quiet', 'a fourth resend sends nothing');
select is((pg_temp.reg('s4')).resend_count, 3::smallint, 'and the newest link stays the third');
select is(pg_temp.register('open1', 'other1@example.test', 's6'), '{"status": "invalid"}', 'another address on a live reservation gets the generic invalid');
select is((select count(*) from public.pending_registrations r where r.invite_code_id = (pg_temp.code('open1')).id), 1::bigint,
  'one pending registration per code');
select is(pg_temp.register('nope', 'new2@example.test', 's7'), '{"status": "invalid"}', 'a wrong code is invalid');
select is(pg_temp.register('revoked1', 'new2@example.test', 's7'), '{"status": "invalid"}', 'a revoked code is invalid');
select is(pg_temp.register('expired1', 'new2@example.test', 's7'), '{"status": "invalid"}', 'an expired code is invalid');
select is(pg_temp.register('soon1', 'new2@example.test', 's8') ->> 'expires_at', public.iso_utc(now() + interval '10 minutes'),
  'a reservation never outlasts the invite deadline');
-- Lapsed (E45): the same address gets a fresh window and a new row; another address may take the code.
update public.pending_registrations set expires_at = now() - interval '1 minute' where link_secret_hash = pg_temp.h('s8');
update public.invite_codes set reserved_until = now() - interval '1 minute', expires_at = now() + interval '2 hours' where code_hash = pg_temp.h('soon1');
select is(pg_temp.register('soon1', 'new2@example.test', 's9') ->> 'expires_at', public.iso_utc(now() + interval '30 minutes'),
  'a lapsed reservation by the same address starts a fresh window');
select ok((pg_temp.reg('s8')).id is null and (pg_temp.reg('s9')).resend_count = 0, 'the lapsed row is deleted and a new one starts');
update public.pending_registrations set expires_at = now() - interval '1 minute' where link_secret_hash = pg_temp.h('s9');
update public.invite_codes set reserved_until = now() - interval '1 minute' where code_hash = pg_temp.h('soon1');
select is(pg_temp.register('soon1', 'new3@example.test', 's10') ->> 'status', 'send', 'a lapsed reservation is open to another address');
-- Q170a: an address that already has an account reserves the code exactly like a new one (the same answer, and the same
-- expiry on a later call), with no row and no mail; another address then finds the code taken either way.
select is(pg_temp.register('open2', 'OWNER@example.test', 's11'),
  jsonb_build_object('status', 'quiet', 'expires_at', public.iso_utc(now() + interval '30 minutes')),
  'an owner address (any case) gets the expiry a new address gets');
select ok((select c.state = 'reserved' and c.reserved_for_hash = pg_temp.h('addr:OWNER@example.test') from pg_temp.code('open2') c)
  and (pg_temp.reg('s11')).id is null, 'the code is reserved for it, with no row');
select is(pg_temp.register('open9', 'new6@example.test', 's16') ->> 'expires_at', public.iso_utc(now() + interval '30 minutes'),
  'a new address on another code, for comparison');
-- Ten minutes pass (now() is fixed, so the stored times move back instead).
update public.invite_codes set reserved_until = reserved_until - interval '10 minutes' where code_hash in (pg_temp.h('open2'), pg_temp.h('open9'));
update public.pending_registrations set expires_at = expires_at - interval '10 minutes', last_sent_at = now() - interval '10 minutes'
  where link_secret_hash = pg_temp.h('s16');
select is(pg_temp.register('open2', 'OWNER@example.test', 's11b') ->> 'expires_at', public.iso_utc(now() + interval '20 minutes'),
  'a later call by the owner address shows the same expiry, not a new 30 minutes');
select is(pg_temp.register('open9', 'new6@example.test', 's16b') ->> 'expires_at', public.iso_utc(now() + interval '20 minutes'),
  'exactly as a later call by the new address does');
select is(pg_temp.register('open2', 'other2@example.test', 's17'), '{"status": "invalid"}', 'a second address finds the owner''s code taken');
select is(pg_temp.register('open9', 'other2@example.test', 's17'), '{"status": "invalid"}', 'as it finds the new address''s code taken');
select is(pg_temp.register('open10', 'member1@example.test', 's11c') ->> 'status', 'quiet', 'a Member address is quiet too');
select ok((pg_temp.code('open10')).state = 'reserved' and (pg_temp.reg('s11c')).id is null, 'and reserves the code with no row');
select is(pg_temp.register('open11', 'removed@example.test', 's12') ->> 'status', 'send',
  'a removed Member waiting for Auth cleanup may sign up again (T3.6a carry)');
select is(pg_temp.register('open12', 'unmarked@example.test', 's12b') ->> 'status', 'quiet',
  'an Auth user waiting for cleanup that was never a Member still holds its address');
select throws_ok($$ select pg_temp.register('open3', 'new4@example.test', 's13', 'ip-reg', repeat('n', 41)) $$, '22023', null,
  'a display name over 40 characters is refused');
select throws_ok($$ select public.join_register(pg_temp.h('open3'), pg_temp.h('x'), 'not an address', null, 'en', pg_temp.h('s13'), pg_temp.h('ip')) $$,
  '22023', null, 'a malformed address is refused');
insert into public.rate_limit_hits (scope, key_hash, window_start, count) values ('join_register_address', pg_temp.h('addr:busy@example.test'), now(), 10);
select is(pg_temp.register('open3', 'busy@example.test', 's14'),
  jsonb_build_object('status', 'quiet', 'expires_at', public.iso_utc(now() + interval '30 minutes')), 'the per-address limit answers quietly');
select ok((pg_temp.code('open3')).state = 'reserved' and (pg_temp.reg('s14')).id is null, 'and reserves the code with no row (Q170a)');
insert into public.rate_limit_hits (scope, key_hash, window_start, count) values ('join_register_ip', pg_temp.h('ip-busy'), now(), 30);
select is(pg_temp.register('open3', 'new5@example.test', 's15', 'ip-busy'), '{"status": "rate_limited"}', 'the per-IP limit is rate_limited');

-- join_verify_start (phase a; E48, privacy §4.2, §8 test 8).
select is(public.join_verify_start(pg_temp.h('nope'), true, false, 2), '{"status": "gone"}', 'an unknown link is gone');
select is(public.join_verify_start(pg_temp.h('s4'), false, true, 2), '{"status": "needs_consent"}', 'a new confirmation without the account box needs consent');
select is(public.join_verify_start(pg_temp.h('s4'), true, true, 0), '{"status": "needs_consent"}', 'a new confirmation with an outdated notice version needs consent');
select ok((select r.state = 'pending' and r.auth_user_id is null and r.updates_opt_in is null and r.account_consent_version is null
    and r.consent_version is null from pg_temp.reg('s4') r), 'and stores nothing');
select is(public.join_verify_start(pg_temp.h('s4'), true, false, 2) - 'auth_user_id',
  '{"status": "go", "email": "new1@example.test", "display_name": "[GUEST_NAME]"}', 'a ticked confirmation goes ahead');
select ok((select r.state = 'confirming' and r.auth_user_id is not null and r.updates_opt_in = false and r.consent_version is null
    and r.account_consent_version = 2 and r.account_consent_at = now() from pg_temp.reg('s4') r),
  'consent persisted with the move to confirming, updates off, and the Auth id stored before any Auth call');
select is(public.join_verify_start(pg_temp.h('s4'), true, false, 2), '{"status": "in_progress"}', 'a concurrent second request is in progress');
update public.pending_registrations set claimed_until = now() - interval '1 second' where link_secret_hash = pg_temp.h('s4');
select is(public.join_verify_open(pg_temp.h('s4')) ->> 'consent_recorded', 'true', 'reopening a confirming link says its consent is recorded');
select is((pg_temp.reg('s4')).claimed_until, now() - interval '1 second', 'and opening changes nothing');
select is(public.join_verify_start(pg_temp.h('s4'), false, true, 0) - 'auth_user_id' - 'email' - 'display_name', '{"status": "go"}',
  'a retry of a confirming registration is not asked again, even unticked with an outdated version');
select ok((select r.updates_opt_in = false and r.account_consent_version = 2 and r.consent_version is null from pg_temp.reg('s4') r),
  'and its first consent is never rewritten');
select lives_ok($$ select public.join_verify_release(pg_temp.h('s4')) $$, 'a release (Auth refused the password) frees the claim');
select is(public.join_verify_start(pg_temp.h('s4'), true, false, 2) ->> 'status', 'go', 'so an immediate retry goes ahead');

-- join_verify_finish (phase c).
select is(public.join_verify_finish(pg_temp.h('s4'), (pg_temp.reg('s4')).auth_user_id), 'failed', 'without the Auth user it fails');
select ok((pg_temp.reg('s4')).id is null, 'and removes the registration');
select ok(exists (select 1 from public.auth_deletion_outbox o where o.source = 'registration' and o.state = 'pending'
  and o.page_id = '00000000-0000-0000-0000-00000000000a'), 'with its Auth id enqueued for cleanup');
select is((pg_temp.code('open1')).state, 'open'::public.invite_code_state, 'and the still valid code reopened');
-- A full run on a fresh code.
select pg_temp.register('open4', 'new6@example.test', 'v1', 'ip-v', '[NEW_MEMBER]');
create temp table phase_a as select public.join_verify_start(pg_temp.h('v1'), true, true, 2) as r;
insert into auth.users (id, email, raw_app_meta_data) select (r ->> 'auth_user_id')::uuid, 'new6@example.test', '{"member": true}' from phase_a;
select is(public.join_verify_finish(pg_temp.h('v1'), (select (r ->> 'auth_user_id')::uuid from phase_a)), 'done', 'phase c finishes');
select ok((select g.page_id = '00000000-0000-0000-0000-00000000000a' and g.display_name = '[NEW_MEMBER]' and g.account_consent_version = 2
    and g.account_consent_at = now() from public.guest_accounts g, phase_a where g.user_id = (r ->> 'auth_user_id')::uuid),
  'a Member on the page with the name and the account consent');
select ok((select e.updates and e.consent_version = 2 and e.consent_at = now() and e.page_id = '00000000-0000-0000-0000-00000000000a'
  from public.email_prefs e, phase_a where e.user_id = (r ->> 'auth_user_id')::uuid), 'email_prefs holds the updates choice and its consent');
select ok((select c.state = 'redeemed' and c.redeemed_user_id = (r ->> 'auth_user_id')::uuid and c.redeemed_at = now()
  from pg_temp.code('open4') c, phase_a), 'the code is redeemed by the new user');
select is((pg_temp.reg('v1')).email, null, 'the registration no longer holds the address');
select is(public.join_verify_finish(pg_temp.h('v1'), (select (r ->> 'auth_user_id')::uuid from phase_a)), 'done', 'a repeated phase c is done');
select is(public.join_verify_start(pg_temp.h('v1'), false, false, 0) - 'auth_user_id', '{"status": "done", "email": "new6@example.test"}',
  'a repeated confirmation after success is done, with the address from Auth');
select is(public.join_verify_open(pg_temp.h('v1')), null, 'a used link no longer opens');
select is((select count(*) from public.auth_deletion_outbox o, phase_a where o.user_id = (r ->> 'auth_user_id')::uuid), 0::bigint,
  'nothing enqueued for the new Member');
-- Revoked between the phases: refused, cleaned up, the code stays revoked.
select pg_temp.register('open5', 'new7@example.test', 'v2', 'ip-v');
create temp table phase_a2 as select public.join_verify_start(pg_temp.h('v2'), true, false, 2) as r;
insert into auth.users (id, email) select (r ->> 'auth_user_id')::uuid, 'new7@example.test' from phase_a2;
update public.invite_codes set state = 'revoked' where code_hash = pg_temp.h('open5');
select is(public.join_verify_finish(pg_temp.h('v2'), (select (r ->> 'auth_user_id')::uuid from phase_a2)), 'failed', 'a code revoked mid-confirmation fails');
select ok(exists (select 1 from public.auth_deletion_outbox o, phase_a2 where o.user_id = (r ->> 'auth_user_id')::uuid and o.state = 'pending'
  and o.source = 'registration'), 'the exact Auth id is enqueued');
select is((pg_temp.code('open5')).state, 'revoked'::public.invite_code_state, 'the code stays revoked');
select is((select count(*) from public.guest_accounts g, phase_a2 where g.user_id = (r ->> 'auth_user_id')::uuid), 0::bigint, 'no account');
-- The reservation expires between the phases: refused, the unexpired code reopens.
select pg_temp.register('open6', 'new8@example.test', 'v3', 'ip-v');
create temp table phase_a3 as select public.join_verify_start(pg_temp.h('v3'), true, false, 2) as r;
insert into auth.users (id, email) select (r ->> 'auth_user_id')::uuid, 'new8@example.test' from phase_a3;
update public.invite_codes set reserved_until = now() - interval '1 second' where code_hash = pg_temp.h('open6');
select is(public.join_verify_finish(pg_temp.h('v3'), (select (r ->> 'auth_user_id')::uuid from phase_a3)), 'failed', 'an expired reservation fails');
select ok((select c.state = 'open' and c.reserved_for_hash is null from pg_temp.code('open6') c), 'and the unexpired code is open again');
-- Phase c naming another Auth id changes nothing.
select pg_temp.register('open7', 'new9@example.test', 'v4', 'ip-v');
select public.join_verify_start(pg_temp.h('v4'), true, false, 2);
select is(public.join_verify_finish(pg_temp.h('v4'), '00000000-0000-0000-0000-0000000000e1'), 'failed', 'a mismatched Auth id fails');
select ok((pg_temp.reg('v4')).state = 'confirming' and not exists (select 1 from public.auth_deletion_outbox o
  where o.user_id = '00000000-0000-0000-0000-0000000000e1'), 'leaving the registration and never enqueuing that id');
-- A cleanup finished before an in-flight Auth creation landed: phase c enqueues the id again.
update public.auth_deletion_outbox o set state = 'done', done_at = now() from phase_a2 where o.user_id = (r ->> 'auth_user_id')::uuid;
select is(public.join_verify_finish(pg_temp.h('v2'), (select (r ->> 'auth_user_id')::uuid from phase_a2)), 'failed', 'a late phase c fails');
select is((select count(*) from public.auth_deletion_outbox o, phase_a2 where o.user_id = (r ->> 'auth_user_id')::uuid and o.state = 'pending'),
  1::bigint, 'and enqueues the Auth user that appeared after the cleanup');
-- join_stale_user (T3.6a carry): the address belongs to an Auth user waiting for cleanup with no account.
select pg_temp.register('open8', 'removed@example.test', 'v5', 'ip-v');
select is((select s.user_id from public.join_stale_user(pg_temp.h('v5')) s), '00000000-0000-0000-0000-0000000000d5'::uuid,
  'the removed Member''s Auth user is named for an inline delete');
select is((select count(*) from public.join_stale_user(pg_temp.h('s10'))), 0::bigint, 'an address with no such user names none');
update public.pending_registrations set email = 'owner@example.test' where link_secret_hash = pg_temp.h('s10');
select is((select count(*) from public.join_stale_user(pg_temp.h('s10'))), 0::bigint, 'an owner account is never named');
update public.pending_registrations set email = 'unmarked@example.test' where link_secret_hash = pg_temp.h('s10');
select is((select count(*) from public.join_stale_user(pg_temp.h('s10'))), 0::bigint,
  'nor an Auth user waiting for cleanup that was never a Member');

-- account_* (design 1 §5.1): the caller's own page only, nothing for an owner, a Private page or no account.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is(public.account_open() - 'copy' - 'home' - 'languages_ready' - 'names' - 'timezone',
  '{"theme": "b_cosmic", "default_lang": "vi", "sections": ["memories", "guestbook"], "account": {"display_name": "[GUEST_1]", "updates": false}}',
  'account_open: the page summary plus the display name and (T3.7) the updates choice');
select is((select array_agg(l.id) from public.account_list('memories') l), array['00000000-0000-0000-0000-0000000000b1'::uuid],
  'account_list: the published items');
select is((select array_agg(e.id) from public.account_guestbook_list() e), array['00000000-0000-0000-0000-0000000001e1'::uuid],
  'account_guestbook_list: approved wishes of the own page only');
select is((select count(*) from public.account_item('00000000-0000-0000-0000-0000000000b1')), 1::bigint, 'account_item: one published item');
select throws_ok($$ select * from public.account_media(array_fill(gen_random_uuid(), array[101]), 'thumb') $$, '22023', null,
  'account_media takes at most 100 ids');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d6');
select is(public.account_open(), null, 'a Member of a Private page reads nothing');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.account_open(), null, 'an owner account is not a Member');
select is((select count(*) from public.account_guestbook_list()), 0::bigint, 'and lists nothing');

-- account_guestbook_post (design 3 §3.9): per-account bucket, consent rule as G6, account_id stored.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is(public.account_guestbook_post('00000000-0000-0000-0000-000000000a01', '[GUEST_1]', '[WISH_TEXT]', 'en', 0),
  '{"status": "needs_consent"}', 'an outdated notice version needs consent');
select is((select count(*) from public.guestbook_entries e where e.submission_id = '00000000-0000-0000-0000-000000000a01'), 0::bigint, 'and stores nothing');
select is(public.account_guestbook_post('00000000-0000-0000-0000-000000000a01', '[GUEST_1]', '[WISH_TEXT]', 'en', 2), '{"status": "sent"}', 'a Member wish is sent');
select ok((select e.author_kind = 'account' and e.account_id = '00000000-0000-0000-0000-0000000000d1' and e.status = 'pending'
    and e.token_version is null and e.consent_version = 2 and e.page_id = '00000000-0000-0000-0000-00000000000a'
  from public.guestbook_entries e where e.submission_id = '00000000-0000-0000-0000-000000000a01'), 'pending, with the account');
select is(public.account_guestbook_post('00000000-0000-0000-0000-000000000a01', '[GUEST_1]', '[WISH_TEXT]', 'en', 2), '{"status": "sent"}', 'a retry answers sent');
select is((select count(*) from public.guestbook_entries e where e.submission_id = '00000000-0000-0000-0000-000000000a01'), 1::bigint, 'with one entry');
select public.account_guestbook_post(('00000000-0000-0000-0000-000000000a0' || n)::uuid, '[GUEST_1]', '[WISH_TEXT]', 'en', 2) from generate_series(2, 3) n;
select is(public.account_guestbook_post('00000000-0000-0000-0000-000000000a04', '[GUEST_1]', '[WISH_TEXT]', 'en', 2) - 'retry_after',
  '{"status": "rate_limited", "shared": false, "page": false}', 'the fourth wish in 24 hours is limited');
select is((select count(*) from public.guestbook_entries e where e.submission_id = '00000000-0000-0000-0000-000000000a04'), 0::bigint, 'and stores nothing');
-- T6.3 (Q190): the page's 50 reached as well marks the refusal page.
update public.rate_limit_hits set count = count + 100 where scope = 'wish_page' and key_hash = sha256(uuid_send('00000000-0000-0000-0000-00000000000a'::uuid));
select is(public.account_guestbook_post('00000000-0000-0000-0000-000000000a04', '[GUEST_1]', '[WISH_TEXT]', 'en', 2) - 'retry_after',
  '{"status": "rate_limited", "shared": false, "page": true}', 'with the page full too, the refusal is marked page');
update public.rate_limit_hits set count = count - 100 where scope = 'wish_page' and key_hash = sha256(uuid_send('00000000-0000-0000-0000-00000000000a'::uuid));
select throws_ok($$ select public.account_guestbook_post(gen_random_uuid(), '', '[WISH_TEXT]', 'en', 2) $$, '22023', null, 'an empty name is refused');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.account_guestbook_post(gen_random_uuid(), '[OWNER]', '[WISH_TEXT]', 'en', 2), null, 'an owner account cannot post as a Member');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2');
update public.page_sections set enabled = false where page_id = '00000000-0000-0000-0000-00000000000c' and section = 'guestbook';
select is(public.account_guestbook_post(gen_random_uuid(), '[GUEST_2]', '[WISH_TEXT]', 'en', 2), null, 'Wishes turned off: not available');
-- Removal: the wish stays with its name, the link to the account goes; the removed account reads and posts nothing.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.owner_remove_members(array['00000000-0000-0000-0000-0000000000d1'::uuid]);
select ok((select e.account_id is null and e.display_name = '[GUEST_1]' from public.guestbook_entries e
  where e.submission_id = '00000000-0000-0000-0000-000000000a01'), 'a removed Member''s wish keeps its name, not its account');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is(public.account_open(), null, 'a removed Member reads nothing');
select is(public.account_guestbook_post(gen_random_uuid(), '[GUEST_1]', '[WISH_TEXT]', 'en', 2), null, 'and posts nothing');

-- "Keep me signed in" (privacy §4.3, §7, §8 test 3).
select is(public.session_keep_add('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000d2'), now() + interval '30 days',
  'a kept session lasts 30 days from sign-in');
select ok((select k.consent_version = 2 and k.consent_at = now() from public.session_keep k where k.session_id = '00000000-0000-0000-0000-00000000c001'),
  'with the notice version and time');
select is(public.session_keep_add('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000d2'), now() + interval '30 days',
  'adding it again changes nothing');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000c001');
select is(public.session_keep_until(), now() + interval '30 days', 'the cookie writer reads the expiry with the session''s own token');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000c001');
select is(public.session_keep_until(), null, 'another user''s token naming that session gives nothing');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000c099');
select is(public.session_keep_until(), null, 'an unknown session gives nothing');
update public.session_keep set expires_at = now() - interval '1 second' where session_id = '00000000-0000-0000-0000-00000000c001';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000c001');
select is(public.session_keep_until(), null, 'an expired row gives nothing');
select public.session_keep_add('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000d2');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000c002');
select public.session_keep_end();
select ok(not exists (select 1 from public.session_keep k where k.session_id = '00000000-0000-0000-0000-00000000c002'),
  'logout ends the caller''s own kept session');
select public.session_keep_add('00000000-0000-0000-0000-00000000c005', '00000000-0000-0000-0000-0000000000d1');
select public.session_keep_add('00000000-0000-0000-0000-00000000c006', '00000000-0000-0000-0000-0000000000d1');
select public.session_keep_reset('00000000-0000-0000-0000-00000000c006', '00000000-0000-0000-0000-0000000000d1');
select is(array(select k.session_id::text from public.session_keep k where k.user_id = '00000000-0000-0000-0000-0000000000d1'),
  array['00000000-0000-0000-0000-00000000c006'], 'a password reset ends the Member''s other kept sessions and keeps the new one');
select public.session_keep_add('00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-0000000000e4');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f7', 'gone@example.test');
select public.session_keep_add('00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-0000000000f7');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000f7';
select ok(not exists (select 1 from public.session_keep k where k.session_id = '00000000-0000-0000-0000-00000000c004'),
  'a kept session goes with its user');

-- member_reset_target: only a Member's address names a page (Q169).
select is(public.member_reset_target(' Member2@Example.test '), jsonb_build_object('page_id', '00000000-0000-0000-0000-00000000000c', 'timezone', 'UTC'),
  'a Member''s address (any case, trimmed) names the page');
select is(public.member_reset_target('owner@example.test'), null, 'an owner address names nothing');
select is(public.member_reset_target('nobody@example.test'), null, 'an unknown address names nothing');
select is(public.member_reset_target('member1@example.test'), null, 'a removed Member names nothing');

-- The email log takes the sign-up and reset keys (data model §3.7).
select is(public.worker_email_claim('join:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000a', 'join', pg_temp.h('addr:x')) ->> 'status',
  'claimed', 'a verification mail is claimed');
select is(public.worker_email_claim('reset:' || gen_random_uuid(), '00000000-0000-0000-0000-00000000000a', 'reset', pg_temp.h('addr:x')) ->> 'status',
  'claimed', 'a reset mail is claimed');
select throws_ok($$ select public.worker_email_claim('join:x', '00000000-0000-0000-0000-00000000000a', 'join', pg_temp.h('addr:x')) $$, '22023', null,
  'a malformed key is refused');
-- Member mail budgets (review fix 3): 3 resets and 4 verification mails per address in 24 hours, and none once the
-- day's count reaches 80, so the owner's reminders and digest keep 10 of the 90.
select is(array(select public.worker_email_claim('reset:' || gen_random_uuid(), '00000000-0000-0000-0000-00000000000a', 'reset', pg_temp.h('addr:r')) ->> 'status'
  from generate_series(1, 4)), array['claimed', 'claimed', 'claimed', 'rate_limited'], 'the fourth reset to one address in 24 hours is refused');
select is(array(select public.worker_email_claim('join:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000a', 'join', pg_temp.h('addr:r')) ->> 'status'
  from generate_series(1, 5)), array['claimed', 'claimed', 'claimed', 'claimed', 'rate_limited'], 'the fifth verification mail to one address is refused');
select is(public.worker_email_claim('reset:' || gen_random_uuid(), '00000000-0000-0000-0000-00000000000a', 'reset', pg_temp.h('addr:r2')) ->> 'status',
  'claimed', 'another address has its own budget');
insert into public.email_log (page_id, dedupe_key, template, recipient_hash, status)
  select '00000000-0000-0000-0000-00000000000a', 'test:' || gen_random_uuid(), 'test', pg_temp.h('addr:fill'), 'sent'
  from generate_series(1, 80 - public.email_sent_today());
select is(public.worker_email_claim('join:' || gen_random_uuid() || ':0', '00000000-0000-0000-0000-00000000000a', 'join', pg_temp.h('addr:r3')) ->> 'status',
  'cap_reached', 'at 80 mails today Member mail stops');
select is(public.worker_email_claim('reminder:' || gen_random_uuid() || ':2027-02-28', '00000000-0000-0000-0000-00000000000a', 'reminder', pg_temp.h('addr:owner')) ->> 'status',
  'claimed', 'while the owner''s reminders still go');
delete from public.email_log where recipient_hash in (pg_temp.h('addr:fill'), pg_temp.h('addr:owner'));

-- Page deletion records a confirming registration's Auth id before the cascade (data model §3.8).
select pg_temp.register('page-d', 'new10@example.test', 'v6', 'ip-v');
update public.pages set theme = null where id = '00000000-0000-0000-0000-00000000000d';
select is(public.join_verify_open(pg_temp.h('v6')) -> 'theme', 'null'::jsonb, 'a page without a theme answers null (Q128)');
create temp table phase_a6 as select public.join_verify_start(pg_temp.h('v6'), true, false, 2) as r;
delete from public.pages where id = '00000000-0000-0000-0000-00000000000d';
select ok(exists (select 1 from public.auth_deletion_outbox o, phase_a6 where o.user_id = (r ->> 'auth_user_id')::uuid
  and o.state = 'pending' and o.page_id = '00000000-0000-0000-0000-00000000000d'), 'the in-flight Auth id is enqueued');

-- worker_member_sweep: finishes or cleans up stuck confirmations, purges lapsed rows, old codes and kept sessions.
delete from public.pending_registrations;
delete from public.auth_deletion_outbox where source = 'registration';
update public.invite_codes set state = 'open', reserved_until = null, reserved_for_hash = null where state = 'reserved';
select pg_temp.register('open2', 'w1@example.test', 'w1', 'ip-w');
select pg_temp.register('open3', 'w2@example.test', 'w2', 'ip-w');
select pg_temp.register('open6', 'w3@example.test', 'w3', 'ip-w');
create temp table phase_w as select public.join_verify_start(pg_temp.h('w2'), true, false, 2) as r2,
  public.join_verify_start(pg_temp.h('w3'), true, false, 2) as r3;
insert into auth.users (id, email) select (r3 ->> 'auth_user_id')::uuid, 'w3@example.test' from phase_w;
update public.pending_registrations set expires_at = now() - interval '1 minute' where link_secret_hash in (pg_temp.h('w1'), pg_temp.h('w2'));
update public.invite_codes set reserved_until = now() - interval '1 minute' where code_hash in (pg_temp.h('open2'), pg_temp.h('open3'));
update public.pending_registrations set claimed_until = null where link_secret_hash in (pg_temp.h('w2'), pg_temp.h('w3'));
update public.invite_codes set changed_at = now() - interval '91 days' where code_hash in (pg_temp.h('revoked1'), pg_temp.h('redeemed1'));
update public.invite_codes set expires_at = now() - interval '91 days' where code_hash = pg_temp.h('expired1');
update public.invite_codes set state = 'revoked' where code_hash = pg_temp.h('open7');
-- A separate statement: the state change itself stamps changed_at.
update public.invite_codes set changed_at = now() - interval '89 days' where code_hash = pg_temp.h('open7');
select is(public.worker_member_sweep(), '{"finished": 1, "cleaned": 1, "expired": 1, "invites": 3, "sessions": 1}',
  'one finished, one cleaned up, one lapsed row, three old codes and one kept session');
select ok((select count(*) = 1 from public.guest_accounts g, phase_w where g.user_id = (r3 ->> 'auth_user_id')::uuid),
  'the live confirmation whose Auth user exists became a Member');
select ok(exists (select 1 from public.auth_deletion_outbox o, phase_w where o.user_id = (r2 ->> 'auth_user_id')::uuid and o.state = 'pending'),
  'the lapsed confirmation''s Auth id is enqueued');
select ok((pg_temp.code('open3')).state = 'open' and (pg_temp.reg('w1')).id is null and (pg_temp.reg('w2')).id is null,
  'its code is open again and both lapsed rows are gone');
select ok((pg_temp.code('revoked1')).id is null and (pg_temp.code('expired1')).id is null and (pg_temp.code('redeemed1')).id is null,
  'revoked, expired and redeemed codes whose Member is gone go 90 days after they changed (data model §7)');
select ok((pg_temp.code('open7')).id is not null and (pg_temp.code('open4')).id is not null,
  'a code revoked 89 days ago and a redeemed code with a live Member stay');
-- A redeemed code ages from its Member's removal, not from the redemption.
update public.invite_codes set changed_at = now() - interval '200 days' where code_hash = pg_temp.h('open4');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.owner_remove_members(array[(pg_temp.code('open4')).redeemed_user_id]);
select is((pg_temp.code('open4')).changed_at, now(), 'removing the Member moves its code''s changed_at');
select is((public.worker_member_sweep() ->> 'invites')::int, 0, 'so the sweep keeps that code for 90 more days');

select * from finish();
rollback;
