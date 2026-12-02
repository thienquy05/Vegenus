// Route table, deny by default (design 1 §9, layer 1). Every route the build contains
// needs a class here; `npm run build` fails otherwise (scripts/check-routes.ts, E32).
// The class names the handler check the route starts with: requireOwner(), requireMachine(), and for guest
// pages requireGuest() (a guest route handler checks the token itself, since requireGuest() redirects);
// `public` routes need none. A `machine` route checks the cron secret (requireMachine) or a provider signature.
// `visitor` pages (T3.1pc) start with requireVisitor(): a Published page by name, else the ordinary not-found.
export type RouteClass = "public" | "guest" | "visitor" | "owner" | "machine";

export const ROUTES: Record<string, RouteClass> = {
  "/": "public",
  "/login": "public",
  // P1 the privacy notice (T3.2c): fixed text, no credential, no page content.
  "/privacy": "public",
  "/app": "owner",
  // O18 Wording opened on its own (T3.8b): Settings links here in a new tab with ?lang=en|vi.
  "/app/wording": "owner",
  // The guest shell shows G-E1 or exchanges the fragment; the guest pages need the token cookie.
  "/g": "public",
  "/g/home": "guest",
  "/g/memories": "guest",
  "/g/memories/[id]": "guest",
  "/g/together": "guest",
  "/g/wishes": "guest",
  "/g/zodiac": "guest",
  // Member sign-in, its password reset and G24 (T3.6b): no credential; a link's secret stays in the fragment and only
  // a button posts it to its route.
  "/signin": "public",
  "/signin/reset": "public",
  "/join/verify": "public",
  // The subscription confirmation and unsubscribe landings (T3.7): no credential; the mail link's secret stays in the
  // fragment and only the button posts it.
  "/subscribe/confirm": "public",
  "/unsubscribe": "public",
  // A Published page at its name (Q155): no credential; anything else is the ordinary not-found.
  "/p/[name]": "visitor",
  "/p/[name]/memories": "visitor",
  "/p/[name]/memories/[id]": "visitor",
  "/p/[name]/together": "visitor",
  "/p/[name]/wishes": "visitor",
  "/p/[name]/zodiac": "visitor",
  // Login, logout and the token exchange check Origin themselves; logout without a session only clears cookies.
  "/api/owner/login": "public",
  "/api/owner/logout": "public",
  "/api/guest/session": "public",
  // Check Origin and the guest header, then the token (cookie, or the body when cookies are blocked); the database
  // checks the token (guest_media, guest_list, guest_guestbook_list).
  "/api/guest/media": "guest",
  "/api/guest/list": "guest",
  "/api/guest/wishes": "guest",
  "/api/guest/item": "guest",
  "/api/guest/place": "guest",
  // A wish (T3.2): the same checks, by token or by a Published page's name; the database applies the limits.
  "/api/guest/wish": "guest",
  // Member sign-up, sign-in and reset (T3.6b): Origin and the guest header, then the code, link, password or token;
  // the database and Auth decide. A signed-in Member also reads through the /api/guest routes (account_* functions).
  "/api/join/code": "public",
  "/api/join/register": "public",
  "/api/join/verify/open": "public",
  "/api/join/verify": "public",
  "/api/account/login": "public",
  "/api/account/logout": "public",
  "/api/account/reset": "public",
  "/api/account/reset/confirm": "public",
  // Email updates (T3.7): Origin and the guest header, then the wish's credential (subscribe) or the Member's session
  // (account/updates); the confirm and unsubscribe buttons post the mail link's secret, checked before the database.
  "/api/subscribe": "guest",
  "/api/subscribe/confirm": "public",
  "/api/unsubscribe": "public",
  "/api/account/updates": "guest",
  // The current privacy notice (T3.7): fixed text, Origin and the guest header only.
  "/api/privacy/notice": "public",
  // Checks Origin, then the owner session; the database checks the page owner.
  "/api/owner/wishes": "owner",
  "/api/owner/wishes/moderate": "owner",
  "/api/owner/wishes/delete": "owner",
  "/api/owner/token": "owner",
  "/api/owner/token/shown": "owner",
  "/api/owner/visibility": "owner",
  "/api/owner/sections": "owner",
  "/api/owner/settings": "owner",
  "/api/owner/setup": "owner",
  "/api/owner/finish": "owner",
  "/api/owner/page": "owner",
  "/api/owner/items": "owner",
  "/api/owner/item": "owner",
  "/api/owner/item/get": "owner",
  "/api/owner/item/status": "owner",
  "/api/owner/item/pin": "owner",
  "/api/owner/item/delete": "owner",
  "/api/owner/home": "owner",
  "/api/owner/home/get": "owner",
  "/api/owner/home/picker": "owner",
  "/api/owner/upload/begin": "owner",
  "/api/owner/upload/complete": "owner",
  "/api/owner/upload/cancel": "owner",
  "/api/owner/upload/delete": "owner",
  "/api/owner/usage": "owner",
  "/api/owner/copy": "owner",
  "/api/owner/copy/get": "owner",
  "/api/owner/copy/publish": "owner",
  "/api/owner/email": "owner",
  "/api/owner/email/get": "owner",
  "/api/owner/email/test": "owner",
  // O15 Members and O16 invite codes (T3.6a).
  "/api/owner/invites": "owner",
  "/api/owner/invites/get": "owner",
  "/api/owner/invites/revoke": "owner",
  "/api/owner/members/get": "owner",
  "/api/owner/members/remove": "owner",
  "/api/owner/subscribers/remove": "owner",
  "/api/owner/zodiac": "owner",
  "/api/owner/zodiac/get": "owner",
  "/api/owner/zodiac/publish": "owner",
  "/api/owner/zodiac/system": "owner",
  "/api/owner/zodiac/unpublish": "owner",
  // No credentials by design: 200 or 503 with an empty body for the scheduled GitHub check (Q145 6).
  "/api/health": "public",
  // Daily Vercel cron: the CRON_SECRET bearer (requireMachine: src/lib/machine.ts).
  "/api/cron/storage": "machine",
  // The mail provider's events (T3.10): its webhook signature (Svix), checked by the handler.
  "/api/email/webhook": "machine",
};

