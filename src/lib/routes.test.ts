import { expect, test } from "vitest";
import { config as proxyConfig } from "../proxy";
import { buildProblems, CRAWL_URLS, HANDLER_METHODS, ROUTES, safeNext, type BuildEntryPoints } from "./routes";

const clean: BuildEntryPoints = {
  appRoutes: { "/page": "/", "/_not-found/page": "/_not-found", "/_global-error/page": "/_global-error" },
  pagesRoutes: ["/404", "/500"],
  serverActions: 0,
  rewrites: 0,
};

test("the current build has no problems", () => {
  expect(buildProblems(clean, { "/": "public" })).toEqual([]);
});

test("a built route missing from the table is reported (E32)", () => {
  const built = { ...clean, appRoutes: { ...clean.appRoutes, "/admin/page": "/admin" } };
  expect(buildProblems(built, { "/": "public" })).toEqual(["Route /admin is not in the route table (src/lib/routes.ts)."]);
});

test("object prototype names are not classified routes", () => {
  const built = { ...clean, appRoutes: { "/constructor/page": "/constructor" } };
  expect(buildProblems(built, {})).toHaveLength(1);
});

test("a route handler is refused until its methods are listed for the crawler", () => {
  const built = { ...clean, appRoutes: { ...clean.appRoutes, "/api/x/route": "/api/x" } };
  expect(buildProblems(built, { "/": "public", "/api/x": "public" }, {})).toEqual([
    "Route handler /api/x has no methods in HANDLER_METHODS (src/lib/routes.ts).",
  ]);
  expect(buildProblems(built, { "/": "public", "/api/x": "public" }, { "/api/x": ["POST"] })).toEqual([]);
});

test("every listed handler is a route in the table", () => {
  expect(Object.keys(HANDLER_METHODS).filter((path) => !Object.hasOwn(ROUTES, path))).toEqual([]);
});

// E35: after login only an owner route of our own table is followed; anything else goes to /app.
test.each([
  [undefined, "/app"],
  ["/app", "/app"],
  ["/app/wording", "/app/wording"], // O18 in a new tab from Settings (T3.8b)
  ["https://other.site", "/app"],
  ["//other.site", "/app"],
  ["/\\other.site", "/app"],
  ["javascript:alert(1)", "/app"],
  ["/login", "/app"],
  ["/", "/app"],
  ["constructor", "/app"],
  ["/api/owner/token", "/app"],
])("safeNext(%s) is %s", (next, expected) => {
  expect(safeNext(next)).toBe(expected);
});

// The proxy sets the page CSP (design 7 §3), so it runs on every page and never on route handlers.
test("the proxy runs on every page and no route handler", () => {
  const sources = proxyConfig.matcher.map((m) => new RegExp(`^${m.source}$`));
  for (const route of Object.keys(ROUTES)) {
    expect(sources.some((s) => s.test(route)), route).toBe(!Object.hasOwn(HANDLER_METHODS, route));
  }
});

test("a dynamic route is refused until the crawler has a concrete URL for it", () => {
  const built = { ...clean, appRoutes: { ...clean.appRoutes, "/r/[id]/page": "/r/[id]" } };
  expect(buildProblems(built, { "/": "public", "/r/[id]": "guest" })).toEqual([
    "Dynamic route /r/[id] is not supported yet: add a concrete crawler URL first.",
  ]);
});

test("a dynamic route with a concrete crawler URL passes (T3.1c, the G3 album)", () => {
  const built = { ...clean, appRoutes: { ...clean.appRoutes, "/r/[id]/page": "/r/[id]" } };
  expect(buildProblems(built, { "/": "public", "/r/[id]": "guest" }, {}, { "/r/[id]": "/r/x" })).toEqual([]);
});

test("every crawler URL is concrete and stands for a dynamic route of the table", () => {
  for (const [route, url] of Object.entries(CRAWL_URLS)) {
    expect(Object.hasOwn(ROUTES, route) && route.includes("["), route).toBe(true);
    expect(url.includes("[") || !url.startsWith(route.slice(0, route.indexOf("["))), url).toBe(false);
  }
  expect(Object.keys(ROUTES).filter((route) => route.includes("[") && !Object.hasOwn(CRAWL_URLS, route))).toEqual([]);
});

