# Design 1: NFC/QR guest token flow and access model

**Status:** v0.2, **approved by the owner 2026-10-23** (v0.2, 2026-10-22: token lifecycle and rotation §3.1, show-once discussion §3.2, deny-by-default §9, guest accounts §10, email and Zodiac data rules §11) (Phase 0 design deliverable "NFC flow"). Later revisions approved 2026-10-28 (Phase 0 sign-off): §5.1 and §10 rewritten for Q77-Q81 (2026-10-26/27, entry without a gate, visitor wishes, invite codes, subscribers; §10.4 retired with Q80); 2026-10-28 renamed the owner route class to `owner` and added the `machine` class (§9). No code.
**Date:** 2026-10-21
**Inputs:** PRD §4, §9.2, §12 (Q12, Q14, Q16, Q19, Q26, Q29, Q30); plan §1, §4, §5.
**Privacy:** placeholders only. `<host>` = the free `*.vercel.app` address (Q19). `<token>` is never a real value.
**Single-source rule:** decisions stay in PRD §12. New questions raised here are added there as Q34–Q41.

---

## 1. Goal and threat model

A guest who taps the tag or scans the QR sees the enabled, published sections and can leave one guestbook message for moderation, with no account. Everything else needs a login.

| Threat | Defence in this design |
|---|---|
| Guessing a token | 256-bit random token; rate limits on the exchange route; guessing is infeasible, not merely slow |
| Token in logs, referrers, analytics | Token travels only in the URL fragment and in a POST body; `Referrer-Policy: no-referrer`; analytics excluded from `/g` |
| Leaked link or screenshot | Accepted risk (PRD §4.3): grants guest read and post-to-queue until rotation. One-action rotation |
| Direct calls to the database API, bypassing our server | `guest_*` functions take the **token**, never a page ID, so the public API key alone opens nothing; post limits are enforced inside the database too |
| Cross-page access (tenant-ready) | The page is derived from the token inside the database; no route accepts a page ID from a guest |
| Drafts or pending entries leaking | Every guest function filters `published` / `approved` and enabled sections, including media URL minting (E28) |
| Cross-site form posts (CSRF) | `SameSite=Lax` cookie, `Origin` check, and a required custom header on guest POSTs |
| Stored XSS in guestbook text | Plain text only, escaped on render, length cap, no HTML or Markdown |

## 2. Actors and credentials

| Actor | Credential | Where checked | Can do |
|---|---|---|---|
| Owner | Supabase Auth session (Google or email/password, owner-provisioned, Q30) | RLS by `memberships` | Everything on their page |
| Co-editor | **Deferred** (Q35): no account has this role; both partners use the Owner account | RLS by `memberships`, role `co_editor` reserved | Would edit content and moderate wishes (Q15) |
| Guest with token | Guest cookie holding the token (§4) | Inside `guest_*` functions | Read published content of enabled sections; post one message to the queue at a time |
| Visitor without token | None | `public_*` functions: Published pages only; wishes through the server-only `public_guestbook_post` (§10.2) | Token-only or Private page: the "tap the tag" screen only. Published page: read published sections; post a wish to the queue, rate-limited (Q78, supersedes the read-only rule of Q36) |
| Registered guest (invite code, Q79; was "guest account", Q38) | Email-verified login bound to one page, created with a single-use invite code (§10.3) | `account_*` functions: validated identity + an active `guest_accounts` row for that page (§5.1) | Same reads as a token holder; post with a prefilled name; keep email preferences and updates |
| Email subscriber (Q81) | A confirmed address, no login | Mail only; confirm and unsubscribe landings (§10.5) | Receive the updates digest; nothing else |

## 3. Token

- **Value:** 32 bytes from a CSPRNG, base64url without padding (43 characters).
- **URL:** `https://<host>/g#<token>`. The NDEF URI record shortens `https://` to a one-byte prefix code (NFC Forum URI record; **unverified** background knowledge, check against the tag writer). Total payload ≈ 50–70 bytes depending on `<host>`, which fits common small NTAG-class tags. The exact tag model is still open (Q16), so check capacity before buying. If a tag is too small, a 16-byte token (22 characters, 128 bits) is still safe against online guessing.
- **Storage:** `guest_tokens.token_hash = SHA-256(token)`. A fast hash is fine because the token is high-entropy random, not a password. The raw token is never stored (PRD §5). **Consequence:** the dashboard can show the link and QR **only once**, at creation or rotation. See Q34 for the alternative.
- **One active token per page.** Rotation inserts a new row with `version + 1` and sets the old one inactive in a single transaction.

### 3.1 How a token is assigned (lifecycle)

