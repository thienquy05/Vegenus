import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CALC_VERSION, chart, narrowing } from "@/lib/zodiac/chart";
import { seal } from "@/lib/zodiac/crypto";
import { sky } from "@/lib/zodiac/sky";

// T3.9a: the Zodiac birth-data save and read (data model §3.10 "Encryption"; PRD E40, E33). The route validates the
// record, seals it for the owner's page and slot, computes the chart and stores only ciphertext and values; reading
// opens the record for the owner alone, or says "unavailable". The date never reaches the database, a log or a guest.
// T3.9b: the two guest choices on save, the narrowing count, the system setting, Publish and Unpublish. T6.1 (Q183):
// only the sealed record and its flags reach the database; the signs, pillars, notes, count and sky are derived from the
// opened record on each read and Publish, so the working copy holds no value that narrows the date without the key.
const getUser = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requestAuth: vi.fn(async () => ({ auth: { getUser }, rpc })),
}));
const { POST: save } = await import("./route");
const { POST: read } = await import("./get/route");
const { POST: system } = await import("./system/route");
const { POST: publish } = await import("./publish/route");
const { POST: unpublish } = await import("./unpublish/route");

const PAGE = "00000000-0000-4000-8000-00000000000a";
const REQUEST_ID = "00000000-0000-4000-8000-000000000001";
const KEY = Buffer.alloc(32, 7).toString("base64");
const HANOI = 1581130;
const empty = (slot: number) => ({ slot, label: `Partner ${slot}`, version: null, enc: null });
const snapshot = (partners: object[]) => ({ page_id: PAGE, default_system: "western", partners });
const stored = (enc: string, extra = {}) => ({
  slot: 1,
  label: "Partner A",
  version: 1,
  enc,
  key_id: "k1",
  has_time: false,
  has_place: false,
  show_details: false,
  hide_animal: false,
  published_at: null,
  published: null,
  ...extra,
});
const post = (handler: typeof save, body: unknown, origin = "http://localhost:3000") =>
  handler(
    new NextRequest("http://localhost:3000/api/owner/zodiac", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
const SET = { slot: 1, base_version: null, label: "Partner A", birth: { date: "1990-07-15" }, show_details: false, hide_animal: false, request_id: REQUEST_ID };
const savedArgs = () => rpc.mock.calls.find(([name]) => name === "owner_save_partner")?.[1];

beforeEach(() => {
  vi.stubEnv("VEGENUS_BIRTH_KEYS", `k1:${KEY}`);
  getUser.mockReset().mockResolvedValue({ data: { user: { id: "00000000-0000-0000-0000-0000000000f1" } } });
  // owner_zodiac answers the page; owner_save_partner echoes the record it was given, as the database would.
  rpc.mockReset().mockImplementation(async (name: string, args: Record<string, unknown>) =>
    name === "owner_zodiac"
      ? { data: snapshot([empty(1), empty(2)]), error: null }
      : { data: snapshot([args.mode === "set" ? stored((args.birth as { enc: string }).enc) : empty(1), empty(2)]), error: null },
  );
});
afterEach(() => vi.unstubAllEnvs());

test("set: sealed for the owner's page and slot; only the record and its flags go to the database, no derived value", async () => {
  const log = vi.spyOn(console, "log");
  const err = vi.spyOn(console, "error");
  const res = await post(save, SET);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const args = savedArgs();
  expect(args).toMatchObject({ page: PAGE, slot: 1, base_version: null, label: "Partner A", mode: "set", show_details: false, hide_animal: false, request_id: REQUEST_ID });
  expect(args.birth).toEqual({ enc: expect.stringMatching(/^\\x[0-9a-f]+$/), key_id: "k1", has_time: false, has_place: false });
  expect(JSON.stringify(rpc.mock.calls)).not.toContain("1990");
  const body = await res.json();
  // the answer derives the chart and sky from the stored record, for the owner alone
  expect(body.zodiac.partners[0]).toMatchObject({ slot: 1, birth: { date: "1990-07-15" }, unavailable: false, western_sign: 3, birth_sky: sky({ date: "1990-07-15" }) });
  expect(body.zodiac.partners[0]).not.toHaveProperty("enc");
  expect(body.zodiac.partners[0]).not.toHaveProperty("key_id");
  expect(JSON.stringify([...log.mock.calls, ...err.mock.calls])).not.toContain("1990");
});

test("time and place: the record keeps them, the derived chart has the rising sign and hour pillar", async () => {
  const res = await post(save, { ...SET, birth: { date: "1990-07-15", time: "08:00", place: HANOI } });
  expect(Object.keys(savedArgs().birth).sort()).toEqual(["enc", "has_place", "has_time", "key_id"]);
  expect(savedArgs().birth).toMatchObject({ has_time: true, has_place: true });
  expect((await res.json()).zodiac.partners[0]).toMatchObject({ vn_hour: expect.any(Number), rising_sign: expect.any(Number) });
});

test("keep (no birth field) saves the label alone; null clears (withdrawal); neither seals anything", async () => {
  await post(save, { slot: 2, base_version: 4, label: "Partner B", show_details: true, hide_animal: true, request_id: REQUEST_ID });
  expect(savedArgs()).toMatchObject({ slot: 2, base_version: 4, mode: "keep", birth: null, show_details: true, hide_animal: true });
  rpc.mockClear();
  vi.stubEnv("VEGENUS_BIRTH_KEYS", "");
  const res = await post(save, { ...SET, base_version: 5, birth: null });
  expect(res.status).toBe(200);
  expect(savedArgs()).toMatchObject({ mode: "clear", birth: null });
  expect(rpc).not.toHaveBeenCalledWith("owner_zodiac");
});

test("a missing key stores nothing and answers 503 birth_key_missing", async () => {
  vi.stubEnv("VEGENUS_BIRTH_KEYS", "");
  const res = await post(save, SET);
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "birth_key_missing" });
  expect(savedArgs()).toBeUndefined();
});

