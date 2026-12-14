-- Zodiac birth data, owner side and the guest snapshot (T3.9a, T3.9b, T6.1; data model §3.10; PRD E40, E33, Q46, Q183). The route seals the
-- birth record in server code; the working copy stores only the ciphertext, its key id, which fields it has and the
-- owner's choices, never a value derived from the date (T6.1). Owner only, after Finish; a stale version answers null
-- (conflict); a request id makes a retry answer the snapshot without applying twice; keep, clear and set modes. Publish
-- takes each record's chart from the route, checks it, copies both snapshots at once and stops on a birthday guests could
-- narrow to under 14 dates unless consented or the animal is hidden; guests read only the snapshots. Placeholder data only.
begin;
select plan(101);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'owner@example.test'),
  ('00000000-0000-0000-0000-0000000000f2', 'coeditor@example.test'),
  ('00000000-0000-0000-0000-0000000000f4', 'new-owner@example.test'),
  ('00000000-0000-0000-0000-0000000000f5', 'stranger@example.test');
insert into public.pages (id, theme, default_lang, label_a, label_b, visibility, timezone, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a_dreamy', 'en', 'Partner A', 'Partner B', 'token_only', 'Asia/Ho_Chi_Minh', now(), now()),
  ('00000000-0000-0000-0000-00000000000e', null, 'en', 'Partner C', 'Partner D', 'private', 'UTC', null, null);
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000f1', 'owner'),
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000f2', 'co_editor'),
  ('00000000-0000-0000-0000-00000000000e', '00000000-0000-0000-0000-0000000000f4', 'owner');

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
-- A sealed record as the route sends it: 60 placeholder bytes as hex, a key id and which fields it holds.
create function pg_temp.birth(extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('enc', '\x' || repeat('ab', 60), 'key_id', 'k1', 'has_time', false, 'has_place', false) || extra
$$;
-- A chart as the route derives it at Publish from the opened record.
create function pg_temp.chart(extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('calc_version', 1, 'western_sign', 3, 'moon_sign', null, 'rising_sign', null, 'vn_year', 6, 'vn_month', 42,
    'vn_day', 17, 'vn_hour', null, 'narrowing', 30, 'birth_sky', jsonb_build_object('approximate', true)) || extra
$$;
create temp table charts (slot int primary key, c jsonb not null);
create function pg_temp.row(slot int) returns public.partner_profiles language sql as $$
  select * from public.partner_profiles where page_id = '00000000-0000-0000-0000-00000000000a' and partner_profiles.slot = row.slot
$$;
create function pg_temp.save(base int, label text, mode text, birth jsonb, req uuid default gen_random_uuid(), slot int default 1,
    page uuid default '00000000-0000-0000-0000-00000000000a', details boolean default false, hide boolean default false)
    returns jsonb language sql as $$
  select public.owner_save_partner(page, slot, base, label, mode, birth, details, hide, req)
$$;
-- The draft's versions as Publish expects them.
create function pg_temp.vers() returns jsonb language sql as $$
  select jsonb_build_object('1', (pg_temp.row(1)).version, '2', (pg_temp.row(2)).version)
$$;
create function pg_temp.publish(consent int[] default '{}', req uuid default gen_random_uuid()) returns jsonb language sql as $$
  select public.owner_zodiac_publish(pg_temp.vers(), consent, req, coalesce((select jsonb_object_agg(slot::text, c) from charts), '{}'))
$$;
create function pg_temp.guests() returns jsonb language sql as $$
  select public.page_summary('00000000-0000-0000-0000-00000000000a') -> 'zodiac'
$$;

-- The table: RLS on, no direct access for anyone but the definer functions.
select ok((select relrowsecurity from pg_class where oid = 'public.partner_profiles'::regclass), 'RLS is on');
select ok(not has_table_privilege('anon', 'public.partner_profiles', 'select')
  and not has_table_privilege('authenticated', 'public.partner_profiles', 'select')
  and not has_table_privilege('vegenus_server', 'public.partner_profiles', 'select'), 'no role reads the table directly');
select is((select zodiac_default_system from public.pages where id = '00000000-0000-0000-0000-00000000000a'), 'western',
  'a page opens on the Western system by default');
-- T6.1 (Q183): what a backup or a database reader sees is ciphertext and the owner's choices; every value derived from
-- the date exists in plain text only inside a published snapshot.
select is(array(select attname::text from pg_attribute where attrelid = 'public.partner_profiles'::regclass and attnum > 0
    and not attisdropped order by attnum),
  array['page_id', 'slot', 'label', 'birth_data_enc', 'birth_data_key_id', 'has_time', 'has_place', 'show_details', 'hide_animal',
    'published', 'published_at', 'version', 'updated_at', 'updated_by'],
  'the working copy holds the sealed record and the owner''s choices, no derived value');

-- Who may call.
select ok(not has_function_privilege('anon', 'public.owner_zodiac()', 'execute')
  and has_function_privilege('authenticated', 'public.owner_zodiac()', 'execute'), 'anon cannot read Zodiac data');
select ok(has_function_privilege('authenticated', 'public.owner_save_partner(uuid, int, int, text, text, jsonb, boolean, boolean, uuid)', 'execute')
  and not has_function_privilege('vegenus_server', 'public.owner_save_partner(uuid, int, int, text, text, jsonb, boolean, boolean, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.owner_save_partner(uuid, int, int, text, text, jsonb, boolean, boolean, uuid)', 'execute'),
  'only authenticated can call owner_save_partner');
select ok(has_function_privilege('authenticated', 'public.owner_zodiac_publish(jsonb, int[], uuid, jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.owner_zodiac_unpublish(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.owner_zodiac_system(text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.owner_zodiac_publish(jsonb, int[], uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.owner_zodiac_unpublish(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.owner_zodiac_system(text, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.zodiac_snapshot(public.partner_profiles, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.zodiac_chart_ok(jsonb, boolean)', 'execute'),
  'only authenticated can publish, unpublish and set the system; nobody calls the snapshot or chart helpers');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f5');
select throws_ok($$ select public.owner_zodiac() $$, '42501', null, 'a stranger cannot read (E33)');
select throws_ok($$ select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth()) $$, '42501', null, 'a stranger cannot save (E33)');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select throws_ok($$ select public.owner_zodiac() $$, '42501', null, 'a co-editor cannot read the birth data (owner only)');
select throws_ok($$ select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth()) $$, '42501', null, 'a co-editor cannot save');
select throws_ok($$ select pg_temp.publish() $$, '42501', null, 'a co-editor cannot publish');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f4');
select throws_ok($$ select public.owner_zodiac() $$, '55000', null, 'not before Finish');
select throws_ok($$ select pg_temp.save(null, 'Partner C', 'set', pg_temp.birth(), page => '00000000-0000-0000-0000-00000000000e') $$,
  '55000', null, 'no save before Finish');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok($$ select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth(), page => '00000000-0000-0000-0000-00000000000e') $$,
  '42501', null, 'a record sealed for another page is refused (the route sealed it with the wrong page id)');