// The methods each route handler exports. The crawler (e2e/routes.spec.ts) checks each one without
// credentials and expects 405 for every other method.
export const HANDLER_METHODS: Record<string, string[]> = {
  "/api/owner/login": ["POST"],
  "/api/owner/logout": ["POST"],
  "/api/guest/session": ["POST"],
  "/api/guest/media": ["POST"],
  "/api/guest/list": ["POST"],
  "/api/guest/wishes": ["POST"],
  "/api/guest/item": ["POST"],
  "/api/guest/place": ["POST"],
  "/api/guest/wish": ["POST"],
  "/api/join/code": ["POST"],
  "/api/join/register": ["POST"],
  "/api/join/verify/open": ["POST"],
  "/api/join/verify": ["POST"],
  "/api/account/login": ["POST"],
  "/api/account/logout": ["POST"],
  "/api/account/reset": ["POST"],
  "/api/account/reset/confirm": ["POST"],
  "/api/subscribe": ["POST"],
  "/api/subscribe/confirm": ["POST"],
  "/api/unsubscribe": ["POST"],
  "/api/account/updates": ["POST"],
  "/api/privacy/notice": ["POST"],
  "/api/owner/wishes": ["POST"],
  "/api/owner/wishes/moderate": ["POST"],
  "/api/owner/wishes/delete": ["POST"],
  "/api/owner/token": ["POST"],
  "/api/owner/token/shown": ["POST"],
  "/api/owner/visibility": ["POST"],
  "/api/owner/sections": ["POST"],
  "/api/owner/settings": ["POST"],
  "/api/owner/setup": ["POST"],
  "/api/owner/finish": ["POST"],
  "/api/owner/page": ["POST"],
  "/api/owner/items": ["POST"],
  "/api/owner/item": ["POST"],
  "/api/owner/item/get": ["POST"],
  "/api/owner/item/status": ["POST"],
  "/api/owner/item/pin": ["POST"],
  "/api/owner/item/delete": ["POST"],
  "/api/owner/home": ["POST"],
  "/api/owner/home/get": ["POST"],
  "/api/owner/home/picker": ["POST"],
  "/api/owner/upload/begin": ["POST"],
  "/api/owner/upload/complete": ["POST"],
  "/api/owner/upload/cancel": ["POST"],
  "/api/owner/upload/delete": ["POST"],
  "/api/owner/usage": ["POST"],
  "/api/owner/copy": ["POST"],
  "/api/owner/copy/get": ["POST"],
  "/api/owner/copy/publish": ["POST"],
  "/api/owner/email": ["POST"],
  "/api/owner/email/get": ["POST"],
  "/api/owner/email/test": ["POST"],
  "/api/owner/invites": ["POST"],
  "/api/owner/invites/get": ["POST"],
  "/api/owner/invites/revoke": ["POST"],
  "/api/owner/members/get": ["POST"],
  "/api/owner/members/remove": ["POST"],
  "/api/owner/subscribers/remove": ["POST"],
  "/api/owner/zodiac": ["POST"],
  "/api/owner/zodiac/get": ["POST"],
  "/api/owner/zodiac/publish": ["POST"],
  "/api/owner/zodiac/system": ["POST"],
  "/api/owner/zodiac/unpublish": ["POST"],
  "/api/health": ["GET"],
  "/api/cron/storage": ["GET"],
  "/api/email/webhook": ["POST"],
};

