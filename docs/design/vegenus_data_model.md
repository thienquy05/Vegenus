# Design 3: Data model

**Status:** v1.2, **Approved by the owner 2026-10-28 (Phase 0 sign-off).** v1.0 approved 2026-10-23; v1.1-v1.2 add invite codes, Members, subscribers, visitor wishes, the 24-hour limits and editable wording (§3.12). Facts marked **unverified** are checked before the feature that needs them is built. No code. Tables and columns are a contract for Phase 1 migrations, not SQL.
**Date:** 2026-10-22
**Inputs:** PRD §3.1, §4.3, §5, §9.2, §12 (Q15, Q17, Q27, Q29, Q30, Q34, Q35, Q38, Q39); design 1 (`vegenus_token_flow.md`) §3, §5, §10, §11; design 2 (`vegenus_screens.md`) "What this tells the data model"; plan §1, §3, §4.
**Supersedes:** the sketch in plan §4. Changes from it are listed in §2.
**Privacy:** placeholders only. No real names, dates, emails, tag IDs or tokens appear in the schema, seed data or tests.
**Single-source rule:** decisions stay in PRD §12. New questions raised here are Q42–Q45.

---

## 1. Principles

1. **Tenant column everywhere.** Every row carries `page_id`. The only exceptions are rows that belong to a user who is bound to exactly one page (§3.6), operational tables that hold no page content (§3.8), and the shared Zodiac reference tables (§3.11) and the wording key table (§3.12). Cross-table references that stay inside a page use **composite foreign keys** `(id, page_id)`, so the database itself refuses a row that points into another page.
2. **Deny by default (PRD §4.3, design 1 §9).** Row-level security (RLS) is on for every table. The `anon` role has **no** table privileges. Guests reach data only through the `public_*`, `guest_*` and `account_*` functions (design 1 §5.1). The owner account reaches rows through RLS policies keyed on `memberships` (a "Member" in this document is always a registered guest, Q79).
3. **Publication boundary.** Content has `draft | published`; guestbook entries have `pending | approved | rejected`; media has an upload `state`. Guest functions return only published, approved and ready rows in enabled sections (E28).
4. **Unguessable identifiers.** Primary keys are random UUIDs (`gen_random_uuid()`), never sequences, because some of them appear in guest URLs.
5. **Minimum personal data.** No raw IP address and no raw guest token is stored anywhere. Guests' birthdays are never collected. The partners' own birth dates are stored only encrypted (§3.10, Q46). Emails are stored only where sending needs them (§3.7).
6. **Overwrite check.** Every editable row has an integer `version` that a trigger increments. An update must name the version it read; zero rows updated means "changed by someone else" (E15, screen O5).
7. **Text hygiene.** Every user-visible text column is stored in Unicode NFC (a check constraint compares the value with its normalised form, E12) and has a length cap. For non-media writes, the proposed UTF-8 byte cap is 32 KiB per user-controlled text field after normalization and 64 KiB for the raw request body before parsing; smaller existing field limits still apply. Apply field caps in the database too, including direct `authenticated` function calls. Reject excessive input with a clear error, never truncate; verify the limits accommodate ordinary maximum-length EN/VI and emoji before implementation. Binary media uploads use their separate reservations and limits (§3.4).

## 2. Changes from the plan §4 sketch

| Change | Reason |
|---|---|
| One `items` table with a `kind` column replaces separate `memories`, `milestones`, `anniversaries` (and later `places`) tables | Media then needs one foreign key, not a polymorphic link. Guests get one publication predicate and one overwrite rule. Per-kind rules are check constraints (§3.3). Alternative in §8 |
| `pages.enabled_sections` becomes a `page_sections` table | New sections (Zodiac, later places) are new rows, not schema changes |
| `invites` table removed | Closed registration (Q30) and one shared account (Q35) leave nothing to invite. The `co_editor` role stays in `memberships` |
| `token_shown_at` moves from `pages` to `guest_tokens.shown_at` | It describes one token version, not the page |
| `profiles_zodiac` (guest signs) replaced by `partner_profiles` (§3.10) | Owner correction 2026-10-22: Zodiac is about the couple's own birth data, not the guests' |
| New operational tables: `rate_limit_hits`, `job_runs`, `storage_deletions` | Rate limits shared across serverless instances, the keep-alive heartbeat, and media deletion that survives failures |

## 3. Tables

Types are PostgreSQL. `tstz` = `timestamptz` (stored in UTC). Every table also has `created_at tstz not null default now()` unless noted.

### 3.1 Pages and sections

**`pages`**
| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | random |
| `theme` | enum `theme_id` (`a_dreamy`, `b_cosmic`, `c_cozy`, `d_elegant`), nullable, no default | The owner's optional suggested theme (null: none); each guest chooses their own on the first visit (Q128). PRD §6.2; new themes add enum values |
| `default_lang` | enum `lang` (`en`, `vi`) | |
| `visibility` | enum `visibility` (`private`, `token_only`, `published`) | the row is created **`private`**; the setup wizard's final step sets the owner's choice (the wizard offers `token_only` as its default, S3) in the same transaction as the wording acceptance (§3.12). A page that has not finished setup is therefore never visible to guests |
| `label_a`, `label_b` | text | 1–40 chars, NFC; how the page names the two partners; fill `{partner_a}` / `{partner_b}` (§3.12). Required before setup can finish |
| `copy_draft_rev`, `copy_published_rev`, `copy_published_at` | int, int, tstz null | wording revisions and first-publication time (§3.12); `copy_published_at` null keeps every guest read closed |
| `timezone` | text | IANA name, required. O3 fills it from the owner's browser and lets them change it. Used by the counter and reminders (E14) |
| `vanity_name` | text null, unique | Only routed while `visibility = published`; kept but inert otherwise. Every name a page has used stays reserved for it in `page_vanity_names` (T3.1p, Q155-Q157); when the page is deleted each leaves only a SHA-256 fingerprint in `retired_vanity_names` (no `page_id`), so no other page can ever take it (Q159) |
| `setup_completed_at` | tstz null | Null = O2 shows "Set up your page" |
| `version`, `updated_at` | int, tstz | §1.6 |

**`page_sections`** (PK `page_id, section`)
| Column | Type | Rule |
|---|---|---|
| `page_id` | uuid FK `pages` on delete cascade | |
| `section` | enum `section_id` (`home`, `memories`, `together`, `guestbook`, `zodiac`) | `places` is added after core |
| `enabled` | bool | default **false** (PRD §4.1: sections off until enabled) |
| `sort_order` | smallint | navigation order |

All five rows are created with the page, so "enabled" is never inferred from a missing row.

### 3.2 Owner accounts and guest tokens

**`memberships`** (PK `page_id, user_id`)
| Column | Type | Rule |
|---|---|---|
| `page_id` | uuid FK `pages` on delete cascade | |
| `user_id` | uuid FK `auth.users` on delete cascade | |
| `role` | enum `owner_role` (`owner`, `co_editor`) | partial unique indexes: one `owner` per page, and one owner page per user (Q117), so the owner functions find exactly one page; `co_editor` is reserved and unused (Q35): both partners use the one owner account |

A trigger refuses a user who already has a `guest_accounts` row, and the `guest_accounts` trigger refuses an owner account: one auth user is either an owner account or a Member (registered guest), never both (E33).

**`owner_settings`** (PK `user_id`): `ui_lang lang`, `tour_seen_version smallint default 0` (O13, Q40). One row for the shared account (Q35).

**`guest_tokens`**
| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `page_id` | uuid FK `pages` on delete cascade | |
| `version` | int | unique `(page_id, version)`; rotation writes `max + 1` |
| `token_hash` | bytea, unique | SHA-256 of the raw token (design 1 §3). The raw token is never stored |
| `active` | bool | partial unique index `(page_id) where active`: one live token, so concurrent rotations resolve to one (design 1 §3.2) |
| `request_id` | uuid, unique | idempotency key from the O8 request: a retry returns "already rotated", not a second token |
| `shown_at` | tstz null | null = O8 shows "link not shown yet" with Rotate again |
| `deactivated_at` | tstz null | set in the same transaction as the new row |
| `created_by` | uuid FK `auth.users` | |

### 3.3 Content: `items`

| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK; unique `(id, page_id)` | target of composite FKs |
| `page_id` | uuid FK `pages` on delete cascade | |
| `kind` | enum `item_kind` (`home`, `memory`, `milestone`, `anniversary`, `zodiac_sign`; later `place`) | |
| `section` | `section_id`, generated from `kind` | `home→home`, `memory→memories`, `milestone/anniversary→together`, `zodiac_sign→zodiac`. Guest predicates join `page_sections` on it |
| `status` | enum `pub_status` (`draft`, `published`) | default `draft` |
| `published_at` | tstz null | set when first published |
| `lang` | `lang` | language of the main text |
| `title` | text null | 1–120 chars, NFC; required for every kind but `home`, which has none (the couple title is the partner names, Q144) |
| `body` | text null | ≤ 5,000 chars, NFC, plain text; `home`: the welcome note, ≤ 600 chars per language (`body`, `body_alt`; Q64, Q144) |
| `lang_alt`, `title_alt`, `body_alt` | null | optional second language (S12). Check: all null, or `lang_alt` set and different from `lang`. Missing alt falls back to the main text (E13) |
| `event_date` | date null | |
| `date_precision` | enum (`day`, `month`, `year`) null | design 2: memories may know only a month or a year. Stored as the first day of the period |
| `recurs_yearly` | bool default false | anniversaries only |
| `remind_owner` | bool default false | anniversaries only; feeds the reminder mail (S18) |
| `start_date` | date null | home only: the "together since" date for the counter |
| `zodiac_system`, `zodiac_key` | enum (`western`, `vietnamese`), text null | `zodiac_sign` items only: which sign this art is for (a Western sign or a Vietnamese animal); unique `(page_id, zodiac_system, zodiac_key)` |
| `sort_order` | numeric | owner reorder (O4); fractional so a move updates one row |
| `version`, `updated_at`, `created_by`, `updated_by` | | §1.6 |

Per-kind check constraints:
| Kind | Required | Must be null |
|---|---|---|
| `home` | `start_date` (optional) | `title`, `title_alt`, `event_date`, `recurs_yearly = false`, `zodiac_system`, `zodiac_key` |
| `memory` | `event_date`, `date_precision` | `start_date`, `zodiac_system`, `zodiac_key` |
| `milestone` | `event_date`, `date_precision` | `start_date`, `zodiac_system`, `zodiac_key` |
| `anniversary` | `event_date`, `date_precision = day` | `start_date`, `zodiac_system`, `zodiac_key` |
| `zodiac_sign` | `zodiac_system`, `zodiac_key` | dates |

Partial unique index: one `home` item per page.

**Home photos (T2.4, Q144).** Home stores no media of its own and has no `cover_media_id`: its 3-7 photos are picks of ready photos from the page's memories, in `home_picks` (`item_id`, `page_id`, `media_id`, `position` 0-6 in the draft, `published_position` 0-6 in what guests see; composite FKs to `items` and `media` on delete cascade, so a deleted photo drops out of both). At most seven picks; only a ready photo of one of the page's memories can be picked. A pick whose memory is unpublished stays in the owner's stack (hidden) and guests skip it. Publish copies the draft positions into `published_position`; Unpublish clears them. The cover is the first guest-visible pick. Owner functions: `owner_home_save`, `owner_home_get`, `owner_home_photos`; Publish and Unpublish through `owner_item_set_status`; `owner_item_delete` refuses Home (no Delete). Guests read the picks through `page_summary` (`home_shown_picks`: Home published in an enabled Home section, every ready photo picked, also of an unpublished memory (Q152), in `published_position` order; T3.1a).