A token is assigned to the **page**, not to a person. Everyone who taps the same tag carries the same token. Individual identity only exists if a guest makes an account (§10).

1. **Create.** In screen O8 the owner presses "Create guest link". The **server** (never the browser) draws 32 random bytes with a CSPRNG, stores `SHA-256(token)` in `guest_tokens` (`version`, `active`), and returns the link once in that response. The QR is drawn in the browser from the same string, with no outside QR service (rule 1).
2. **Write to the tag.** The owner copies the link into an NFC writer app and writes one NDEF URL record. Which app and which tag model are still open (Q16, rule 1 for any install). Do not lock the tag, or rotation becomes impossible.
3. **Use.** A tap or scan opens the link; §4 exchanges the fragment for a guest cookie (30 days, Q34).
4. **The tag is the secret.** The URL sits in readable form on the tag, so anyone who can hold a phone to the tag can read it. Place it accordingly.

**Rotation** (O8 "Rotate", with a confirm):
- In one transaction the server creates a new token (`version + 1`) and marks the old one inactive. There is no overlap by default.
- Effects: the old link and every cookie holding it fail on the **next request** (the database re-checks); the new link is shown once; pending guestbook entries stay in the queue marked with the old version (§6).
- The old tag is dead the moment you rotate, so rotate when you are ready to rewrite the tag: rotate, rewrite, test one tap on each phone type.
- Registered guest accounts (§10) are **not** removed by rotation (Q38 default); sign-up no longer depends on the link (§10.3). Removing a guest account is a separate owner action.
- Optional later: a grace window where the old token still works for N hours. Not in the first version (a leaked token is the reason people rotate).

### 3.2 Show once or show again (Q34a: decided 2026-10-22 by Claude and Codex, owner delegated)

**Decision: A, show once, hash only.** A stolen owner session can already rotate to a token the attacker knows, so "stolen session" is not an advantage of A; recoverable encryption adds key custody, a credential-reveal endpoint and rotation of the key; and a printed QR sheet is itself another readable credential.

| | A. Show once (default) | B. Store encrypted, show again |
|---|---|---|
| Stored | Hash only | Hash for checks, plus the token encrypted with a key in an environment variable |
| Lost link | Rotate, rewrite the tag (about 5 minutes) | Open the dashboard and copy it |
| If the database leaks | Nothing usable | Still safe unless the key leaks as well |
| If the owner's session is stolen | Attacker can rotate, not read the link | Attacker can read the live link |
| Extra work | Printable QR sheet at creation | Encryption code, key handling, key rotation, more tests |

Recovery rules that make A safe:
- **Printing is optional.** The creation screen offers a QR download, with a warning that a printed or saved QR is a live credential: store it privately and destroy copies after rotation.
- **Reading the tag back** with an NFC reader app is a recovery path while the tag still works (rotation time is an estimate, not a measured figure; many distributed QR copies or an unreachable tag make it longer).
- **Response lost after create or rotate:** the dashboard shows "link not shown yet" (`token_shown_at` is empty) and offers "Rotate again". Rotation is idempotent per request id, so a double click or a retry creates one new token, and two concurrent rotations resolve to one active token (unique partial index on `active`).
- If the owner later chooses B: require a recent re-login, authenticated encryption with a key id, and change PRD §5's hash-only rule first.

## 4. Flow

```
Tag/QR ──> https://<host>/g#<token>
  1. Browser loads the /g shell (static, no data, noindex, no analytics).
  2. Script reads location.hash. Empty → screen G-E1 "Tap the tag or scan the QR".
  3. POST /api/guest/session  {token}   (header X-Vegenus-Guest: 1; Origin checked; rate limited per IP)
  4. Server calls guest_open(token) with the anon role:
       hash → active token? → page visibility ≠ private? → returns page summary, enabled sections, theme, default lang
       Otherwise it returns one generic "not available" result (no hint whether the token is wrong, rotated or the page is private)
  5. Server sets cookie  vegenus_g=<token>; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=<Q34>
  6. Client: history.replaceState removes the fragment, then routes to /g/home.
  7. Each later guest request: server reads the cookie → guest_*(token, …) → the same checks run again in the database.
```

**Change from plan §1.** The plan said a "signed cookie bound to the token version". If the server signed a cookie and then passed `page_id` + `version` to the database, the anon-callable functions would have to trust a page ID. Anyone holding the public API key could then call them with any page ID, and the database would no longer be a real second boundary. So the cookie carries the token itself (HttpOnly, so page scripts cannot read it), and the database checks it on every call. Rotation then takes effect on the very next request, without a session table. Plan §1 is updated to match.

