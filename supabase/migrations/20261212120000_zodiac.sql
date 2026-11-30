-- T3.9: the couple's Zodiac birth data, owner side (data model §3.10 with its "Encryption" and "Stored form" notes;
-- PRD E40, E33, Q46, Q47). The route validates the birth record, seals it with AES-256-GCM in server code and computes
-- the chart; this table stores only the ciphertext, its key id and the computed values. The database never sees a date,
-- time or place. Owner only (not the co-editor), after Finish; RLS on and no table grants: only these definer functions
-- reach the rows. T3.9b: Publish copies both partners' guest snapshots in one transaction (the 14-day disclosure check on
-- the narrowing count the route computed at save); guests read only those snapshots, through page_summary.
-- ponytail: one page per owner (tenancy deferred, Q84); these take a page id when an owner can have several

alter table public.pages add column zodiac_default_system text not null default 'western'
  check (zodiac_default_system in ('western', 'vietnamese'));

alter table public.settings_saves drop constraint settings_saves_kind_check;
alter table public.settings_saves add constraint settings_saves_kind_check
  check (kind in ('visibility', 'sections', 'names', 'timezone', 'theme', 'zodiac'));

-- Signs 0 Aries … 11 Pisces; pillars are sexagenary indexes 0 Giáp Tý … 59 Quý Hợi (src/lib/zodiac/lunar.ts).
create table public.partner_profiles (
  page_id uuid not null references public.pages on delete cascade,
  slot smallint not null check (slot in (1, 2)),
  label text not null check (char_length(label) between 1 and 40 and label is nfc normalized),
  -- nonce (12) ‖ ciphertext ‖ tag (16); a record is at least {"date":"YYYY-MM-DD"} (19 bytes)
  birth_data_enc bytea check (octet_length(birth_data_enc) between 47 and 1024),
  birth_data_key_id text check (birth_data_key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  has_time boolean not null default false,
  has_place boolean not null default false,
  western_sign smallint check (western_sign between 0 and 11),
  moon_sign smallint check (moon_sign between 0 and 11),
  rising_sign smallint check (rising_sign between 0 and 11),
  vn_year smallint check (vn_year between 0 and 59),
  vn_month smallint check (vn_month between 0 and 59),
  vn_day smallint check (vn_day between 0 and 59),
  vn_hour smallint check (vn_hour between 0 and 59),
  notes text[] not null default '{}'
    check (notes <@ array['cusp', 'south_calendar', 'not_cross_checked', 'hour_boundary', 'old_clock']),
  calc_version smallint check (calc_version >= 1),
  -- dates of the birth year matching the basic snapshot with the animal shown (route, at save; design 3 §3.10)
  narrowing smallint check (narrowing between 1 and 366),
  show_details boolean not null default false,
  hide_animal boolean not null default false,
  published jsonb,
  published_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users on delete set null,
  primary key (page_id, slot),
  -- A record comes with its key id and the values every record yields; without one, nothing computed remains.
  check (case when birth_data_enc is null
    then birth_data_key_id is null and calc_version is null and narrowing is null and published is null and not has_time and not has_place and notes = '{}'
      and num_nulls(western_sign, moon_sign, rising_sign, vn_year, vn_month, vn_day, vn_hour) = 7
    else num_nonnulls(birth_data_key_id, calc_version, narrowing, western_sign, vn_year, vn_month, vn_day) = 7 end),
  check ((published is null) = (published_at is null)),
  check (has_place or not has_time), -- a time needs its place (validBirth)
  check (has_time or (rising_sign is null and vn_hour is null)),
  check (not has_time or vn_hour is not null)
);
alter table public.partner_profiles enable row level security;

-- The owner's page, or 42501; 55000 before Finish.
create function public.zodiac_owner_page() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  page uuid;
begin
  select m.page_id into page from public.memberships m where m.user_id = auth.uid() and m.role = 'owner';
  if page is null then
    raise exception 'not the owner of a page' using errcode = '42501';
  end if;
  if (select p.setup_completed_at from public.pages p where p.id = page) is null then
    raise exception 'setup is not finished' using errcode = '55000';
  end if;
  return page;
end
$$;
revoke all on function public.zodiac_owner_page() from public;

-- What guests would see of a partner if published now: the label, the basic values and, only with show_details, the
-- detailed ones; hide_animal leaves the Vietnamese values out (the reading then uses Western only). Never notes, never
-- the record. Null without a record.
create function public.zodiac_snapshot(z public.partner_profiles) returns jsonb
language sql immutable set search_path = '' as $$
  select case when z.birth_data_enc is not null then jsonb_build_object('slot', z.slot, 'label', z.label,
    'calc_version', z.calc_version, 'western_sign', z.western_sign,
    'vn_year', case when not z.hide_animal then z.vn_year end,
    'details', case when z.show_details then jsonb_build_object('moon_sign', z.moon_sign, 'rising_sign', z.rising_sign,
      'vn_month', case when not z.hide_animal then z.vn_month end, 'vn_day', case when not z.hide_animal then z.vn_day end,
      'vn_hour', case when not z.hide_animal then z.vn_hour end) end) end
$$;
revoke all on function public.zodiac_snapshot(public.partner_profiles) from public;

-- Both slots, labelled with the page's names until saved. enc is the ciphertext as hex for the route to open; it never
-- leaves the route.
create function public.owner_zodiac() returns jsonb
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
          'show_details', z.show_details, 'hide_animal', z.hide_animal, 'narrowing', z.narrowing,
          'published_at', public.iso_utc(z.published_at),
          -- changes not published: the draft's snapshot differs from what guests see
          'changed', public.zodiac_snapshot(z) is distinct from (z.published - 'consent')) end
      order by s.slot))
    from public.pages p cross join generate_series(1, 2) s(slot)
    left join public.partner_profiles z on z.page_id = p.id and z.slot = s.slot
    where p.id = page
    group by p.id);
