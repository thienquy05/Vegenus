-- T6.1 (PRD Q183; data model §3.10 "Encryption"): the working copy keeps only the sealed record, which fields it has and
-- the owner's choices. The signs, pillars, notes, disclosure count and sky are derived from the opened record in server
-- code whenever the owner reads or publishes (src/lib/zodiac/owner.ts), so a database reader or a provider backup holds
-- no value that narrows the birth date without the key. Plain values exist only inside a published snapshot, after the
-- consent check. Dropping the columns removes them from every row; production held no real birth data before Phase 6
-- (design 7 §6.5), so no rewrite of earlier tuples is needed.

drop function public.owner_zodiac_publish(jsonb, int[], uuid, jsonb);
drop function public.zodiac_snapshot(public.partner_profiles);

-- Constraints naming these columns go with them; the record rule is restated without them.
alter table public.partner_profiles
  drop column western_sign, drop column moon_sign, drop column rising_sign, drop column vn_year, drop column vn_month,
  drop column vn_day, drop column vn_hour, drop column notes, drop column calc_version, drop column narrowing, drop column birth_sky,
  add constraint partner_profiles_record_check check (case when birth_data_enc is null
    then birth_data_key_id is null and published is null and not has_time and not has_place
    else birth_data_key_id is not null end);

-- A chart as the route derives it (the ranges the dropped columns held): signs 0-11, pillars 0-59, whole numbers; the
-- rising sign and hour pillar only with a time, the hour pillar always with one; the count 1-366; the sky an object.
create function public.zodiac_chart_ok(c jsonb, has_time boolean) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(c) = 'object' and jsonb_typeof(c -> 'birth_sky') = 'object'
    and (c ->> 'calc_version') ~ '^[1-9][0-9]{0,3}$'
    and case when (c ->> 'narrowing') ~ '^[1-9][0-9]{0,2}$' then (c ->> 'narrowing')::int <= 366 else false end
    and (c ->> 'western_sign') ~ '^([0-9]|1[01])$'
    and coalesce((c ->> 'moon_sign') ~ '^([0-9]|1[01])$', true)
    and (c ->> 'vn_year') ~ '^[1-5]?[0-9]$' and (c ->> 'vn_month') ~ '^[1-5]?[0-9]$' and (c ->> 'vn_day') ~ '^[1-5]?[0-9]$'
    and case when has_time then coalesce((c ->> 'rising_sign') ~ '^([0-9]|1[01])$', true) and (c ->> 'vn_hour') ~ '^[1-5]?[0-9]$'
      else c ->> 'rising_sign' is null and c ->> 'vn_hour' is null end, false)
$$;