**Cookies blocked** (some in-app browsers): the client keeps the token in memory and sends it in the request body for that visit. In this case **only**, it does not clear the fragment, so a reload or "Open in browser" still works. The guest sees a small notice that the visit will not be remembered (E30).

**Fragment dropped by an in-app browser:** step 2 sees an empty hash, so we cannot recover the token, and a dropped fragment cannot be told apart from a visit with none. So the screen depends on the browser, never on the token (T3.5, Q167): in a recognized in-app browser (the user agent names Zalo, Facebook, Messenger or Instagram), every no-access result (no fragment, or a wrong, rotated or private token) shows G-E2; elsewhere G-E1. G-E2 gives two ways to start again: scan the printed QR code with the phone's own camera app (the step names Camera on an iPhone, the camera app on Android, a general phone otherwise), or hold the phone near the tag. A network failure shows the retry screen in every browser. The token is never moved to a query string or path (E30). Real in-app browsers are checked on phones in Phase 6.

## 5. Guest database functions (contract, not code)

All are `SECURITY DEFINER`, take the token as the first argument, re-run the checks in §4 step 4, and return nothing for any failure. The read functions are callable by `anon`; `guest_guestbook_post`, `public_guestbook_post` (§10.2), `join_register` and `subscribe_request` (§10) are callable only by our server's `vegenus_server` role, so the per-device and per-IP limits cannot be skipped by calling the database directly (design 3 §3.9).

| Function | Returns / does | Extra predicates |
|---|---|---|
| `guest_open(token)` | Page summary: enabled sections, theme, default language; since T3.1a also the partner names, time zone, published wording (`copy`, both languages) and the published Home with its shown picks | — |
| `guest_list(token, section, cursor)` | Published items of an enabled section | `status = published`, section enabled |
| `guest_item(token, item_id)` (T3.1a) | One published item with its ready media (G3) | `status = published`, section enabled, not Home |
| `guest_media(token, ids, variant)` (T3.1a; was `guest_media_url`) | The admitted `{bucket, path}` per media id, at most 100 ids; the server signs them for 5 min (Q29, Q149) | Ready media of a published item in an enabled section, or a shown Home pick; never the full-size original |
| `guest_guestbook_list(token, cursor)` | Approved entries | `status = approved` |
| `guest_guestbook_post(token, submission_id, device_key, ip_key, display_name, body, lang, consent)` | Inserts a `pending` entry with `token_version`. Server-only (`vegenus_server`), canonical signature in data model §3.9 | Name 1–40 chars, body 1–500 chars (Q34c); device, IP and page buckets (Q75, Q78) enforced atomically inside the function; `submission_id` makes a retry idempotent |

### 5.1 Three explicit contracts

Every read function in all three contracts also requires the page's wording to be published (`copy_published_at` not null, data model §3.12); a page that has not finished setup returns the generic not-available result.

| Contract | Caller | Authorization checked on every call | Allowed |
|---|---|---|---|
| `public_*` (`public_open`, `public_list`, `public_guestbook_list`, `public_item` and `public_media` (Q151, T3.1p)) | Anyone, no credential | Page `visibility = published`; section enabled; item `published` / entry `approved`; media belongs to such an item | Read only through these functions. A wish goes through the separate server-only `public_guestbook_post` (§10.2), never through `public_*`. Media URLs 5 min (Q29) |
| `guest_*` (above) | Holder of the current token | Active token, current version, page visibility ≠ private, plus the same publication predicates | Read; post to the queue |
| `account_*` (`account_open`, `account_list`, `account_guestbook_list`, `account_media_url`, `account_guestbook_post`, `account_profile_get/set`; `account_guestbook_list` and `account_media_url` added 2026-10-23, found missing while specifying a G1 draft) | Signed-in guest account | Validated identity (`auth.uid()`), an **active** `guest_accounts` row bound to one page, page visibility ≠ private, plus the publication predicates | Read; post to the queue under the account's attribution; read/write own profile and email preferences only |

`public_open` and `account_open` return the same page summary as `guest_open`: enabled sections, theme, default language (design 4 §9, 2026-10-23).

Rules for accounts: they do not depend on the token or its version. Removal of the `guest_accounts` row or setting the page Private stops access on the next call. Guests have no insert or update rights on `memberships`, `guest_accounts` role or page fields (accounts are created only by the verification function in §10, never from client-submitted metadata or an email match). Account-authored guestbook entries store `account_id` and show the account's display name; they are still `pending` until approved. Private pages return nothing on all three contracts.

## 6. Revocation and state changes

