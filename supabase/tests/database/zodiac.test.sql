-- Zodiac birth data, owner side (T3.9a; data model §3.10; PRD E40, E33, Q46). The route seals the birth record in
-- server code and stores only the ciphertext and the computed values; the database never sees a date. Owner only,
-- after Finish; a stale version answers null (conflict); a request id makes a retry answer the snapshot without
-- applying twice; keep, clear and set modes. Placeholder data only.
begin;
select plan(42);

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
-- A sealed record as the route sends it: 60 placeholder bytes as hex, a key id and the computed values.
create function pg_temp.birth(extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('enc', '\x' || repeat('ab', 60), 'key_id', 'k1', 'has_time', false, 'has_place', false,
    'calc_version', 1, 'western_sign', 3, 'moon_sign', null, 'rising_sign', null, 'vn_year', 6, 'vn_month', 42,
    'vn_day', 17, 'vn_hour', null, 'notes', '[]'::jsonb) || extra
$$;
create function pg_temp.row(slot int) returns public.partner_profiles language sql as $$
  select * from public.partner_profiles where page_id = '00000000-0000-0000-0000-00000000000a' and partner_profiles.slot = row.slot
$$;
create function pg_temp.save(base int, label text, mode text, birth jsonb, req uuid default gen_random_uuid(), slot int default 1,
    page uuid default '00000000-0000-0000-0000-00000000000a') returns jsonb language sql as $$
  select public.owner_save_partner(page, slot, base, label, mode, birth, req)
$$;

-- The table: RLS on, no direct access for anyone but the definer functions.
select ok((select relrowsecurity from pg_class where oid = 'public.partner_profiles'::regclass), 'RLS is on');
select ok(not has_table_privilege('anon', 'public.partner_profiles', 'select')
  and not has_table_privilege('authenticated', 'public.partner_profiles', 'select')
  and not has_table_privilege('vegenus_server', 'public.partner_profiles', 'select'), 'no role reads the table directly');
select is((select zodiac_default_system from public.pages where id = '00000000-0000-0000-0000-00000000000a'), 'western',
  'a page opens on the Western system by default');

-- Who may call.
select ok(not has_function_privilege('anon', 'public.owner_zodiac()', 'execute')
  and has_function_privilege('authenticated', 'public.owner_zodiac()', 'execute'), 'anon cannot read Zodiac data');
select ok(has_function_privilege('authenticated', 'public.owner_save_partner(uuid, int, int, text, text, jsonb, uuid)', 'execute')
  and not has_function_privilege('vegenus_server', 'public.owner_save_partner(uuid, int, int, text, text, jsonb, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.owner_save_partner(uuid, int, int, text, text, jsonb, uuid)', 'execute'),
  'only authenticated can call owner_save_partner');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f5');
select throws_ok($$ select public.owner_zodiac() $$, '42501', null, 'a stranger cannot read (E33)');
select throws_ok($$ select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth()) $$, '42501', null, 'a stranger cannot save (E33)');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select throws_ok($$ select public.owner_zodiac() $$, '42501', null, 'a co-editor cannot read the birth data (owner only)');
select throws_ok($$ select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth()) $$, '42501', null, 'a co-editor cannot save');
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

-- Set.
create temp table s1 as select pg_temp.save(null, 'Partner A', 'set', pg_temp.birth(), '00000000-0000-0000-0000-0000000000c1') snap;
select is((select snap from s1), public.owner_zodiac(), 'a save answers the owner_zodiac() snapshot');
select is(((pg_temp.row(1)).birth_data_enc, (pg_temp.row(1)).birth_data_key_id, (pg_temp.row(1)).western_sign, (pg_temp.row(1)).vn_year,
    (pg_temp.row(1)).version, (pg_temp.row(1)).updated_by),
  (decode(repeat('ab', 60), 'hex'), 'k1'::text, 3::smallint, 6::smallint, 1, '00000000-0000-0000-0000-0000000000f1'::uuid),
  'the ciphertext, key id and computed values are stored');