**Counting and calendar rules** (E14), computed in the page's `timezone`, never the server's or the guest's:
- The start date is **day 1** (Q44). Counter = (today in `pages.timezone` − `start_date`) + 1.
- Before the start date has begun in that time zone, guests see no counter at all; the owner's dashboard shows "counter starts on [DATE]" (Q44).
- A yearly anniversary on 29 February falls on **28 February** in other years (Q42). The same rule applies to reminder mail.

**Zodiac art (Q39).** The owner's sign characters are content, not code: each is a `zodiac_sign` item with one image in `media`, stored in the private bucket and served through signed URLs like any memory photo. This keeps the art out of Git (rule 3) and lets the owner replace it from the dashboard. Budget: ≤ 200 KB per image (display variant; Q91, the approved renders peak at 198 KB). Guests load only the images for the couple's signs in the system on screen (two images, two more if they switch systems), when the Zodiac section opens. Art can exist for both systems (12 Western signs, 12 Vietnamese animals). Until the owner uploads the art, built-in default art ships with the app from `assets/zodiac-sign/`: the 24 Codex WebP renders of the two owner-approved source sheets (Q91, approved with the Zodiac page 2026-10-24; image brief §4), listed in `assets/zodiac-sign/renders.json` at integration (T3.9; order and checks in design 6 §8). The 24 traced SVGs already in that folder are not the shipped art. Without art the section shows sign names only. These are the only image files the `privacy-scan` job allows outside placeholders (plan §12.2). The data the signs are computed from is in §3.10.

### 3.4 Media

**`media`**
| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK; unique `(id, page_id)` | |
| `page_id` | uuid FK `pages` on delete cascade | |
| `item_id` | uuid null | composite FK `(item_id, page_id)` → `items` on delete cascade. Null only while `state = uploading` |
| `kind` | enum (`photo`, `video`, `audio`) | |
| `state` | enum (`uploading`, `ready`, `failed`) | guests see `ready` only. Lifecycle and cleanup: upload admission below (E9) |
| `position` | smallint | order inside the item |
| `width`, `height`, `duration_ms` | int null | from the processed file |
| `alt`, `alt_alt` | text null | ≤ 300 chars, NFC; accessibility text in each language |
| `created_by` | uuid FK `auth.users` | |

A guest never sees an original upload: EXIF and location are stripped and the file is re-encoded in the browser before upload (FR7, E7), and only processed variants are stored.

**`media_variants`** (PK `media_id, variant`)
| Column | Type | Rule |
|---|---|---|
| `media_id` | uuid FK `media` on delete cascade | |
| `page_id` | uuid | composite FK with `media_id` |
| `variant` | enum (`thumb`, `display`, `poster`, `full`, `video`, `audio`) | `poster` for video (click-to-play, plan §3); `video` is the compressed clip and uses the 50 MB `video` class below (Q27); `full` is for photos only |
| `storage_key` | text unique | bucket (size class, §3.4) plus `pages/<page_id>/media/<media_id>/<variant>`; random IDs only, never a file name |
| `mime` | text | allow-list (E8) |
| `bytes` | bigint | ≤ 50 MB (Q27, plan §3) |

**Upload admission with reservations.** Counting only finished files lets two uploads that start together both pass the check and together exceed the budget. So space is reserved when an upload starts.

`pages.storage_budget_bytes` (bigint): proposal 900 MB, leaving headroom under the 1 GB project limit (plan §3). One page exists today, so this is the whole project in practice.

**`upload_reservations`** (PK `media_id`)
| Column | Type | Rule |
|---|---|---|
| `media_id` | uuid FK `media` | |
| `page_id` | uuid | composite FK with `media_id` |
| `variants` | admitted list of `(variant, max_bytes)` | the only object paths this upload may write |
| `charged_bytes` | bigint | what the budget counts for this upload (rule below) |
| `write_until` | tstz | end of the write window: `created_at + 2 h 5 min` (Q135: hosted signed upload URLs last 2 hours and cannot be shortened; minted right after Begin, they expire before it) |

**Charging rule.** Every byte that may still be in a bucket is charged in exactly one place:

`used(page) = sum(media_variants.bytes) + sum(upload_reservations.charged_bytes) + sum(storage_deletions.bytes where done_at is null)`