| Owner action | New visits | Open guest sessions | Media URLs already issued | Pending guestbook entries |
|---|---|---|---|---|
| Rotate token | Old link: "not available" | Fail on next request | Expire within 5 min (vendor cannot revoke, plan §1) | Kept in the queue, marked with the old token version |
| Set page Private | "Not available" | Fail on next request | Expire within 5 min | Kept |
| Disable a section | Section absent from navigation; URL returns not found (E5) | Same on next request | Expire within 5 min | — |
| Unpublish an item | Item gone | Gone on next request | Expire within 5 min | — |

After a rotation, the dashboard shows the new link and QR once and reminds the owner to rewrite the tag (§3 consequence).

## 7. Owner access (summary; decided in Q26, Q30, Q35)

Closed registration (Q30). Per Q35 (confirmed 2026-10-22) the two partners use **one shared owner account**. The owner provisions it. Google sign-in works only for a pre-created account whose verified Google email matches. The `co_editor` role stays in the data model but has no screen and no provisioning flow until a second account is wanted.

## 8. Tests to write first (RED before GREEN)

Each row is written and **observed failing** before the code that makes it pass (plan §12). Level: DB = SQL tests against a local database; API = server route tests; E2E = Playwright on a phone viewport.

| Test | Level | PRD row |
|---|---|---|
| `guest_open` with unknown, rotated or inactive token returns the same empty result | DB | E3 |
| `guest_*` with a token of page A never returns rows or media of page B | DB + API | E6 |
| Draft items, pending entries and their media are never returned or signed | DB | E28 |
| Disabled section: absent from `guest_open`, not found by direct URL | DB + E2E | E5 |
| Private page: next request returns nothing, no URL minted | DB + API | E4 |
| Calling `guest_*` with only a page ID (no token) is impossible: no such signature exists | DB | E6 |
| Exchange route: token only in POST body; response sets HttpOnly cookie; no token in any log line | API | E27 |
| Fragment removed from the address bar after exchange | E2E | E27 |
| Empty fragment shows G-E1; cookies blocked keeps the visit working in memory | E2E | E30 |
| Guest POST without the custom header or with a foreign Origin is rejected | API | E11 |
| Guestbook: name required, length caps, HTML escaped, rate limit trips | DB + API + E2E | E11, E12 |
| `/g` responses carry `noindex`, `no-referrer`, `no-store` | API | E21 |
| Rotation: old cookie fails on the next request; new link works | API + E2E | E3 |
| Real tag on one iPhone and one Android; QR on both; one in-app browser | Manual, recorded | E1, E2 |
| Unauthenticated request to every route in the route table gets the allowed result only | API (crawler) | E31 |
| A route or server action without a table entry fails the build | CI | E32 |
| Guest account or co-editor on an owner-only action, or another page's ID, refused | API + DB | E33 |
| After log out, back button shows no private content; authed responses `no-store` | E2E | E34 |
| Login `next=https://other.site` is ignored | API | E35 |
| As the anon database role: `select` on every table returns nothing or is denied; only the `public_*` and `guest_*` read functions execute (`account_*` needs `authenticated`) | DB | E36 |
| Guessed paths (`/home`, `/admin`, `/dashboard`) are not-found or login redirect and reveal nothing | E2E | E37 |
| Registered-guest sign-up: needs a valid unused code, verified email, attempt lockout, per-page cap; wrong, used, revoked and expired codes give one identical response; rotating the guest link changes nothing | DB + API | E38 |
| Two concurrent registrations on one code: exactly one reserves it; a retry by the same address inside the window reuses the reservation and its one pending registration (new link replaces the old, expiry not extended, at most 3 resends, no password or account field changes); a different address on a live reservation gets the generic error; a retry by the same address at minute 31 deletes the lapsed registration and starts a fresh window if the invite is still valid; a password supplied by anyone before the link is opened has no effect because none is accepted | DB + API | E44 |
| Typo email: a lapsed reservation reopens only an unexpired code; reservation never exceeds 30 minutes or the invite deadline; an invite expiring before or during verification cannot create an account and any Auth user is cleaned up; verification link single-use and bound to its registration | DB + API | E45 |
| Cap counts accounts + open + reserved codes; code creation refused at the cap; concurrent verifications cannot pass it | DB | E38 |
| Invite code stored only as keyed hash; no log line, response or table row contains a raw code after creation | API + DB | E38 |
| `public_guestbook_post`: refused on Token-only/Private pages; device, IP and page buckets enforced atomically; callable only by `vegenus_server`; pending entry never returned | DB + API | E11, E46, E47 |
| Venue crowd: 15 distinct devices on one IP can each post; the 4th post from one device is limited | API | E46 |
| Registration consent: initial sign-up cannot set updates; the confirmation checkbox starts unchecked and only the mailbox holder’s POST supplies consent, which persists across recovery | API + E2E | E48 |
| Subscriber: double opt-in needs a button POST (a GET and a mail scanner do not confirm); second confirm is a no-op; unsubscribe works without sign-in; cap enforced at confirm | API + E2E | E48 |
| Updates digest: recheck visibility and recipient eligibility before each dispatch and retry, including privacy/consent changes racing provider submission; one mail per recipient per day; recipients de-duplicated; suppressed addresses skipped; owner mail sent first when the daily cap is short; no token or memory text in the body | API + DB | E39, E50 |
| `public_*` returns nothing for Token-only/Private pages, drafts, pending entries; media minting requires published; no posting path from `public_*` | DB + API | E31, E36, E28 |
| `account_*`: removed account, Private page, other page's ID all return nothing; guest cannot write `memberships`/`guest_accounts` | DB | E33 |
| Pending registration: expiry purge, atomic cap under concurrent verify, generic response for all outcomes, rotating the guest link leaves a pending registration valid | DB + API | E38 |
| Partner birth date (Zodiac): invalid date rejected; stored value is ciphertext; guest functions never return it; no log line contains it (design 3 §9) | API + DB | E40 |

