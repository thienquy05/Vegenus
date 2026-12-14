-- T6.3 (Q190): a wish refused because the page's day is full says so. The refusal gains `page`: true when the page's 50
-- a day, or the visitors' 30 of them (T6.2), was among the limits reached, whichever limit decides the wait, so the
-- guest sees the page-full notice instead of the personal one. Both functions are otherwise unchanged; signatures and
-- grants stay.

-- 1. A wish by token or by a Published page's name (from 20261216120000_shared_budgets.sql).
create or replace function public.wish_post(token text, page_selector text, submission_id uuid, device_key bytea, ip_key bytea,
  display_name text, body text, lang public.lang, consent int) returns jsonb
language plpgsql set search_path = '' as $$
declare
  name text := public.wish_text(wish_post.display_name, 40, false);
  msg text := public.wish_text(wish_post.body, 500, true);
  page uuid;
  tz text;
  day_start timestamptz;
  day_end timestamptz;
  page_key bytea;
  d record;
  i record;
  page_hits int;
  visitor_hits int := 0;
  wait timestamptz;
  shared boolean;
  page_full boolean;
begin
  if octet_length(wish_post.device_key) is distinct from 32 or octet_length(wish_post.ip_key) is distinct from 32
    or wish_post.submission_id is null or wish_post.lang is null then
    raise exception 'a wish needs a submission id, a language and two 32-byte keys' using errcode = '22023';
  end if;
  -- (1) The page, locked, then named again under the lock, so a rotation, a visibility change or Wishes turned off
  -- that committed meanwhile wins, also over a stored submission (design 3 §3.9).
  page := case when wish_post.token is not null then public.token_page(wish_post.token) else public.published_page(wish_post.page_selector) end;
  if page is null then
    return null;
  end if;
  select p.timezone into tz from public.pages p where p.id = page for update;
  if page is distinct from (case when wish_post.token is not null then public.token_page(wish_post.token)
      else public.published_page(wish_post.page_selector) end)
    or not public.page_is_live(page, 'guestbook') then
    return null;
  end if;
  -- (2) A stored submission answers its first result and charges nothing (Q73).
  if exists (select 1 from public.guestbook_entries e where e.page_id = page and e.submission_id = wish_post.submission_id) then
    return '{"status": "sent"}';
  end if;
  -- (2b) Consent to the current notice (privacy design §4.1): missing or older stores and charges nothing, like a
  -- replay; the client unticks the box and asks again.
  if wish_post.consent is distinct from public.privacy_notice_version() then
    return '{"status": "needs_consent"}';
  end if;
  -- (3) Any bucket over its limit undoes them all and answers the latest expiry among the exceeded ones.
  select w.day_start, w.day_end into day_start, day_end from public.wish_day(now(), tz) w;
  page_key := sha256(uuid_send(page));
  begin
    select * into d from public.wish_bucket('wish_device', wish_post.device_key);
    select * into i from public.wish_bucket('wish_ip', wish_post.ip_key);
    delete from public.rate_limit_hits h where h.scope = 'wish_page' and h.key_hash = page_key and h.window_start < day_start;
    insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('wish_page', page_key, day_start)
      on conflict (scope, key_hash, window_start) do update set count = h.count + 1
      returning h.count into page_hits;
    if wish_post.token is null then
      delete from public.rate_limit_hits h where h.scope = 'wish_page_visitor' and h.key_hash = page_key and h.window_start < day_start;
      insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('wish_page_visitor', page_key, day_start)
        on conflict (scope, key_hash, window_start) do update set count = h.count + 1
        returning h.count into visitor_hits;
    end if;
    if d.hits > 3 or i.hits > 20 or page_hits > 50 or visitor_hits > 30 then
      wait := greatest(case when d.hits > 3 then d.ends end, case when i.hits > 20 then i.ends end,
        case when page_hits > 50 or visitor_hits > 30 then day_end end);
      shared := i.hits > 20;
      page_full := page_hits > 50 or visitor_hits > 30;
      raise exception 'rate limited' using errcode = 'VG429';
    end if;
  exception when sqlstate 'VG429' then
    return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from wait - now()))::int, 'shared', shared, 'page', page_full);
  end;
  -- (4) Stored pending; a token wish keeps its link version (design 1 §6).
  insert into public.guestbook_entries (page_id, display_name, body, lang, submission_id, author_kind, token_version, consent_version)
  values (page, name, msg, wish_post.lang, wish_post.submission_id,
    case when wish_post.token is not null then 'token' else 'visitor' end::public.author_kind,
    (select t.version from public.guest_tokens t
      where wish_post.token is not null and t.token_hash = sha256(convert_to(wish_post.token, 'UTF8')) and t.active),
    wish_post.consent);
  return '{"status": "sent"}';
end
$$;

-- 2. A Member's wish (from 20261210120000_member_signup.sql): the page's 50 only.
create or replace function public.account_guestbook_post(submission_id uuid, display_name text, body text, lang public.lang, consent int)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  name text := public.wish_text(account_guestbook_post.display_name, 40, false);
  msg text := public.wish_text(account_guestbook_post.body, 500, true);
  me uuid := auth.uid();
  page uuid := public.account_page();
  tz text;
  day_start timestamptz;
  day_end timestamptz;
  page_key bytea;
  a record;
  page_hits int;
  wait timestamptz;
  page_full boolean;
begin
  if account_guestbook_post.submission_id is null or account_guestbook_post.lang is null then
    raise exception 'a wish needs a submission id and a language' using errcode = '22023';
  end if;
  if page is null then
    return null;
  end if;
  select p.timezone into tz from public.pages p where p.id = page for update;
  if page is distinct from public.account_page() or not public.page_is_live(page, 'guestbook') then
    return null;
  end if;
  if exists (select 1 from public.guestbook_entries e where e.page_id = page and e.submission_id = account_guestbook_post.submission_id) then
    return '{"status": "sent"}';
  end if;
  if account_guestbook_post.consent is distinct from public.privacy_notice_version() then
    return '{"status": "needs_consent"}';
  end if;
  select w.day_start, w.day_end into day_start, day_end from public.wish_day(now(), tz) w;
  page_key := sha256(uuid_send(page));
  begin
    select * into a from public.wish_bucket('wish_account', sha256(uuid_send(me)));
    delete from public.rate_limit_hits h where h.scope = 'wish_page' and h.key_hash = page_key and h.window_start < day_start;
    insert into public.rate_limit_hits as h (scope, key_hash, window_start) values ('wish_page', page_key, day_start)
      on conflict (scope, key_hash, window_start) do update set count = h.count + 1
      returning h.count into page_hits;
    if a.hits > 3 or page_hits > 50 then
      wait := greatest(case when a.hits > 3 then a.ends end, case when page_hits > 50 then day_end end);
      page_full := page_hits > 50;
      raise exception 'rate limited' using errcode = 'VG429';
    end if;
  exception when sqlstate 'VG429' then
    return jsonb_build_object('status', 'rate_limited', 'retry_after', ceil(extract(epoch from wait - now()))::int, 'shared', false, 'page', page_full);
  end;
  insert into public.guestbook_entries (page_id, display_name, body, lang, submission_id, author_kind, account_id, consent_version)
    values (page, name, msg, account_guestbook_post.lang, account_guestbook_post.submission_id, 'account', me, account_guestbook_post.consent);
  return '{"status": "sent"}';
end
$$;