test("Pages Router routes beyond the built-in error pages are reported", () => {
  const built = { ...clean, pagesRoutes: [...clean.pagesRoutes, "/_app", "/api/legacy"] };
  expect(buildProblems(built, { "/": "public" })).toEqual(["Pages Router route /api/legacy is not allowed; use the App Router."]);
});

test("server actions are reported", () => {
  expect(buildProblems({ ...clean, serverActions: 2 }, { "/": "public" })).toEqual([
    "2 server action(s) found; server actions are not classified in the route table yet.",
  ]);
});

test("config rewrites are reported", () => {
  expect(buildProblems({ ...clean, rewrites: 1 }, { "/": "public" })).toEqual([
    "1 rewrite(s) in the Next config; rewrites are not classified in the route table yet.",
  ]);
});

test("the landing page is public", () => {
  expect(ROUTES["/"]).toBe("public");
});

// T3.1c: G4 Together has its own guest address, like the other sections.
test("the guest section addresses are guest routes", () => {
  expect(["/g/home", "/g/memories", "/g/together", "/g/wishes"].map((path) => ROUTES[path])).toEqual(["guest", "guest", "guest", "guest"]);
});

test("the memory album address and its item route are guest routes", () => {
  expect([ROUTES["/g/memories/[id]"], ROUTES["/api/guest/item"], HANDLER_METHODS["/api/guest/item"]]).toEqual(["guest", "guest", ["POST"]]);
});

// T4.5: G4's re-read of one loaded place has its own route; G3's item route stays Memories-only.
test("the Together place route is a guest route", () => {
  expect([ROUTES["/api/guest/place"], HANDLER_METHODS["/api/guest/place"]]).toEqual(["guest", ["POST"]]);
});

// T3.1pc (Q155): the Published page's addresses need no credential; the page reads only a Published page by its name and
// is the ordinary not-found otherwise, which the crawler checks at an unknown name.
test("the Published page addresses are visitor routes with crawler URLs", () => {
  const paths = ["/p/[name]", "/p/[name]/memories", "/p/[name]/memories/[id]", "/p/[name]/together", "/p/[name]/wishes"];
  expect(paths.map((path) => ROUTES[path])).toEqual(paths.map(() => "visitor"));
  for (const path of paths) expect(CRAWL_URLS[path]).toMatch(/^\/p\/no-such-page(\/|$)/);
});

// T3.10: O14's routes are owner handlers; the provider's event webhook is a machine handler (signed, design 1 §9).
test("the email routes are classed", () => {
  for (const path of ["/api/owner/email", "/api/owner/email/get", "/api/owner/email/test"]) {
    expect([ROUTES[path], HANDLER_METHODS[path]], path).toEqual(["owner", ["POST"]]);
  }
  expect([ROUTES["/api/email/webhook"], HANDLER_METHODS["/api/email/webhook"]]).toEqual(["machine", ["POST"]]);
});

// T3.6a: O15 and O16 read and change Members and invite codes through owner POST handlers.
test("the invite and Member routes are owner POST handlers", () => {
  for (const route of ["/api/owner/invites", "/api/owner/invites/get", "/api/owner/invites/revoke", "/api/owner/members/get", "/api/owner/members/remove"]) {
    expect([ROUTES[route], HANDLER_METHODS[route]], route).toEqual(["owner", ["POST"]]);
  }
});

// T3.6b: the standalone account pages (G25 at /signin, its reset link, G24 from the email) carry no credential.
test("the standalone sign-in, reset and verification pages are public pages", () => {
  for (const path of ["/signin", "/signin/reset", "/join/verify"]) {
    expect([ROUTES[path], Object.hasOwn(HANDLER_METHODS, path)], path).toEqual(["public", false]);
  }
});

// T3.7: the subscription confirmation and unsubscribe landings carry no credential; the notice read is public.
test("the mail-link landings are public pages and the notice read a public POST handler", () => {
  for (const path of ["/subscribe/confirm", "/unsubscribe"]) {
    expect([ROUTES[path], Object.hasOwn(HANDLER_METHODS, path)], path).toEqual(["public", false]);
  }
  expect([ROUTES["/api/privacy/notice"], HANDLER_METHODS["/api/privacy/notice"]]).toEqual(["public", ["POST"]]);
});
