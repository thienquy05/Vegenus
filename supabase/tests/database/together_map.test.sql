-- Together map pins (T4.5; design `.design/together/MAP.md`, PRD Q63, Q150, Q175, Q180). A published milestone or
-- anniversary takes the lowest free of 40 seeded slots on the drawing; x/y are the slot's canonical anchor for the
-- page (layout v1, FNV-1a seed of the page id); unpublish keeps the slot, delete frees it; at capacity Publish still
-- succeeds with no slot; only the owner's move changes a placed pin. Guests get x/y on published Together rows only,
-- never a reserved slot. The two-connection race is in together_map_race.test.sql. Placeholder data only.
begin;
select plan(78);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'owner@example.test'),
  ('00000000-0000-0000-0000-0000000000e3', 'other-owner@example.test');
insert into public.pages (id, theme, default_lang, visibility, timezone, copy_published_at) values
  ('11111111-2222-3333-4444-555555555555', 'a_dreamy', 'en', 'token_only', 'UTC', now()),
  ('00000000-0000-0000-0000-0000000000a3', 'c_cozy', 'en', 'token_only', 'UTC', now());
insert into public.memberships (page_id, user_id, role) values
  ('11111111-2222-3333-4444-555555555555', '00000000-0000-0000-0000-0000000000e1', 'owner'),
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000e3', 'owner');
update public.page_sections set enabled = true;

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.save(item uuid, kind public.item_kind, title text) returns jsonb language sql as $$
  select public.owner_item_save(save.item, null, save.kind, 'en', save.title, 'Body', null, null, null,
    date '2024-05-01', 'day', false, false)
$$;
create function pg_temp.ver(item uuid) returns int language sql as $$
  select i.version from public.items i where i.id = ver.item
$$;
create function pg_temp.publish(item uuid) returns int language sql as $$
  select public.owner_item_set_status(publish.item, pg_temp.ver(publish.item), 'published')
$$;
create function pg_temp.tuple(item uuid) returns int[] language sql as $$
  select array[i.map_slot, i.map_x, i.map_y]::int[] from public.items i where i.id = tuple.item
$$;
create function pg_temp.slot(item uuid) returns int language sql as $$
  select i.map_slot from public.items i where i.id = slot.item
$$;
create function pg_temp.at(s int) returns int[] language sql as $$
  select array[at.s] || public.map_anchor('11111111-2222-3333-4444-555555555555', at.s)
$$;
create function pg_temp.guest_map(item uuid) returns jsonb language sql as $$
  select l.map from public.list_items('11111111-2222-3333-4444-555555555555', 'together', null, null) l
  where l.id = guest_map.item
$$;

-- Layout v1: the seed and anchors agree with the reference vectors from the design's layout.js.
select is(public.map_seed('00000000-0000-0000-0000-0000000000e2'), 2999356418::bigint, 'seed vector 1');
select is(public.map_seed('11111111-2222-3333-4444-555555555555'), 2418761689::bigint, 'seed vector 2');
select is(public.map_anchor('00000000-0000-0000-0000-0000000000e2', 0), array[2200, 6150], 'anchor: first tier');
select is(public.map_anchor('00000000-0000-0000-0000-0000000000e2', 4), array[3000, 5000], 'anchor: second tier');
select is(public.map_anchor('00000000-0000-0000-0000-0000000000e2', 12), array[3800, 2580], 'anchor: third tier');
select is(public.map_anchor('00000000-0000-0000-0000-0000000000e2', 39), array[3000, 2700], 'anchor: last slot');
select is(public.map_anchor('11111111-2222-3333-4444-555555555555', 0), array[7800, 3850], 'anchor: another page');
select is(public.map_anchor('11111111-2222-3333-4444-555555555555', 39), array[6230, 5090], 'anchor: another page, last');
select is((select count(distinct public.map_anchor('11111111-2222-3333-4444-555555555555', s)) from generate_series(0, 39) s),
  40::bigint, '40 distinct anchors on one page');
select is(public.map_anchor('11111111-2222-3333-4444-555555555555', 40), null, 'no anchor past slot 39');

-- Drafts take no slot; the first Publish takes the lowest free one, with the canonical x/y.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.save('00000000-0000-0000-0000-0000000000c1', 'milestone', 'M1');
select pg_temp.save('00000000-0000-0000-0000-0000000000c2', 'anniversary', 'M2');
select pg_temp.save('00000000-0000-0000-0000-0000000000c9', 'memory', 'Memory');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c1'), array[null, null, null]::int[], 'a draft takes no slot');
select isnt(pg_temp.publish('00000000-0000-0000-0000-0000000000c1'), null, 'publishing M1 succeeds');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c1'), pg_temp.at(0), 'M1 takes slot 0 at its anchor');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c2');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c2'), pg_temp.at(1), 'M2 takes slot 1');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c9');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c9'), null, 'a memory never takes a slot');