## 9. Deny by default: no unauthenticated bypass

Owner requirement (2026-10-22): nobody may open an owner page such as `/home` or `/app` without authentication. Principle: **everything is closed unless a rule opens it**, enforced in four independent layers.

| Layer | Rule | Why a single layer is not enough |
|---|---|---|
| 1. Route table | One file lists every route and server action with a class: `public` (landing, `/g` shell, login, `/signin`, `/join` and `/join/verify`, the subscribe-confirm and unsubscribe landings, health check, static, and the rate-limited POST routes for a wish, a code check, registration and subscription), `guest` (token or account), `visitor` (the read-only Published-page routes `/p/<name>/...`, T3.1p: no credential, they call `public_*` only, and an unknown or unpublished name is the not-found, so the no-credential crawler expects 404 at an unknown name), `owner` (the owner account; named so it cannot be confused with a Member, the registered guest of Q79), `machine` (callers that are not people: the daily scheduled job and email-provider event callbacks; authenticated by a scheduler secret or a provider signature, design 7 §3). An unlisted route is not-found, and CI fails if the build contains a route that is not in the table | Stops "forgot to protect the new page" |
| 2. Handler check | Every page, route handler and server action starts with `requireOwner()`, `requireGuest()` or `requireMachine()` (routes of class `public` need none). It asks the auth service to validate the session (not just "a cookie exists"). Server actions are public POST endpoints, so they get the same check | Middleware-only protection has failed in this ecosystem before (a middleware bypass in Next.js was disclosed in 2025; **unverified, from background knowledge**, check when the framework is approved), so middleware is a convenience, never the only gate |
| 3. Database | Row-level security on every table with no anon access. Guests reach data only through the `public_*`, `guest_*` and `account_*` functions (§5.1). Owner-account rows are filtered by `memberships` | A bug in the web server still cannot hand out another page's rows |
| 4. Storage | Private buckets; signed URLs minted only after the same checks; 5-minute expiry (Q29) | Direct bucket links do not exist |

Behaviour for the owner's example:
- `/home` or any unknown path: not-found, same page for everyone.
- `/app` or `/app/...` with no session: redirect to login, with no page data in the response. After login the user returns to a **relative** path only (E35).
- Authenticated pages are `Cache-Control: no-store`; log out clears the cookie, so the back button shows nothing private (E34).
- A guest session or guest account on `/app/...`: same login redirect, no hint that the area exists beyond the login page.
- Errors for "wrong token", "rotated token" and "private page" are one identical response (already §4).
- IDs in URLs are always resolved through the caller's rights (no direct object access); the page is never taken from the URL for a guest.

## 10. Entry, registered guests, invite codes and email updates (owner 2026-10-26; Q77-Q81; supersedes the token-session sign-up of 2026-10-22)

### 10.1 Entry: no gate (Q77)

Nobody meets a sign-in wall. What a first-time visitor reaches depends on the credential they carry and the page's visibility:

| Visitor | Page Published | Page Token-only | Page Private |
|---|---|---|---|
| Tapped the tag (token cookie) | Page, read + wish | Page, read + wish | "Not available" |
| No token, no account | Page, read + wish (Q78) | "Tap the tag or scan the QR" notice (G-E1), nothing else (E47) | "Not available" |
| Registered guest signed in | Page, read + wish with prefilled name | Same | "Not available" |

