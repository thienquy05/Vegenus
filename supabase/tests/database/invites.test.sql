-- Invite codes and Members, owner side (T3.6a; token flow §10.3; data model §3.2, §3.6, §3.8; E33, E38, Q38, Q79).
-- The owner lists, creates and revokes codes and lists and removes Members; the cap counts Members plus open and
-- reserved codes that have not expired, under the page row lock. A code exists only as the app's keyed hash. Removing
-- a Member enqueues its exact Auth id before the row goes, and the daily worker marks a cleanup done only once the
-- Auth user is absent. now() is fixed inside this transaction. Placeholder data only.
begin;
select plan(88);
-- Committed cleanup rows from an E2E run (no foreign key, so they outlive its pages) would skew the whole-table checks.
delete from public.auth_deletion_outbox;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@example.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'nopage@example.test'),
  ('00000000-0000-0000-0000-0000000000e3', 'early@example.test'),
  ('00000000-0000-0000-0000-0000000000e4', 'other@example.test'),
  ('00000000-0000-0000-0000-0000000000d1', 'member1@example.test'),
  ('00000000-0000-0000-0000-0000000000d2', 'member2@example.test'),
  ('00000000-0000-0000-0000-0000000000d3', 'member3@example.test'),
  ('00000000-0000-0000-0000-0000000000d4', 'member4@example.test');
insert into public.pages (id, theme, default_lang, visibility, timezone, label_a, label_b, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now()),
  ('00000000-0000-0000-0000-00000000000b', 'a_dreamy', 'en', 'private', 'UTC', null, null, null, null),
  ('00000000-0000-0000-0000-00000000000c', 'a_dreamy', 'en', 'token_only', 'UTC', '[PARTNER_A]', '[PARTNER_B]', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000e1', 'owner'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000e3', 'owner'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000e4', 'owner');
insert into public.guest_accounts (user_id, page_id, display_name, created_at) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', '[GUEST_1]', now() - interval '3 days'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000000a', null, now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-00000000000a', '[GUEST_3]', now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-00000000000c', '[GUEST_4]', now());

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
-- A 64-hex value standing in for the app's HMAC of a code.
create function pg_temp.h(label text) returns text language sql as $$ select encode(sha256(convert_to(label, 'UTF8')), 'hex') $$;
create function pg_temp.states() returns jsonb language sql as $$
  select jsonb_object_agg(c ->> 'label', c ->> 'state') from jsonb_array_elements(public.owner_invites_get() -> 'codes') c
  where c ->> 'label' is not null
$$;

-- Access: the owner functions for authenticated, the worker functions for vegenus_server, the helpers for nobody,
-- and no table for anyone.
select ok((select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('vegenus_server', f, 'execute'))
  from unnest(array['public.owner_invites_get()', 'public.owner_create_invite_code(text, int, text)',
    'public.owner_revoke_invite_code(uuid)', 'public.owner_members_get()', 'public.owner_remove_members(uuid[])']) f),
  'only authenticated calls the owner invite and member functions');
select ok((select bool_and(has_function_privilege('vegenus_server', f, 'execute') and not has_function_privilege('anon', f, 'execute')
    and not has_function_privilege('authenticated', f, 'execute'))
  from unnest(array['public.worker_auth_deletions_due(int)', 'public.worker_auth_deletion_done(uuid, text)']) f),
  'only vegenus_server calls the Auth cleanup worker functions');
select ok((select bool_and(not has_function_privilege(r, f, 'execute'))
  from unnest(array['public.members_cap()', 'public.invite_shown_state(public.invite_code_state, timestamptz, timestamptz)',
    'public.members_used(uuid)', 'public.invites_summary(uuid)', 'public.members_summary(uuid)']) f,
    unnest(array['anon', 'authenticated', 'vegenus_server']) r),
  'the helpers are granted to nobody');
select ok((select bool_and(not has_table_privilege(r, t, 'select, insert, update, delete, truncate, references, trigger'))
  from unnest(array['public.guest_accounts', 'public.invite_codes', 'public.auth_deletion_outbox']) t,
    unnest(array['anon', 'authenticated', 'vegenus_server']) r),
  'anon, authenticated and vegenus_server hold no privilege on the three tables');
select columns_are('public', 'invite_codes',
  array['id', 'page_id', 'code_hash', 'state', 'label', 'expires_at', 'reserved_until', 'reserved_for_hash', 'redeemed_user_id',
    'created_at', 'redeemed_at', 'changed_at'], 'invite_codes keeps a hash, never the code');
