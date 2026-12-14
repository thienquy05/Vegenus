// T5.4: fills the development Supabase project (never production) with one published placeholder page, so a preview
// deployment has a page to open on the test phones: every section on, memories with placeholder photos, places pinned
// on the Together map, approved wishes, a Home note with picks and two Zodiac partners. Placeholder data only.
//
// Run from the repository root, with the dev project's values typed into this shell only (never committed):
//   SUPABASE_URL=… SUPABASE_SECRET_KEY=… SUPABASE_DB_URL=… SUPABASE_DB_CA=<certificate file> node scripts/seed-dev.mjs
// It refuses a database that already holds any other page or account (a production project would), and a database URL
// of another project than SUPABASE_URL; it does nothing when the seed page exists already. All rows go in at once, so a
// failed run leaves no page behind and can simply be run again. SEED_VANITY sets the address (default `demo`, opened at /p/demo).
// SEED_ALLOW_OTHER_PAGES=1 is for the local test only (scripts/tests/seed_dev_test.sh) and is refused for a hosted database.
import { createClient } from "@supabase/supabase-js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const { SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_DB_URL, SEED_VANITY = "demo", SEED_ALLOW_OTHER_PAGES } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !SUPABASE_DB_URL) {
  console.error("Set SUPABASE_URL, SUPABASE_SECRET_KEY and SUPABASE_DB_URL for the development project.");
  process.exit(2);
}
const PAGE = process.env.SEED_PAGE ?? "00000000-0000-4000-8000-00000000de00";
const OWNER_EMAIL = `owner-${SEED_VANITY}@example.test`;

let sharp;
try {
  sharp = (await import("sharp")).default; // installed with Next.js; draws the placeholder photos
} catch {
  console.error("The placeholder photos need `sharp` (installed with Next.js): run `npm ci` first.");
  process.exit(2);
}