test("invalid input is refused before the database", async () => {
  for (const [body, error] of [
    [{ ...SET, birth: { date: "2023-02-29" } }, { error: "invalid_birth" }],
    [{ ...SET, birth: { date: "1990-07-15", time: "08:00" } }, { error: "invalid_birth" }],
    [{ ...SET, label: "   " }, { error: "invalid_name", reason: "required" }],
    [{ ...SET, slot: 3 }, null],
    [{ ...SET, base_version: 0 }, null],
    [{ ...SET, request_id: "x" }, null],
    [{ ...SET, label: 5 }, null],
    [{ ...SET, show_details: undefined }, null],
    [{ ...SET, hide_animal: "yes" }, null],
  ] as const) {
    const res = await post(save, body);
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text ? JSON.parse(text) : null).toEqual(error);
  }
  expect(rpc).not.toHaveBeenCalled();
});

test("database answers: conflict 409, setup not finished 409, not the owner 403, outage 503", async () => {
  for (const [result, status, body] of [
    [{ data: null, error: null }, 409, { error: "conflict" }],
    [{ data: null, error: { code: "55000" } }, 409, { error: "setup_not_finished" }],
    [{ data: null, error: { code: "42501" } }, 403, null],
    [{ data: null, error: { code: "08006" } }, 503, null],
  ] as const) {
    rpc.mockImplementation(async (name: string) => (name === "owner_zodiac" ? { data: snapshot([empty(1), empty(2)]), error: null } : result));
    const res = await post(save, SET);
    expect(res.status).toBe(status);
    if (body) expect(await res.json()).toEqual(body);
  }
});

test("another origin is refused; a signed-out caller is refused", async () => {
  expect((await post(save, SET, "https://elsewhere.example")).status).toBe(403);
  getUser.mockResolvedValue({ data: { user: null } });
  expect((await post(save, SET)).status).toBe(401);
  expect((await post(read, {})).status).toBe(401);
});