select columns_are('public', 'auth_deletion_outbox',
  array['id', 'user_id', 'page_id', 'source', 'state', 'attempts', 'last_error', 'requested_at', 'attempted_at', 'done_at'],
  'the outbox holds an Auth id and its progress, no address or token');

-- No page, or before Finish.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e2');
select throws_ok($$ select public.owner_invites_get() $$, '42501', null, 'without a page: no code list');
select throws_ok($$ select public.owner_create_invite_code(null, null, pg_temp.h('x')) $$, '42501', null, 'without a page: no code');
select throws_ok($$ select public.owner_revoke_invite_code(gen_random_uuid()) $$, '42501', null, 'without a page: no revoke');
select throws_ok($$ select public.owner_members_get() $$, '42501', null, 'without a page: no Member list');
select throws_ok($$ select public.owner_remove_members(array[gen_random_uuid()]) $$, '42501', null, 'without a page: no removal');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
select throws_ok($$ select public.owner_invites_get() $$, '55000', null, 'before Finish: no code list');
select throws_ok($$ select public.owner_create_invite_code(null, null, pg_temp.h('x')) $$, '55000', null, 'before Finish: no code');
select throws_ok($$ select public.owner_revoke_invite_code(gen_random_uuid()) $$, '55000', null, 'before Finish: no revoke');
select throws_ok($$ select public.owner_members_get() $$, '55000', null, 'before Finish: no Member list');
select throws_ok($$ select public.owner_remove_members(array[gen_random_uuid()]) $$, '55000', null, 'before Finish: no removal');

-- Reads.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_members_get(), jsonb_build_object('cap', 50, 'used', 3, 'deletions_failing', 0, 'accounts', jsonb_build_array(
    jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000d3', 'display_name', '[GUEST_3]', 'created_at', public.iso_utc(now() - interval '1 day')),
    jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000d2', 'display_name', null, 'created_at', public.iso_utc(now() - interval '2 days')),
    jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000d1', 'display_name', '[GUEST_1]', 'created_at', public.iso_utc(now() - interval '3 days'))),
    'subscriber_cap', 50, 'subscribers', '[]'::jsonb),
  'the Member list: the cap, the places used and this page''s Members, newest first; T3.7: no subscribers yet');
select is(public.owner_invites_get(), '{"cap": 50, "used": 3, "codes": []}'::jsonb, 'no codes yet; the Members use 3 places');

-- Create.
select is((public.owner_create_invite_code('[CARD]', 7, pg_temp.h('first')) -> 'invites' -> 'codes' -> 0) - 'id',
  jsonb_build_object('label', '[CARD]', 'state', 'open', 'created_at', public.iso_utc(now()),
    'expires_at', public.iso_utc(now() + interval '7 days'), 'reserved_until', null, 'redeemed_at', null, 'member_user_id', null),
  'a new code is open, labelled, and expires 7 days on');
select is((select encode(code_hash, 'hex') from public.invite_codes where label = '[CARD]'), pg_temp.h('first'),
  'only the hash the app sent is stored');
select is((public.owner_create_invite_code(null, null, pg_temp.h('second')) -> 'invites' -> 'used')::int, 5,
  'a code without a label or an expiry uses a place');
select is((select expires_at from public.invite_codes where code_hash = decode(pg_temp.h('second'), 'hex')), null, 'and never expires');
select lives_ok($$ select public.owner_create_invite_code(null, 30, pg_temp.h('third')) $$, 'a code for 30 days');
select is((select expires_at from public.invite_codes where code_hash = decode(pg_temp.h('third'), 'hex')), now() + interval '30 days',
  '30 days is the other expiry');
select throws_ok($$ select public.owner_create_invite_code(null, 3, pg_temp.h('x')) $$, '22023', null, 'only 7 or 30 days');
select throws_ok($$ select public.owner_create_invite_code(null, null, 'zz') $$, '22023', null, 'a hash that is not 32 bytes of hex is refused');
select throws_ok($$ select public.owner_create_invite_code(repeat('a', 41), null, pg_temp.h('x')) $$, '22023', null, 'a label over 40 characters');
select throws_ok($$ select public.owner_create_invite_code(' padded', null, pg_temp.h('x')) $$, '22023', null, 'a label with an outer space');
select throws_ok($$ select public.owner_create_invite_code('', null, pg_temp.h('x')) $$, '22023', null, 'an empty label (null means none)');
select throws_ok($$ select public.owner_create_invite_code(E'two\nlines', null, pg_temp.h('x')) $$, '22023', null, 'a control character');
select throws_ok($$ select public.owner_create_invite_code(null, null, pg_temp.h('first')) $$, '23505', null, 'a hash already stored');

