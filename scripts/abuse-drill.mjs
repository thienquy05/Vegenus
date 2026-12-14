// T6.3: the abuse drills of PRD E11, E22, E38 and E46 (design 7 §5, Phase 6 row), run as an attacker would, over HTTP
// against a running app: wish spam and script text, sign-in and reset guessing, invite-code guessing, a crowd on one
// address. It prints PASS, FAIL or SKIP per check and exits 1 on any FAIL. Placeholder data only.
//
//   DRILL_BASE=http://localhost:3000 DRILL_PAGE=<published page name> DRILL_OWNER=<owner address> node scripts/abuse-drill.mjs
//
// It spends the day's limits of that page and address (up to 30 visitor wishes, so run it on a fresh seed page) and
// leaves pending wishes behind. On localhost each check sends its own made-up client address (x-forwarded-for,
// 198.18.0.0/15), so checks do not share a bucket and a second address is possible. A deployment overwrites that header
// with the real address, so there every check comes from this machine's one address and the checks that need a second
// one are skipped; a deployment is refused unless DRILL_REMOTE names its host, and must never be production.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = new URL(process.env.DRILL_BASE ?? "http://localhost:3000");
const PAGE = process.env.DRILL_PAGE ?? "demo";
const OWNER = process.env.DRILL_OWNER ?? `owner-${PAGE}@example.test`;
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(BASE.hostname);
if (!LOCAL && process.env.DRILL_REMOTE !== BASE.hostname) {
  console.error(`Refused: ${BASE.origin} is not this machine. Set DRILL_REMOTE=${BASE.hostname} for a development deployment (never production).`);
  process.exit(2);
}
// The version a wish must consent to (the database refuses any other), read from the notice's own source.
const CONSENT = Number(readFileSync(new URL("../src/lib/privacy.ts", import.meta.url), "utf8").match(/version: (\d+)/)[1]);

let failed = 0;
const check = (name, ok, got) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (got ${JSON.stringify(got)})`}`);
};
const skip = (name, why) => console.log(`SKIP ${name}: ${why}`);
// A new client address on localhost, never one given out before in this run (198.18.<run>.<n>); on a deployment the
// one real address (undefined: the header is not sent).
const run = randomBytes(1)[0];
let given = 0;
const address = () => (LOCAL ? `198.18.${run}.${++given}` : undefined); // a run uses fewer than 30
const device = () => `vegenus_d=${randomBytes(32).toString("base64url")}`; // a new browser: its own wish-limit cookie

// One request as the guest app sends it (same origin, the guest header), from `ip` with the `cookie` given.
async function send(path, body, { ip, cookie, origin = BASE.origin, guest = true, form } = {}) {
  const headers = { origin, ...(guest && { "x-vegenus-guest": "1" }), ...(ip && { "x-forwarded-for": ip }), ...(cookie && { cookie }) };
  const res = await fetch(new URL(path, BASE), {
    method: "POST", redirect: "manual", headers: form ? headers : { ...headers, "content-type": "application/json" },
    body: form ? new URLSearchParams(form) : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null), location: res.headers.get("location") };
}
const wish = (text, opts) =>
  send("/api/guest/wish", { page: PAGE, submission_id: randomUUID(), display_name: "[GUEST]", body: text, lang: "en", consent: CONSENT }, opts);
const times = async (n, fn) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await fn(i)); // one after another, as one client sends them
  return out;
};
const statuses = (rs) => rs.map((r) => r.status).join(",");
const password = () => randomBytes(9).toString("base64url");
const nobody = () => `nobody-${randomUUID()}@example.test`;

// E11 and E46: wishes on the Published page from visitors with no tag or account (Q75, Q78; design 3 §3.9).
async function wishes() {
  const ip = address();
  const one = { ip, cookie: device() };
  check("E11 a post without the guest header is refused", (await send("/api/guest/wish", {}, { ...one, guest: false })).status === 403);
  check("E11 a post from another site is refused", (await send("/api/guest/wish", {}, { ...one, origin: "https://attacker.example" })).status === 403);
  const long = await wish("a".repeat(501), one);
  check("E11 a wish over 500 characters is refused", long.status === 400, long);
  const sent = await wish("<script>alert(1)</script><img src=x onerror=alert(1)>", one);
  check("E11 script text is taken as plain text into the queue", sent.status === 200 && sent.body?.status === "sent", sent);
  const shown = await send("/api/guest/wishes", { page: PAGE }, one);
  // The page must have approved wishes (the seed has 5), so an empty or broken list cannot pass.
  check("E11 a pending wish is not shown to guests",
    shown.status === 200 && shown.body?.entries?.length > 0 && !JSON.stringify(shown.body).includes("<script>"), shown);
  const more = await times(3, () => wish("[WISH]", one));
  check("E11 one device: 3 wishes a day, the 4th refused with its wait",
    statuses(more) === "200,200,429" && more[2].body?.retry_after > 0 && more[2].body?.shared === false && more[2].body?.page === false, more.map((r) => r.body));
  // E46: a venue crowd shares one address. The first device used 3 of the address's 20; 17 more devices each post once.
  const crowd = await times(17, () => wish("[WISH]", { ip, cookie: device() }));
  check("E46 a crowd on one address: 20 wishes from many devices are all taken", crowd.every((r) => r.status === 200), statuses(crowd));
  const over = await wish("[WISH]", { ip, cookie: device() });
  check("E46 the address's 21st wish is refused as shared", over.status === 429 && over.body?.shared === true && over.body?.page === false, over);
  // E11, an open page abused from many addresses (T6.2, Q190): visitors use at most 30 of the page's 50 a day.
  if (!LOCAL) return skip("E11 visitors' share of the page", "needs a second address");
  const bots = await times(10, () => wish("[WISH]", { ip: address(), cookie: device() }));
  const last = await wish("[WISH]", { ip: address(), cookie: device() });
  // page: the guest is told the page is full for today, not that their own wishes used a limit (T6.3, Q190).
  check("E11 bots on many addresses: visitors stop at 30 of the page's 50, told the page is full",
    bots.every((r) => r.status === 200) && last.status === 429 && last.body?.shared === false && last.body?.page === true, `${statuses(bots)} then ${last.status}`);
}