test("read: opens each record for the owner; never forwards the ciphertext or key id", async () => {
  const sealed = seal({ date: "1990-07-15" }, PAGE, 1)!;
  rpc.mockResolvedValue({ data: snapshot([stored(`\\x${sealed.data.toString("hex")}`), empty(2)]), error: null });
  const res = await post(read, {});
  const birth = { date: "1990-07-15" };
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = await res.json();
  expect(body.zodiac.page_id).toBeUndefined();
  expect(body.zodiac.partners).toEqual([
    { slot: 1, label: "Partner A", version: 1, birth, unavailable: false, has_time: false, has_place: false, show_details: false, hide_animal: false,
      published_at: null, calc_version: CALC_VERSION, ...chart(birth), birth_sky: sky(birth), lunar: expect.any(Object), changed: true },
    { slot: 2, label: "Partner 2", version: null, birth: null, unavailable: false, lunar: null, changed: false },
  ]);
});

test("read: a missing key or a record that does not open shows 'unavailable' and no derived value", async () => {
  const sealed = seal({ date: "1990-07-15" }, "00000000-0000-4000-8000-0000000000ff", 1)!; // sealed for another page
  rpc.mockResolvedValue({ data: snapshot([stored(`\\x${sealed.data.toString("hex")}`), empty(2)]), error: null });
  const shown = (await (await post(read, {})).json()).zodiac.partners[0];
  expect(shown).toMatchObject({ birth: null, unavailable: true, changed: false });
  expect(shown).not.toHaveProperty("western_sign");
  expect(shown).not.toHaveProperty("birth_sky");
  vi.stubEnv("VEGENUS_BIRTH_KEYS", "");
  expect((await (await post(read, {})).json()).zodiac.partners[0]).toMatchObject({ birth: null, unavailable: true });
  rpc.mockResolvedValue({ data: null, error: { code: "55000" } });
  expect((await post(read, {})).status).toBe(409);
});

// "Changes not published": what Publish would copy now (derived from the record) differs from what guests see.
test("read: changed compares the derived snapshot with the published one", async () => {
  const birth = { date: "1990-07-15" };
  const enc = `\\x${seal(birth, PAGE, 1)!.data.toString("hex")}`;
  const c = chart(birth);
  const basic = { slot: 1, label: "Partner A", calc_version: CALC_VERSION, western_sign: c.western_sign, vn_year: c.vn_year, details: null };
  const changed = async (extra: object) => {
    rpc.mockResolvedValue({ data: snapshot([stored(enc, extra), empty(2)]), error: null });
    return (await (await post(read, {})).json()).zodiac.partners[0].changed;
  };
  expect(await changed({ published: basic })).toBe(false);
  expect(await changed({ published: { ...basic, label: "Partner Z" } })).toBe(true);
  expect(await changed({ published: basic, hide_animal: true })).toBe(true);
  expect(await changed({ published: { ...basic, vn_year: null }, hide_animal: true })).toBe(false);
  const details = { moon_sign: c.moon_sign, rising_sign: null, vn_month: c.vn_month, vn_day: c.vn_day, vn_hour: null, birth_sky: sky(birth) };
  expect(await changed({ published: { ...basic, details }, show_details: true })).toBe(false);
  expect(await changed({ published: basic, show_details: true })).toBe(true);
});

test("read: the owner sees the lunar date of an opened record (Tết 2024 is 1/1)", async () => {
  const sealed = seal({ date: "2024-02-10" }, PAGE, 1)!;
  rpc.mockResolvedValue({ data: snapshot([stored(`\\x${sealed.data.toString("hex")}`), empty(2)]), error: null });
  const body = await (await post(read, {})).json();
  expect(body.zodiac.partners[0].lunar).toEqual({ year: 2024, month: 1, day: 1, leap: false });
  expect(body.zodiac.partners[1].lunar).toBeNull();
});

