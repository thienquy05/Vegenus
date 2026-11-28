-- T3.8b: the O18 wording editor's functions (data model §3.12; editable wording §2.2, §4). Owner only, after Finish
-- (the wizard owns the wording before it). Saves write drafts only; guests read published_text, which only publish
-- changes, all 54 rows at once under the page row lock.
-- ponytail: one page per owner (tenancy deferred, Q84); these take a page id when an owner can have several

-- copy_validate with an explicit trim set (otherwise unchanged from 20261204120000_wishes), so the browser's live check
-- (src/lib/wording.ts, String.prototype.trim) and the server trim the same characters whatever the database locale.
create or replace function public.copy_validate(key text, value text) returns text
language plpgsql stable set search_path = '' as $$
declare
  k public.copy_keys;
  t text;
  tokens text[];
  -- The edges trimmed: JavaScript's \s, as wish_text and the editor's trim(), spelled out so the database locale
  -- (ICU's \s also covers U+001C-U+001F and U+0085) cannot change it (T3.8b review).
  edges constant text := '^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$';
begin
  select * into k from public.copy_keys c where c.key = copy_validate.key;
  if not found then
    raise exception 'unknown wording key' using errcode = '22023';
  end if;
  t := regexp_replace(normalize(copy_validate.value, nfc), edges, '', 'g');
  if t is null or t = '' then
    return null;
  end if;
  -- Rule 2, with the C1 and bidi controls the name check refuses too (owner_save_page) and the Unicode line and
  -- paragraph separators.
  if t ~ '[\x01-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]' then
    raise exception 'wording is one line with no control characters' using errcode = '22023';
  end if;
  if t ~ '[<>]' or t ~* '(https?://|www\.|mailto:|javascript:)' then
    raise exception 'wording cannot hold markup or links' using errcode = '22023';
  end if;
  if regexp_replace(t, '\{[a-z_]+\}', '', 'g') ~ '[{}]' then
    raise exception 'wording has a malformed token' using errcode = '22023';
  end if;
  tokens := array(select m[1] from regexp_matches(t, '\{([a-z_]+)\}', 'g') m);
  if not tokens <@ k.allowed_tokens or not k.required_tokens <@ tokens then
    raise exception 'wording has a token this text does not allow, or misses a required one' using errcode = '22023';
  end if;
  -- The longest joined emoji is 10 code points, so 10 per allowed character bound the stored size without refusing
  -- valid text.
  if char_length(t) > 10 * k.max_len or public.perceived_length(t) > k.max_len then
    raise exception 'wording is longer than its cap' using errcode = '22023';
  end if;
  return t;
end
$$;

-- A field's version stands for its draft: only a draft change moves it (publishing or a no-op write does not), so a
-- screen that read before a publish does not meet a false conflict on its next save. The validate trigger runs first,
-- so a write that only changes spacing is not a change.
drop trigger page_copy_version on public.page_copy;
create trigger page_copy_version before update on public.page_copy
  for each row when (old.draft_text is distinct from new.draft_text) execute function public.bump_version();

-- Every key with its rules and examples, every field's draft, published text and version, and the page's revisions,
-- default language and partner names (the preview fills {partner_a}/{partner_b}).
create function public.owner_copy_get() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
  p public.pages;
begin
  if page is null then
    raise exception 'not the owner of a page' using errcode = '42501';
  end if;
  select * into p from public.pages where id = page;
  if p.copy_published_at is null then
    raise exception 'setup is not finished' using errcode = '55000';
  end if;
  return jsonb_build_object(
    'draft_rev', p.copy_draft_rev, 'published_rev', p.copy_published_rev, 'published_at', p.copy_published_at,
    'default_lang', p.default_lang, 'label_a', p.label_a, 'label_b', p.label_b,
    'keys', (select jsonb_agg(jsonb_build_object('key', k.key, 'group', k.group_id, 'max', k.max_len,
        'allowed', to_jsonb(k.allowed_tokens), 'required', to_jsonb(k.required_tokens),
        'example', jsonb_build_object('en', k.example_en, 'vi', k.example_vi)) order by k.sort_order)
      from public.copy_keys k),
    'fields', (select jsonb_object_agg(f.key, f.langs) from (
        select c.key, jsonb_object_agg(c.lang, jsonb_build_object('draft', c.draft_text, 'published', c.published_text,
          'version', c.version)) langs
        from public.page_copy c where c.page_id = page group by c.key) f));
end
$$;

-- changes: [{key, lang, text, version}], each field once; blank text clears. All or nothing. Answers
-- {status: saved, base_rev, draft_rev, rows} (base_rev: the revision before this save, so a screen that knew another one
-- has missed a save from elsewhere and must read again before it publishes), {status: conflict, rows} (the saved text of each field whose version moved;
-- nothing written) or {status: invalid, key, lang, rule} (the first field a rule refuses; nothing written). A stale
-- version whose saved text already equals the sent text is not a conflict, so a retry of a committed save is saved.
create function public.owner_copy_save(changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
  p public.pages;
  ch record;
  k public.copy_keys;
  stored text;
  tokens text[];
  wanted jsonb := '[]';
  conflicts jsonb := '[]';
  cur public.page_copy;
  changed boolean := false;
  base int;
begin
  if page is null then
    raise exception 'not the owner of a page' using errcode = '42501';
  end if;
  if jsonb_typeof(owner_copy_save.changes) is distinct from 'array'
    or jsonb_array_length(owner_copy_save.changes) not between 1 and 54
    or exists (select 1 from jsonb_array_elements(owner_copy_save.changes) e
      where jsonb_typeof(e) is distinct from 'object'
        or jsonb_typeof(e -> 'text') is distinct from 'string'
        or (e ->> 'lang') is distinct from 'en' and (e ->> 'lang') is distinct from 'vi'
        or coalesce(e ->> 'version', '') !~ '^[1-9][0-9]{0,8}$' or jsonb_typeof(e -> 'version') is distinct from 'number'
        or not exists (select 1 from public.copy_keys c where c.key = e ->> 'key'))
    or (select count(distinct (e ->> 'key', e ->> 'lang')) from jsonb_array_elements(owner_copy_save.changes) e)
      <> jsonb_array_length(owner_copy_save.changes) then
    raise exception 'owner_copy_save needs 1 to 54 distinct fields, each with a key, language, text and version'
      using errcode = '22023';
  end if;
  select * into p from public.pages where id = page for update;
  if p.copy_published_at is null then
    raise exception 'setup is not finished' using errcode = '55000';
  end if;
  base := p.copy_draft_rev;

  -- Validate every field first, with the same function the row trigger runs, and name the rule it broke.
  for ch in select e ->> 'key' as key, (e ->> 'lang')::public.lang as lang, e ->> 'text' as text,
      (e ->> 'version')::int as version, n
    from jsonb_array_elements(owner_copy_save.changes) with ordinality x(e, n) order by n loop
    begin
      stored := public.copy_validate(ch.key, ch.text);
    exception when sqlstate '22023' then
      select * into k from public.copy_keys c where c.key = ch.key;
      tokens := array(select m[1] from regexp_matches(ch.text, '\{([a-z_]+)\}', 'g') m);
      return jsonb_build_object('status', 'invalid', 'key', ch.key, 'lang', ch.lang, 'rule', case sqlerrm
        when 'wording is one line with no control characters' then 'control'
        when 'wording cannot hold markup or links' then 'markup'
        when 'wording has a malformed token' then 'token_malformed'
        when 'wording is longer than its cap' then 'too_long'
        else case when not tokens <@ k.allowed_tokens then 'token_unknown' else 'token_required' end end);
    end;
    select * into cur from public.page_copy c where c.page_id = page and c.key = ch.key and c.lang = ch.lang;
    if cur.version <> ch.version and cur.draft_text is distinct from stored then
      conflicts := conflicts || jsonb_build_object('key', ch.key, 'lang', ch.lang, 'draft', cur.draft_text, 'version', cur.version);
    end if;
    wanted := wanted || jsonb_build_object('key', ch.key, 'lang', ch.lang, 'text', stored, 'n', ch.n);
  end loop;
  if jsonb_array_length(conflicts) > 0 then
    return jsonb_build_object('status', 'conflict', 'rows', conflicts);
  end if;

  for ch in select w ->> 'key' as key, (w ->> 'lang')::public.lang as lang, w ->> 'text' as text
    from jsonb_array_elements(wanted) w loop
    update public.page_copy c set draft_text = ch.text
      where c.page_id = page and c.key = ch.key and c.lang = ch.lang and c.draft_text is distinct from ch.text;
    changed := changed or found;
  end loop;
  if changed then
    update public.pages set copy_draft_rev = copy_draft_rev + 1 where id = page returning * into p;
  end if;
  return jsonb_build_object('status', 'saved', 'base_rev', base, 'draft_rev', p.copy_draft_rev, 'rows', (
    select jsonb_agg(jsonb_build_object('key', c.key, 'lang', c.lang, 'draft', c.draft_text, 'version', c.version)
      order by (w ->> 'n')::int)
    from jsonb_array_elements(wanted) w
    join public.page_copy c on c.page_id = page and c.key = w ->> 'key' and c.lang = (w ->> 'lang')::public.lang));
end
$$;

-- Publishes every draft at once (one transaction, the page row lock). Answers {status: published, published_rev,
-- published_at, languages} (the languages now offered to guests, enum order), {status: conflict} (a save since the
-- screen's read: nothing published) or {status: default_incomplete}. A language other than the default may be
-- published incomplete: it stops being offered. Publishing a revision already published answers published again.
create function public.owner_copy_publish(expected_draft_rev int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  page uuid := public.owner_page_id();
  p public.pages;
begin
  if page is null then
    raise exception 'not the owner of a page' using errcode = '42501';
  end if;
  select * into p from public.pages where id = page for update;
  if p.copy_published_at is null then
    raise exception 'setup is not finished' using errcode = '55000';
  end if;
  if p.copy_draft_rev is distinct from owner_copy_publish.expected_draft_rev then
    return jsonb_build_object('status', 'conflict');
  end if;
  if p.copy_published_rev <> p.copy_draft_rev then
    if exists (select 1 from public.page_copy c where c.page_id = page and c.lang = p.default_lang and c.draft_text is null) then
      return jsonb_build_object('status', 'default_incomplete');
    end if;
    update public.page_copy c set published_text = c.draft_text
      where c.page_id = page and c.published_text is distinct from c.draft_text;
    update public.pages set copy_published_rev = copy_draft_rev, copy_published_at = now() where id = page returning * into p;
  end if;
  return jsonb_build_object('status', 'published', 'published_rev', p.copy_published_rev, 'published_at', p.copy_published_at,
    'languages', coalesce((select jsonb_agg(l order by l) from unnest(enum_range(null::public.lang)) l
      where not exists (select 1 from public.page_copy c where c.page_id = page and c.lang = l and c.published_text is null)),
      '[]'));
end
$$;

revoke all on function public.owner_copy_get(), public.owner_copy_save(jsonb), public.owner_copy_publish(int) from public;
grant execute on function public.owner_copy_get(), public.owner_copy_save(jsonb), public.owner_copy_publish(int) to authenticated;