Sign-in surfaces are always optional and never block reading: the menu item "Sign in / Đăng nhập", a row in Settings (G8), and the card shown after a wish is sent. Remembered choices (language, theme, tour seen, "dismissed the invite card") live in local storage; an account session is an HttpOnly cookie. The owner logs in at `/login` (§7), a separate door.

### 10.2 Wishes from a visitor with no credential (Q78)

A new write function, `public_guestbook_post(page_selector, submission_id, device_key, ip_key, display_name, body, lang, consent)`, is executable only by `vegenus_server`. `page_selector` is the page's public vanity name (routed only while Published), so the function can find, lock and charge one specific page; a nonexistent, Private, Token-only or foreign selector returns the generic not-available result and charges nothing. `submission_id` is a random id the form generates once per composed wish and keeps for retries (Q73); a repeat of the same id returns the first result and consumes no quota, like `guest_guestbook_post` (design 3 §3.9). Inside one transaction with the page row lock it requires `visibility = published`, the guestbook section enabled, then increments three buckets: device (default 3 per day, Q75), IP (**20 per rolling 24 hours**, Q78: a venue or carrier shares one address, E46) and page (50 per day). Over a limit: roll back, return `rate_limited`. Otherwise insert a `pending` entry with `author_kind = visitor`. It reads no table directly and never returns a pending entry. A Token-only page offers no-token visitors no form and no endpoint (E47).

### 10.3 Registered guests and invite codes (Q79)

Only the owner can create a door. A **code** is a credential for one registration.

**Generate** (owner screen O16, function `owner_create_invite_code(label, expires_at)`, owner role only): refused when `accounts + open codes + reserved codes` already reach the cap (default 50, Q38). The server draws 10 characters from a CSPRNG over the Crockford base32 alphabet (about 50 bits; no I, L, O, U; accepted case-insensitively and with or without a dash), stores `HMAC-SHA-256(server secret, "invite:" + normalised code)` (the `invite:` prefix keeps it apart from the email recipient hash; T3.6a `inviteCodeHash` in `src/lib/invites.ts`, which `join_code` must reuse) and returns the code **once**, in the same show-once style as the guest link (§3.2). A fast plain hash is fine for a 256-bit token but not for 50 bits: a stolen table could be brute-forced offline, so the hash is keyed with a server-only secret. The optional label is the owner's private note (never a real name in Git or in docs).

**States:** `open` → `reserved` → `redeemed`; `open` or `reserved` → `revoked`; `open` → expired when `expires_at` has passed (evaluated when used, no job needed). `reserved` returns to `open` when its reservation lapses.

