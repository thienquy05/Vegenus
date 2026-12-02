-- The sky at birth (T4.4; PRD Q50; data model §3.10; design 5 §5, test 8). The route computes `birth_sky` at save from
-- the opened record and stores it beside the signs; guests see it only inside a published snapshot whose partner shows
-- details, and only after Publish. Planet positions pin the exact date, so a published sky needs consent even with the
-- animal hidden. A profile saved before T4.4 gets its sky on its next Publish, also without another save (the route
-- sends `skies`, which fill only an empty sky of a stored record). Placeholder data only.
begin;
select plan(28);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'owner@example.test');
insert into public.pages (id, theme, default_lang, label_a, label_b, visibility, timezone, copy_published_at, setup_completed_at) values
  ('00000000-0000-0000-0000-00000000000a', 'a_dreamy', 'en', 'Partner A', 'Partner B', 'token_only', 'Asia/Ho_Chi_Minh', now(), now());
insert into public.memberships (page_id, user_id, role) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000f1', 'owner');
update public.page_sections set enabled = true where page_id = '00000000-0000-0000-0000-00000000000a' and section = 'zodiac';

create function pg_temp.act_as(id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.sky(phase int default 4) returns jsonb language sql as $$
  select jsonb_build_object('approximate', true, 'moon', jsonb_build_object('phase', phase, 'illumination', 100, 'waxing', false,
    'supermoon', false), 'bodies', jsonb_build_array(jsonb_build_object('body', 'sun', 'lon', 300.5, 'sign', 10)), 'events', '[]'::jsonb)
$$;
create function pg_temp.birth(extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('enc', '\x' || repeat('ab', 60), 'key_id', 'k1', 'has_time', false, 'has_place', false,
    'calc_version', 1, 'western_sign', 3, 'moon_sign', null, 'rising_sign', null, 'vn_year', 6, 'vn_month', 42,
    'vn_day', 17, 'vn_hour', null, 'notes', '[]'::jsonb, 'narrowing', 30) || extra
$$;
create function pg_temp.row(slot int) returns public.partner_profiles language sql as $$
  select * from public.partner_profiles where page_id = '00000000-0000-0000-0000-00000000000a' and partner_profiles.slot = row.slot
$$;
create function pg_temp.save(slot int, mode text, birth jsonb, details boolean default false, hide boolean default false) returns jsonb
language sql as $$
  select public.owner_save_partner('00000000-0000-0000-0000-00000000000a', slot, (pg_temp.row(slot)).version,
    'Partner ' || slot, mode, birth, details, hide, gen_random_uuid())
$$;
create function pg_temp.vers() returns jsonb language sql as $$
  select jsonb_build_object('1', (pg_temp.row(1)).version, '2', (pg_temp.row(2)).version)
$$;
create function pg_temp.publish(consent int[] default '{}', skies jsonb default '{}') returns jsonb language sql as $$
  select public.owner_zodiac_publish(pg_temp.vers(), consent, gen_random_uuid(), skies)
$$;
create function pg_temp.guests() returns jsonb language sql as $$
  select public.page_summary('00000000-0000-0000-0000-00000000000a') -> 'zodiac'
$$;
create function pg_temp.guest_sky(slot int) returns jsonb language sql as $$
  select p -> 'details' -> 'birth_sky' from jsonb_array_elements(pg_temp.guests() -> 'partners') p where (p ->> 'slot')::int = slot
$$;

select has_column('public', 'partner_profiles', 'birth_sky', 'partner_profiles stores the sky at birth');
select ok(has_function_privilege('authenticated', 'public.owner_zodiac_publish(jsonb, int[], uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.owner_zodiac_publish(jsonb, int[], uuid, jsonb)', 'execute'),
  'only authenticated can publish, with the skies the route computed');
-- Design 5 test 8 at the source: nothing but the owner functions and the snapshot read the column, and every guest,
-- public and account read reaches Zodiac only through page_summary's published snapshot.
select is(array(select proname::text from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~ 'birth_sky' order by 1),
  array['owner_save_partner', 'owner_zodiac', 'owner_zodiac_publish', 'zodiac_snapshot'],
  'only the owner functions and the snapshot read birth_sky');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
-- Saved with details off: stored for the owner (Z1 shows the 2D version), never for guests.
select ok(pg_temp.save(1, 'set', pg_temp.birth(jsonb_build_object('birth_sky', pg_temp.sky()))) ? 'partners', 'a save stores the sky');
select is((pg_temp.row(1)).birth_sky, pg_temp.sky(), 'as the route computed it');
select is(public.owner_zodiac() -> 'partners' -> 0 -> 'birth_sky', pg_temp.sky(), 'the owner reads it back');
select ok(pg_temp.publish() ? 'partners', 'published with details off');
select ok(pg_temp.guests()::text !~ 'birth_sky', 'details off: guests get no sky');

-- Details on: only after Publish, and only with consent.
select ok(pg_temp.save(1, 'keep', null, details => true) ? 'partners', 'details switched on');
select ok(pg_temp.guests()::text !~ 'birth_sky', 'not before Publish');
select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb, 'details need consent');
select ok(pg_temp.publish('{1}') ? 'partners', 'with consent it publishes');
select is(pg_temp.guest_sky(1), pg_temp.sky(), 'and guests read the sky in that partner''s details');

-- The animal hidden no longer waives consent once a sky is published: its positions pin the date and year.
select ok(pg_temp.save(1, 'keep', null, details => true, hide => true) ? 'partners', 'the animal hidden');
select is(pg_temp.publish(), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb,
  'a published sky needs consent even with the animal hidden');
select ok(pg_temp.publish('{1}') ? 'partners' and (pg_temp.row(1)).published -> 'consent' = 'true'::jsonb, 'consented, it publishes');

-- A profile saved before T4.4 (no sky) gets the route's sky on its next Publish, without another save; a stored sky is
-- never replaced, and a slot without a record takes none.
update public.partner_profiles set birth_sky = null, published = published #- '{details,birth_sky}' where slot = 1;
select is((public.owner_zodiac() -> 'partners' -> 0 -> 'changed'), 'false'::jsonb, 'an old profile without a sky is not "changed"');
select ok(pg_temp.publish('{1}', jsonb_build_object('1', pg_temp.sky(2), '2', pg_temp.sky(2))) ? 'partners', 'republished without a save');
select is(pg_temp.guest_sky(1), pg_temp.sky(2), 'the computed sky reaches guests at that Publish');
select is(pg_temp.row(2), null, 'a slot without a record takes no sky');
select ok(pg_temp.publish('{1}', jsonb_build_object('1', pg_temp.sky(6))) ? 'partners'
  and (pg_temp.row(1)).birth_sky = pg_temp.sky(2), 'a stored sky is never replaced by Publish');

-- The fill happens before the consent check and stays when Publish then stops for consent, without a new version, so
-- Z1's re-read after the 409 sees the sky and asks for it by name; guests still get nothing until a consented Publish.
update public.partner_profiles set birth_sky = null, published = published #- '{details,birth_sky}' where slot = 1;
create temp table before_fill as select (pg_temp.row(1)).version as version;
select is(pg_temp.publish('{}', jsonb_build_object('1', pg_temp.sky(5))), '{"error": "narrowing", "partners": [{"slot": 1, "days": 1}]}'::jsonb,
  'an older profile with details and no consent stops Publish');
select is((pg_temp.row(1)).birth_sky, pg_temp.sky(5), 'but its sky is filled');
select is((pg_temp.row(1)).version, (select version from before_fill), 'without a new version');
select is(pg_temp.guest_sky(1), null, 'and guests get no sky from the stopped Publish');

-- Withdrawal.
select ok(pg_temp.save(1, 'clear', null) ? 'partners' and (pg_temp.row(1)).birth_sky is null, 'clearing the birth data clears the sky');
select ok(coalesce(pg_temp.guests()::text, '') !~ 'birth_sky', 'and guests lose it at once');
select throws_ok($$ update public.partner_profiles set birth_sky = '{}' where slot = 1 $$, '23514', null,
  'a profile without a record holds no sky');

select * from finish();
rollback;