end
$$;
revoke all on function public.owner_zodiac() from public;
grant execute on function public.owner_zodiac() to authenticated;

-- Saves one partner: the label, the two guest choices and the birth record by mode (keep: the stored record stays; clear: the record and every
-- computed value go, and so does the partner's published snapshot, so a withdrawal reaches guests at once; set: the
-- sealed record and its chart, shown to guests only at the next Publish). base_version null expects no row yet. Answers the
-- owner_zodiac() snapshot, or null (conflict). page is the id the route sealed the record for (associated data): another
-- page, or none with a record, is refused, so a record never lands under a page it does not open for.
create function public.owner_save_partner(page uuid, slot int, base_version int, label text, mode text, birth jsonb,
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
  -- Only a sealed record is bound to a page; keep and clear may send none.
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
    return null; -- saved elsewhere since the draft's read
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
      published = case when owner_save_partner.mode = 'clear' then null else z.published end,
      published_at = case when owner_save_partner.mode = 'clear' then null else z.published_at end
    where z.page_id = own and z.slot = owner_save_partner.slot;
  end if;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_save_partner.request_id);
  return public.owner_zodiac();
end
$$;
revoke all on function public.owner_save_partner(uuid, int, int, text, text, jsonb, boolean, boolean, uuid) from public;
grant execute on function public.owner_save_partner(uuid, int, int, text, text, jsonb, boolean, boolean, uuid) to authenticated;

-- Which system guests see first. Live for guests (not part of the snapshot): it reveals nothing.
create function public.owner_zodiac_system(system text, request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
begin
  if owner_zodiac_system.system is null or owner_zodiac_system.system not in ('western', 'vietnamese')
    or owner_zodiac_system.request_id is null then
    raise exception 'owner_zodiac_system needs western or vietnamese and a request id' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = own for update;
  if not exists (select 1 from public.settings_saves s where s.page_id = own and s.kind = 'zodiac'
      and s.request_id = owner_zodiac_system.request_id) then
    update public.pages p set zodiac_default_system = owner_zodiac_system.system where p.id = own;
    insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_zodiac_system.request_id);
  end if;
  return public.owner_zodiac();