// E35: where login may send the owner afterwards. Only an exact owner page from this table (never a
// route handler), so no absolute, protocol-relative or backslash URL can get through.
// ponytail: exact match only; owner routes with ids or a query need a pattern check when they exist
export function safeNext(next: string | undefined): string {
  return next && Object.hasOwn(ROUTES, next) && ROUTES[next] === "owner" && !Object.hasOwn(HANDLER_METHODS, next) ? next : "/app";
}

// A concrete URL per dynamic route, so the no-credentials crawler (e2e/routes.spec.ts, E31) can request it. The build
// refuses a dynamic route without one.
export const CRAWL_URLS: Record<string, string> = {
  "/g/memories/[id]": "/g/memories/00000000-0000-0000-0000-000000000000",
  "/p/[name]": "/p/no-such-page",
  "/p/[name]/memories": "/p/no-such-page/memories",
  "/p/[name]/memories/[id]": "/p/no-such-page/memories/00000000-0000-0000-0000-000000000000",
  "/p/[name]/together": "/p/no-such-page/together",
  "/p/[name]/wishes": "/p/no-such-page/wishes",
  "/p/[name]/zodiac": "/p/no-such-page/zodiac",
};

// Every request entry point the build emits, read from the .next manifests. The proxy is not listed:
// src/proxy.ts only refreshes the owner session, and a unit test keeps its matcher on owner routes.
export type BuildEntryPoints = {
  appRoutes: Record<string, string>; // app-path-routes-manifest.json: "/x/page" or "/x/route" -> "/x"
  pagesRoutes: string[]; // server/pages-manifest.json keys
  serverActions: number;
  rewrites: number; // routes-manifest.json: beforeFiles + afterFiles + fallback
};

// Built by Next itself, not addressable app routes.
const FRAMEWORK_ROUTES = ["/_not-found", "/_global-error"];
const FRAMEWORK_PAGES = ["/_app", "/_document", "/_error", "/404", "/500"];

// ponytail: server actions and rewrites are refused outright; each gets its own classification and crawler cases when
// the first one lands. A dynamic route needs a crawler URL (CRAWL_URLS).
export function buildProblems(built: BuildEntryPoints, table = ROUTES, methods = HANDLER_METHODS, crawl = CRAWL_URLS): string[] {
  const problems: string[] = [];
  for (const [file, route] of Object.entries(built.appRoutes)) {
    if (FRAMEWORK_ROUTES.includes(route)) continue;
    if (!Object.hasOwn(table, route)) problems.push(`Route ${route} is not in the route table (src/lib/routes.ts).`);
    else if (file.endsWith("/route") && !Object.hasOwn(methods, route)) problems.push(`Route handler ${route} has no methods in HANDLER_METHODS (src/lib/routes.ts).`);
    else if (route.includes("[") && !Object.hasOwn(crawl, route)) problems.push(`Dynamic route ${route} is not supported yet: add a concrete crawler URL first.`);
  }
  for (const page of built.pagesRoutes) {
    if (!FRAMEWORK_PAGES.includes(page)) problems.push(`Pages Router route ${page} is not allowed; use the App Router.`);
  }
  if (built.serverActions) problems.push(`${built.serverActions} server action(s) found; server actions are not classified in the route table yet.`);
  if (built.rewrites) problems.push(`${built.rewrites} rewrite(s) in the Next config; rewrites are not classified in the route table yet.`);
  return problems;
}