select throws_ok($$ select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth(), page => null) $$,
  '42501', null, 'a record without the page it was sealed for is refused');

-- An empty start: both slots, labelled with the page's names, nothing stored.
select is(public.owner_zodiac() -> 'partners', jsonb_build_array(
    jsonb_build_object('slot', 1, 'label', 'Partner A', 'version', null, 'enc', null),
    jsonb_build_object('slot', 2, 'label', 'Partner B', 'version', null, 'enc', null)),
  'a fresh page lists both slots with the page names and no data');
select is(public.owner_zodiac() ->> 'page_id', '00000000-0000-0000-0000-00000000000a', 'the snapshot names the page the route seals for');
select is(pg_temp.publish(), '{"error": "nothing_to_publish"}'::jsonb, 'nothing saved: nothing to publish');

-- Set. Values the route sent before T6.1 (signs, pillars, notes, the count, the sky) are not stored.
create temp table s1 as select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth(pg_temp.chart('{"notes": ["cusp"]}')),
  '00000000-0000-0000-0000-0000000000c1') snap;
insert into charts values (1, pg_temp.chart());
select is((select snap from s1), public.owner_zodiac(), 'a save answers the owner_zodiac() snapshot');
select is(((pg_temp.row(1)).birth_data_enc, (pg_temp.row(1)).birth_data_key_id, (pg_temp.row(1)).version, (pg_temp.row(1)).updated_by),
  (decode(repeat('ab', 60), 'hex'), 'k1'::text, 1, '00000000-0000-0000-0000-0000000000f1'::uuid),
  'the ciphertext and key id are stored');
select is(public.owner_zodiac() -> 'partners' -> 0, jsonb_build_object('slot', 1, 'label', 'Partner A', 'version', 1,
    'enc', '\x' || repeat('ab', 60), 'key_id', 'k1', 'has_time', false, 'has_place', false, 'show_details', false, 'hide_animal', false,
    'published_at', null, 'published', null),
  'the owner reads the ciphertext back for the route to open, and no derived value');
