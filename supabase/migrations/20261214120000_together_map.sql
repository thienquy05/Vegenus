-- Together map pins (T4.5; PRD Q63, Q150, Q175, Q180; design `.design/together/MAP.md`). A published milestone or
-- anniversary stands on one of 40 seeded slots of the drawing. The slot's x/y (basis points of the drawing) come from
-- layout v1 below and never change for that slot; a pin moves only by the owner's move. Unpublish keeps the slot,
-- delete frees it, Publish at capacity succeeds with no slot (the place stays in the list). Guests get x/y on
-- published Together rows only; reserved slots and the seed stay server-side.

-- Layout v1 (frozen: changing it needs a migration with compatibility tests). The seed is FNV-1a 32 over the page id
-- in lower case; each tier (4, 8, 28 slots) is rotated left by one seed byte, so pages differ and pins never move.
create function public.map_seed(page uuid) returns bigint
language plpgsql immutable strict set search_path = '' as $$
declare
  t text := lower(page::text);
  h bigint := 2166136261;
begin
  for n in 1..length(t) loop
    h := ((h # ascii(substr(t, n, 1))) * 16777619) % 4294967296;
  end loop;
  return h;
end
$$;

create function public.map_anchor(page uuid, slot int) returns int[]
language sql immutable strict set search_path = '' as $$
  select array[a[k + 1][1], a[k + 1][2]]
  from (select '{{2200,3850},{7800,3850},{2200,6150},{7800,6150},
    {3800,3850},{6200,3850},{3800,6150},{6200,6150},{3000,5000},{4600,5000},{5400,5000},{7000,5000},
    {2350,2650},{3000,2700},{3800,2580},{4600,2700},{5400,2580},{6200,2700},{7000,2590},{7800,2700},
    {3000,3850},{4560,3790},{5400,3850},{7000,3850},{2200,5000},{3800,5000},{6230,5090},{7800,5000},
    {2980,6260},{4600,6150},{5400,6150},{7000,6150},
    {2200,7300},{3000,7300},{3800,7300},{4600,7420},{5400,7300},{6200,7400},{7000,7300},{7800,7300}}'::int[] a) l,
  lateral (select case when map_anchor.slot < 4 then 0 when map_anchor.slot < 12 then 4 else 12 end s,
    case when map_anchor.slot < 4 then 4 when map_anchor.slot < 12 then 8 else 28 end n,
    case when map_anchor.slot < 4 then 0 when map_anchor.slot < 12 then 8 else 16 end sh) t,
  lateral (select t.s + (map_anchor.slot - t.s + ((public.map_seed(map_anchor.page) >> t.sh) & 255)::int % t.n) % t.n k) p
  where map_anchor.slot between 0 and 39
$$;

-- All three or none; non-null checks come first so a partial tuple cannot pass as UNKNOWN.
alter table public.items
  add column map_slot smallint, add column map_x smallint, add column map_y smallint,
  add constraint items_map_pin check (
    (map_slot is null and map_x is null and map_y is null)
    or (map_slot is not null and map_x is not null and map_y is not null and map_slot between 0 and 39
      and kind in ('milestone', 'anniversary') and array[map_x, map_y]::int[] = public.map_anchor(page_id, map_slot)));
create unique index items_map_slot on public.items (page_id, map_slot) where map_slot is not null;

-- The lowest free slot of a page, or null at capacity. Callers hold the page lock.
create function public.map_free_slot(page uuid) returns int
language sql stable set search_path = '' as $$
  select min(s) from generate_series(0, 39) s
  where not exists (select 1 from public.items i where i.page_id = map_free_slot.page and i.map_slot = s)
$$;

-- Existing published places, in order of first publication (then sort order, id), take the free slots up to 40.
create function public.items_map_backfill() returns void
language sql set search_path = '' as $$
  with todo as (
    select i.id, i.page_id, row_number() over (partition by i.page_id
      order by i.published_at nulls last, i.sort_order, i.id) n
    from public.items i
    where i.status = 'published' and i.kind in ('milestone', 'anniversary') and i.map_slot is null
  ), free as (
    select p.id page_id, s slot, row_number() over (partition by p.id order by s) n
    from public.pages p cross join generate_series(0, 39) s
    where p.id in (select page_id from todo)
      and not exists (select 1 from public.items i where i.page_id = p.id and i.map_slot = s)
  )
  update public.items i set map_slot = f.slot, map_x = (public.map_anchor(i.page_id, f.slot))[1],
    map_y = (public.map_anchor(i.page_id, f.slot))[2]
  from todo t join free f on f.page_id = t.page_id and f.n = t.n
  where i.id = t.id
$$;
select public.items_map_backfill();

-- Publish as before; a place with no slot takes the lowest free one in the same write. The page row is locked before
-- occupancy is read, so two publications on one page cannot take one slot (the unique index is the backstop). The lock
-- is NO KEY UPDATE: the three map writers queue behind each other, but an insert's foreign-key check on the page (KEY
-- SHARE, e.g. the first Home save holding a memory row) is not blocked, so no deadlock with a memory delete.
create or replace function public.owner_item_set_status(item_id uuid, expected_version int, status public.pub_status)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
  saved int;
  found_kind public.item_kind;
  free int;
begin
  if page is null then
    raise exception 'not allowed to edit items' using errcode = '42501';
  end if;
  if owner_item_set_status.status is null then
    raise exception 'owner_item_set_status needs a status' using errcode = '22023';
  end if;
  perform 1 from public.pages p where p.id = page for no key update;
  free := public.map_free_slot(page);
  update public.items i set status = owner_item_set_status.status,
      published = case when owner_item_set_status.status = 'published' then public.item_snapshot(i) end,
      published_at = case when owner_item_set_status.status = 'published' then coalesce(i.published_at, now())
        else i.published_at end,
      updated_by = auth.uid(),
      map_slot = case when owner_item_set_status.status = 'published' and i.map_slot is null
        and i.kind in ('milestone', 'anniversary') then free else i.map_slot end,
      map_x = case when owner_item_set_status.status = 'published' and i.map_slot is null
        and i.kind in ('milestone', 'anniversary') then (public.map_anchor(page, free))[1] else i.map_x end,
      map_y = case when owner_item_set_status.status = 'published' and i.map_slot is null
        and i.kind in ('milestone', 'anniversary') then (public.map_anchor(page, free))[2] else i.map_y end
    where i.id = owner_item_set_status.item_id and i.page_id = page and i.version = owner_item_set_status.expected_version
    returning i.version, i.kind into saved, found_kind;
  if found_kind = 'home' then
    -- Picks no longer in the draft were kept only for guests: either way guests stop seeing them.
    delete from public.home_picks hp where hp.item_id = owner_item_set_status.item_id and hp.position is null;
    update public.home_picks hp
      set published_position = case when owner_item_set_status.status = 'published' then hp.position end
      where hp.item_id = owner_item_set_status.item_id;
  end if;
  return saved; -- null: changed elsewhere, gone, or not this page's
end
$$;

-- Home has no Delete (Q144 default 7): a Home id answers like a stale or foreign one. Deleting frees the slot; the
-- page lock orders it against a publication reading occupancy.
create or replace function public.owner_item_delete(item_id uuid, expected_version int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
begin
  if page is null then
    raise exception 'not allowed to edit items' using errcode = '42501';
  end if;
  perform 1 from public.pages p where p.id = page for no key update;
  delete from public.items i
    where i.id = owner_item_delete.item_id and i.page_id = page and i.version = owner_item_delete.expected_version
      and i.kind <> 'home';
  if not found then
    return false;
  end if;
  insert into public.item_tombstones (id, page_id) values (owner_item_delete.item_id, page);
  return true;
end
$$;

-- O4's Move: a published pin to a free slot. {"version": n} on success, {"error": "taken"} when the slot is held
-- (by a place or a draft's reservation), null when the item is stale, gone, unpublished, slotless or not this page's,
-- or the slot is its own.
-- Layout data only: the published text and the Unpublished changes badge stay as they are.
create function public.owner_item_move_pin(item_id uuid, expected_version int, slot int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
  saved int;
  current_slot int;
begin
  if page is null then
    raise exception 'not allowed to edit items' using errcode = '42501';
  end if;
  perform 1 from public.pages p where p.id = page for no key update;
  select i.map_slot into current_slot from public.items i
    where i.id = owner_item_move_pin.item_id and i.page_id = page and i.version = owner_item_move_pin.expected_version
      and i.status = 'published' and i.map_slot is not null
    for update;
  if current_slot is null or owner_item_move_pin.slot is null or owner_item_move_pin.slot not between 0 and 39
    or owner_item_move_pin.slot = current_slot then
    return null;
  end if;
  if exists (select 1 from public.items i where i.page_id = page and i.map_slot = owner_item_move_pin.slot) then
    return jsonb_build_object('error', 'taken');
  end if;
  update public.items i set map_slot = owner_item_move_pin.slot,
      map_x = (public.map_anchor(page, owner_item_move_pin.slot))[1],
      map_y = (public.map_anchor(page, owner_item_move_pin.slot))[2], updated_by = auth.uid()
    where i.id = owner_item_move_pin.item_id
    returning i.version into saved;
  return jsonb_build_object('version', saved);
end
$$;

-- O4's Move plot: the 40 positions of the owner's page, in slot order (the seed stays server-side). Null when the
-- caller owns no page.
create function public.owner_map_anchors() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_agg(to_jsonb(public.map_anchor(public.owner_page_id(), s)) order by s)
  from generate_series(0, 39) s
  where public.owner_page_id() is not null
$$;

-- O4 sees every slot of its section, reserved ones included.
create or replace function public.owner_items_list(section public.section_id) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'kind', i.kind, 'status', i.status, 'lang', i.lang, 'title', i.title,
      'event_date', i.event_date, 'date_precision', i.date_precision, 'published_at', i.published_at,
      'unpublished_changes', i.published is not null and i.published is distinct from public.item_snapshot(i),
      'version', i.version, 'map_slot', i.map_slot, 'map_x', i.map_x, 'map_y', i.map_y)
    order by
      case when owner_items_list.section = 'memories' then i.event_date end desc nulls last,
      case when owner_items_list.section = 'memories' then i.sort_order end desc,
      case when owner_items_list.section <> 'memories' then i.event_date end asc nulls last,
      i.sort_order, i.id), '[]'::jsonb)
  from public.items i
  where i.page_id = public.owner_page_id() and i.section = owner_items_list.section
$$;

-- Guest reads: the published Together row carries {x, y}; everything else, and G3's item read, carries null.
alter type public.item_view add attribute map jsonb;

create or replace function public.list_items(page_id uuid, section public.section_id, after_sort numeric, after_id uuid)
returns setof public.item_view
language sql stable set search_path = '' as $$
  select i.id, i.kind, s.lang, s.title, s.body, s.lang_alt, s.title_alt, s.body_alt,
    s.event_date, s.date_precision, s.recurs_yearly, s.start_date, s.zodiac_system, s.zodiac_key, i.sort_order,
    public.item_media(i.id),
    case when i.map_slot is not null then jsonb_build_object('x', i.map_x, 'y', i.map_y) end
  from public.items i
  cross join lateral jsonb_populate_record(null::public.item_view, i.published) s
  where public.page_is_live(list_items.page_id, list_items.section)
    and i.page_id = list_items.page_id and i.section = list_items.section and i.status = 'published'
    and (list_items.after_id is null or (i.sort_order, i.id) > (list_items.after_sort, list_items.after_id))
  order by i.sort_order, i.id
  limit 50
$$;

create or replace function public.get_item(page_id uuid, item_id uuid) returns setof public.item_view
language sql stable set search_path = '' as $$
  select i.id, i.kind, s.lang, s.title, s.body, s.lang_alt, s.title_alt, s.body_alt,
    s.event_date, s.date_precision, s.recurs_yearly, s.start_date, s.zodiac_system, s.zodiac_key, i.sort_order,
    public.item_media(i.id), null::jsonb
  from public.items i
  cross join lateral jsonb_populate_record(null::public.item_view, i.published) s
  where i.id = get_item.item_id and i.page_id = get_item.page_id and i.status = 'published' and i.section = 'memories'
    and public.page_is_live(get_item.page_id, 'memories')
$$;

-- G4's re-read of one loaded place, same projection as the list (MAP.md: a row gone from the refreshed window counts
-- as withdrawn only when this comes back empty under continuing access).
create function public.get_together_item(page_id uuid, item_id uuid) returns setof public.item_view
language sql stable set search_path = '' as $$
  select i.id, i.kind, s.lang, s.title, s.body, s.lang_alt, s.title_alt, s.body_alt,
    s.event_date, s.date_precision, s.recurs_yearly, s.start_date, s.zodiac_system, s.zodiac_key, i.sort_order,
    public.item_media(i.id),
    case when i.map_slot is not null then jsonb_build_object('x', i.map_x, 'y', i.map_y) end
  from public.items i
  cross join lateral jsonb_populate_record(null::public.item_view, i.published) s
  where i.id = get_together_item.item_id and i.page_id = get_together_item.page_id and i.status = 'published'
    and i.section = 'together' and public.page_is_live(get_together_item.page_id, 'together')