-- Guests see x/y on published Together rows only.
select is(pg_temp.guest_map('00000000-0000-0000-0000-0000000000c2'),
  jsonb_build_object('x', (pg_temp.at(1))[2], 'y', (pg_temp.at(1))[3]), 'the guest list gives M2 its x/y');
select is((select l.map from public.list_items('11111111-2222-3333-4444-555555555555', 'memories', null, null) l),
  null, 'a memory row has no map');

-- Unpublish keeps the slot (reserved, hidden from guests); republish restores it.
select public.owner_item_set_status('00000000-0000-0000-0000-0000000000c1',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c1'), 'draft');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c1'), 0, 'unpublish keeps the slot');
select is((select count(*) from public.list_items('11111111-2222-3333-4444-555555555555', 'together', null, null) l
  where l.id = '00000000-0000-0000-0000-0000000000c1'), 0::bigint, 'guests do not see the unpublished pin');
select is((select (e ->> 'map_slot')::int from jsonb_array_elements(public.owner_items_list('together')) e
  where e ->> 'id' = '00000000-0000-0000-0000-0000000000c1'), 0, 'the owner sees the reserved slot');
select pg_temp.save('00000000-0000-0000-0000-0000000000c3', 'milestone', 'M3');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c3');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c3'), 2, 'a reserved slot is not given to another place');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c1');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c1'), pg_temp.at(0), 'republishing restores slot 0');

-- Move: only to a free slot, for the owner's published pin at its current version.
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c2',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c2'), 7) ? 'version', true, 'moving M2 to a free slot succeeds');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c2'), pg_temp.at(7), 'M2 stands on slot 7 at its anchor');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c2',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c2'), 0), jsonb_build_object('error', 'taken'), 'a taken slot answers taken');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c2'), 7, 'a refused move changes nothing');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c2', 1, 9), null, 'a stale version answers null');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c9',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c9'), 9), null, 'a memory cannot be moved');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c2',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c2'), 40), null, 'a slot past 39 answers null');
select public.owner_item_set_status('00000000-0000-0000-0000-0000000000c3',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c3'), 'draft');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c3',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c3'), 9), null, 'an unpublished pin cannot be moved');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c2',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c2'), 9), null, 'another page''s owner cannot move it');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c2'), 7, 'M2 still on slot 7');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c2',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c2'), 7), null, 'a move to its own slot answers null');
select is((select array[(e ->> 'map_x')::int, (e ->> 'map_y')::int, (e ->> 'version')::int]
  from jsonb_array_elements(public.owner_items_list('together')) e where e ->> 'id' = '00000000-0000-0000-0000-0000000000c2'),
  array[(pg_temp.at(7))[2], (pg_temp.at(7))[3], pg_temp.ver('00000000-0000-0000-0000-0000000000c2')],
  'the owner list gives the pin''s x/y and version');
select is((select (e ->> 'unpublished_changes')::boolean
  from jsonb_array_elements(public.owner_items_list('together')) e where e ->> 'id' = '00000000-0000-0000-0000-0000000000c2'),
  false, 'a move is not an unpublished change');
select is((select i.published ->> 'title' from public.items i where i.id = '00000000-0000-0000-0000-0000000000c2'), 'M2',
  'a move leaves the published text alone');
select is(jsonb_array_length(public.owner_map_anchors()), 40, 'O4 gets the 40 candidate positions');
select is(public.owner_map_anchors() -> 9, to_jsonb(public.map_anchor('11111111-2222-3333-4444-555555555555', 9)),
  'each candidate is that slot''s anchor');

-- Delete frees the slot; the next Publish takes the lowest free one.
create temp table m1_last as select pg_temp.ver('00000000-0000-0000-0000-0000000000c1') v;
select ok(public.owner_item_delete('00000000-0000-0000-0000-0000000000c1',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c1')), 'deleting M1');
select is(public.owner_item_move_pin('00000000-0000-0000-0000-0000000000c1', (select v from m1_last), 9), null,
  'a deleted item cannot be moved, even at its last version');
select pg_temp.save('00000000-0000-0000-0000-0000000000c4', 'milestone', 'M4');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c4');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c4'), pg_temp.at(0), 'M4 takes the freed slot 0');

