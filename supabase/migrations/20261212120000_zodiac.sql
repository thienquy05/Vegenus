-- T3.9a: the couple's Zodiac birth data, owner side (data model §3.10 with its "Encryption" and "Stored form" notes;
-- PRD E40, E33, Q46, Q47). The route validates the birth record, seals it with AES-256-GCM in server code and computes
-- the chart; this table stores only the ciphertext, its key id and the computed values. The database never sees a date,
-- time or place. Owner only (not the co-editor), after Finish; RLS on and no table grants: only these definer functions
-- reach the rows. Publish, the guest snapshot and the reference texts come with T3.9b and T3.9c.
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
    then birth_data_key_id is null and calc_version is null and not has_time and not has_place and notes = '{}'
      and num_nulls(western_sign, moon_sign, rising_sign, vn_year, vn_month, vn_day, vn_hour) = 7
    else num_nonnulls(birth_data_key_id, calc_version, western_sign, vn_year, vn_month, vn_day) = 6 end),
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

-- Both slots, labelled with the page's names until saved. enc is the ciphertext as hex for the route to open; it never
-- leaves the route.
create function public.owner_zodiac() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  page uuid := public.zodiac_owner_page();
begin
  return (select jsonb_build_object('page_id', p.id, 'default_system', p.zodiac_default_system, 'partners', jsonb_agg(
      case when z.slot is null then jsonb_build_object('slot', s.slot, 'label', case s.slot when 1 then p.label_a else p.label_b end,
          'version', null, 'enc', null)
        else jsonb_build_object('slot', z.slot, 'label', z.label, 'version', z.version, 'enc', z.birth_data_enc,
          'key_id', z.birth_data_key_id, 'has_time', z.has_time, 'has_place', z.has_place, 'calc_version', z.calc_version,
          'western_sign', z.western_sign, 'moon_sign', z.moon_sign, 'rising_sign', z.rising_sign, 'vn_year', z.vn_year,
          'vn_month', z.vn_month, 'vn_day', z.vn_day, 'vn_hour', z.vn_hour, 'notes', to_jsonb(z.notes),
          'show_details', z.show_details, 'hide_animal', z.hide_animal, 'published_at', public.iso_utc(z.published_at)) end
      order by s.slot))
    from public.pages p cross join generate_series(1, 2) s(slot)
    left join public.partner_profiles z on z.page_id = p.id and z.slot = s.slot
    where p.id = page
    group by p.id);
end
$$;
revoke all on function public.owner_zodiac() from public;
grant execute on function public.owner_zodiac() to authenticated;

-- Saves one partner: the label and the birth record by mode (keep: the stored record stays; clear: the record and every
-- computed value go; set: the sealed record and its chart). base_version null expects no row yet. Answers the
-- owner_zodiac() snapshot, or null (conflict). page is the id the route sealed the record for (associated data): another
-- page, or none with a record, is refused, so a record never lands under a page it does not open for.
create function public.owner_save_partner(page uuid, slot int, base_version int, label text, mode text, birth jsonb,
    request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  own uuid := public.zodiac_owner_page();
  current_version int;
  b jsonb := owner_save_partner.birth;
begin
  if owner_save_partner.slot is null or owner_save_partner.slot not in (1, 2) or owner_save_partner.request_id is null
    or owner_save_partner.mode is null or owner_save_partner.mode not in ('keep', 'clear', 'set')
    or (owner_save_partner.mode = 'set') <> (jsonb_typeof(b) is not distinct from 'object')
    or owner_save_partner.label is null
    or owner_save_partner.label ~ '[\x01-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|^\s|\s$' then
    raise exception 'owner_save_partner needs slot 1 or 2, a mode (a record only with set), a request id and a valid label'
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

  insert into public.partner_profiles as z (page_id, slot, label, updated_by) values (own, owner_save_partner.slot, owner_save_partner.label, auth.uid())
  on conflict on constraint partner_profiles_pkey do update set label = excluded.label, version = z.version + 1, updated_at = now(), updated_by = excluded.updated_by;
  if owner_save_partner.mode <> 'keep' then
    update public.partner_profiles z set
      birth_data_enc = decode(substr(b ->> 'enc', 3), 'hex'),
      birth_data_key_id = b ->> 'key_id',
      has_time = coalesce((b ->> 'has_time')::boolean, false),
      has_place = coalesce((b ->> 'has_place')::boolean, false),
      calc_version = (b ->> 'calc_version')::smallint,
      western_sign = (b ->> 'western_sign')::smallint,
      moon_sign = (b ->> 'moon_sign')::smallint,
      rising_sign = (b ->> 'rising_sign')::smallint,
      vn_year = (b ->> 'vn_year')::smallint,
      vn_month = (b ->> 'vn_month')::smallint,
      vn_day = (b ->> 'vn_day')::smallint,
      vn_hour = (b ->> 'vn_hour')::smallint,
      notes = coalesce(array(select jsonb_array_elements_text(b -> 'notes')), '{}')
    where z.page_id = own and z.slot = owner_save_partner.slot;
  end if;
  insert into public.settings_saves (page_id, kind, request_id) values (own, 'zodiac', owner_save_partner.request_id);
  return public.owner_zodiac();
end
$$;
revoke all on function public.owner_save_partner(uuid, int, int, text, text, jsonb, uuid) from public;
grant execute on function public.owner_save_partner(uuid, int, int, text, text, jsonb, uuid) to authenticated;