-- States, evaluated at read time (no job): a lapsed reservation reads open, or expired past the invite's deadline.
reset role;
delete from public.invite_codes;
insert into public.invite_codes (page_id, code_hash, state, label, expires_at, reserved_until, reserved_for_hash, redeemed_user_id, redeemed_at, created_at) values
  ('00000000-0000-0000-0000-00000000000a', sha256('s1'), 'open', 'open', now() + interval '1 day', null, null, null, null, now() - interval '9 minutes'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s2'), 'open', 'open-late', now(), null, null, null, null, now() - interval '8 minutes'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s3'), 'reserved', 'live', now() + interval '1 day', now() + interval '20 minutes', sha256('r'), null, null, now() - interval '7 minutes'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s4'), 'reserved', 'lapsed', now() + interval '1 day', now() - interval '1 minute', sha256('r'), null, null, now() - interval '6 minutes'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s5'), 'reserved', 'lapsed-late', now() - interval '1 minute', now() - interval '2 minutes', sha256('r'), null, null, now() - interval '5 minutes'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s6'), 'redeemed', 'redeemed', null, now() - interval '1 hour', sha256('r'), '00000000-0000-0000-0000-0000000000d1', now() - interval '1 hour', now() - interval '4 minutes'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s9'), 'redeemed', 'redeemed-foreign', null, now() - interval '1 hour', sha256('r'), '00000000-0000-0000-0000-0000000000d4', now() - interval '1 hour', now() - interval '210 seconds'),
  ('00000000-0000-0000-0000-00000000000a', sha256('s7'), 'revoked', 'revoked', null, null, null, null, null, now() - interval '3 minutes'),
  ('00000000-0000-0000-0000-00000000000c', sha256('s8'), 'open', 'foreign', null, null, null, null, null, now() - interval '2 minutes');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(pg_temp.states(), '{"open": "open", "open-late": "expired", "live": "reserved", "lapsed": "open", "lapsed-late": "expired",
  "redeemed": "redeemed", "redeemed-foreign": "redeemed", "revoked": "revoked"}'::jsonb, 'each state as the owner sees it; another page''s code is not listed');
select is((select array_agg(c ->> 'label') from jsonb_array_elements(public.owner_invites_get() -> 'codes') c),
  array['revoked', 'redeemed-foreign', 'redeemed', 'lapsed-late', 'lapsed', 'live', 'open-late', 'open'], 'newest first');
select is((public.owner_invites_get() ->> 'used')::int, 6, 'used: 3 Members plus the open, live and lapsed-but-valid codes');
create function pg_temp.shown(l text) returns jsonb language sql as $$
  select c from jsonb_array_elements(public.owner_invites_get() -> 'codes') c where c ->> 'label' = l
$$;
select is(pg_temp.shown('redeemed') ->> 'redeemed_at', public.iso_utc(now() - interval '1 hour'), 'a redeemed code shows when');
select is(pg_temp.shown('redeemed') ->> 'member_user_id', '00000000-0000-0000-0000-0000000000d1', 'and the Member it made, while they are one');
select is(pg_temp.shown('redeemed-foreign') -> 'member_user_id', 'null'::jsonb, 'never another page''s Member');
select is((select count(*) from jsonb_array_elements(public.owner_invites_get() -> 'codes') c
  where c ->> 'label' <> 'redeemed' and c -> 'member_user_id' <> 'null'::jsonb), 0::bigint, 'no other code names a Member');

-- The cap: 49 used takes one more, 50 refuses and writes nothing; an expired code frees its place, a revoke does too.
reset role;
insert into public.invite_codes (page_id, code_hash) select '00000000-0000-0000-0000-00000000000a', sha256(('fill' || n)::bytea)
  from generate_series(1, 43) n;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is((public.owner_invites_get() ->> 'used')::int, 49, '49 places used');
select is((public.owner_create_invite_code(null, null, pg_temp.h('fiftieth')) -> 'invites' ->> 'used')::int, 50, 'the 50th place is taken');
select is(public.owner_create_invite_code(null, null, pg_temp.h('fifty-first')), '{"error": "cap_reached"}'::jsonb, 'at 50 the cap refuses');
reset role;
select is((select count(*) from public.invite_codes where code_hash = decode(pg_temp.h('fifty-first'), 'hex')), 0::bigint, 'and stores nothing');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');