$$;

create function public.guest_together_item(token text, item_id uuid) returns setof public.item_view
language sql stable security definer set search_path = '' as $$
  select * from public.get_together_item(public.token_page(guest_together_item.token), guest_together_item.item_id)
$$;
create function public.public_together_item(page_selector text, item_id uuid) returns setof public.item_view
language sql stable security definer set search_path = '' as $$
  select * from public.get_together_item(public.published_page(public_together_item.page_selector),
    public_together_item.item_id)
$$;
create function public.account_together_item(item_id uuid) returns setof public.item_view
language sql stable security definer set search_path = '' as $$
  select * from public.get_together_item(public.account_page(), account_together_item.item_id)
$$;

revoke all on function
  public.map_seed(uuid), public.map_anchor(uuid, int), public.map_free_slot(uuid), public.items_map_backfill(),
  public.owner_item_move_pin(uuid, int, int), public.owner_map_anchors(), public.get_together_item(uuid, uuid),
  public.guest_together_item(text, uuid), public.public_together_item(text, uuid), public.account_together_item(uuid)
from public;
grant execute on function public.owner_item_move_pin(uuid, int, int), public.owner_map_anchors(),
  public.account_together_item(uuid) to authenticated;
grant execute on function public.guest_together_item(text, uuid), public.public_together_item(text, uuid) to anon;