Bytes **move** between those places inside one transaction and are never dropped in between:
- Complete: reservation → `media_variants` (real sizes).
- Cancel, expiry or refused Complete: reservation → `storage_deletions` rows (one per admitted path, charged at the reservation's per-path amount), then the reservation is deleted.
- Deleting finished media, directly or through an item or page cascade: a `before delete` trigger on `media_variants` inserts the `storage_deletions` row with the variant's recorded bytes in the same transaction, so the charge survives the cascade.
- The deletion worker sets `done_at` only after the storage API confirms the object is gone. Only then is the capacity free. A failing worker keeps the bytes charged, so replacement uploads cannot overfill the budget.

**Write fence.** Cancelling an upload does not stop a write that the storage service has already accepted, so its object could land after the worker has confirmed "absent" and freed the charge. So a deletion that comes from a cancelled, expired or refused upload is not attempted before its fence time:
- `storage_deletions.not_before = write_until + drain`. After `write_until` no **new** write is allowed: URLs can be minted only in the 5 minutes after Begin (the insert policy, T2.3b) and last 2 hours, so every token has expired by `write_until` (Begin + 2 h 5 min). `drain` is the longest time an accepted upload request can still take to finish; proposal 15 minutes, to be replaced by the provider's real maximum request duration. **Owner, 2026-11-10 (Q135): 15 minutes.** The maximum could not be verified (Q136: storage-api has no bound on an upload in progress); the owner kept 15 minutes and accepted the residual risk, with the daily reconcile as the safety net (below).
- After `not_before`, the worker deletes, then confirms absence, and only then sets `done_at`. Until then the bytes stay charged.
- Deletions of **finished** media are fenced the same way (`media_variants.write_until + drain`, Codex review of T2.3a): the upload URL of a finished file stays valid until its window ends, so the emptied path could be written again.
- The daily reconcile remains the safety net: any object without a row is enqueued and charged at its real size, a recorded size that differs from the real file is corrected, and an alert is raised (T2.3c).
- **Phase 2 gate, decided by the owner (Q136, 2026-11-11):** the gate asked for (a) a verified maximum time in which an accepted upload can still complete, or (b) a provider-confirmed way to cancel one. Neither exists: storage-api puts no bound on an upload in progress, and hosted proxy limits are not documented. The original fallback was to **never release** the charge of a cancelled, expired or refused upload. The owner chose instead to release it after the 15-minute drain and accept the residual risk.
- **Residual risk (accepted, Q136):** the budget invariant is **no longer absolute**. A write accepted before its token expired that is still running past `write_until + drain` can land after its charge was freed. It is charged again by the first successful reconcile whose orphan scan runs after it has landed (a run that is already scanning can miss it); while the daily job fails or does not run there is no deadline. Today a failed run is only logged and a missed run is not detected at all, so **uploads do not ship before T2.5's alerting** (job failure alert, heartbeat and missed-run alert); until then this safety net is unmonitored. Per affected upload the uncharged amount is at most the sum of its admitted class limits (a video: clip 50 MiB + poster 2 MiB + optional thumbnail 300 KiB, about 52.3 MiB); across uploads the excess is the sum over every affected upload. An empty path seen later is still **not** a fence and never frees a charge on its own.

| Step | Function | What happens, in one transaction holding the page row lock |
|---|---|---|
| Begin | `owner_upload_begin(page_id, kind, variant sizes)` | First, lazily expire: any reservation of this page past `write_until` moves to `storage_deletions` (so expiry does not wait for the daily job). Then compute `used` by the charging rule. Refuse if any variant is over its class limit or `used + charged > budget` (E10). Otherwise insert `media` (`uploading`) and the reservation, and return signed upload URLs for the admitted paths only |
| Complete | `owner_upload_complete(media_id)` | First the route checks every file by its bytes (Q148): `owner_upload_files(media_id)` lists the reservation's files with the type storage recorded and whether each is written; any file not written answers incomplete before a read; each file is read under the owner's session (a photo whole, video and sound their first 64 bytes) and must match its type, a photo must hold a real frame header (not decoded to pixels), and a photo must carry no Exif, XMP or IPTC block before the image data (the browser removes any its own JPEG encoder adds); a refused file cancels the upload (`failed`, files queued). Then the database: refuse if no reservation exists or `now() > write_until` (late completion). Read the **real** object sizes from storage metadata, never sizes the browser claims. Any object whose recorded type its bucket does not allow (`invalid_file`, Q141) or over its admitted `max_bytes` (`too_large`): refuse, mark `failed`, move the charge to `storage_deletions`. Otherwise insert `media_variants` with the real sizes, delete the reservation, set `ready` |
| Cancel | `owner_upload_cancel(media_id)` | Mark `failed`, move the charge to `storage_deletions` |
| Delete media | `owner_media_delete(media_id)`, or an item/page delete | Variant rows are deleted; the trigger moves each one's bytes to `storage_deletions` |
| Deletion confirmed | storage deletion worker | Sets `done_at` when the object is confirmed gone; capacity is freed only now. `failed` media rows with no pending deletions are then removed (E9) |
| Expire | Daily job (and lazily in Begin) | Same as Cancel for reservations past `write_until` |
| Reconcile | Daily job | Compare the bucket's real bytes under `pages/<page_id>/` with variants plus charged reservations. Objects with no row are enqueued for deletion; any mismatch raises an alert. Object sizes are in `storage.objects.metadata ->> 'size'` (**verified 2026-11-10**, Supabase docs) |

**What a reservation charges.** If storage can enforce each object's size at write time (below), `charged_bytes` = the declared sizes. If it cannot, `charged_bytes` = the sum of the **class limits** of the admitted variants, the most the client could write, so the budget still holds in the worst case. Class limits (proposal, one private bucket per class so the bucket's own maximum file size enforces them): `thumb` 300 KB, `display` and `poster` 2 MB, `full` 8 MB, `audio` 10 MB, `video` 50 MB (Q27). Bucket-level size and type limits: **verified 2026-11-10** (Supabase docs through context7: an upload that breaks a bucket's `file_size_limit` or `allowed_mime_types` is rejected). Whether a storage policy sees the object's size at insert is still unverified, so `charged_bytes` = the class limits (T2.3a).

O10's meter shows used plus charged. Egress cannot be measured from the database; its source for the 60%/80% warnings is the vendor's usage data (**unverified** how it is read on the free plan; check in Phase 2).

**Storage policies.** Private buckets, one per size class. No `anon` policy, and **no general owner write policy**: the owner cannot upload to an arbitrary path under the page prefix.
- **Insert** is allowed only for a path listed in an existing reservation of the caller's page, before `write_until`, and only once (no update or upsert policy, so an admitted object cannot be overwritten with a bigger one). If the storage policy can see the object's size at insert, it also requires size ≤ the admitted `max_bytes` (**unverified**; this decides the charging rule above).
- **Delete** is done by the storage deletion worker, not by the owner directly.
- **Read** by the owner (O5 previews, 2026-11-20): the select policy `media_owner_read` admits a path only when a `media_variants` row of a page the caller owns names it, or a live upload reservation (before `write_until`) of that page lists it (`owner_media_readable`; the reservation part since Q148, so Complete can check the bytes). So deleted media whose file waits for the worker, another page's files and stray objects stay unreadable; co-editors read nothing yet. The item route signs one-hour preview URLs with the owner's session (no secret key). Reading lets the owner download, list and copy their own finished files through the Storage API; there is still no update or delete policy, so a file is still written once (a copy into an admitted path within the mint window is Q141).
- Guests never touch the buckets; they get signed URLs (5 minutes, Q29) after the publication checks. Postgres cannot sign, so `guest_media` (and later `public_media` / `account_*`) returns the admitted `{bucket, path}` and the server signs exactly those (Q149, T3.1a).

**Table writes go through functions only.** The owner has **no** direct insert, update or delete on `media`, `media_variants` or `upload_reservations`. Changes go through `owner_upload_begin/complete/cancel`, `owner_item_save(..., alts)` (alt text, written under the item's version, 2026-11-20; position has no route yet) and `owner_media_delete` (enqueues the files). So a direct API call cannot create a `ready` media row or change a recorded size.

### 3.5 Guestbook

**`guestbook_entries`**
| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `page_id` | uuid FK `pages` on delete cascade | |
| `display_name` | text | 1–40 chars, NFC (Q34c). Snapshot at posting time, so it survives account removal |
| `body` | text | 1–500 chars, NFC, plain text (Q34c, E11) |
| `lang` | `lang` | |
| `status` | enum `entry_status` (`pending`, `approved`, `rejected`) | default `pending`; only the owner changes it (O7) |
| `submission_id` | uuid | client-generated once per composed wish; unique with `page_id`; makes retries idempotent (§3.9) |
| `author_kind` | enum (`token`, `account`, `visitor`) | `visitor` = a wish from someone with no token or account on a Published page (Q78, design 1 §10.2) |
| `token_version` | int null | required when `author_kind = token` (design 1 §6: kept after rotation); null for `visitor` and `account` |
| `account_id` | uuid null FK `guest_accounts` on delete set null | set when `author_kind = account` |
| `moderated_at`, `moderated_by` | null | |

Guests never read this table. `guest_guestbook_list`, `account_guestbook_list` and `public_guestbook_list` return only `display_name`, `body`, `lang`, the approval date, and `id` and `created_at` as the keyset cursor (§6) of `approved` rows; a guest does not see their own pending message (Q34d).

### 3.6 Guest accounts (P1; phase B email, Q37/Q38)

Created by the migrations of the feature that needs them, not in Phase 1.

**`guest_accounts`** (PK `user_id`)
| Column | Type | Rule |
|---|---|---|
| `user_id` | uuid FK `auth.users` on delete cascade | one auth user, one page |
| `page_id` | uuid FK `pages` on delete cascade | |
| `display_name` | text null | 1–40 chars; prefills G6 |
| `tour_seen_version` | smallint default 0 | G9 once per account (Q40); devices without an account use local storage, nothing in the database |
| `created_at` | tstz | the signed-up date O15 shows (T3.6a) |

Cap (Q38, default 50): the verification function locks the `pages` row, counts and inserts in one transaction, so concurrent verifications cannot pass the cap (design 1 §10).

**`pending_registrations`**
| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `page_id` | uuid FK on delete cascade | |
| `email` | text | needed to send the link; deleted at expiry or consumption (§5) |
| `display_name` | text null | 1–40 chars, NFC, from G22; shown on the confirmation page and copied to `guest_accounts.display_name` at `join_verify`; immutable during resend |
| `updates_opt_in`, `consent_version`, `consent_at` | bool, smallint, tstz null | No initial submitter consent is accepted. On the mailbox holder's confirmation POST, persist the checkbox value (default false), consent version and time atomically with the transition to `confirming`; retries and recovery reuse that value. Copy it to `email_prefs` only on successful verification |
| `address_hash` | bytea | HMAC of the address; equals `invite_codes.reserved_for_hash` of the reserved code |
| `auth_user_id` | uuid null | generated and persisted in phase a of `join_verify`, before any Auth call: the id of the Auth user created for this registration (also carries `user_metadata.registration_id`). Only this user may be reused or deleted by the registration flow; never an owner account, a Member or any other user |
| `state` | enum (`pending`, `confirming`, `cancelled`) | `confirming` after phase a of `join_verify`; deletion or failed revalidation marks it `cancelled`, prohibiting finalization. Recovery finishes confirmation or durable Auth cleanup (§3.8) |
| `link_secret_hash` | bytea unique | SHA-256 of the current single-use link secret; replaced on every resend, so only the newest link works |
| `resend_count` | smallint default 0 | at most 3 resends per reservation (rate limits §3.8 still apply) |
| `invite_code_id` | uuid FK `invite_codes`, **unique** | one registration per code; deletion must not cascade past a confirming registration before its Auth cleanup is durable (§3.8) |
| `expires_at` | tstz | equals `invite_codes.reserved_until`; **not** extended by a retry of a live reservation. A lapsed row is deleted when the code is reserved again, so a new window always starts with a new row |

**`invite_codes`** (Q79; created with the feature, design 1 §10.3)
| Column | Type | Rule |
|---|---|---|
| `id` | uuid PK | |
| `page_id` | uuid FK `pages` on delete cascade | |
| `code_hash` | bytea unique | `HMAC-SHA-256(server secret, normalised code)`; the code (10 Crockford base32 characters, about 50 bits) is shown to the owner once and never stored; a keyed hash because 50 bits could be brute-forced offline from a stolen table with a plain hash |
| `state` | enum (`open`, `reserved`, `redeemed`, `revoked`) | default `open`; transitions only through `join_register`, `join_verify`, `owner_revoke_invite_code`; expiry is evaluated at use |
| `label` | text null | 0–40 chars, owner's private note; never a real name in docs or fixtures |
| `expires_at` | tstz null | optional |
| `reserved_until` | tstz null | Earlier of `now() + 30 min` and the invite's `expires_at` when set. A lapsed reservation counts as `open` only while the invite itself remains valid |
| `reserved_for_hash` | bytea null | HMAC of the registering address, so a reservation cannot be hijacked by another address |
| `redeemed_user_id` | uuid null FK `auth.users` on delete set null | set at `join_verify` |
| `created_at`, `redeemed_at` | tstz | |

Cap rule: `count(guest_accounts) + count(invite_codes where state in (open, reserved) and not expired) <= cap` (default 50), checked under the `pages` row lock at generation and at verification. T3.6a: the cap is one constant (`members_cap()`, 50); the code's hash is `HMAC-SHA-256(VEGENUS_HMAC_SECRET, "invite:" + normalised code)`, kept apart from the email recipient hash; a `guest_accounts` row can be deleted only while its Auth id waits in `auth_deletion_outbox` (only `owner_remove_members` puts it there); the owner's invite list adds `member_user_id`, the live Member a redeemed code belongs to, or null.

Guest accounts hold no Zodiac data: the Zodiac section is about the couple, not the guest (§3.10, owner 2026-10-22).

### 3.7 Email (S18; phase A = owner only, phase B = guests; Q37)

| Table | Columns | Notes |
|---|---|---|
| `page_email_settings` (PK `page_id`) | `reminder_lead_days smallint` 1-30 (default 7, owner 2026-11-28), `digest_enabled bool` (default true), `version` (moves only when the owner changes a setting), `last_wish_digest_at` (T3.10) | O14. The recipient is the owner account's own email from `auth.users`, not a copy |
| `email_prefs` (PK `user_id`, FK `guest_accounts`) | `thank_you bool`, `updates bool` (default false, Q81), `consent_version smallint null`, `consent_at tstz null`, `unsubscribed_at tstz null` | phase B only |
| `email_subscriptions` (Q81, S19a) | `id`, `page_id`, `email` (readable; needed to send), `address_hash` unique per page, `state` (`pending`, `active`, `unsubscribed`), `confirm_secret_hash`, `confirm_expires_at` (24 h), `unsubscribe_secret_hash`, `locale`, `source` (`wish`, `interaction`, `settings`), `consent_version smallint`, `consent_at`, `confirmed_at`, `created_at` | no account; the address is personal data: RLS with no anon access, never in logs, analytics or Git. Cap 50 active per page, checked at confirmation under the page row lock. Pending rows purge after 24 h |
| `page_email_settings` addition | `notify_subscribers bool` (default false), `last_digest_at tstz null` | owner switch in O14; the digest job compares newly published items to `last_digest_at` |
| `email_suppressions` (PK `address_hash`) | `reason` (`bounce`, `complaint`, `unsubscribe`), `created_at` | `address_hash` = HMAC-SHA-256 with a server secret, so a stolen table does not list addresses (E39) |
| `email_log` | `id`, `page_id`, `dedupe_key text unique` (`reminder:<item>:<date>`, `wish_digest:<page>:<local date>`, `test:<uuid>`; reused as the provider's `Idempotency-Key`), `template`, `recipient_hash`, `status` (`queued`, `sent`, `failed`, `suppressed`), `attempts` (0-2: one retry), `wish_count` (digest only, so a retry sends the same message), `provider_id`, `created_at`, `sent_at` | never stores the address, the body, a token or memory text (design 1 §11). The daily cap (90, one constant, under the provider's 100 a day) counts today's `queued` and `sent` rows per UTC day across all pages (the provider quota is per account); subscription confirmations stop at 50, the updates digest at 70, Member mails at 80, the owner's own mail at 90 (T6.2); O14 shows the same number as "Used today" (T3.10) |

### 3.8 Operational tables (no page content; no `anon` or owner access)

| Table | Columns | Use |
|---|---|---|
| `rate_limit_hits` (PK `scope, key_hash, window_start`) | `count int` | Limits shared across serverless instances: token exchange per IP, guestbook posts (Q34c, Q43), registration per IP and per address, login. `key_hash` = HMAC of the IP, device or address with a server secret; raw IPs are never stored. "Device" means a random ID in a second HttpOnly cookie that our server sets on the first request that needs it: token exchange, or, for a visitor with no token, the first load of the Wishes route or the first posting request on a Published page; it is reused afterwards and identifies nothing outside this site. Guestbook (Q75, Q78): 3 posts per device per rolling 24 h (the window starts at the first post and resets 24 h later, not at midnight); a per-IP bucket, also a rolling 24 h window, with a higher limit because a venue shares one address (**20, Q78**, one configured constant); 50 per page per day in `pages.timezone`. Signed-in accounts use a per-account bucket of 3 per 24 h instead of device and IP (§3.9). The IP check is disclosed: G6 carries a one-line note that the network address is checked briefly to stop spam and is not stored, and a blocked guest gets a plain message with the wait time (guests on shared event Wi-Fi share one IP, so they must know why they are waiting) |
| `job_runs` | `id`, `job`, `started_at`, `finished_at`, `result` (`200`, `200-deletion-failed`, `503`), `expired`, `orphans`, `resized`, `deleted`, `failed` (counts; no personal data, no `page_id`). Written only by `worker_job_record` (T2.5a, Q145 3, 4, 12) | Keep-alive heartbeat and missed-run alert (plan §3), reminder and digest dispatch |
| `storage_deletions` | `storage_key` PK, `page_id` (no foreign key, so rows survive a page delete), `bytes`, `requested_at`, `not_before` (write fence, §3.4), `attempts`, `done_at` | Outbox: a delete of a page, item, media or upload enqueues its files; the server deletes them through the storage API and retries on failure (E16). Rows not yet `done` stay charged against the budget (§3.4). Repeated failures raise an alert |
| `auth_deletion_outbox` | Auth user id, source registration or Member id, state, attempts, timestamps; no FK cascading from page, invite, registration or guest account | Durable, idempotent cleanup intent, created before those rows can disappear. No email, password or token. Worker retries and alerts on failure; mark complete only after the Auth service confirms the exact user is absent. No owner or unrelated Auth user may be deleted. |

**Account and page deletion:** only a trusted owner deletion function may remove a Member; direct `guest_accounts` deletion is denied. In the page-locked transaction, revoke access immediately, enqueue the exact Member Auth id, and then remove the page-bound row. Page deletion similarly records every Member id and every `confirming` registration's recorded Auth id before cascading; invite purge cannot discard a confirming registration without the same durable cleanup. Serialize deletion with registration phase transitions: mark confirming work cancelled so no account can be finalized, retain a cleanup intent until any in-flight Auth creation is resolved, and prevent reuse of the id while cleanup is pending. The worker verifies the id belongs to that Member or registration and has no owner membership before deletion; never use email matching to select a user. Provider failures leave the intent retryable and visible to the owner. Verify the Auth API and race handling in Phase 1 using dummy identities before shipping this flow.

### 3.9 Trusted write path for guests

**Problem.** The guest **read** functions are callable by `anon`, which is fine: reads carry no rate risk beyond the vendor's own limits, and a 256-bit token cannot be guessed. But if `guest_guestbook_post` were also callable by `anon`, a token holder could call the database API directly and skip the per-device and per-IP limits, because only our server knows the device cookie and the IP. Passing those values as arguments from the browser would not help: the caller could change them.

**Decision.** Every guest function that **writes** is not executable by `anon` or `authenticated`. It is executable only by a dedicated database role, `vegenus_server`:
- `vegenus_server` is a login role with `EXECUTE` on the write functions and the rate limiter only. It has no table privileges, does not bypass RLS, and is not the service role (plan §1 stays true).
- Its credentials are a server-only environment variable. The browser never holds them; only the server's guest-write module uses them, and a lint rule forbids importing that module anywhere else.
- The server connects as this role through the vendor's shared pooler with the username `vegenus_server.<project-ref>` (Supabase documents custom-role logins this way; checked in the docs 2026-10-28, live check when the hosted project exists). The migration creates the role `NOLOGIN`; login and password are set per environment by hand, never in Git. If neither works, there is **no service-role fallback** (PRD §4.3 and plan §1 keep the service role off guest paths; their one exception signs Storage URLs for paths `guest_media` has admitted, Q149, and is no write path): the guest-write features wait, and the alternative goes to the owner as a PRD §12 question before any code uses it.

Write functions behind `vegenus_server`: `guest_guestbook_post`, `public_guestbook_post` (Published page, no credential, Q78: the same three buckets with a higher IP bucket, 20 per rolling 24 hours, because a venue shares one address; visitors use at most 30 of the page's 50 a day, T6.2), `join_register` (replaces `guest_register`; reserves the invite code atomically), `subscribe_request`, and the rate limiter used by the token exchange, code check and login routes. These are the writes made **without** a verified identity, where the server's device and IP keys are the only basis for limits.

**Guest-account writes keep the database-verified identity.** A connection as `vegenus_server` carries no user identity, so routing account writes through it would need the server to assert "this is user X", a new trust boundary. Instead:
- `account_guestbook_post` and `account_profile_set` stay executable by `authenticated` only and take **no user id argument**. They read the identity from `auth.uid()`, which the database derives from the guest's own session token after verifying its signature. The server passes the guest's session token through; it never names the user.
- Inside the function, in one transaction with the page row lock: an active `guest_accounts` row for `auth.uid()` must exist, the page must not be Private, then the limits are applied atomically as in the steps above, keyed on the **account** instead of device and IP: 3 posts per 24 h per account (Q75), plus the shared 50 per page per day. A direct API call with the same session hits the same limits, because the identity is verified, not claimed. Accounts are email-verified and capped at 50 per page (Q38), so per-account limits stand in for the IP check.
- Removal of the account row or setting the page Private stops the next call (design 1 §5.1).
- Nothing in these functions uses session-level settings, so pooled connections cannot leak one request's identity into another. Any setting a future function needs must be `set local` (transaction-scoped) and covered by a pooled-request test.

**Signature.** `guest_guestbook_post(token, submission_id, device_key, ip_key, display_name, body, lang, consent)`; `public_guestbook_post(page_selector, submission_id, device_key, ip_key, display_name, body, lang, consent)` (`consent`: the privacy notice version the guest ticked; any other answers "needs consent" with nothing stored or charged, privacy design §7, T3.2c) (design 1 §10.2); `account_guestbook_post(submission_id, display_name, body, lang)`. **Idempotency (Q73):** `guestbook_entries.submission_id` (uuid, unique per page) is generated once per composed wish by the form. Order inside every posting function, in one transaction: (1) authorize the caller and lock the page row; (2) look up `(page_id, submission_id)`: if an entry exists, return its original result and consume no quota (so concurrent duplicates queue behind the lock and the second sees the first, and a replay after access was revoked is refused at step 1); (3) only for a new submission, increment the buckets; (4) insert. A repeat never creates a second entry. The server computes `device_key` and `ip_key` as HMACs with a server secret; the database never sees a raw IP or device ID. Because only `vegenus_server` can call it, those keys cannot be forged by a guest.

**Atomic enforcement, inside the function, in one transaction:**
1. Validate the token (design 1 §4 step 4) and lock the page row (`for update`), so concurrent posts on one page queue behind each other.
2. Increment the three buckets in `rate_limit_hits`: device (3 per 24 h; Q75: the window starts at the first post and resets 24 h later, not at midnight), IP (24 h window from its first post, limit **higher than the device limit**, 20, Q78; the same value serves token guests and visitors with no credential), page (50 per day in `pages.timezone`), and for a visitor with no credential a fourth, the visitors' share of that page day (30, so tag guests and Members keep 20; T6.2). Each is `insert … on conflict do update … returning count`.
3. If any count is over its limit, roll back the whole transaction (so a refused post consumes nothing) and return `rate_limited` with `retry_after` seconds. `retry_after` is computed from **every** exceeded bucket and the latest expiry wins: the rest of the 24 h window for a device or IP bucket (their windows can start at different posts), the next local midnight in `pages.timezone` for the page bucket. The daily-limit notice shows that exact time (Q75). The answer also says `shared` (the IP bucket was among the exceeded ones, Q78) and, since T6.3 (Q190), `page` (the page's 50 or the visitors' 30 was among them, whichever decides the wait; also for a Member's post), so the guest sees the page-full wording instead of the personal one. Tests: page-only rejection returns the next midnight with `page`; a page refusal whose device window ends later keeps the device's wait and `page`; overlapping device and IP windows return the later expiry.
4. Otherwise insert the `pending` entry and commit.

The token exchange (`/api/guest/session`) keeps calling `guest_open` as `anon`. A direct caller can skip the per-IP limit on that route, which is accepted: it only reads, and guessing a token is infeasible (design 1 §1).

### 3.10 The couple's Zodiac data (owner correction 2026-10-22; P1, after core)

**What the section is.** The Zodiac section is about the **couple**. The two partners enter their own birth dates in the dashboard; the site computes each partner's signs in two systems and a reading of the relationship between them, and shows the result with the owner's character art. Guests view it like any other enabled section (Q49); they never type a birthday and never see the dates.

**Two systems (Q47, decided by Claude at the owner's request 2026-10-22; facts to be checked in the research step, §3.11):**

| | Western | Vietnamese (12 con giáp) |
|---|---|---|
| Calendar | Gregorian (solar) date | Vietnamese lunisolar calendar: the animal year starts at **Tết**, not 1 January, so a birthday in January or early February may belong to the previous animal year |
| What is computed | Sun sign (12), its element (Fire, Earth, Air, Water) and modality | Year stem and branch (can chi, e.g. Giáp Tý), the animal (Vietnamese set: Trâu not Ox, Mèo not Rabbit), and the year's element by nạp âm (mệnh: Kim, Mộc, Thủy, Hỏa, Thổ) |
| Inputs | Date; time and place for Moon and rising sign (below) | Date; time for the hour pillar (below) |
| Boundary handling | The Sun's ecliptic longitude computed for that year, not a fixed date table (fixed tables are wrong in some years, e.g. 19 Feb); a cusp note only when the sign change falls inside the local birth day and no time is given (E41; `assets/zodiac-sign/research.md` §1) | Tết date per year computed in UTC+7 from 1968, UTC+8 before (Q51); southern births 1968-1975 in UTC+8 with a note. Vietnam's Tết can differ from China's by a day or a month (1985: 21 Jan vs 20 Feb). Cross-checked 1920-1967 and 1984-2030 (Q52; research §3) |
| Relationship rules | Distance between the two signs on the wheel (same, 2 apart, 3, 4, 6 …) plus the element pair (e.g. Fire with Air, Earth with Water) | Branch relations: tam hợp (three harmonies), lục hợp (six pairs), tứ hành xung (four clashes), lục hại (six harms); plus the element relation between the two mệnh (sinh = nourishes, khắc = restrains, hòa = same) |

**Birth place and optional birth time (owner, 2026-10-22, extends Q47).** Inputs per partner: date (required), place (required with the time, otherwise optional), time (optional). What they add:

| Input present | Western adds | Vietnamese adds |
|---|---|---|
| Date only | Sun sign (above); Moon sign shown only when the Moon stays in one sign all day, otherwise "needs birth time" | Year, month and day pillars (can chi of each) |
| Date + time + place | Moon sign; rising sign (ascendant), which needs the exact local time and the place's latitude, longitude and time zone | Hour pillar (giờ sinh: the twelve two-hour branches, giờ Tý … giờ Hợi), completing the four pillars (tứ trụ) |
| Date + place (+ time) | The sky at birth (Q50): with a time, which planets and the Moon were above the horizon at the birthplace; without a time, values for local noon, marked approximate | — |

- **Place is chosen from a list shipped with the app** (Vietnamese provinces and cities plus major world cities, each with latitude, longitude and IANA time zone). No outside geocoding service ever receives a birthplace. The list's data source and licence are part of the research step.
- **Time** is stored as local clock time at the birthplace; historical time-zone changes (Vietnam has changed offset in the past) are resolved through the IANA database for that place and date (**to verify in research**).
- **Astronomy library** for the Moon and the ascendant: chosen in the research step. It must run on our server with no network calls, and its licence must allow this project (some well-known ephemeris libraries are AGPL or commercial; **check before choosing**). Installing it needs rule-1 approval.
- **Privacy:** birthplace and birth time are more sensitive than the date, so they are encrypted together with it (`birth_data_enc` below) and never shown to guests.

**What guests may see.** Derived values can give the birthday away even when the date itself is hidden: the year pillar fixes the year within a 60-year cycle, the day pillar then narrows it to a few dates, and the Moon sign narrows the sun-sign month to two or three days. So the guest view has two levels:

| Level | Values | Default |
|---|---|---|
| Basic | Sun sign and its element; Vietnamese year animal and mệnh. Reveals the birth **year** and a window of dates (below) | Shown when the owner publishes. Z1 says plainly: "Guests can work out the birth year from the animal and element" |
| Detailed | Moon sign, rising sign, month, day and hour pillars, the sky at birth and its line (Q50) | **Hidden.** Each partner's detailed values are published only if the owner ticks "show details to guests", after a warning: "Together these can reveal the exact birthday" |

**The basic window is not always a month.** Tết falls between about 21 January and 20 February, inside the Aquarius window and sometimes the Capricorn or Pisces one. For a birthday in those weeks, the sun sign plus the animal tells a guest which side of Tết it was, which can shrink the window to a few days. So at Publish the server computes, for each partner, how many dates in the birth year match the basic snapshot:
- **14 days or more** (proposal): publish as normal.
- **Fewer than 14 days:** Z1 shows a specific warning before publishing ("For [PARTNER_A], guests could narrow the birthday to N days"), and the owner chooses: publish anyway (ticked consent, recorded with the snapshot) or hide the Vietnamese animal and mệnh for that partner (the reading then uses the Western values only).

The relationship reading is composed from the published values only, so it never reveals more than the snapshot. The owner always sees everything in the dashboard.

How the lunar date is computed: an astronomical new-moon and solar-term algorithm run in our server code (new moons and solar terms from the astronomy library), with the rules in research §3: month 11 contains the winter solstice, the first month without a major solar term is the leap month. Reference offset UTC+8 before 1968 and UTC+7 from 1968 (Q51). Hồ Ngọc Đức's published description of this method could not be read (pages gone), so the rules come from research §3. Unit tests compare every Tết in 1920-1983 (Hong Kong Observatory tables, UTC+8; valid for births before 1968 and southern births 1968-1975) and 1984-2030 (Vietnamese table, UTC+7) with the calculator; years without a passing comparison, today UTC+7 years 1968-1983 (1976-1983 for southern births), show "calculated, not cross-checked" (Q52). Supported range 1920-2030. No outside service is called.

**Display:** the section shows both systems; the owner picks which one opens first, and guests switch between them. All text is EN/VI and labelled "for fun / theo quan niệm dân gian".

**`partner_profiles`** (PK `page_id, slot`)
| Column | Type | Rule |
|---|---|---|
| `page_id` | uuid FK `pages` on delete cascade | |
| `slot` | smallint, 1 or 2 | [PARTNER_A], [PARTNER_B] |
| `label` | text | 1–40 chars, NFC; how the section names this partner |
| `birth_data_enc` | bytea null | AES-256-GCM ciphertext of one record: date, optional local time, optional place id (Q46: kept). Encrypted and decrypted only in our server code; the database never sees the plain values |
| `birth_data_key_id` | text null | which key encrypted it (key rotation) |
| `has_time`, `has_place` | bool | so the dashboard and the reading know which results exist, without decrypting |
| *(derived, not stored)* | | **T6.1 (Q183, 2026-12-13):** the signs, pillars, notes, the disclosure count and the sky at birth are derived from the opened record in server code on each owner read and each Publish (`src/lib/zodiac/owner.ts`), and exist in plain text only inside `published`. Until T6.1 they were stored here at save (`western_sign`, `moon_sign`, `rising_sign`, `vn_year` to `vn_hour`, `notes`, `narrowing`, `calc_version`, `birth_sky`); the paragraphs below that describe them as stored are history, superseded by "Working copy (T6.1)" |
| `published` | jsonb null | **the only thing guests read**: a snapshot of `label`, the **basic** values and `calc_version`; the detailed values, `birth_sky` and the sky line (always composed from `birth_sky` and the reference texts, per language; the owner cannot reword it, Q82) are added only if the owner ticked "show details to guests" for that partner (Q50): planet positions alone pin the exact date. Guests render from the snapshot only, so a later draft change alters nothing until the next Publish. Never contains the date, time or place fields |
| `show_details` | bool default false | the opt-in above; copied into the snapshot at Publish |
| `published_at` | tstz null | null = nothing shown to guests yet |
| `version`, `updated_at`, `updated_by` | | §1.6 |

**Publication boundary.** Saving in Z1 changes only the working columns; guests keep seeing the last published snapshot until the owner presses Publish, which copies both partners' rows in one transaction (so guests never see one partner updated and the other not). Unpublish clears both snapshots. A raised `calc_version` changes what the route derives, so Z1 shows "changes not published"; it never republishes on its own (T6.1). This is the same draft/published rule as `items` (§1 principle 3).

Page-level: `pages.zodiac_default_system` enum (`western`, `vietnamese`).

Rules:
- **Owner only.** RLS: the owner reads and writes both rows; guests never touch the table. Guest, public and account functions read only the `published` snapshot (plus published art and the reference texts), **never** the working columns, the date or the ciphertext.
- **Derived for the owner, stored only when published (Q46, amended by T6.1, Q183).** Guest page loads read only the published snapshot; nothing is decrypted or recomputed for them. Each Z1 read and each Publish opens the record in the route and derives the values (T6.1), so a rule fix that raises `calc_version` (for example a corrected Tết table) needs no job and no re-entry, only the owner's next Publish.
- **Before this table exists,** design 1 §11's prerequisites for any stored birthday must be met: a unique random nonce per value, page id and slot as associated data, key backup and rotation, behaviour when the key is missing (show "date unavailable", never fail open), server-side validation, and no date in logs, analytics, error reports or emails.
- No external service (AI or otherwise) receives birth data (rules 1 and 3).

**Encryption (T3.9a, 2026-11-29; meets the prerequisites above and token flow §11).** `src/lib/zodiac/crypto.ts`.
- **Cipher:** AES-256-GCM in our server code (Node `crypto`), a fresh 12-byte random nonce per sealed value, a 16-byte tag. Stored as `nonce ‖ ciphertext ‖ tag` in `birth_data_enc`; the key id in `birth_data_key_id`. The plaintext is the validated record `{date, time?, place?}` (JSON) and nothing else.
- **Associated data:** `vegenus-birth:1:<key id>:<page id>:<slot>`, so a value copied to another page, slot or key id does not open. (Token flow §11 says "user id"; the row belongs to the page, not to whoever typed it, so the page id and slot bind it.)
- **Keys and rotation:** `VEGENUS_BIRTH_KEYS` = `id:base64key` entries separated by commas (32-byte keys, ids `[A-Za-z0-9_-]{1,32}`). The first entry seals; every listed entry opens what it sealed. To rotate: put the new key first, keep the old one listed, re-save until no row names the old id, then remove it. One malformed entry disables the whole list (a configuration error fails closed, never half-works).
- **Key backup:** the owner keeps a copy of `VEGENUS_BIRTH_KEYS` in their password manager; it lives in the Vercel environment and the local git-ignored `.env.local`, never in Git, CI or the database. Losing it loses the dates and everything derived from them (T6.1): guests keep the last published snapshot, Z1 shows "date unavailable" and Publish answers 503 until the owner re-enters the dates.
- **Missing key:** saving answers 503 and stores nothing (never plain text); reading shows "date unavailable" in Z1 with no derived value, and Publish answers 503 and publishes nothing (T6.1); guests keep the snapshot they read.
- **Validation:** server side before sealing (`validBirth`): a real calendar day 1920 to today (UTC, Q52's range ends 2030), time `HH:MM` only together with a place, a place id from the built-in list, no other field.
- **Not logged:** the routes never log a request or response body; no error, analytics or email carries the record. Only the owner's own session reads the decrypted record, through `no-store` answers.
- **Withdrawal and retention:** clearing a partner's birth data (Z1) sets the ciphertext and key id to null and the flags to false, and removes that partner's published snapshot in the same statement; deleting the page deletes the rows (cascade). There is no queue holding birth data. Deleted rows remain in the database provider's backups until those expire (provider retention, **unverified**); those copies hold the ciphertext and, for a published partner, the snapshot guests saw (corrected by T6.1: before it, the working copy's derived values were plain text too), and rotating the key out afterwards makes the ciphertext unreadable.

**Stored form (T3.9a decisions).** Signs are `smallint` 0-11 (0 Aries … 11 Pisces) and pillars `smallint` 0-59 (sexagenary index, 0 Giáp Tý … 59 Quý Hợi; stem `i % 10`, branch `i % 12`) instead of enums: Tý and Tỵ share an ASCII spelling, and an index needs no mapping. `vn_year`, `vn_month`, `vn_day`, `vn_hour` replace `vn_year_can`, `vn_year_chi`, `vn_month_can_chi`, `vn_day_can_chi`, `vn_hour_chi`; mệnh is derived from `vn_year` by nạp âm and not stored. `notes text[]` holds the stated caveats (`cusp`, `south_calendar`, `not_cross_checked`, `hour_boundary`, `old_clock`). `hide_animal` stores the owner's choice for a birthday near Tết. `birth_sky` was created with the sky at birth (T4.4, below). Conventions (Claude's defaults, research §2 open choices): the month pillar follows the **lunar** month (as Vietnamese calendars print it; a leap month takes its month's pillar), and the day pillar changes at **23:00**, the start of giờ Tý. Northern Vietnamese places before 1955 use the `Asia/Ho_Chi_Minh` clock history (Node's time zone data has no `Asia/Hanoi`); Vietnamese birth times before July 1955 get the `old_clock` note. The birthplace list zones Vietnamese places by the 17th parallel, because GeoNames tags them unevenly. Further conventions (T3.9a review, 2026-11-29): only the day and hour pillars move at 23:00; the year and month pillars and the animal follow the calendar date (a 23:30 birth on Tết eve keeps the old year). The lunar values use the birth's local calendar date (the date on the birth certificate), also for births abroad. The disclosure count takes a day as possible when the shown sun sign holds at any time of that local day. The owner's own session can call `owner_save_partner` directly and store values the route would not; that affects only their own page, and the route is the only supported writer. **For T3.9b:** clearing a partner's birth data also removes that partner's published values, so a withdrawal reaches guests at once instead of at the next Publish. `notes` stay out of the basic snapshot: a visible `cusp` note would tell guests the birthday is a sign-change day (one date), which the disclosure count does not model.

**Publish and the guest read (T3.9b, 2026-11-29).** `narrowing smallint` (1-366) is the disclosure count with the animal shown, computed by the route at save (`narrowing(birth, false)`) and stored, so Publish checks it without opening the record; hiding the animal leaves the data no year (the Moon sign without its year narrows nothing), so at least a sun-sign month (28+ dates) and no count is kept for it. Details with the animal shown are counted as 1 date (review, 2026-11-29): the day pillar's 60-day cycle fixes the date within the sun sign's month of the shown year. `zodiac_snapshot(row)` builds what guests would see: `{slot, label, calc_version, western_sign, vn_year, details}`, `vn_year` null when `hide_animal`, `details` (`moon_sign`, `rising_sign`, `vn_month`, `vn_day`, `vn_hour`; the Vietnamese ones null when `hide_animal`) only when `show_details`; never `notes`, `narrowing` or the record. `owner_zodiac_publish(versions, consent, request_id)` copies both snapshots in one statement on the draft's versions (any difference: conflict); a partner under 14 dates, or showing details, with the animal shown and no consent stops the whole Publish (`{error: "narrowing", partners: [{slot, days}]}`), and a consented one keeps `consent: true` inside its snapshot; nothing saved answers `nothing_to_publish`. `owner_zodiac_unpublish` clears both snapshots. `owner_zodiac()` adds each partner's `narrowing` and `changed` (the draft's snapshot differs from the published one, the Z1 "changes not published" badge) and the page's last `published_at`. `pages.zodiac_default_system` is set by `owner_zodiac_system` and read live by guests (it reveals nothing). Guests read through `page_summary`: a `zodiac` key, present only while the section is live, `{default_system, partners: [snapshot without consent]}`; no snapshot gives the E57 empty state. O9 can switch the section from T3.9 (`owner_save_sections` no longer refuses it; Q118).

**The sky at birth (T4.4, 2026-12-01).** Migration `20261213120000_birth_sky.sql`. `birth_sky jsonb` (an object, and only while a record exists: clearing the record clears it) is computed by the route from the opened record at save (`src/lib/zodiac/sky.ts`, astronomy-engine), beside the signs: `{approximate, moon: {phase 0-7, illumination, waxing, supermoon}, bodies: [{body, lon, sign, above?}], events: [...]}`, `above` only with a time and place, the Moon's phase, illumination and waxing computed from the stored Sun and Moon longitudes (so they add nothing finer), `lon` in whole degrees, cut down (so `sign = floor(lon / 30)` agrees with the chart, and the Moon fixes the birth time to at most about 2 hours, sometimes less: PRD Q179); no date, time, place or timestamp. `zodiac_snapshot` adds it inside `details`, so guests see it only when the partner shows details; a profile without a sky keeps its earlier snapshot exactly (no false "changed" badge). **Consent:** planet positions fix the exact date and year, so a partner showing details **with a sky** needs consent even with the animal hidden (counted as 1 date); before T4.4 a hidden animal left the details no year. **Older profiles:** Publish takes `skies` from the route, computed for each stored record whose sky is empty; the function fills only an empty sky, does not bump the version, and keeps the fill even when it then answers the 409 narrowing error, so the owner's next attempt sees the sky. Z1 re-reads the profiles after such a 409 when a reported partner showed details without a sky (the consent text then names the sky, drafts kept). `owner_zodiac()` returns `birth_sky` for Z1's 2D version (design 5 §5.4). The guest read is unchanged: `page_summary` carries the snapshot only. The sky's text (line, list, midday note) is composed in the browser from the stored values (`src/lib/zodiac/sky-text.ts`, no astronomy code in the guest bundle).

**Working copy (T6.1, 2026-12-13; PRD Q183).** Migration `20261215120000_zodiac_working_copy.sql`. `partner_profiles` keeps only `label`, the sealed record with its key id and `has_time`/`has_place`, the two guest choices, `published`/`published_at` and the version columns; every derived column was dropped (production held no real birth data yet, design 7 §6.5, so old tuples needed no rewrite). `owner_save_partner` stores only the record and its flags (other fields sent are ignored). `owner_zodiac()` returns the record for the route to open and each partner's `published` snapshot (without `consent`); the route (`src/lib/zodiac/owner.ts`) derives the chart, notes and sky for Z1 and marks `changed` by comparing what Publish would copy with that snapshot (the same rule as `zodiac_snapshot`; a mismatch could only show a wrong badge, never change what guests get). `owner_zodiac_publish(versions, consent, request_id, charts)` takes `{slot: chart}` for every stored record, the chart and sky derived at that Publish plus the disclosure count; `zodiac_chart_ok` checks the ranges the dropped columns held (signs 0-11, pillars 0-59, whole numbers, rising sign and hour pillar only with a time, the count 1-366, the sky an object) and a missing or malformed chart stops the whole Publish (22023). `zodiac_snapshot(row, chart)` builds the snapshot as before; a sky is always derived, so details always need consent (1 date). A record that does not open (key missing or retired) makes the route answer 503 `birth_key_missing` before the database. A profile saved before T4.4 or T6.1 publishes with freshly derived values at its next Publish, without another save.

### 3.11 Zodiac reference content (Q48)

**Decision (owner 2026-10-22):** research once, write the results down as stored content, and let the page render them. No runtime AI.

The meanings are the same for every couple, so this is **reference data**, not page content: it is not tenant data and has no `page_id` (an exception to §1 principle 1, listed in the schema lint). It is generic text we write ourselves from the researched sources (never copied), contains no personal data, and so lives in Git as reviewed seed files loaded by a migration.

| Table | Key | Content |
|---|---|---|
| `zodiac_ref_signs` | `(system, sign)` | Name, element, short traits; EN and VI |
| `zodiac_ref_relations` | `(system, relation)` | One short text per relation kind; EN and VI. Western: one per wheel distance (0–6) and one per element pair. Vietnamese: tam hợp, lục hợp, tứ hành xung, lục hại, neutral; and sinh, khắc, hòa for the mệnh pair |
| `zodiac_ref_sources` | `id` | Where each fact came from (title, URL, date read), so the content can be checked later |
| `zodiac_ref_sky` | `(kind, key)` | Q50 texts we write: the 8 Moon phase names, one line per planet-in-sign style, one per sky-event kind (below); EN and VI, labelled "for fun" |
| `zodiac_ref_meteor_showers` | `id` | Major annual showers (name EN/VI, active period, typical peak day, parent body), facts from the IMO-based list (research §5), our own wording; peaks move by a day or two between years, so the text says "around the peak" |

**Sky events near the birth date (Q50 rules, computed at save):** lunar or solar eclipse within 14 days; a planet conjunction or opposition within 3 days; Mercury or Venus greatest elongation within 3 days; equinox or solstice within 1 day; full or new Moon near perigee ("supermoon") within 1 day; a meteor shower active on the date (peak within 2 days called out). The library computes all but the showers (research §6). The composed line uses the two most notable events plus the Moon phase.

**3D (owner, 2026-10-22):** the sky at birth is the natural centre of the 3D scene (design 5): the Moon at its phase, the planets placed on the ecliptic ring at their stored longitudes, a meteor shower active on the date as an effect; nearby events (an eclipse within 14 days and so on) are named in the line only, not drawn (design 5 §5.2). If design 5's phone budget fails, the simple version is the text line plus a 2D Moon-phase picture. Reduced motion always gets the still version.

**How the reading is made "smart":** the server picks the relation kinds that apply to the two stored signs (for example "tam hợp" plus "Thủy sinh Mộc") and composes the reading from those texts in the guest's language. About 12 + 12 sign texts and about 30 relation texts cover every one of the 78 sign pairs in each system, instead of 156 hand-written pair essays. The owner can add a personal note under the reading as a normal item.

Access: read only through the Zodiac section's guest and public functions (deny by default still applies; no direct table access). Written only by migrations.

**As built (T3.9c, 2026-11-29): code, not tables.** The sign, relation and mệnh texts ship in `src/lib/zodiac/reference.ts` (generated from the reviewed `.design/zodiac` reference, EN and VI), and the guest page composes the reading from the published snapshot in the browser. Reason: the texts are the same for every page, carry no personal data and change only with a release, so a table, its seed migration and a read function would add a database round trip and a grant without protecting anything; the published snapshot already holds every value the reading needs. The reading rules: six tiles per system (each partner's sign or animal, the wheel distance or branch relation, the element pair or mệnh pair, each partner's element or mệnh); a hidden animal (`vn_year` null) forces Western; lục hợp, lục hại and lục xung are not used until a readable source is recorded (progress, research table). `zodiac_ref_sources` stays in `.design/zodiac/REFERENCE.md`; `zodiac_ref_sky` and `zodiac_ref_meteor_showers` move to Phase 4 with the sky at birth (Q50).

### 3.12 Editable wording (Q82; storage is core, the editor is P1)

**Split.** The storage, the validator, the seeding and one acceptance step are core Phase 2, because the owner's empty-to-live exit (PRD §10) cannot happen without them; the guest read path that returns `copy` is Phase 3; the `copy_published_at` guard on guest reads is built with the first guest read function in Phase 1. Core: `copy_keys`, `page_copy`, `copy_validate`, the `copy` and `languages_ready` fields of the open functions, and page creation, which **seeds both languages from the shipped examples as drafts only** (`published_text` stays null, `copy_published_at` null). The owner must then take one explicit action before any guest can see the page: in the setup wizard's last step (O3), "Use the suggested wording / Dùng lời văn gợi ý", which calls `owner_copy_accept_defaults()` (owner only; one transaction under the page row lock; publishes the seeded drafts of both languages, sets `copy_published_at`, refuses if any key is empty). This is the only way to first publication. Editing is separate and later: the full editor O18 and the other `owner_copy_*` functions are P1 after core and edit wording that is already published. This keeps Q82 intact: guests see only wording the owner saved and published. Texts and rules: [editable wording](vegenus_editable_copy.md) §2.1 and §2.2.

**`copy_keys`** (reference data, PK `key`; no `page_id`, a listed exception to §1 principle 1, like §3.11)
| Column | Type | Rule |
|---|---|---|
| `key` | text PK | one of the 27 keys, for example `home.greeting` |
| `group_id`, `sort_order` | text, smallint | O18 grouping and order |
| `max_len` | smallint | cap in user-perceived characters |
| `allowed_tokens`, `required_tokens` | text[] | subsets of `days`, `partner_a`, `partner_b`, `owner`, `count`; required is a subset of allowed |
| `example_en`, `example_vi` | text | the shipped examples (Q112), copied into every new page's drafts |

Seeded by migration with exactly the 27 rows of the table in editable wording §2.1 and the examples of its §3 (Q112: a database trigger cannot read app code). A database test checks every example against the same rules. `anon` and `authenticated` have no access; the validator and the open functions read it as definers.

**`page_copy`** (PK `page_id, key, lang`)
| Column | Type | Rule |
|---|---|---|
| `page_id` | uuid FK `pages` on delete cascade | |
| `key` | text FK `copy_keys` | the owner cannot create a key |
| `lang` | enum `lang` | |
| `draft_text` | text null | what the owner is editing; null = not set |
| `published_text` | text null | the only text guests read; null = not set |
| `version`, `updated_at` | int, tstz | §1.6: a save names the `version` it read; zero rows changed means "changed by someone else" (E15) |

All 54 rows (27 keys × 2 languages) are created with the page, with `draft_text` filled from the shipped examples and `published_text` null, so "not set" in the draft appears only after the owner clears a field, and is never inferred from a missing row. A trigger runs `copy_validate(key, text)` on every `draft_text` and `published_text` and stores what it returns (trimmed, NFC, null when blank) (rules 1 to 5 of editable wording §2.2: NFC, no control characters, no `<`/`>`/links, token allowlist and required tokens from `copy_keys`, cap). The caps are therefore enforced in the database, not only in the form.

**`pages` additions:** `copy_draft_rev int default 0` (incremented by every save or clear), `copy_published_rev int default 0`, `copy_published_at tstz null`. "Changes not published" is `copy_draft_rev > copy_published_rev`.

**Functions** (owner role only; Settings is owner-only; none takes a `page_id`, the page comes from the membership):
- `owner_copy_accept_defaults(visibility)` (core): publishes the seeded drafts as described in the split above and, in the same transaction, sets `pages.visibility` to the given value and `setup_completed_at`. Both succeed or neither does. Refused (T2.7): a visibility other than `token_only` (Q114), a page whose wording is already published (55000, "already set up"), a missing partner name (the examples use `{partner_a}` and `{partner_b}`) and an empty draft (22023). Invariant triggers (T2.7): `pages_wording_guard` refuses showing a page before its first publication and a default language incomplete in the published snapshot; `page_copy_guard` keeps the 54 rows until the page is deleted and refuses clearing a published default-language text of a published page; a clear shares the page row lock, so it cannot race a default-language change.
- `owner_copy_get()` returns every key with its group, cap, tokens and examples, every row's draft and published text and version, the draft and published revisions, the published time, the default language and the two partner labels (T3.8b; the screen counts set fields from the rows). Before Finish it refuses with 55000.
- `owner_copy_save(changes)` (T3.8b, `20261207120000_copy_editor`): 1 to 54 distinct `{key, lang, text, version}`, all or nothing under the page row lock. It validates each with `copy_validate` and names the rule broken (`{status: invalid, key, lang, rule}`, rule one of control, markup, token_malformed, token_unknown, token_required, too_long); a field whose version moved and whose saved draft differs from the sent text answers `{status: conflict, rows}` with each such field's saved draft (null when cleared) and version, writing nothing (never overwrite); otherwise it writes the changed drafts (null clears), bumps `copy_draft_rev` once if anything changed and answers `{status: saved, base_rev, draft_rev, rows}`. `base_rev` is the revision before the save, so a screen that last read another revision knows another session saved and reads again before publishing. A stale version whose saved text equals the sent text is saved, so a resend after a lost answer is safe.
- A field's `version` moves only when its `draft_text` changes (the `page_copy_version` trigger, narrowed in T3.8b): publishing and no-op writes leave it, so a screen that read before a publish meets no false conflict.
- `owner_copy_publish(expected_draft_rev)` runs in **one transaction** under the `pages` row lock: refuse if `copy_draft_rev <> expected_draft_rev` (another session saved; nothing published); re-validate every draft text; compute which languages the new snapshot would complete; refuse with `default_incomplete` if `pages.default_lang` would not be complete (T3.8b: the draft of the default language has an empty field; other drafts were validated on save and by the row trigger); otherwise copy `draft_text` into `published_text` for all 54 rows, set `copy_published_rev = copy_draft_rev` and `copy_published_at = now()`. Any failure rolls back everything, so guests see either the old snapshot or the new one, never a mixture.
- **Guest reads:** **every** `public_*`, `guest_*` and `account_*` read function (open, list, guestbook list, media URL minting, profile and Zodiac reads) **refuses (the generic not-available result) while `copy_published_at` is null**, whatever the visibility. They share one predicate, `page_is_live(page)`: visibility is not `private`, section enabled where relevant, and `copy_published_at` is not null. The open functions otherwise return `copy` (the published text of every key for each offered language) and `languages_ready`; they never return a `draft_text`. `{count}` values come from the same call's published and approved counts. A language is **offered** exactly when all 27 of its `published_text` values are set, so it is derived from the snapshot and cannot be stale. `languages_ready` lists the offered languages in enum order (T3.3, migration `offered_langs`). The wanted language (the G8 choice saved on the device, else the phone's) is known only to the browser, so the guest shell applies the rule: a wanted language that is not offered gives the default language, which is always offered once the page is visible.
- **Page rules:** `owner_set_visibility` refuses `token_only` and `published` while `copy_published_at` is null (a page cannot be shown to guests before its first wording publication; accepting the suggested wording is that publication); `owner_save_page` refuses a `default_lang` that is not complete in the published snapshot, once `copy_published_at` is set (with T2.7's invariant trigger). A publish that leaves a non-default language incomplete is allowed: that language drops out of the offered set at once and remembered guest choices fall back to the default.

Wording is public once published. It holds no token, no email address and no personal data of guests; the partner names in `{partner_a}` / `{partner_b}` come from `pages.label_a` and `pages.label_b` (core, 1–40 characters, NFC, entered in the first O3 step), not from Zodiac data, so wording works on a page with no Zodiac section; Z1 labels may default to them.

## 4. Relationships

```mermaid
erDiagram
  pages ||--o{ page_sections : has
  pages ||--o{ memberships : has
  pages ||--o{ guest_tokens : has
  pages ||--o{ items : has
  items ||--o{ media : has
  media ||--o{ media_variants : has
  pages ||--o{ guestbook_entries : has
  pages ||--o{ guest_accounts : has
  pages ||--o{ partner_profiles : has
  media ||--o| upload_reservations : reserves
  guest_accounts ||--o| email_prefs : has
  guest_accounts ||--o{ guestbook_entries : wrote
  pages ||--o{ pending_registrations : has
  pages ||--o| page_email_settings : has
  pages ||--o{ email_log : has
  pages ||--o{ page_copy : has
  copy_keys ||--o{ page_copy : defines
```

Deleting a page cascades to its page rows only after enqueuing storage keys and the Auth cleanup intents in §3.8. Removing a guest account deletes its profile and email preferences, enqueues Auth cleanup, and keeps its approved wishes under the name snapshot.

## 5. Access matrix

`—` = no access. "fn" = only through the named functions. RLS is enabled on every table, and `anon` and `authenticated` have no default table privileges; each grant below is explicit.

| Table | `anon` (visitor, token guest) | Member (guest account) | Owner | Co-editor (reserved, unused) | Service role |
|---|---|---|---|---|---|
| `pages` | fn (`public_open`, `guest_open`) | fn (`account_open`) | read through `owner_page()` (and its drafted wording through `owner_copy_drafts()`, Q124); create and update through `owner_save_page` (the first save creates the page with the caller's owner membership, only for an account an admin marked `page_creator` in its app metadata and never for an anonymous one, Q147; later saves name the `version` they read, Q116) / `owner_set_visibility` only (a trigger also enforces the wording invariants on any direct update) | read | admin jobs |
| `page_sections` | fn | fn | read through `owner_page()`; update through `owner_save_page` (Home always on, Q118) | read | |
| `memberships`, `owner_settings` | — | — | read own; settings update own | read own; settings update own | provisioning (Q30) |
| `guest_tokens` | fn (hash lookup inside) | — | create, rotate through `owner_rotate_token`; never read `token_hash` | — | |
| `items` | fn (published, enabled) | fn | full CRUD | full CRUD (Q15) | |
| `media`, `media_variants` | fn (ready media of published items) | fn | read; writes through `owner_upload_*` / `owner_media_*` only (§3.4) | same as owner | deletion worker |
| `home_picks` | fn (published picks whose memory is published; with G1, T3.1) | fn | through `owner_home_save`, `owner_home_get` and `owner_item_set_status` only (§3.3) | | |
| `guestbook_entries` | fn (approved list). Posting goes through our server only (`vegenus_server`, §3.9), never directly and never through `public_*` | fn (approved list; post) | read, moderate, delete | read, moderate | |
| `guest_accounts` | — | fn (own row) | read; deletion through the trusted owner removal function only (§3.8) | — | verification function and cleanup worker |
| `email_prefs` | — | fn (own row) | — | — | |
| `partner_profiles` | fn (labels and signs only, never the date) | fn (same) | read, write | — | |
| `upload_reservations` | — | — | through `owner_upload_*` only | through `owner_upload_*` only | expiry job, deletion worker |
| `pending_registrations` | — (`join_register` runs as `vegenus_server`, §3.9) | — | — | — | purge job |
| `invite_codes` | — (`join_register` / `join_verify` only) | — | create, revoke, list through `owner_*_invite_code` (never reads `code_hash`) | — | |
| `email_subscriptions` | — (`subscribe_request` runs as `vegenus_server`; confirm and unsubscribe through narrow functions that take the secret) | — | read count and list for O14/O15, remove | — | digest job, purge job |
| `page_copy` | — (guests get the published text through `public_open` / `guest_open` / `account_open`, never `draft_text`) | fn (same) | read and write only through `owner_copy_get` / `owner_copy_save` / `owner_copy_publish` | — | |
| `copy_keys` | — | — | — (read by definers only) | — | migration seed |
| `page_email_settings` | — | — | read, update | — | |
| `email_log`, `email_suppressions` | — | — | read `email_log` (O14 "last sends") | — | send job |
| operational (§3.8), including `auth_deletion_outbox` | — | — | — | — | per §3.8 |

Function rules (all three contracts): `SECURITY DEFINER`, `set search_path = ''`, fully qualified names, `EXECUTE` revoked from `public` and granted only to the intended role. Read functions are granted to `anon` (and `authenticated` for `account_*`). Writes without a verified identity (`guest_guestbook_post`, `public_guestbook_post`, `join_register`, `subscribe_request`) are granted to `vegenus_server` only; guest-account writes to `authenticated`, with identity from `auth.uid()` (§3.9). No function callable by `anon` takes a `page_id` (design 1 §1). Each returns an explicit column list per kind, never `select *`, so internal columns (`version`, `created_by`, `status`, `token_version`) never reach a guest.

Co-editor limits (Q15) are enforced by RLS, not only by hidden buttons: no update on `pages`, `page_sections`, `guest_tokens` or `guest_accounts`. Today no co-editor exists (Q35), but the policies and tests exist so adding one later is safe.

## 6. Indexes for the guest paths

| Query | Index |
|---|---|
| `guest_list` / `public_list` / `account_list` by section | `items (page_id, section, status, sort_order, id)` |
| Approved wishes, newest first | `guestbook_entries (page_id, status, created_at desc, id)` |
| Moderation queue (O7) | partial `guestbook_entries (page_id, created_at) where status = 'pending'` |
| Media of an item | `media (item_id, position)` |
| Token check | unique `guest_tokens (token_hash)` |

Pagination is keyset (cursor = last `(sort_order, id)` or `(created_at, id)`), never offset.

## 7. Retention

| Data | Kept | Removed by |
|---|---|---|
| Content, media, approved wishes | Until the owner deletes them or the page | Owner; cascade plus `storage_deletions` |
| Wording (`page_copy`) | Until the owner clears it or the page is deleted (cascade; no storage keys) | Owner; page delete |
| Rejected wishes | 30 days, then deleted (minimum data) | Daily job (Q45) |
| `pending_registrations` | `pending` until the earlier of its 30-minute window and invite deadline; `confirming` or `cancelled` until the account is finished or cleanup is durable (§3.8) | Daily job and a check at consumption or re-registration |
| `invite_codes` | `open` / `reserved` until used, revoked or the page is deleted; `redeemed` and `revoked` rows for 90 days (owner audit), then deleted | Daily job |
| `email_subscriptions` | `pending`: 24 hours; `active` until unsubscribed; `unsubscribed`: address deleted after 30 days, the row keeps its `address_hash` so this page does not add it again by mistake (per page, owner 2026-11-29: no global `email_suppressions` row, which would also block the address's account mail on other pages); a later subscribe needs a new double opt-in | Daily job; page deletion cascades (the hashes go with the page) |
| `retired_vanity_names` | Forever: a SHA-256 fingerprint of each address of a deleted page, no readable name and no page link, so an old link never opens someone else's page (Q159). Unkeyed, unlike the HMACs above: the cascade that writes it cannot reach the server secret, and every name was public while Published; a fingerprint confirms a guessed address but lists none | Never (the readable names go with the page) |
| `rate_limit_hits` | 24 hours | Daily job |
| `email_log` | 90 days | Daily job (Q45) |
| `job_runs` | 30 days | Daily job (Q45) |
| Upload reservations | Until the upload completes, or its files are confirmed deleted after cancel/expiry (write window 2 hours 5 minutes, Q135) | Begin (lazy), daily job, deletion worker (§3.4) |
| `failed` media and their files | 24 hours | Daily job (E9) |
| Inactive `guest_tokens` rows | Kept (hash only; needed to label old pending wishes) | Page delete |
| `auth_deletion_outbox` | Until exact Auth-user absence is confirmed; retain failed intents for retry and alert | Auth cleanup worker (§3.8) |

## 8. Alternative considered: one table per content kind

Separate `memories`, `milestones`, `anniversaries` tables give each kind exact columns with no per-kind checks. The cost is that `media` must point at three tables: either three nullable foreign keys with a "exactly one is set" check, or a link table per kind. Every guest function, publication predicate and overwrite rule is then written three or more times, and each copy is another place to forget the `published` filter (the E28 risk). The single table keeps one predicate. If kinds diverge a lot later (for example `place` with map data), that kind can get a 1:1 detail table keyed by `item_id` without changing the rest.

## 9. Tests to write first (RED before GREEN)

Written and **observed failing** before the migration that makes them pass (plan §12). Level DB = SQL tests against a local database (the tool, likely pgTAP through the Supabase CLI, is **unverified** and needs a rule-1 approval to install).

| Test | Level | PRD row |
|---|---|---|
| Schema lint: every table in `public` has RLS enabled | DB | E36 |
| Schema lint: every table has `page_id`, or is on the written exception list (§1, principle 1) | DB | E6 |
| Schema lint: `anon` and `authenticated` have no table privileges beyond the §5 grants | DB | E36 |
| Schema lint: every `SECURITY DEFINER` function sets `search_path`, and no `anon`-executable function has a `page_id` parameter | DB | E6, E36 |
| Composite FK: an item of page A cannot get media or a cover from page B | DB | E6 |
| A `home` without `start_date` is accepted and renders without a counter (E53); the counter appears once a date exists | DB + E2E | E14, E53 |
| Item kind checks: a second `home`, an `anniversary` without day precision are rejected | DB | E14 |
| Counter: start date is day 1; hidden before the start date in the page time zone (test across a date line); 29 Feb anniversary lands on 28 Feb in a common year | Unit | E14, Q42, Q44 |
| Wish retry after a lost response (all three posting paths): two simultaneous sends of one `submission_id` produce one entry and one quota charge; a replay after the token was rotated, the page set Private or the account removed is refused; the same `submission_id` returns the first result, creates one entry and consumes the quota once; a new `submission_id` is a new wish. `public_guestbook_post` with a nonexistent, Private, Token-only or foreign `page_selector` returns not-available and charges nothing | DB + API | E11, E46, Q73 |
| Fresh browser with no token on a Published page: the device cookie is issued on the first Wishes load or post and reused, so the 3-per-device limit applies; a second fresh browser on the same IP counts only toward the IP limit | API | E46 |
| Guestbook limits: the 4th post within 24 h of the window's first post from one device is refused with the come-back-time notice, and the window ends 24 h after that first post; one IP with several devices is refused only at the configured IP limit (20, Q78), so a venue crowd is not blocked at 3; G6 shows the IP note | DB + API + E2E | E11, E46, Q75, Q78 |
| `lang_alt` equal to `lang`, or alt text without `lang_alt`, is rejected | DB | E13 |
| A non-NFC value written to a stored text column and over-length text are rejected by constraints; user input (forms and wording) is normalised to NFC before it is stored, so decomposed Vietnamese is accepted | DB | E12 |
| Version check: an update naming an old `version` changes zero rows | DB | E15 |
| Two concurrent rotations leave exactly one active token; a repeated `request_id` creates no second token | DB | E3 |
| Guest functions return no draft item, no non-`ready` media, no pending or rejected entry, and no internal column | DB | E28 |
| A new page has all sections present and disabled | DB | PRD §4.1 |
| Co-editor cannot update `pages`, `page_sections`, `guest_tokens`, `guest_accounts` | DB | E33 |
| A user cannot be both an owner account and a Member (guest account) | DB | E33 |
| Guest-account cap holds under concurrent verifications | DB | E38 |
| Invite expires during an active reservation or between Auth creation and finalization: verification fails, no account is created, and any created Auth user is cleaned up; an unexpired invite reopens after a lapsed reservation | DB + API | E38, E45 |
| Registration preselects updates for another address: the confirmation checkbox starts unchecked, and only its submitted value and consent version are persisted across retry/recovery | API + E2E | E48 |
| Non-media input exceeding the request or normalized UTF-8 field byte cap is refused, including direct authenticated database calls; maximum normal EN/VI and emoji examples remain accepted | DB + API | E11, E12, Q73 |
| Digest queued or retried after Private, unpublish, unsubscribe, suppression, Member removal or page deletion is cancelled or recomputed; race with provider submission follows the dispatch gate and never retries an uncertain send blindly | DB + API | E39, E50 |
| Registration retry: a second submit of the same code and address inside the live reservation reuses it and the one pending registration, replaces the link secret (the first link then fails), does not extend `expires_at`, and the 4th resend is refused; a different address on the same live reservation gets the generic error; with an unexpired invite, at minute 31 the same address gets a deleted lapsed row and a fresh window bounded by the invite deadline; a resend at minute 29 shows the original expiry time, not 30 minutes; no password is accepted before `join_verify`; the name survives the resend unchanged; only the mailbox holder’s confirmation checkbox controls updates and its choice/version survive recovery; the link opened in another browser confirms correctly; an Owner account (or any user not recorded in `auth_user_id`) provisioned for the same email during the window is never reused, re-passworded or deleted (E22, E29); between the phases the owner revokes the code, the reservation expires or changes, or the secret changes, and phase c refuses and cleans up; two simultaneous confirmations create one Auth user and one account (the second answers in progress or success), and cleanup never deletes a user that already has an account or membership; fault injection right after Auth creation, before the account exists, is recovered by the stored `auth_user_id`; the owner revoking the code mid-confirmation leaves it revoked after cleanup; an expired `confirming` row is not deleted until its Auth user is, and re-registration before the daily job cleans it inline; a failure injected between Auth creation and the final transaction leaves state `confirming`, and reopening the link (or the daily job) finishes with exactly one Auth user, one account and a redeemed code; an expired registration's orphan Auth user is deleted and the code returns to open only if the invite is still valid; a late resend shows the original expiry and "use a different email" is offered only after it | DB + API | E44, E45 |
| Deleting a page enqueues every storage key and durable Auth cleanup intent before cascades; deleting a Member denies direct row deletion, revokes access and queues only that Auth id; injected Auth failures retry without losing intents, including an in-flight confirming registration and invite purge. Recovery never deletes an owner or unrelated user | DB + API | E16 |
| Upload start refuses a file over 50 MB or over the page budget | DB + API | E10 |
| Concurrent uploads near the budget: of N simultaneous `owner_upload_begin` calls, only those that fit are admitted; reserved bytes count against the budget | DB | E10 |
| Completion with real size over the reservation is refused and the objects are queued for deletion; cancel and expiry release the reservation | DB + API | E9, E10 |
| `anon` and `authenticated` calling `guest_guestbook_post`, `public_guestbook_post`, `join_register` or `subscribe_request` directly get permission denied | DB | E11, E36 |
| Direct storage upload to an unadmitted path, a second write to an admitted path, or a write after `write_until` is refused; a direct insert into `media` / `media_variants` is denied | DB + API | E10, E36 |
| Expiry then admission: an expired upload's bytes stay charged until deletion is confirmed; a late Complete is refused | DB | E9, E10 |
| Delete finished media (directly, by item, by page), make the storage worker fail, then try replacement uploads: the deleted bytes stay charged and admission refuses what would exceed the budget; after confirmed deletion the space is free; no byte is counted twice | DB | E10, E16 |
| Write fence, covered parts: the worker never confirms a deletion before `not_before` (`media.test.sql`); a file that lands after Cancel through a token minted earlier stays charged and fenced past every token's expiry (`e2e/media-upload.spec.ts`); an object with no row is charged at its real size and deleted by the daily job (`media_reconcile.test.sql`; `e2e/storage-worker.spec.ts` with an object uploaded directly) | DB + API (against local storage) | E9, E10 |
| Write fence, **not tested** (recorded gap): an upload accepted before its token expired, held open across Cancel and past `write_until + drain`, then completed after the worker freed its charge. Expected under Q136: it stays uncharged until the first successful reconcile whose scan runs after it landed, then is charged and deleted. No tool here holds a real upload request open on the local Storage service; add the test if one is found | API | E10 |
| Account writes: no user-id parameter exists; a session for account A cannot post or edit as B; a removed account or Private page is refused; per-account limit holds for direct API calls; two pooled requests for different accounts never see each other's identity | DB + API | E33, E38, Q43 |
| 60 concurrent valid posts on one page: exactly 50 accepted in a day; device and IP limits hold under concurrency; a refused post consumes no bucket count | DB | E11, Q43 |
| `email_log` and `rate_limit_hits` contain no raw address or IP (hash width and format check) | DB | E39 |
| Zodiac: a stored birth date is ciphertext; guest functions never return the date or ciphertext; a missing key shows "date unavailable" and never the raw value; no log line contains the date | DB + API | E40 |
| Zodiac: an invalid date is rejected; the computed sign matches a table of boundary dates (cusp days, 29 Feb) | Unit | E40, E41 |
| Vietnamese year: for every year in the supported range, the computed Tết matches an independent table; birthdays the day before and on Tết get different animals; years where Vietnam and China differ follow Vietnam | Unit | E41, Q47 |
| Branch and element relations: every one of the 78 pairs in each system resolves to the expected relation kinds (table-driven) | Unit | Q48 |
| Publication: saving or correcting Z1 (and a `calc_version` recompute) does not change what guests see until Publish; Publish updates both partners at once; Unpublish hides both | DB + E2E | E28 |
| Time and place: rising sign and hour pillar exist only when time and place are given; a birth in a year when the place's UTC offset differed uses the historical offset; no network call is made for a place or a calculation | Unit + API | Q47 |
| Sky at birth, sky line and detailed values: absent from the snapshot unless "show details to guests" is ticked; the snapshot never contains date, time, place or any timestamp | DB + API | Q50, E40 |
| Sky at birth: computed at save and stored; a page load never recomputes it; without a time it is marked approximate; changing the draft leaves the published sky and line unchanged until the next Publish; library results match an authoritative ephemeris for sample dates (Moon phase, planet signs, one eclipse) | Unit + DB | Q50 |
| Disclosure check (synthetic data): for every date over a 60-year range, count the dates in the birth year consistent with the basic snapshot. Publish without the specific warning happens only when the count is ≥ 14; every date near Tết with a smaller count triggers the warning showing that exact count; hiding the animal restores a full sun-sign window. With details on, the count shown in the details warning matches the enumeration | Unit | E40, Q49 |
| Reload: viewing the section decrypts nothing (no key access is logged on guest reads); raising `calc_version` recomputes once | DB + API | Q46 |
| Reference tables: no `anon` select; only the Zodiac functions return their rows; seed files contain no personal data | DB + CI | E36, rule 3 |
| Page creation seeds all 54 rows as drafts only and the page row is `private`: every guest read function returns the generic not-available result, even if visibility is forced to `token_only` or `published` directly; `languages_ready` is empty; `owner_copy_accept_defaults` (owner only) publishes both languages in one transaction, refuses with an empty key, and afterwards both languages are offered | DB + API | Q82 |
| Wording seed: `copy_keys` has exactly the 27 keys, caps, allowed and required tokens of editable wording §2.1; the 54 seeded examples (EN and VI) all pass `copy_validate` unchanged | DB + CI | Q82, Q112 |
| Wording validation: `<`, `>`, links, line breaks, control characters, an unknown or malformed token, a missing required token (`home.days` without `{days}`) and an over-cap value (counted in user-perceived characters, with an emoji and decomposed Vietnamese) are each rejected on save and on direct write; decomposed Vietnamese input is stored as NFC and counted by user-perceived characters (accepted, never rejected) | DB | Q82, E12 |
| Wording conflict: a save with a stale `expected_version` changes zero rows and returns the current row; publish with a stale `expected_draft_rev` publishes nothing | DB | E15 |
| Direct API update of `pages.default_lang` to an incomplete language, or of `visibility` before `copy_published_at`, is refused by the trigger | DB + API | Q82 |
| Wording atomic publish: publishing all 54 rows succeeds together; an injected failure, a refused default language or a stale revision leaves every `published_text` as before; a concurrent save during publish is either wholly in or wholly out | DB | Q82 |
| Wording languages: a language is offered only when all 27 published values are set; clearing one field and publishing drops that language at once; publish is refused while the default language would be incomplete; `default_lang` cannot be changed to an incomplete language; visibility cannot leave Private before the first publish | DB + API | Q82 |
| Wording access: `anon` and a guest account cannot read `page_copy` or `copy_keys` or call `owner_copy_*`; the co-editor is refused; no guest function returns a `draft_text`; page B's rows are never visible to page A's owner; `{count}` uses published and approved rows only | DB + API | E33, E36, Q82 |
| Photo with GPS and EXIF: the stored variant has no location or camera metadata; the original is never stored | Unit + API | E7 |
| Upload of HEIC, a wrong extension, a corrupt file and a 0-byte file: each is rejected or converted with a plain message; `mime` outside the allow-list is refused | DB + API | E8 |
| Login and password-reset abuse: attempts beyond the limit are refused with one generic answer; a reset for an unknown address answers the same as a known one | API | E22 |
| Keep-alive: a missed run raises the alert; with the database paused the app shows the calm error, and the restore drill brings it back | API + Manual | E23 |
| Egress near the quota: the 80 % alert fires; media is served as thumbnails and posters first | API | E24 |
| Provider failure on send: the first attempt fails, exactly one retry is made, the daily cap and the bounce rule hold, and the request that triggered the mail still succeeds (the app stays usable) | API | E39 |
| Missing or foreign ids: for an item, media id, wish, section and unknown route, a nonexistent id and another page's id return the same status, body and (within a fixed tolerance) timing as E5 and E37 | API | E56, E5, E37 |
| Owner accounts are provisioned by the owner; the owner login has no sign-up and sends no invite or reset mail to a non-team address while only the built-in email exists; Member and subscriber mail is allowed only once Q37 gives a verified sending domain | API | E25, E29 |
| Empty and missing information: an enabled section with no published item, a deleted or unpublished item opened from an old link, a page with no start date or photo, a wording language not set, a Zodiac section without data, a Home item without photos, without a welcome note and without both (fixed notices only; no sample photo, signature or photo counter), and a daily job with nothing new or with no eligible recipient (nothing sent, nothing queued, run logged with count zero) each return the designed empty or not-found result, never an error or a hint that something exists; a page with no Zodiac data still renders every wording token | DB + API + E2E | E51–E58 |
| Seed data contains only placeholders (privacy scan job) | CI | rule 3 |