select is(public.owner_zodiac() -> 'partners' -> 0 ->> 'enc', '\x' || repeat('ab', 60), 'the owner reads the ciphertext back (the route opens it)');
select is(pg_temp.save(null, 'Partner A', 'set', pg_temp.birth(), '00000000-0000-0000-0000-0000000000c1'), public.owner_zodiac(),
  'a retry of a committed save answers the snapshot');
select is((pg_temp.row(1)).version, 1, 'and applies nothing twice');
select is(pg_temp.save(null, 'Partner A', 'set', pg_temp.birth()), null, 'a save expecting no row when one exists is a conflict');
select is(pg_temp.save(7, 'Partner A', 'set', pg_temp.birth()), null, 'a stale version is a conflict');

-- Time and place.
select isnt(pg_temp.save(1, 'Partner A', 'set', pg_temp.birth('{"has_time": true, "has_place": true, "rising_sign": 5, "vn_hour": 4,
  "notes": ["hour_boundary"]}')), null, 'a record with a time and place saves the rising sign and hour pillar');
select is(((pg_temp.row(1)).has_time, (pg_temp.row(1)).rising_sign, (pg_temp.row(1)).vn_hour, (pg_temp.row(1)).notes, (pg_temp.row(1)).version),
  (true, 5::smallint, 4::smallint, array['hour_boundary'], 2), 'stored, with its note, version 2');

-- Keep: the label changes, the birth data does not.
select isnt(pg_temp.save(2, 'Partner Z', 'keep', null), null, 'keep saves the label alone');
select is(((pg_temp.row(1)).label, (pg_temp.row(1)).birth_data_key_id, (pg_temp.row(1)).rising_sign), ('Partner Z'::text, 'k1'::text, 5::smallint),
  'the label changed, the record and its values did not');

select isnt(pg_temp.save(3, 'Partner Z', 'keep', null, page => null), null, 'keep needs no page id (no record is stored)');

-- Refusals: malformed calls (22023) and values the table refuses (23514).
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'move', null) $$, '22023', null, 'an unknown mode');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth(), slot => 3) $$, '22023', null, 'slot 3');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', null) $$, '22023', null, 'set without a record');
select throws_ok($$ select pg_temp.save(3, E'Partner\u202eZ', 'keep', null) $$, '22023', null, 'a bidirectional control in the label');
select throws_ok($$ select pg_temp.save(4, '', 'keep', null) $$, '23514', null, 'an empty label');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"enc": "\\xabab"}')) $$, '23514', null, 'a ciphertext too short to hold a record');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"key_id": "k 1"}')) $$, '23514', null, 'a malformed key id');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"has_time": true}')) $$, '23514', null, 'a time without a place');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"rising_sign": 2}')) $$, '23514', null, 'a rising sign without a time');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"western_sign": 12}')) $$, '23514', null, 'a sign out of range');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"vn_year": null}')) $$, '23514', null, 'a record without its year pillar');
select throws_ok($$ select pg_temp.save(4, 'Partner Z', 'set', pg_temp.birth('{"notes": ["secret"]}')) $$, '23514', null, 'an unknown note');

-- Clear (withdrawal): the ciphertext and every computed value go in one statement.
select isnt(pg_temp.save(4, 'Partner Z', 'clear', null), null, 'clear saves');
select is(((pg_temp.row(1)).birth_data_enc, (pg_temp.row(1)).birth_data_key_id, (pg_temp.row(1)).western_sign, (pg_temp.row(1)).vn_year,
    (pg_temp.row(1)).has_time, (pg_temp.row(1)).notes),
  (null::bytea, null::text, null::smallint, null::smallint, false, '{}'::text[]), 'no ciphertext, no computed value, no flag remains');

-- Deleting the page deletes the rows (retention).
reset role;
select set_config('request.jwt.claims', null, true);
delete from public.pages where id = '00000000-0000-0000-0000-00000000000a';
select is((select count(*) from public.partner_profiles), 0::bigint, 'a deleted page leaves no Zodiac row');

select * from finish();
rollback;