```
Menu / Settings / after-wish card → "I have an invite code"
  1. Enter the code        POST /api/join/code  {code}
       header X-Vegenus-Guest: 1, Origin checked, rate limit per IP and per device
       5 wrong tries per hour, then a one-hour lockout; guessing is bounded by the code's 50 random bits and
       that lockout. A valid code is checked before the day count of wrong answers, so others' wrong answers never
       block an invitee; past 500 a UTC day a wrong answer is answered rate_limited (T6.2)
       answer: valid or one generic "not valid" (wrong, used, revoked, expired look identical, same latency)
  2. Start sign-up         POST /api/join/register  {code, email, display name?}     (no password or updates consent here)
       the code is checked again and reserved in ONE statement, under the page row lock. A live reservation is
       refused to a different address and reused by the same address (idempotent retry, E44). A lapsed
       reservation is treated as gone, for the same address too (E45):
         delete from pending_registrations where invite_code_id=$id and expires_at < now() and state='pending'   -- explicit expiry first; a 'confirming' row is cleaned up with its Auth user (below)
         update invite_codes
            set state='reserved',
                reserved_for_hash = HMAC(email),
                reserved_until    = case when state='reserved' and reserved_for_hash = HMAC(email)
                                          and reserved_until >= now()
                                         then reserved_until          -- live, same address: keep the original window
                                         else min(now()+30 min, code.expires_at if set) end -- fresh window, bounded by invite deadline
          where code_hash=$1 and not expired
            and ( state='open'
               or (state='reserved' and reserved_until < now())
               or (state='reserved' and reserved_until >= now() and reserved_for_hash = HMAC(email)) )
          returning id, reserved_until
         -- zero rows = generic error (a different address on a live reservation, or wrong/used/revoked/expired)
       no live pending_registrations row for this code: create one (expires_at = reserved_until) and queue the email
       a live row exists (same address, retry): a resend. Replace link_secret_hash (the previous link stops
                     working) and queue a new email; resend_count + 1, at most 3 per reservation. Nothing else
                     changes; a retry cannot set or change anything about the account
       the response is identical whether the address is new, existing, blocked, retried or rate-limited. If the
       address already belongs to a confirmed account, nothing is reserved and no verification email is sent
       (equal latency)
  3. Open the link         GET /join/verify shows a landing with a password field (new-password, show-password
       button), the display name, an unchecked updates consent checkbox and a "Confirm" button (E48). The password and consent are chosen here by the person who
       controls the mailbox, so nobody can plant a password for someone else's address. The button POSTs
       join_verify, which is NOT one database transaction because Auth is a separate service. Three idempotent
       phases, each safe to repeat with the same link:
         a. DB transaction (page row lock): registration live, link secret matches, code still reserved for
            this registration, invite deadline not passed, cap not exceeded; persist the confirmation checkbox value and consent version/time in the transition from 'pending' to 'confirming', and generate the new Auth user id, stored as auth_user_id before any Auth call. A second concurrent request finds 'confirming' and answers "in progress, try again" without changing consent or touching Auth; a request that finds the code already redeemed by this registration's user answers success (idempotent)
         b. Auth: create the user with the stored auth_user_id as its id (if Auth cannot take a chosen id, the
            id is recorded from user_metadata.registration_id by reconciliation; **unverified**, Phase 1), the email
            confirmed and the chosen password. Because the id is stored before the call, a crash right after Auth
            creation is recoverable: the job finds the user by that id. If a user with this email already exists and
            it is NOT the user recorded in auth_user_id (any Owner account, an existing Member, anyone else), stop
            with the generic error: nothing is reused, changed or deleted. Reuse (set the chosen password) only the
            user recorded in auth_user_id
         c. DB transaction (page row lock) that REVALIDATES everything: registration still exists in state
            'confirming' with the same link secret and auth_user_id, code still reserved for this registration (not
            revoked, not redeemed), reserved_until and invite deadline not passed, cap not exceeded. If any check fails: roll back,
            durably enqueue cleanup of the exact recorded Auth user (§3.8 of the data model), return the generic error. If all pass: insert
            guest_accounts (display name, tour state) and email_prefs (updates, consent version, consent_at), code
            -> redeemed (redeemed_user_id, redeemed_at), delete the registration row and its email address
       Resends are refused while the registration is 'confirming'. Failure between b and c leaves state
       'confirming' with auth_user_id set; opening the same link again finishes phase c with the same
       revalidation, and so does the daily job. The job deletes an Auth user only when its id equals a stored
       auth_user_id, it has no guest_accounts row and no membership, checked under the page lock; it then deletes the
       registration row and reopens the code only if the invite remains unexpired and still `reserved` for that registration (a
       revoked or redeemed code keeps its state). Rows in state 'confirming' are never
       removed by expiry alone: they are removed only after the Auth cleanup succeeds, and a re-registration of a
       lapsed code that finds a 'confirming' row runs that cleanup first, inline. The person sees "Something went
       wrong, nothing was saved, try again"; the same link works until the original expiry.
  4. Signed in             later visits: /signin with email + password; forgot password by emailed link
```

- **Why reserve, then consume (E45):** a typo in the email would otherwise burn the code. A reservation lasts at most 30 minutes and never beyond the invite deadline. When it lapses, the code is `open` again only if the invite itself is still valid; an expired invite stays unusable.
- **Revoke:** `open` or `reserved` → `revoked` at once; a pending registration for it fails at step 3. Revoking a `redeemed` code does nothing; Remove account (O15) revokes access and enqueues durable Auth cleanup (data model §3.8).
- **Owner list (O16):** label, state, created, expires, reserved until. The code itself is never shown again; a lost code is revoked and replaced.
- **Password handoff:** the password is entered only at step 3 and goes once from the confirmation landing to Auth over TLS, which creates the user already confirmed. No unconfirmed Auth user exists, so there is nothing to overwrite, clean up or hijack, and a resend cannot touch a password. Creating a confirmed user from the server is an Auth admin call (`auth.admin.createUser` with the email marked confirmed); its exact parameters are **unverified** and checked in Phase 1 against the Supabase docs (context7). Fallback if it is unavailable: Auth's own signup with Resend as SMTP (Q41), with the reservation logic unchanged.
- **Passwords:** handled by Supabase Auth (never by our code). Proposal: minimum 10 characters, no composition rules, a breached-password check if the vendor offers it (**unverified**).
- **Email unavailable (Q37):** until a verified sending domain exists, step 2 returns an "email is not available yet" state; no account is created without a verified email and nothing bypasses it. The owner sees the same warning in O16 and in O14.
- **Rotation (§3.1):** rotating the guest link no longer affects sign-up or a pending registration, because a token session is not required. Existing accounts, codes and pending registrations are untouched.
- A user is a Member (registered guest) or an owner account, never both (data model §3.2 trigger).