-- Revoke: open or reserved become revoked; redeemed, revoked and expired codes stay as they are; another page's or an
-- unknown id is not found.
create function pg_temp.code(l text) returns uuid language sql as $$ select id from public.invite_codes where label = l $$;
select is(public.owner_revoke_invite_code(pg_temp.code('open')) -> 'codes' -> -1 ->> 'state', 'revoked', 'an open code is revoked, answering the list');
select is((public.owner_revoke_invite_code(pg_temp.code('live')) ->> 'used')::int, 48, 'a live reservation is revoked and frees its place');
select is(public.owner_create_invite_code(null, null, pg_temp.h('after-revoke')) -> 'invites' ->> 'used', '49', 'so a new code fits again');
select lives_ok($$ select public.owner_revoke_invite_code(pg_temp.code('lapsed')) $$, 'a lapsed reservation (shown open) can be revoked');
select lives_ok($$ select public.owner_revoke_invite_code(pg_temp.code('redeemed')) $$, 'revoking a redeemed code answers');
select lives_ok($$ select public.owner_revoke_invite_code(pg_temp.code('open-late')) $$, 'revoking an expired code answers');
select lives_ok($$ select public.owner_revoke_invite_code(pg_temp.code('revoked')) $$, 'revoking a revoked code answers');
select is(jsonb_build_object('open', pg_temp.states() -> 'open', 'live', pg_temp.states() -> 'live', 'lapsed', pg_temp.states() -> 'lapsed',
    'redeemed', pg_temp.states() -> 'redeemed', 'open-late', pg_temp.states() -> 'open-late', 'lapsed-late', pg_temp.states() -> 'lapsed-late'),
  '{"open": "revoked", "live": "revoked", "lapsed": "revoked", "redeemed": "redeemed", "open-late": "expired", "lapsed-late": "expired"}'::jsonb,
  'only open and reserved codes moved to revoked');
select throws_ok($$ select public.owner_revoke_invite_code(pg_temp.code('foreign')) $$, 'P0002', null, 'another page''s code is not found');
select throws_ok($$ select public.owner_revoke_invite_code(gen_random_uuid()) $$, 'P0002', null, 'an unknown id is not found');
reset role;
select is((select state::text from public.invite_codes where label = 'foreign'), 'open', 'and the other page''s code is untouched');

-- Removal: another owner removes nothing of this page.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e4');
select is(public.owner_remove_members(array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d2']::uuid[]) -> 'removed',
  '0'::jsonb, 'another page''s Members count as nothing');
reset role;
select is((select count(*) from public.guest_accounts where page_id = '00000000-0000-0000-0000-00000000000a'), 3::bigint, 'they are still there');

-- Removal by the owner: the exact Auth id is enqueued and the row goes; foreign, unknown and repeated ids are nothing.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_remove_members(array['00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000d4',
    '00000000-0000-0000-0000-0000000000ff', '00000000-0000-0000-0000-0000000000d1']::uuid[]),
  jsonb_build_object('removed', 1, 'members', jsonb_build_object('cap', 50, 'used', 47, 'deletions_failing', 0, 'accounts', jsonb_build_array(
    jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000d3', 'display_name', '[GUEST_3]', 'created_at', public.iso_utc(now() - interval '1 day')),
    jsonb_build_object('user_id', '00000000-0000-0000-0000-0000000000d2', 'display_name', null, 'created_at', public.iso_utc(now() - interval '2 days'))))),
  'one Member removed, answering the new list without them');
reset role;
select is((select array_agg(row(user_id, page_id, source, state::text, attempts)::text) from public.auth_deletion_outbox),
  array[row('00000000-0000-0000-0000-0000000000d1'::uuid, '00000000-0000-0000-0000-00000000000a'::uuid, 'member', 'pending', 0)::text],
  'its exact Auth id is enqueued, nothing for the foreign or unknown ids');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_members_get() -> 'deletions_failing', '0'::jsonb, 'a pending cleanup that has not failed is not shown as failing');
reset role;
select is((select count(*) from public.guest_accounts where user_id = '00000000-0000-0000-0000-0000000000d4'), 1::bigint, 'the foreign Member stays');
select is(pg_temp.shown('redeemed') -> 'member_user_id', 'null'::jsonb, 'the removed Member''s code names nobody, though Auth still has them');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_remove_members(array['00000000-0000-0000-0000-0000000000d1']::uuid[]) -> 'removed', '0'::jsonb, 'removing again is nothing');
select throws_ok($$ select public.owner_remove_members(array[]::uuid[]) $$, '22023', null, 'an empty list is refused');
select throws_ok($$ select public.owner_remove_members(array(select gen_random_uuid() from generate_series(1, 51))) $$, '22023', null, 'over 50 ids are refused');
select throws_ok($$ select public.owner_remove_members(array[null]::uuid[]) $$, '22023', null, 'a null id is refused');
reset role;
select is((select count(*) from public.auth_deletion_outbox), 1::bigint, 'still one cleanup row');