end
$$;

-- Publish both partners in one transaction (data model §3.10 "Publication boundary"). versions are the draft's
-- {"1": v | null, "2": v | null}; any difference answers null (conflict). A partner whose snapshot narrows the
-- birthday to fewer than 14 dates (the basic count; 1 with details, whose day pillar fixes the date within the sun
-- sign's month of the shown year), with the animal shown and no consent, stops the whole Publish with
-- {"error": "narrowing", "partners": [{slot, days}]}; consent is recorded with that partner's snapshot. Nothing saved
-- answers {"error": "nothing_to_publish"}.
create function public.owner_zodiac_publish(versions jsonb, consent int[], request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
  narrow jsonb;
begin
  if jsonb_typeof(owner_zodiac_publish.versions) is distinct from 'object' or owner_zodiac_publish.consent is null
    or not owner_zodiac_publish.consent <@ array[1, 2] or owner_zodiac_publish.request_id is null then
    raise exception 'owner_zodiac_publish needs the versions, the consented slots and a request id' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = own for update;
  if exists (select 1 from public.settings_saves s where s.page_id = own and s.kind = 'zodiac'
      and s.request_id = owner_zodiac_publish.request_id) then
    return public.owner_zodiac();
  end if;
  if exists (select 1 from generate_series(1, 2) s(slot)
      left join public.partner_profiles z on z.page_id = own and z.slot = s.slot
      where z.version is distinct from (owner_zodiac_publish.versions ->> s.slot::text)::int) then
    return null; -- saved elsewhere since the draft's read
  end if;
  if not exists (select 1 from public.partner_profiles z where z.page_id = own and z.birth_data_enc is not null) then
    return jsonb_build_object('error', 'nothing_to_publish');
  end if;
  select jsonb_agg(jsonb_build_object('slot', z.slot, 'days', case when z.show_details then 1 else z.narrowing end) order by z.slot) into narrow
    from public.partner_profiles z
    where z.page_id = own and z.birth_data_enc is not null and (z.narrowing < 14 or z.show_details) and not z.hide_animal
      and z.slot <> all (owner_zodiac_publish.consent);
  if narrow is not null then
    return jsonb_build_object('error', 'narrowing', 'partners', narrow);
  end if;
  update public.partner_profiles z set
    published = public.zodiac_snapshot(z) || case when (z.narrowing < 14 or z.show_details) and not z.hide_animal and z.birth_data_enc is not null
      then jsonb_build_object('consent', true) else '{}'::jsonb end,
    published_at = case when z.birth_data_enc is not null then now() end
  where z.page_id = own;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_zodiac_publish.request_id);
  return public.owner_zodiac();
end
$$;

-- Unpublish clears both snapshots; the drafts stay.
create function public.owner_zodiac_unpublish(request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
begin
  if owner_zodiac_unpublish.request_id is null then
    raise exception 'owner_zodiac_unpublish needs a request id' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = own for update;
  if not exists (select 1 from public.settings_saves s where s.page_id = own and s.kind = 'zodiac'
      and s.request_id = owner_zodiac_unpublish.request_id) then
    update public.partner_profiles z set published = null, published_at = null where z.page_id = own;
    insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_zodiac_unpublish.request_id);
  end if;
  return public.owner_zodiac();
end
$$;

revoke all on function public.owner_zodiac_system(text, uuid), public.owner_zodiac_publish(jsonb, int[], uuid),
  public.owner_zodiac_unpublish(uuid) from public;
grant execute on function public.owner_zodiac_system(text, uuid), public.owner_zodiac_publish(jsonb, int[], uuid),
  public.owner_zodiac_unpublish(uuid) to authenticated;

-- O9 can now switch Zodiac (Q118: hidden until T3.9). Same rules as before otherwise.
create or replace function public.owner_save_sections(base_sections public.section_id[], sections public.section_id[], request_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid;
begin
  if owner_save_sections.base_sections is null or owner_save_sections.sections is null
    or owner_save_sections.request_id is null then
    raise exception 'owner_save_sections needs base flags, flags and a request id' using errcode = '22023';
  end if;
  select m.page_id into page from public.memberships m where m.user_id = auth.uid() and m.role = 'owner';
  if page is null then
    raise exception 'not the owner of a page' using errcode = '42501';
  end if;
  perform 1 from public.pages p where p.id = page for update;
  if exists (select 1 from public.settings_saves s where s.page_id = page and s.kind = 'sections'
      and s.request_id = owner_save_sections.request_id) then
    return public.owner_page();
  end if;
  if (select p.setup_completed_at from public.pages p where p.id = page) is null then
    raise exception 'setup is not finished' using errcode = '55000';
  end if;
  if (select array_agg(distinct b order by b) from unnest(owner_save_sections.base_sections) b)
      is distinct from (select array_agg(s.section order by s.section) from public.page_sections s
        where s.page_id = page and s.enabled) then
    return null; -- saved elsewhere since the draft's read
  end if;
  update public.page_sections s
    set enabled = s.section = 'home' or s.section = any (owner_save_sections.sections)
    where s.page_id = page;
  insert into public.settings_saves (page_id, kind, request_id) values (page, 'sections', owner_save_sections.request_id);
  return public.owner_page();
end
$$;

-- Guests see the published snapshots only, when the Zodiac section is live (otherwise no zodiac key); no snapshot gives
-- the E57 empty state (partners []). The consent flag stays with the owner.
create or replace function public.page_summary(page_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'theme', p.theme,
    'default_lang', p.default_lang,
    'sections', coalesce((
      select jsonb_agg(s.section order by s.sort_order) from public.page_sections s
      where s.page_id = p.id and s.enabled), '[]'::jsonb),
    'names', jsonb_build_array(p.label_a, p.label_b),
    'timezone', p.timezone,
    'languages_ready', (
      select coalesce(jsonb_agg(l order by l), '[]'::jsonb) from unnest(enum_range(null::public.lang)) l
      where (select count(*) from public.page_copy pc where pc.page_id = p.id and pc.lang = l and pc.published_text is not null)
        = (select count(*) from public.copy_keys)),
    -- Only the published snapshot (Q82): {key: {en, vi}}, a language absent where it is not set.
    'copy', coalesce((
      select jsonb_object_agg(c.key, c.texts) from (
        select pc.key, jsonb_object_agg(pc.lang, pc.published_text) texts from public.page_copy pc
        where pc.page_id = p.id and pc.published_text is not null group by pc.key) c), '{}'::jsonb),
    'home', (
      select jsonb_build_object('lang', h.published -> 'lang', 'body', h.published -> 'body',
        'lang_alt', h.published -> 'lang_alt', 'body_alt', h.published -> 'body_alt',
        'start_date', h.published -> 'start_date',
        'picks', coalesce((
          select jsonb_agg(jsonb_build_object('id', m.id, 'alt', m.alt, 'alt_alt', m.alt_alt, 'lang', mi.lang,
              'lang_alt', mi.lang_alt, 'width', m.width, 'height', m.height) order by s.pos)
          from public.home_shown_picks(p.id) s
          join public.media m on m.id = s.media_id
          join public.items mi on mi.id = m.item_id), '[]'::jsonb))
      from public.items h
      where h.page_id = p.id and h.kind = 'home' and h.status = 'published' and public.page_is_live(p.id, 'home')))
    || case when public.page_is_live(p.id, 'zodiac') then jsonb_build_object('zodiac', jsonb_build_object(
      'default_system', p.zodiac_default_system,
      'partners', coalesce((select jsonb_agg(z.published - 'consent' order by z.slot) from public.partner_profiles z
        where z.page_id = p.id and z.published is not null), '[]'::jsonb))) else '{}'::jsonb end
  from public.pages p
  where p.id = page_summary.page_id and public.page_is_live(p.id)
$$;