select is(pg_temp.save(null, 'Partner A', 'set', pg_temp.birth(), '00000000-0000-0000-0000-0000000000c1'), public.owner_zodiac(),
  'a retry of a committed save answers the snapshot');
select is((pg_temp.row(1)).version, 1, 'and applies nothing twice');
select is(pg_temp.save(null, 'Partner A', 'set', pg_temp.birth()), null, 'a save expecting no row when one exists is a conflict');
select is(pg_temp.save(7, 'Partner A', 'set', pg_temp.birth()), null, 'a stale version is a conflict');

-- Time and place.
select isnt(pg_temp.save(1, 'Partner A', 'set', pg_temp.birth('{"has_time": true, "has_place": true}')), null,
  'a record with a time and place saves');
update charts set c = pg_temp.chart('{"rising_sign": 5, "vn_hour": 4}') where slot = 1;
select is(((pg_temp.row(1)).has_time, (pg_temp.row(1)).has_place, (pg_temp.row(1)).version), (true, true, 2), 'stored with its flags, version 2');

-- Keep: the label changes, the birth data does not.
select isnt(pg_temp.save(2, 'Partner Z', 'keep', null), null, 'keep saves the label alone');
select is(((pg_temp.row(1)).label, (pg_temp.row(1)).birth_data_key_id, (pg_temp.row(1)).has_time), ('Partner Z'::text, 'k1'::text, true),
  'the label changed, the record did not');

select isnt(pg_temp.save(3, 'Partner Z', 'keep', null, page => null), null, 'keep needs no page id (no record is stored)');

-- Refusals: malformed calls (22023) and values the table refuses (23514).
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'move', null) $$, '22023', null, 'an unknown mode');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth(), slot => 3) $$, '22023', null, 'slot 3');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', null) $$, '22023', null, 'set without a record');
select throws_ok($$ select pg_temp.save(3, E'Partner\u202eZ', 'keep', null) $$, '22023', null, 'a bidirectional control in the label');
select throws_ok($$ select pg_temp.save(4, '', 'keep', null) $$, '23514', null, 'an empty label');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"enc": "\\xabab"}')) $$, '23514', null, 'a ciphertext too short to hold a record');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"key_id": "k 1"}')) $$, '23514', null, 'a malformed key id');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"key_id": null}')) $$, '23514', null, 'a record without its key id');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"has_time": true}')) $$, '23514', null, 'a time without a place');

-- The page setting: which system guests see first.
select is(public.owner_zodiac_system('western', '00000000-0000-0000-0000-0000000000c5') ->> 'default_system', 'western', 'the owner picks the first system');
select is(public.owner_zodiac_system('vietnamese', '00000000-0000-0000-0000-0000000000c5') ->> 'default_system', 'western',
  'a replayed system request id changes nothing');
select is(public.owner_zodiac_system('vietnamese', gen_random_uuid()) ->> 'default_system', 'vietnamese', 'and a new one does');
select throws_ok($$ select public.owner_zodiac_system('chinese', gen_random_uuid()) $$, '22023', null, 'only western or vietnamese');

-- Publish (T3.9b). Partner A (version 4, 30 dates) and Partner B, born near Tết (9 dates).
select isnt(pg_temp.save(null, 'Partner B', 'set', pg_temp.birth(), slot => 2), null, 'Partner B saves');
insert into charts values (2, pg_temp.chart('{"narrowing": 9, "western_sign": 10}'));
select is(public.owner_zodiac_publish('{"1": 3, "2": 1}', '{}', gen_random_uuid(), '{}'), null, 'a stale version is a conflict');
select is(public.owner_zodiac_publish('{"1": 4}', '{}', gen_random_uuid(), '{}'), null, 'a missing slot is a conflict');
select throws_ok($$ select public.owner_zodiac_publish(pg_temp.vers(), '{3}', gen_random_uuid(), '{}') $$, '22023', null, 'consent names slot 1 or 2');

-- T6.1: the chart comes from the route at Publish; one that is missing or malformed stops the whole Publish.
select throws_ok($$ select public.owner_zodiac_publish(pg_temp.vers(), '{2}', gen_random_uuid(), jsonb_build_object('2', pg_temp.chart())) $$,
  '22023', null, 'a stored record without its chart');