test("system: western or vietnamese with a request id", async () => {
  rpc.mockResolvedValue({ data: snapshot([empty(1), empty(2)]), error: null });
  const res = await post(system, { default_system: "vietnamese", request_id: REQUEST_ID });
  expect(res.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("owner_zodiac_system", { system: "vietnamese", request_id: REQUEST_ID });
  expect((await res.json()).zodiac.default_system).toBe("western");
  rpc.mockClear();
  expect((await post(system, { default_system: "chinese", request_id: REQUEST_ID })).status).toBe(400);
  expect((await post(system, { default_system: "western" })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test("publish: the versions and consented slots go to the database; its refusals become 409 answers", async () => {
  const PUBLISH = { versions: { 1: 4, 2: null }, consent: [2], request_id: REQUEST_ID };
  rpc.mockResolvedValue({ data: snapshot([empty(1), empty(2)]), error: null });
  expect((await post(publish, PUBLISH)).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("owner_zodiac_publish", { versions: { 1: 4, 2: null }, consent: [2], request_id: REQUEST_ID, charts: {} });
  for (const [data, body] of [
    [null, { error: "conflict" }],
    [{ error: "narrowing", partners: [{ slot: 2, days: 9 }] }, { error: "narrowing", partners: [{ slot: 2, days: 9 }] }],
    [{ error: "nothing_to_publish" }, { error: "nothing_to_publish" }],
  ] as const) {
    rpc.mockImplementation(async (name: string) => ({ data: name === "owner_zodiac" ? snapshot([empty(1), empty(2)]) : data, error: null }));
    const res = await post(publish, PUBLISH);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(body);
  }
  rpc.mockClear();
  for (const body of [
    { ...PUBLISH, versions: { 1: 4 } },
    { ...PUBLISH, versions: { 1: 0, 2: null } },
    { ...PUBLISH, consent: [3] },
    { ...PUBLISH, consent: [2, 2] },
    { ...PUBLISH, consent: undefined },
    { ...PUBLISH, request_id: undefined },
  ]) {
    expect((await post(publish, body)).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

// T6.1: Publish opens every stored record and sends its derived chart, sky and disclosure count (never the record);
// the database checks the chart and builds the snapshot. A record that does not open stops Publish before the database.
test("publish: each stored record is opened and its chart sent; a record that does not open publishes nothing", async () => {
  const PUBLISH = { versions: { 1: 4, 2: 2 }, consent: [], request_id: REQUEST_ID };
  const one = { date: "1990-07-15" };
  const two = { date: "2024-02-12" }; // 10 dates
  const enc = (b: typeof one, slot: number) => `\\x${seal(b, PAGE, slot)!.data.toString("hex")}`;
  const chartsSent = () => rpc.mock.calls.find(([name]) => name === "owner_zodiac_publish")?.[1].charts;
  rpc.mockReset().mockResolvedValue({ data: snapshot([stored(enc(one, 1)), stored(enc(two, 2), { slot: 2 })]), error: null });
  expect((await post(publish, PUBLISH)).status).toBe(200);
  expect(chartsSent()).toEqual({
    1: { calc_version: CALC_VERSION, ...chart(one), birth_sky: sky(one), narrowing: narrowing(one, false) },
    2: { calc_version: CALC_VERSION, ...chart(two), birth_sky: sky(two), narrowing: 10 },
  });
  expect(JSON.stringify(rpc.mock.calls)).not.toMatch(/1990|2024-02/);
  rpc.mockReset().mockResolvedValue({ data: snapshot([empty(1), empty(2)]), error: null });
  expect((await post(publish, PUBLISH)).status).toBe(200);
  expect(chartsSent()).toEqual({});
  const sealed = enc(one, 1);
  for (const env of ["", `k2:${Buffer.alloc(32, 9).toString("base64")}`]) { // the key is missing, or the record names another
    vi.stubEnv("VEGENUS_BIRTH_KEYS", env);
    rpc.mockReset().mockResolvedValue({ data: snapshot([stored(sealed), empty(2)]), error: null });
    const res = await post(publish, PUBLISH);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "birth_key_missing" });
    expect(chartsSent()).toBeUndefined();
  }
  rpc.mockReset().mockResolvedValue({ data: null, error: { code: "55000" } });
  expect((await post(publish, PUBLISH)).status).toBe(409);
  expect(chartsSent()).toBeUndefined();
});

test("unpublish: a request id; setup not finished is 409", async () => {
  rpc.mockResolvedValue({ data: snapshot([empty(1), empty(2)]), error: null });
  expect((await post(unpublish, { request_id: REQUEST_ID })).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("owner_zodiac_unpublish", { request_id: REQUEST_ID });
  expect((await post(unpublish, {})).status).toBe(400);
  rpc.mockResolvedValue({ data: null, error: { code: "55000" } });
  expect((await post(unpublish, { request_id: REQUEST_ID })).status).toBe(409);
});