const refuse = (why) => {
  console.error(`Refused: ${why}`);
  process.exit(1);
};
// One database host: postgres.js takes the host after the first "@" and a list from a comma, URL after the last "@".
const authority = SUPABASE_DB_URL.split("/")[2] ?? "";
if (authority.split("@").length > 2 || /,|%2c/i.test(authority)) refuse("SUPABASE_DB_URL must name one host (percent-encode @ and , in the password).");
// The API and the database must be the same project: the guard below reads the database, but users and files go
// through the API. Hosted: the project ref (the API host's first label) is a whole label of the database host
// (db.<ref>.supabase.co) or the end of the pooler user name (postgres.<ref>).
const local = (u) => /^(localhost|127\.0\.0\.1)$/.test(new URL(u).hostname);
const [api, db] = [new URL(SUPABASE_URL), new URL(SUPABASE_DB_URL)];
const ref = api.hostname.split(".")[0];
// A supabase.co API address is exactly https://<20-character project ref>.supabase.co (not db.<ref>.supabase.co).
if (api.hostname.endsWith(".supabase.co") && !/^[a-z0-9]{20}\.supabase\.co$/.test(api.hostname)) refuse("SUPABASE_URL is not a project API address (https://<project ref>.supabase.co).");
if (!local(SUPABASE_URL) && api.protocol !== "https:") refuse("a hosted SUPABASE_URL must use https (the secret key goes with every request).");
if (local(SUPABASE_URL) !== local(SUPABASE_DB_URL) || (!local(SUPABASE_URL) && !db.hostname.split(".").includes(ref) && db.username.split(".").at(-1) !== ref)) {
  refuse("SUPABASE_URL and SUPABASE_DB_URL belong to different projects.");
}
if (SEED_ALLOW_OTHER_PAGES === "1" && !local(SUPABASE_DB_URL)) refuse("SEED_ALLOW_OTHER_PAGES is for the local stack only.");
// A hosted database is verified against the project's certificate before the password goes out (postgres.js "require"
// encrypts but accepts any certificate): SUPABASE_DB_CA is the file from the project's Database settings, SSL.
// An empty `ca` would fall back to every public CA, so the file must hold a certificate.
let ca = "";
try {
  if (!local(SUPABASE_DB_URL)) ca = readFileSync(process.env.SUPABASE_DB_CA, "utf8");
} catch {} // unset or unreadable: refused below
if (!local(SUPABASE_DB_URL) && !ca.includes("-----BEGIN CERTIFICATE-----")) {
  console.error("Refused: set SUPABASE_DB_CA to the project's SSL certificate file (Database settings) so the database is verified.");
  process.exit(1);
}
const ssl = local(SUPABASE_DB_URL) ? false : { ca, rejectUnauthorized: true };
const sql = postgres(SUPABASE_DB_URL, { max: 1, ssl });
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
try {
  const [{ others }] = await sql`select (select count(*) from public.pages where id <> ${PAGE})
    + (select count(*) from auth.users where email is distinct from ${OWNER_EMAIL}) as others`;
  if (others > 0 && SEED_ALLOW_OTHER_PAGES !== "1") {
    console.error(`Refused: ${others} other page(s) or account(s) exist, so this is not an empty development project.`);
    process.exit(1);
  }
  if ((await sql`select 1 from public.pages where id = ${PAGE}`).length) {
    console.log(`Already seeded: /p/${SEED_VANITY}. Nothing changed.`);
    process.exit(0);
  }

  // The owner exists only so the Zodiac partners go through the owner's own save and publish functions.
  // An earlier failed run may have made it already.
  let [{ id: owner } = {}] = await sql`select id from auth.users where email = ${OWNER_EMAIL}`;
  if (!owner) {
    const { data: made, error } = await supabase.auth.admin.createUser({ email: OWNER_EMAIL, password: randomBytes(24).toString("base64url"), email_confirm: true });
    if (error) throw error;
    owner = made.user.id;
  }

  // A flat two-colour placeholder photo, WebP, at the variant's size.
  const COLOURS = [["#9bb7d4", "#e8c39e"], ["#c9a7d8", "#f2d4c2"], ["#8fc7b8", "#f3e3a2"], ["#e7a59c", "#b9c6e8"], ["#a8c69f", "#e9c7d9"], ["#d9b38c", "#9fb5c9"]];
  const photo = (n, w, h) => {
    const [a, b] = COLOURS[n % COLOURS.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
    return sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer();
  };
  const SIZES = { thumb: 480, display: 1280 }; // width; 4:3 landscape or 3:4 portrait
  let files = 0;
  // Photo ids come from the page and the photo, so a run after a failed one overwrites its files instead of orphaning them.
  const photoId = (key) => createHash("sha256").update(`${PAGE}/${key}`).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, "$1-$2-4$3-8$4-$5");
  async function addPhoto(sql, item, n, portrait = false, key = `memory-${n}`) {
    const id = photoId(key);
    const [w, h] = portrait ? [3, 4] : [4, 3];
    await sql`insert into public.media (id, page_id, item_id, kind, state, width, height)
      values (${id}, ${PAGE}, ${item}, 'photo', 'ready', ${SIZES.display}, ${Math.round((SIZES.display * h) / w)})`;
    for (const [variant, width] of Object.entries(SIZES)) {
      const bytes = await photo(n, width, Math.round((width * h) / w));
      const bucket = `media-${variant}`;
      const path = `pages/${PAGE}/media/${id}/${variant}`;
      const { error: up } = await supabase.storage.from(bucket).upload(path, bytes, { contentType: "image/webp", upsert: true });
      if (up) throw up;
      files++;
      await sql`insert into public.media_variants (media_id, page_id, variant, bucket, path, mime, bytes, write_until)
        values (${id}, ${PAGE}, ${variant}, ${bucket}, ${path}, 'image/webp', ${bytes.length}, now())`;
    }
    return id;
  }
  const publish = (sql, id) => sql`update public.items i set status = 'published', published = public.item_snapshot(i) where i.id = ${id}`;

  // One transaction (`sql` below is it). Files are uploaded on the way (upsert); a failed run only leaves files.
  await sql.begin(async (sql) => {
    await sql`insert into public.pages (id, theme, default_lang, visibility, timezone, copy_published_at, setup_completed_at, label_a, label_b, vanity_name)
      values (${PAGE}, 'a_dreamy', 'en', 'published', 'UTC', now(), now(), '[PARTNER_A]', '[PARTNER_B]', ${SEED_VANITY})`;
    await sql`insert into public.memberships (page_id, user_id, role) values (${PAGE}, ${owner}, 'owner')`;
    await sql`update public.page_sections set enabled = true where page_id = ${PAGE}`;

    // Memories: eight, six with a photo (one portrait), dated across three years (a memory always has a date).
    const memories = [];
    for (let n = 1; n <= 8; n++) {
      const id = randomUUID();
      const date = `${2022 + (n % 3)}-0${1 + (n % 9)}-01`; // month precision: the first of the month
      await sql`insert into public.items (id, page_id, kind, lang, title, body, event_date, date_precision, sort_order)
        values (${id}, ${PAGE}, 'memory', 'en', ${`[MEMORY_${n}]`}, ${`[MESSAGE_${n}]`}, ${date}, 'month', ${n})`;
      const media = n <= 6 ? await addPhoto(sql, id, n, n === 2) : null;
      await publish(sql, id);
      memories.push({ id, media });
    }

    // Together: four places, three pinned on the map (the first with a photo), one in the list only.
    for (let n = 1; n <= 4; n++) {
      const id = randomUUID();
      const slot = n <= 3 ? n * 7 : null;
      await sql`insert into public.items (id, page_id, kind, lang, title, body, event_date, date_precision, sort_order, map_slot, map_x, map_y)
        select ${id}, ${PAGE}, 'milestone', 'en', ${`[PLACE_${n}]`}, '[NOTE]', ${`202${n}-01-01`}, 'year', ${n},
          ${slot}::smallint, (public.map_anchor(${PAGE}, ${slot}::int))[1], (public.map_anchor(${PAGE}, ${slot}::int))[2]`;
      if (n === 1) await addPhoto(sql, id, 3, false, "place-1");
      await publish(sql, id);
    }

    // Home: the note and three picks from the memories' photos.
    const home = randomUUID();
    await sql`insert into public.items (id, page_id, kind, lang, body) values (${home}, ${PAGE}, 'home', 'en', '[HOME_NOTE]')`;
    for (const [position, m] of memories.slice(0, 3).entries()) {
      await sql`insert into public.home_picks (item_id, page_id, media_id, position, published_position) values (${home}, ${PAGE}, ${m.media}, ${position}, ${position})`;
    }
    await publish(sql, home);

    // Wishes: five approved.
    for (let n = 1; n <= 5; n++) {
      await sql`insert into public.guestbook_entries (page_id, display_name, body, lang, status, submission_id, author_kind, consent_version)
        values (${PAGE}, ${`[GUEST_${n}]`}, ${`[WISH_${n}]`}, 'en', 'approved', gen_random_uuid(), 'visitor', 1)`;
    }

    // Zodiac: two partners through the owner's save and publish (a placeholder sealed record, no birth date anywhere).
    await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: owner, role: "authenticated" })}, true)`;
    // The record cannot open, so the placeholder charts stand in for the ones the route derives at Publish (T6.1).
    const birth = { enc: `\\x${"ab".repeat(60)}`, key_id: "seed", has_time: false, has_place: false };
    const chart = (western, year) => ({ calc_version: 1, western_sign: western, moon_sign: null, rising_sign: null, vn_year: year, vn_month: 42,
      vn_day: 17, vn_hour: null, narrowing: 365, birth_sky: { approximate: true } });
    for (const [slot, label] of [[1, "[PARTNER_A]"], [2, "[PARTNER_B]"]]) {
      await sql`select public.owner_save_partner(${PAGE}, ${slot}, null, ${label}, 'set', ${sql.json(birth)}, false, false, gen_random_uuid())`;
    }
    const [{ vers }] = await sql`select jsonb_object_agg(slot::text, version) as vers from public.partner_profiles where page_id = ${PAGE}`;
    await sql`select public.owner_zodiac_publish(${sql.json(vers)}, '{}', gen_random_uuid(), ${sql.json({ 1: chart(4, 38), 2: chart(9, 43) })})`;
  });

  console.log(`Seeded: /p/${SEED_VANITY} (8 memories, 4 places, 5 wishes, Home, 2 Zodiac partners; ${files} placeholder files).`);
} finally {
  await sql.end();
}