select throws_ok($$ select public.owner_zodiac_publish(pg_temp.vers(), '{2}', gen_random_uuid(), null) $$, '22023', null, 'no charts at all');
create function pg_temp.bad(chart jsonb) returns jsonb language sql as $$
  select public.owner_zodiac_publish(pg_temp.vers(), '{2}', gen_random_uuid(), jsonb_build_object('1', pg_temp.chart('{"rising_sign": 5, "vn_hour": 4}') || chart,
    '2', pg_temp.chart('{"narrowing": 9, "western_sign": 10}')))
$$;
select throws_ok($$ select pg_temp.bad('{"western_sign": 12}') $$, '22023', null, 'a sign out of range');
select throws_ok($$ select pg_temp.bad('{"western_sign": 2.5}') $$, '22023', null, 'a sign that is not a whole number');
select throws_ok($$ select pg_temp.bad('{"vn_year": null}') $$, '22023', null, 'a chart without its year pillar');
select throws_ok($$ select pg_temp.bad('{"moon_sign": 12}') $$, '22023', null, 'a Moon sign out of range');
select throws_ok($$ select pg_temp.bad('{"vn_month": 60}') $$, '22023', null, 'a month pillar out of range');
select throws_ok($$ select pg_temp.bad('{"narrowing": 367}') $$, '22023', null, 'a count above a year''s dates');
select throws_ok($$ select pg_temp.bad('{"vn_day": 60}') $$, '22023', null, 'a pillar out of range');
select throws_ok($$ select pg_temp.bad('{"vn_hour": null}') $$, '22023', null, 'a record with a time needs its hour pillar');
select throws_ok($$ select public.owner_zodiac_publish(pg_temp.vers(), '{2}', gen_random_uuid(), jsonb_build_object('1', pg_temp.chart('{"rising_sign": 5, "vn_hour": 4}'),
    '2', pg_temp.chart('{"narrowing": 9, "rising_sign": 2}'))) $$, '22023', null, 'a rising sign without a time');
select throws_ok($$ select public.owner_zodiac_publish(pg_temp.vers(), '{2}', gen_random_uuid(), jsonb_build_object('1', pg_temp.chart('{"rising_sign": 5, "vn_hour": 4}'),
    '2', pg_temp.chart('{"narrowing": 9, "vn_hour": 3}'))) $$, '22023', null, 'an hour pillar without a time');
select throws_ok($$ select pg_temp.bad('{"narrowing": 0}') $$, '22023', null, 'a count out of range');
select throws_ok($$ select pg_temp.bad('{"calc_version": 0}') $$, '22023', null, 'a calculation version below 1');
select throws_ok($$ select pg_temp.bad('{"birth_sky": null}') $$, '22023', null, 'a chart without its sky');
select is(((pg_temp.row(1)).published, (pg_temp.row(2)).published), (null::jsonb, null::jsonb), 'refused charts publish nothing');

select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 2, "days": 9}]}'::jsonb,
  'under 14 dates, animal shown, no consent: Publish stops and names the partner and the count');
select is(((pg_temp.row(1)).published, (pg_temp.row(2)).published), (null::jsonb, null::jsonb), 'and publishes neither partner');
create temp table p1 as select pg_temp.publish('{2}', '00000000-0000-0000-0000-0000000000c3') snap;
select is((select snap from p1), public.owner_zodiac(), 'with consent, Publish answers the owner_zodiac() snapshot');
select is((pg_temp.row(1)).published, jsonb_build_object('slot', 1, 'label', 'Partner Z', 'calc_version', 1, 'western_sign', 3,
    'vn_year', 6, 'details', null), 'the basic snapshot: label, sun sign and year pillar; no detail, no note, no count, no record');
select is((pg_temp.row(2)).published -> 'consent', 'true'::jsonb, 'the consent is recorded with that partner''s snapshot');
select ok((pg_temp.row(1)).published_at is not null and (pg_temp.row(1)).published_at = (pg_temp.row(2)).published_at,
  'both partners are published in one transaction');
select is(jsonb_path_query_array(public.owner_zodiac(), '$.partners[*].published'),
  jsonb_build_array((pg_temp.row(1)).published, (pg_temp.row(2)).published - 'consent'),
  'the owner reads what guests see (without the consent flag), so the route can show changes not published');
select isnt(public.owner_zodiac_unpublish('00000000-0000-0000-0000-0000000000c4'), null, 'unpublished between two calls');
select is(pg_temp.publish('{2}', '00000000-0000-0000-0000-0000000000c3'), public.owner_zodiac(), 'a retry answers the snapshot');
select is((pg_temp.row(1)).published, null, 'and publishes nothing again');
select ok(pg_temp.publish('{2}') ? 'partners', 'a new request id publishes');
select isnt(public.owner_zodiac_unpublish('00000000-0000-0000-0000-0000000000c4'), null, 'a replayed unpublish answers');
select isnt((pg_temp.row(1)).published, null, 'and withdraws nothing');