-- Capacity: fill to 40, then Publish succeeds with no slot; a stale replay stays slotless, a fresh Publish allocates.
do $$ begin
  for n in 1..37 loop
    perform pg_temp.save(('00000000-0000-0000-0000-0000000010' || lpad(n::text, 2, '0'))::uuid, 'milestone', 'F' || n);
    perform pg_temp.publish(('00000000-0000-0000-0000-0000000010' || lpad(n::text, 2, '0'))::uuid);
  end loop;
end $$;
select is((select count(*) from public.items i where i.page_id = '11111111-2222-3333-4444-555555555555'
  and i.map_slot is not null), 40::bigint, '40 slots held (one reserved by the draft M3)');
select pg_temp.save('00000000-0000-0000-0000-0000000000c5', 'milestone', 'Over');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c5');
select is((select i.status::text from public.items i where i.id = '00000000-0000-0000-0000-0000000000c5'), 'published',
  'Publish at capacity still succeeds');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c5'), array[null, null, null]::int[], 'with no slot');
select is(pg_temp.guest_map('00000000-0000-0000-0000-0000000000c5'), null, 'guests list it with no map');
select ok(public.owner_item_delete('00000000-0000-0000-0000-0000000000c4',
  pg_temp.ver('00000000-0000-0000-0000-0000000000c4')), 'deleting M4 frees slot 0');
select is(public.owner_item_set_status('00000000-0000-0000-0000-0000000000c5', 1, 'published'), null,
  'a stale Publish replay answers null');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c5'), null, 'and allocates nothing');
select pg_temp.publish('00000000-0000-0000-0000-0000000000c5');
select is(pg_temp.tuple('00000000-0000-0000-0000-0000000000c5'), pg_temp.at(0), 'a fresh Publish takes the freed slot');

-- Backfill: published places with no slot, by first publication (nulls last), take free slots up to 40; stable.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
do $$ begin
  for n in 1..41 loop
    perform pg_temp.save(('00000000-0000-0000-0000-0000000020' || lpad(n::text, 2, '0'))::uuid, 'milestone', 'B' || n);
  end loop;
end $$;
update public.items i set status = 'published', published = public.item_snapshot(i),
  published_at = case when i.title = 'B41' then null
    else timestamptz '2024-01-01' + (41 - substr(i.title, 2)::int) * interval '1 day' end
  where i.page_id = '00000000-0000-0000-0000-0000000000a3';
select public.items_map_backfill();
select is(pg_temp.slot('00000000-0000-0000-0000-000000002040'), 0, 'backfill: first published takes slot 0');
select is(pg_temp.slot('00000000-0000-0000-0000-000000002001'), 39, 'backfill: the 40th takes slot 39');
select is(pg_temp.slot('00000000-0000-0000-0000-000000002041'), null, 'backfill stops at 40');
create temp table first_run as select i.id, i.map_slot from public.items i
  where i.page_id = '00000000-0000-0000-0000-0000000000a3';
select public.items_map_backfill();
select is((select count(*) from public.items i join first_run f using (id) where i.map_slot is distinct from f.map_slot),
  0::bigint, 'backfill run twice changes nothing');
select is((select count(*) from public.items i where i.page_id = '00000000-0000-0000-0000-0000000000a3'
  and i.map_slot is not null), 40::bigint, 'still 40 after a second run');

-- The reader paths: token, published address and Member account, each limited to its own page.
insert into public.guest_tokens (page_id, version, token_hash, active, request_id) values
  ('11111111-2222-3333-4444-555555555555', 1, sha256('token-map'::bytea), true, gen_random_uuid());
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'member@example.test');
insert into public.guest_accounts (user_id, page_id, display_name) values
  ('00000000-0000-0000-0000-0000000000d1', '11111111-2222-3333-4444-555555555555', '[GUEST_1]');
set local role anon;
select ok((select l.map ? 'x' and l.map ? 'y' from public.guest_together_item('token-map',
  '00000000-0000-0000-0000-0000000000c2') l), 'token: the place with its x/y');
select is((select count(*) from public.guest_together_item('wrong-token', '00000000-0000-0000-0000-0000000000c2')),
  0::bigint, 'token: a wrong token reads nothing');
reset role;
update public.pages set visibility = 'published', vanity_name = 'page-map'
  where id = '11111111-2222-3333-4444-555555555555';
set local role anon;
select is((select count(*) from public.public_together_item('page-map', '00000000-0000-0000-0000-0000000000c2')),
  1::bigint, 'published address: the place');