-- What guests would see of a partner with chart c, as in T4.4: the basic values, the details (with the sky) only with
-- show_details, no Vietnamese value with hide_animal; never the notes, the count or the record. Null without a record.
create function public.zodiac_snapshot(z public.partner_profiles, c jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when z.birth_data_enc is not null then jsonb_build_object('slot', z.slot, 'label', z.label,
    'calc_version', (c ->> 'calc_version')::int, 'western_sign', (c ->> 'western_sign')::int,
    'vn_year', case when not z.hide_animal then (c ->> 'vn_year')::int end,
    'details', case when z.show_details then jsonb_build_object('moon_sign', (c ->> 'moon_sign')::int,
      'rising_sign', (c ->> 'rising_sign')::int, 'vn_month', case when not z.hide_animal then (c ->> 'vn_month')::int end,
      'vn_day', case when not z.hide_animal then (c ->> 'vn_day')::int end,
      'vn_hour', case when not z.hide_animal then (c ->> 'vn_hour')::int end, 'birth_sky', c -> 'birth_sky') end) end
$$;
revoke all on function public.zodiac_chart_ok(jsonb, boolean), public.zodiac_snapshot(public.partner_profiles, jsonb) from public;

-- Both slots: the ciphertext as hex for the route to open (it never leaves the route), the flags and choices, and what
-- guests see now (without the consent flag), from which the route marks changes not published.
create or replace function public.owner_zodiac() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  page uuid := public.zodiac_owner_page();
begin
  return (select jsonb_build_object('page_id', p.id, 'default_system', p.zodiac_default_system,
    'published_at', public.iso_utc(max(z.published_at)), 'partners', jsonb_agg(
      case when z.slot is null then jsonb_build_object('slot', s.slot, 'label', case s.slot when 1 then p.label_a else p.label_b end,
          'version', null, 'enc', null)
        else jsonb_build_object('slot', z.slot, 'label', z.label, 'version', z.version, 'enc', z.birth_data_enc,
          'key_id', z.birth_data_key_id, 'has_time', z.has_time, 'has_place', z.has_place,
          'show_details', z.show_details, 'hide_animal', z.hide_animal,
          'published_at', public.iso_utc(z.published_at), 'published', z.published - 'consent') end
      order by s.slot))
    from public.pages p cross join generate_series(1, 2) s(slot)
    left join public.partner_profiles z on z.page_id = p.id and z.slot = s.slot
    where p.id = page
    group by p.id);
end
$$;

-- As in T3.9: set stores the sealed record and its flags (any other field sent is ignored), clear removes them and that
-- partner's published snapshot.
create or replace function public.owner_save_partner(page uuid, slot int, base_version int, label text, mode text, birth jsonb,
    show_details boolean, hide_animal boolean, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
  current_version int;
  b jsonb := owner_save_partner.birth;
begin
  if owner_save_partner.slot is null or owner_save_partner.slot not in (1, 2) or owner_save_partner.request_id is null
    or owner_save_partner.mode is null or owner_save_partner.mode not in ('keep', 'clear', 'set')
    or (owner_save_partner.mode = 'set') <> (jsonb_typeof(b) is not distinct from 'object')
    or owner_save_partner.label is null or owner_save_partner.show_details is null or owner_save_partner.hide_animal is null
    or owner_save_partner.label ~ '[\x01-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|^\s|\s$' then
    raise exception 'owner_save_partner needs slot 1 or 2, a mode (a record only with set), both choices, a request id and a valid label'
      using errcode = '22023';
  end if;
  if owner_save_partner.page is distinct from own and (owner_save_partner.mode = 'set' or owner_save_partner.page is not null) then
    raise exception 'not the owner of this page' using errcode = '42501';
  end if;
  perform 1 from public.pages p where p.id = own for update;
  if exists (select 1 from public.settings_saves s where s.page_id = own and s.kind = 'zodiac'
      and s.request_id = owner_save_partner.request_id) then
    return public.owner_zodiac();
  end if;
  select z.version into current_version from public.partner_profiles z where z.page_id = own and z.slot = owner_save_partner.slot;
  if current_version is distinct from owner_save_partner.base_version then
    return null;
  end if;

  insert into public.partner_profiles as z (page_id, slot, label, show_details, hide_animal, updated_by)
    values (own, owner_save_partner.slot, owner_save_partner.label, owner_save_partner.show_details,
      owner_save_partner.hide_animal, auth.uid())
  on conflict on constraint partner_profiles_pkey do update set label = excluded.label, show_details = excluded.show_details,
    hide_animal = excluded.hide_animal, version = z.version + 1, updated_at = now(), updated_by = excluded.updated_by;
  if owner_save_partner.mode <> 'keep' then
    update public.partner_profiles z set
      birth_data_enc = decode(substr(b ->> 'enc', 3), 'hex'),
      birth_data_key_id = b ->> 'key_id',
      has_time = coalesce((b ->> 'has_time')::boolean, false),
      has_place = coalesce((b ->> 'has_place')::boolean, false),
      published = case when owner_save_partner.mode = 'clear' then null else z.published end,
      published_at = case when owner_save_partner.mode = 'clear' then null else z.published_at end
    where z.page_id = own and z.slot = owner_save_partner.slot;
  end if;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_save_partner.request_id);
  return public.owner_zodiac();
end
$$;

-- Publish as in T4.4, with charts ({"1": chart, "2": chart}) the route derived from the opened records: every stored
-- record needs a valid one (22023 otherwise, nothing published). A sky is always derived, so a partner showing details
-- needs consent (1 date); with details off, one under 14 dates with the animal shown does.
create function public.owner_zodiac_publish(versions jsonb, consent int[], request_id uuid, charts jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
  narrow jsonb;
begin
  if jsonb_typeof(owner_zodiac_publish.versions) is distinct from 'object' or owner_zodiac_publish.consent is null
    or not owner_zodiac_publish.consent <@ array[1, 2] or owner_zodiac_publish.request_id is null
    or jsonb_typeof(owner_zodiac_publish.charts) is distinct from 'object' then
    raise exception 'owner_zodiac_publish needs the versions, the consented slots, a request id and the charts' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = own for update;
  if exists (select 1 from public.settings_saves s where s.page_id = own and s.kind = 'zodiac'
      and s.request_id = owner_zodiac_publish.request_id) then
    return public.owner_zodiac();
  end if;
  if exists (select 1 from generate_series(1, 2) s(slot)
      left join public.partner_profiles z on z.page_id = own and z.slot = s.slot
      where z.version is distinct from (owner_zodiac_publish.versions ->> s.slot::text)::int) then
    return null;
  end if;
  if not exists (select 1 from public.partner_profiles z where z.page_id = own and z.birth_data_enc is not null) then
    return jsonb_build_object('error', 'nothing_to_publish');
  end if;
  if exists (select 1 from public.partner_profiles z where z.page_id = own and z.birth_data_enc is not null
      and not public.zodiac_chart_ok(owner_zodiac_publish.charts -> z.slot::text, z.has_time)) then
    raise exception 'owner_zodiac_publish needs a valid chart for every stored record' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('slot', z.slot, 'days', case when z.show_details then 1 else c.narrowing end) order by z.slot) into narrow
    from public.partner_profiles z
    cross join lateral (select (owner_zodiac_publish.charts -> z.slot::text ->> 'narrowing')::int narrowing) c
    where z.page_id = own and z.birth_data_enc is not null and z.slot <> all (owner_zodiac_publish.consent)
      and (z.show_details or (c.narrowing < 14 and not z.hide_animal));
  if narrow is not null then
    return jsonb_build_object('error', 'narrowing', 'partners', narrow);
  end if;
  update public.partner_profiles z set
    published = public.zodiac_snapshot(z, owner_zodiac_publish.charts -> z.slot::text) || case when z.birth_data_enc is not null
        and (z.show_details or ((owner_zodiac_publish.charts -> z.slot::text ->> 'narrowing')::int < 14 and not z.hide_animal))
      then jsonb_build_object('consent', true) else '{}'::jsonb end,
    published_at = case when z.birth_data_enc is not null then now() end
  where z.page_id = own;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_zodiac_publish.request_id);
  return public.owner_zodiac();
end
$$;
revoke all on function public.owner_zodiac_publish(jsonb, int[], uuid, jsonb) from public;
grant execute on function public.owner_zodiac_publish(jsonb, int[], uuid, jsonb) to authenticated;