-- Guests: only the snapshots, only while the section is live.
select ok(not public.page_summary('00000000-0000-0000-0000-00000000000a') ? 'zodiac', 'Zodiac off: guests get no zodiac key');
update public.page_sections set enabled = true where page_id = '00000000-0000-0000-0000-00000000000a' and section = 'zodiac';
select is(pg_temp.guests(), jsonb_build_object('default_system', 'vietnamese', 'partners', jsonb_build_array(
    (pg_temp.row(1)).published, (pg_temp.row(2)).published - 'consent')), 'Zodiac on: the default system and both snapshots, without the consent flag');
select ok(pg_temp.guests()::text !~ 'enc|key_id|notes|narrowing|has_time', 'no record, note or count reaches guests');

-- Draft changes wait for Publish; the details and hide-the-animal choices shape the snapshot.
select isnt(pg_temp.save(4, 'Partner Z', 'keep', null, details => true, hide => true), null, 'show details and hide the animal');
select is(pg_temp.guests() -> 'partners' -> 0 -> 'details', 'null'::jsonb, 'guests still see the last published snapshot');
select is(public.zodiac_snapshot(pg_temp.row(1), (select c from charts where slot = 1)), jsonb_build_object('slot', 1, 'label', 'Partner Z',
    'calc_version', 1, 'western_sign', 3, 'vn_year', null, 'details', jsonb_build_object('moon_sign', null, 'rising_sign', 5, 'vn_month', null,
    'vn_day', null, 'vn_hour', null, 'birth_sky', jsonb_build_object('approximate', true))),
  'hidden animal: Western values and the sky only, details included');
select isnt(pg_temp.save(1, 'Partner B', 'keep', null, slot => 2, hide => true), null, 'Partner B hides the animal');
select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb,
  'a published sky pins the date: details need consent even with the animal hidden');
select ok(pg_temp.publish('{1}') ? 'partners', 'with consent it publishes; Partner B, animal hidden and no details, needs none');
select is((pg_temp.row(2)).published ? 'consent', false, 'and none is recorded for Partner B');
select isnt(pg_temp.save((pg_temp.row(1)).version, 'Partner Z', 'keep', null, details => true), null, 'Partner Z shows details and the animal');
select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb,
  'details with the animal shown pin the date (year, sun sign and day pillar): Publish stops even at 30 dates');
select is((pg_temp.publish('{1}') -> 'partners' -> 0 -> 'published' -> 'details' ->> 'vn_day'), '17', 'with consent it publishes');
select is((pg_temp.row(1)).published -> 'consent', 'true'::jsonb, 'and records the consent');

-- Unpublish clears both snapshots; the drafts stay.
select is(public.owner_zodiac_unpublish(gen_random_uuid()) -> 'published_at', 'null'::jsonb, 'unpublish');
select is((pg_temp.guests() -> 'partners'), '[]'::jsonb, 'guests see the empty state (E57)');
select is((pg_temp.row(1)).birth_data_key_id, 'k1', 'the drafts stay');
select ok(pg_temp.publish('{1}') ? 'partners', 'publish again');

-- Clear (withdrawal): the ciphertext and its flags go in one statement, and so does that partner's snapshot.
select isnt(pg_temp.save((pg_temp.row(1)).version, 'Partner Z', 'clear', null), null, 'clear saves');
delete from charts where slot = 1;
select is(((pg_temp.row(1)).published, (pg_temp.row(1)).published_at), (null::jsonb, null::timestamptz), 'the cleared partner''s snapshot goes at once');
select is(jsonb_array_length(pg_temp.guests() -> 'partners'), 1, 'guests keep only the other partner');
select is(((pg_temp.row(1)).birth_data_enc, (pg_temp.row(1)).birth_data_key_id, (pg_temp.row(1)).has_time, (pg_temp.row(1)).has_place),
  (null::bytea, null::text, false, false), 'no ciphertext and no flag remains');
select ok(pg_temp.publish() ? 'partners', 'a cleared slot needs no chart');

-- Deleting the page deletes the rows (retention).
reset role;
select set_config('request.jwt.claims', null, true);
delete from public.pages where id = '00000000-0000-0000-0000-00000000000a';
select is((select count(*) from public.partner_profiles), 0::bigint, 'a deleted page leaves no Zodiac row');

select * from finish();
rollback;