-- Direct deletion is denied: a Member row goes only after its Auth id is enqueued (a page delete or an Auth delete too).
select throws_ok($$ delete from public.guest_accounts where user_id = '00000000-0000-0000-0000-0000000000d2' $$, '42501', null, 'a direct delete is refused');
select throws_ok($$ delete from auth.users where id = '00000000-0000-0000-0000-0000000000d2' $$, '42501', null, 'an Auth delete of a Member is refused');
select throws_ok($$ delete from public.pages where id = '00000000-0000-0000-0000-00000000000a' $$, '42501', null, 'a page delete with Members is refused');

-- An owner account or a Member, never both, and no reuse of an id waiting for cleanup.
select throws_ok($$ insert into public.guest_accounts (user_id, page_id) values ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-00000000000a') $$,
  '23514', null, 'an owner account cannot become a Member');
select throws_ok($$ insert into public.memberships (page_id, user_id, role) values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000d2', 'co_editor') $$,
  '23514', null, 'a Member cannot get a membership');
select throws_ok($$ update public.guest_accounts set user_id = '00000000-0000-0000-0000-0000000000e1' where user_id = '00000000-0000-0000-0000-0000000000d3' $$,
  '23514', null, 'a Member row cannot be moved onto an owner account');
select throws_ok($$ insert into public.guest_accounts (user_id, page_id) values ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a') $$,
  '23514', null, 'an id waiting for cleanup cannot become a Member again');
select throws_ok($$ insert into public.memberships (page_id, user_id, role) values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000d1', 'co_editor') $$,
  '23514', null, 'nor get a membership');

-- The worker: the due rows, re-checked (never an owner or a Member); done only once Auth no longer has the user.
insert into public.auth_deletion_outbox (user_id, page_id, source) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000a', 'member');
select is((select array_agg(user_id) from public.worker_auth_deletions_due(10)), array['00000000-0000-0000-0000-0000000000d1'::uuid],
  'the removed Member is due; an owner account never is');
create temp table due as select * from public.worker_auth_deletions_due(10);
select is(public.worker_auth_deletion_done((select id from due), 'unexpected_failure'), false, 'while the user exists it is not done');
reset role;
select is((select row(state::text, attempts, last_error)::text from public.auth_deletion_outbox where id = (select id from due)),
  row('pending', 1, 'unexpected_failure')::text, 'an attempt and the error code are recorded');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_members_get() -> 'deletions_failing', '1'::jsonb, 'a cleanup that failed once is shown to the owner (data model §3.8)');
select is(public.worker_auth_deletion_done((select id from due), 'Some <text> from owner@example.test'), false, 'any other error text');
reset role;
select is((select last_error from public.auth_deletion_outbox where id = (select id from due)), 'unknown', 'is stored as unknown, never as given');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000d1';
select is(public.worker_auth_deletion_done((select id from due), null), true, 'once Auth no longer has the user it is done');
reset role;
select is((select row(state::text, attempts, last_error, done_at = now())::text from public.auth_deletion_outbox where id = (select id from due)),
  row('done', 3, null, true)::text, 'marked done with the time');
select is((select count(*) from public.worker_auth_deletions_due(10) where user_id = '00000000-0000-0000-0000-0000000000d1'), 0::bigint, 'and no longer due');
select is(public.worker_auth_deletion_done((select id from due), null), null::boolean,
  'a row another run already finished answers null: neither done nor failed by this run');
select is(public.worker_auth_deletion_done(gen_random_uuid(), null), null::boolean, 'so does an unknown row');
reset role;

-- deletions_failing: this page's pending cleanups that failed at least once; done rows and other pages' rows are not.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.owner_members_get() -> 'deletions_failing', '0'::jsonb, 'once done it is no longer failing (an untried row is not either)');
insert into public.auth_deletion_outbox (user_id, page_id, source, attempts, last_error)
  values (gen_random_uuid(), '00000000-0000-0000-0000-00000000000c', 'member', 2, 'unexpected_failure');
select is(public.owner_members_get() -> 'deletions_failing', '0'::jsonb, 'another page''s failing cleanup is not counted');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e4');
select is(public.owner_members_get() -> 'deletions_failing', '1'::jsonb, 'it is counted for its own page');
reset role;
insert into public.auth_deletion_outbox (user_id, page_id, source, attempts, last_error)
  values (gen_random_uuid(), '00000000-0000-0000-0000-00000000000c', 'registration', 2, 'unexpected_failure');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e4');
select is(public.owner_members_get() -> 'deletions_failing', '1'::jsonb, 'a stuck sign-up cleanup is not a removed account (T3.6b)');
reset role;

select * from finish();
rollback;