select is((select count(*) from public.public_together_item('page-none', '00000000-0000-0000-0000-0000000000c2')),
  0::bigint, 'published address: another address reads nothing');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
select is((select count(*) from public.account_together_item('00000000-0000-0000-0000-0000000000c2')), 1::bigint,
  'account: the Member''s page');
select is(public.owner_map_anchors(), null, 'a Member gets no map positions');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e3');
set local role authenticated;
select is((select count(*) from public.account_together_item('00000000-0000-0000-0000-0000000000c2')), 0::bigint,
  'account: someone with no Member account reads nothing');
reset role;
select ok(not has_function_privilege('anon', 'public.get_together_item(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.get_together_item(uuid, uuid)', 'execute'),
  'the internal lookup is not callable by clients');
select ok(has_function_privilege('anon', 'public.guest_together_item(text, uuid)', 'execute')
  and has_function_privilege('anon', 'public.public_together_item(text, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.account_together_item(uuid)', 'execute'),
  'each reader path is callable by its own role');
select ok(has_function_privilege('authenticated', 'public.owner_item_move_pin(uuid, int, int)', 'execute')
  and not has_function_privilege('anon', 'public.owner_item_move_pin(uuid, int, int)', 'execute'),
  'move is for signed-in owners only');
select ok(not has_function_privilege('anon', 'public.map_seed(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.map_anchor(uuid, int)', 'execute'),
  'the seed and layout stay server-side');

-- Invariants on the row itself.
reset role;
select throws_ok($$ update public.items set map_x = null where id = '00000000-0000-0000-0000-0000000000c2' $$,
  '23514', null, 'a partial tuple is refused');
select throws_ok($$ update public.items set map_x = map_x + 1 where id = '00000000-0000-0000-0000-0000000000c2' $$,
  '23514', null, 'a non-canonical x/y is refused');
select throws_ok($$ update public.items set map_slot = 0, map_x = (public.map_anchor(page_id, 0))[1],
  map_y = (public.map_anchor(page_id, 0))[2] where id = '00000000-0000-0000-0000-0000000000c2' $$,
  '23505', null, 'two pins on one slot of a page are refused');
select throws_ok($$ update public.items set map_slot = 9, map_x = (public.map_anchor(page_id, 9))[1],
  map_y = (public.map_anchor(page_id, 9))[2] where id = '00000000-0000-0000-0000-0000000000c9' $$,
  '23514', null, 'a memory with a slot is refused');
select throws_ok($$ update public.items set map_slot = 40, map_x = 2200, map_y = 3850
  where id = '00000000-0000-0000-0000-0000000000c2' $$, '23514', null, 'a slot past 39 is refused');

-- The Together lookup: published Together rows of a live section only; get_item stays Memories-only.
select is((select count(*) from public.get_together_item('11111111-2222-3333-4444-555555555555',
  '00000000-0000-0000-0000-0000000000c2')), 1::bigint, 'the lookup finds a published place');
select is((select l.map from public.get_together_item('11111111-2222-3333-4444-555555555555',
  '00000000-0000-0000-0000-0000000000c2') l), pg_temp.guest_map('00000000-0000-0000-0000-0000000000c2'),
  'with the same x/y as the list');
select is((select count(*) from public.get_together_item('11111111-2222-3333-4444-555555555555',
  '00000000-0000-0000-0000-0000000000c3')), 0::bigint, 'not an unpublished place');
select is((select count(*) from public.get_together_item('11111111-2222-3333-4444-555555555555',
  '00000000-0000-0000-0000-0000000000c9')), 0::bigint, 'not a memory');
select is((select count(*) from public.get_together_item('00000000-0000-0000-0000-0000000000a3',
  '00000000-0000-0000-0000-0000000000c2')), 0::bigint, 'not through another page');
select is((select count(*) from public.get_item('11111111-2222-3333-4444-555555555555',
  '00000000-0000-0000-0000-0000000000c2')), 0::bigint, 'get_item still refuses a Together id');
update public.pages set setup_completed_at = now() where id = '11111111-2222-3333-4444-555555555555';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.owner_save_sections('{home,memories,together,guestbook,zodiac}', '{home,memories,guestbook}',
  gen_random_uuid());
select is((select count(*) from public.get_together_item('11111111-2222-3333-4444-555555555555',
  '00000000-0000-0000-0000-0000000000c2')), 0::bigint, 'nothing while Together is off');
select is(pg_temp.slot('00000000-0000-0000-0000-0000000000c2'), 7, 'turning Together off keeps the slot');

select * from finish();
rollback;
