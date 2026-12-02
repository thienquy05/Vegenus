-- T4.4: the sky at birth (PRD Q50; data model §3.10-3.11; design 5 §5.2). The route computes `birth_sky` from the opened
-- record at save, beside the signs (`src/lib/zodiac/sky.ts`); it holds no date, time, place or timestamp. Guests see it
-- only in a published snapshot whose partner shows details. Planet positions pin the exact date and year, so a partner
-- publishing a sky needs consent even with the animal hidden (before T4.4 a hidden animal left the details no year).
-- Profiles saved before T4.4 have no sky: Publish takes `skies` from the route, which fill only the empty sky of a
-- stored record, so an existing profile gets its sky at its next Publish without another save.

alter table public.partner_profiles
  add column birth_sky jsonb check (jsonb_typeof(birth_sky) = 'object'),
  add check (birth_data_enc is not null or birth_sky is null);

-- The sky joins the details; a profile without one keeps its earlier snapshot exactly (so it is not "changed").
create or replace function public.zodiac_snapshot(z public.partner_profiles) returns jsonb
language sql immutable set search_path = '' as $$
  select case when z.birth_data_enc is not null then jsonb_build_object('slot', z.slot, 'label', z.label,
    'calc_version', z.calc_version, 'western_sign', z.western_sign,
    'vn_year', case when not z.hide_animal then z.vn_year end,
    'details', case when z.show_details then jsonb_build_object('moon_sign', z.moon_sign, 'rising_sign', z.rising_sign,
      'vn_month', case when not z.hide_animal then z.vn_month end, 'vn_day', case when not z.hide_animal then z.vn_day end,
      'vn_hour', case when not z.hide_animal then z.vn_hour end)
      || case when z.birth_sky is not null then jsonb_build_object('birth_sky', z.birth_sky) else '{}'::jsonb end end) end
$$;

-- As in T3.9, plus each partner's sky for Z1's 2D version (design 5 §5.4).
create or replace function public.owner_zodiac() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  page uuid := public.zodiac_owner_page();
begin
  return (select jsonb_build_object('page_id', p.id, 'default_system', p.zodiac_default_system,
    'published_at', public.iso_utc(max(z.published_at)), 'partners', jsonb_agg(
      case when z.slot is null then jsonb_build_object('slot', s.slot, 'label', case s.slot when 1 then p.label_a else p.label_b end,
          'version', null, 'enc', null, 'changed', false)
        else jsonb_build_object('slot', z.slot, 'label', z.label, 'version', z.version, 'enc', z.birth_data_enc,
          'key_id', z.birth_data_key_id, 'has_time', z.has_time, 'has_place', z.has_place, 'calc_version', z.calc_version,
          'western_sign', z.western_sign, 'moon_sign', z.moon_sign, 'rising_sign', z.rising_sign, 'vn_year', z.vn_year,
          'vn_month', z.vn_month, 'vn_day', z.vn_day, 'vn_hour', z.vn_hour, 'notes', to_jsonb(z.notes),
          'birth_sky', z.birth_sky,
          'show_details', z.show_details, 'hide_animal', z.hide_animal, 'narrowing', z.narrowing,
          'published_at', public.iso_utc(z.published_at),
          'changed', public.zodiac_snapshot(z) is distinct from (z.published - 'consent')) end
      order by s.slot))
    from public.pages p cross join generate_series(1, 2) s(slot)
    left join public.partner_profiles z on z.page_id = p.id and z.slot = s.slot
    where p.id = page
    group by p.id);
end
$$;

-- As in T3.9; set stores the record's sky with its signs, clear removes it with them.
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
    or owner_save_partner.label ~ '[\x01-\x1f\x7f-\x9f؜‎‏‪-‮⁦-⁩]|^\s|\s$' then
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
      calc_version = (b ->> 'calc_version')::smallint,
      narrowing = (b ->> 'narrowing')::smallint,
      western_sign = (b ->> 'western_sign')::smallint,
      moon_sign = (b ->> 'moon_sign')::smallint,
      rising_sign = (b ->> 'rising_sign')::smallint,
      vn_year = (b ->> 'vn_year')::smallint,
      vn_month = (b ->> 'vn_month')::smallint,
      vn_day = (b ->> 'vn_day')::smallint,
      vn_hour = (b ->> 'vn_hour')::smallint,
      notes = coalesce(array(select jsonb_array_elements_text(b -> 'notes')), '{}'),
      birth_sky = b -> 'birth_sky',
      published = case when owner_save_partner.mode = 'clear' then null else z.published end,
      published_at = case when owner_save_partner.mode = 'clear' then null else z.published_at end
    where z.page_id = own and z.slot = owner_save_partner.slot;
  end if;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_save_partner.request_id);
  return public.owner_zodiac();
end
$$;

-- Publish as in T3.9, plus: skies ({"1": sky, "2": sky}, from the route) fill the empty sky of a stored record before the
-- checks; and a partner who would publish a sky needs consent whatever the animal setting (1 date).
drop function public.owner_zodiac_publish(jsonb, int[], uuid);
create function public.owner_zodiac_publish(versions jsonb, consent int[], request_id uuid, skies jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
  narrow jsonb;
begin
  if jsonb_typeof(owner_zodiac_publish.versions) is distinct from 'object' or owner_zodiac_publish.consent is null
    or not owner_zodiac_publish.consent <@ array[1, 2] or owner_zodiac_publish.request_id is null
    or jsonb_typeof(owner_zodiac_publish.skies) is distinct from 'object' then
    raise exception 'owner_zodiac_publish needs the versions, the consented slots, a request id and the skies' using errcode = '22023';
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
  update public.partner_profiles z set birth_sky = owner_zodiac_publish.skies -> z.slot::text
    where z.page_id = own and z.birth_data_enc is not null and z.birth_sky is null
      and jsonb_typeof(owner_zodiac_publish.skies -> z.slot::text) = 'object';
  select jsonb_agg(jsonb_build_object('slot', z.slot, 'days', case when z.show_details then 1 else z.narrowing end) order by z.slot) into narrow
    from public.partner_profiles z
    where z.page_id = own and z.birth_data_enc is not null and z.slot <> all (owner_zodiac_publish.consent)
      and ((z.show_details and z.birth_sky is not null) or ((z.narrowing < 14 or z.show_details) and not z.hide_animal));
  if narrow is not null then
    return jsonb_build_object('error', 'narrowing', 'partners', narrow);
  end if;
  update public.partner_profiles z set
    published = public.zodiac_snapshot(z) || case when z.birth_data_enc is not null
        and ((z.show_details and z.birth_sky is not null) or ((z.narrowing < 14 or z.show_details) and not z.hide_animal))
      then jsonb_build_object('consent', true) else '{}'::jsonb end,
    published_at = case when z.birth_data_enc is not null then now() end
  where z.page_id = own;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_zodiac_publish.request_id);
  return public.owner_zodiac();
end
$$;
revoke all on function public.owner_zodiac_publish(jsonb, int[], uuid, jsonb) from public;
grant execute on function public.owner_zodiac_publish(jsonb, int[], uuid, jsonb) to authenticated;