// E22: sign-in and reset guessing (token flow §10.3; login_attempt: 5 per address and 20 per client address in a
// 15-minute window, shared by the owner form, the Member sign-in and the reset). Only 11 tries reach Supabase Auth,
// whose own limit (30 sign-ins per 5 minutes) counts the app server's one address for every user.
async function signIn() {
  const left = 15 * 60_000 - (Date.now() % (15 * 60_000));
  if (left < 60_000) await new Promise((r) => setTimeout(r, left + 1000)); // every check inside one window
  const ip = address();
  const owner = (email) => send("/api/owner/login", null, { ip, guest: false, form: { email, password: password(), next: "/app" } });
  const tries = await times(5, () => owner(OWNER));
  const unknown = await owner(nobody());
  check("E22 owner form: a wrong password and an unknown address answer the same",
    tries.every((r) => r.status === 303 && r.location === unknown.location), [...tries, unknown]);
  const member = (email, ip) => send("/api/account/login", { email, password: password() }, { ip });
  // The owner form never says it is limited; the same address's next try, on the Member sign-in, does.
  check("E22 owner address: the 6th try is refused (counted with the owner form's 5)", (await member(OWNER, ip)).status === 429);
  const at = address() ?? ip;
  const guess = nobody();
  const m = await times(6, () => member(guess, at));
  check("E22 Member sign-in: 5 wrong tries, the 6th refused", statuses(m) === "400,400,400,400,400,429", statuses(m));
  const reset = (email) => send("/api/account/reset", { email, lang: "en" }, { ip: at });
  const known = await reset(OWNER);
  if (known.status === 503 && known.body?.error === "email_unavailable") skip("E22 password reset and one address, many accounts", "email is not set up on this app");
  else {
    const strange = await reset(nobody());
    check("E22 reset: a known and an unknown address answer the same",
      known.status === 200 && strange.status === 200 && JSON.stringify(known.body) === JSON.stringify(strange.body), [known, strange]);
    const again = await times(5, () => reset(OWNER));
    check("E22 reset: the 6th request for one address is refused", statuses(again) === "200,200,200,200,429", statuses(again));
    // One client address trying many accounts: refused at the window's 21st try (sooner on a deployment, where the
    // checks above came from the same address). Through the reset, which charges the same address bucket without
    // signing in (and mails only a Member's address).
    const spray = address() ?? ip;
    const s = await times(21, () => send("/api/account/reset", { email: nobody(), lang: "en" }, { ip: spray }));
    check("E22 one address, many accounts: refused by the 21st try",
      LOCAL ? s.findIndex((r) => r.status === 429) === 20 : s.at(-1).status === 429, statuses(s));
  }
}

// E38: invite-code guessing (join_code: 5 wrong tries lock the client address and the device for an hour; wrong,
// used, revoked and expired codes are one answer). No valid code is needed: the lockout is what bounds guessing.
async function inviteCodes() {
  const ip = address();
  const cookie = device();
  const part = () => randomBytes(3).toString("hex").slice(0, 5).toUpperCase();
  const code = () => `${part()}-${part()}`;
  const tries = await times(5, (i) => send("/api/join/code", { code: i === 4 ? "not a code" : code() }, { ip, cookie }));
  check("E38 wrong codes (and text that is no code) get one generic answer", tries.every((r) => r.status === 400 && r.body?.error === "code_invalid"), tries);
  check("E38 the 6th try from that device and address is refused", (await send("/api/join/code", { code: code() }, { ip, cookie })).status === 429);
  check("E38 a new device on the locked address is refused", (await send("/api/join/code", { code: code() }, { ip, cookie: device() })).status === 429);
  if (!LOCAL) return skip("E38 the locked device on another address", "needs a second address");
  check("E38 the locked device on a new address is refused", (await send("/api/join/code", { code: code() }, { ip: address(), cookie })).status === 429);
}

await wishes();
await signIn();
await inviteCodes();
console.log(failed ? `${failed} check(s) failed` : "All drills passed");
process.exit(failed ? 1 : 0);