### 10.4 (retired)

The Member request to co-manage the owner's page (Q80) was withdrawn by the owner on 2026-10-27. A later, low-priority "request a workspace" flow is recorded as Q84 and is not designed here.

### 10.5 Email subscribers and updates (Q81, S19a)

A subscriber has no account and no password.

```
After a sent wish / after another interaction / Settings → "Get updates by email" (unchecked box + address)
  POST /api/subscribe {email, locale, source}      rate limited; generic response always
  → email_subscriptions row 'pending' (confirm secret stored as a hash, 24 h) + confirmation mail
  → link opens a landing with a "Confirm" button (E48) → state 'active', consent_at recorded
  → every mail: one-click unsubscribe link (secret derived from the subscription; landing with a button)
    and, if the vendor lets us set headers, List-Unsubscribe (unverified)
```

- **Cap:** 50 active subscribers per page (Q81 proposal); the cap is checked at confirmation inside the page row lock.
- **Updates digest:** the daily job (shared with the keep-alive job) finds pages with something newly published since the last digest and the owner's "Notify subscribers" switch on (O14). Recipients are active subscribers plus registered guests who turned updates on, de-duplicated by address hash, minus `email_suppressions`. One mail per recipient per day (`dedupe_key = digest:<page>:<date>:<recipient_hash>`), counts and a link only (E50). **Resend budget (plan §R: 100 a day):** the owner's reminders and digest to the owner are sent first; subscriber mail uses what remains and the rest carries over to the next day, oldest first.
- **Dispatch gate:** before each subscriber or Member digest send and retry, re-check that the page still exists, is not Private, notifications remain enabled, the recipient is still active and opted in, and the address is not suppressed. Cancel ineligible queued mail; count only currently published content from enabled sections. Serialize this check and provider submission against the corresponding privacy or consent change. A provider submission already begun before a change commits cannot be recalled; record uncertain outcomes without blindly resending. Owner-only transactional mail follows its own authorization and preference rules. Test queued and retried messages after Private, unpublish, unsubscribe, suppression, account removal and page deletion, including a change racing submission.
- **Bounces and complaints** add the address to `email_suppressions`.
- **Privacy (rule 3):** addresses never go to Git, docs, logs, analytics, error reports or Codex; the examples in this repo use `[EMAIL]`. Consent text is shown in the language of the page and stored with a version number.

## 11. Email and Zodiac data rules (summary; full rows in PRD §4.3, E39-E42)

- **Sending:** server only. The vendor API key lives in an environment variable and is never in Git, CI or the browser. A dedupe key per message prevents double sends; a daily cap guards the free quota; a bounce disables the address.
- **Content rules:** emails never contain a guest token, a guest-cookie link, private memory text or media. They link to the login page. Non-account mail carries a one-click opt-out.
- **Which mail:** welcome (after verification), anniversary reminder to the owner (N days before, from the page's anniversaries), new-wish digest to the owner (once a day, not one mail per wish), wish-approved thank-you to a registered guest that posted, verify and reset mail, subscription confirmation, the updates digest to subscribers and opted-in registered guests (§10.5).
- **Idempotency:** the vendor supports an `Idempotency-Key` header kept for 24 hours (plan §R), so a retry in that window cannot double-send; our own `email_log` dedupe key stops a second claim of the same mail. The daily job runs once a day ±59 minutes, so a next-day resend could fall outside the 24 hours: the one retry happens in the same run, a few seconds after the first failure, with the same key and body, and a row still unconfirmed at the next run is marked failed, never resent (T3.10 review).
- **Scheduling:** reuse the daily keep-alive job to dispatch reminders (Vercel Hobby cron runs at most once a day, ±59 minutes: verified, plan §3).
- **Zodiac (corrected by the owner 2026-10-22):** the section is about the **couple**. Guests never enter a birthday. The owner enters the partners' birth dates in the dashboard; the server computes the signs and stores the dates encrypted (design 3 §3.10, Q46-Q49). Before that table exists, the design must specify: AES-256-GCM with a unique random nonce per value, key id and user id as associated data, key backup and rotation, behaviour when the key is missing, server-side validation, consent withdrawal, and removal from queues and backups under a stated retention. An environment variable is where the key lives, not a key-management plan. Analytics, error reports and session recordings must not capture the date field.

