import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { REQUEST_TIMEOUT_MS } from "./ui";

// Q161 (Phase 3 security gate): one shared timeout for every owner, guest and Member request, so a request that never
// answers ends in the screen's own offline or error state instead of loading forever.
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("every request made from a screen carries the shared timeout", () => {
  const files = readdirSync(join("src", "app"), { recursive: true, encoding: "utf8" })
    .map((f) => join("src", "app", f))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith(join("src", "app", "api")));
  const missing = files.filter((f) => {
    const text = readFileSync(f, "utf8");
    return (text.match(/\bfetch\(/g) ?? []).length !== (text.match(/signal: requestSignal\(/g) ?? []).length;
  });
  expect(missing).toEqual([]);
});

test("a request that never answers ends as a network failure once the timeout fires", async () => {
  const hang = (_: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
  vi.stubGlobal("fetch", vi.fn(hang));
  for (const load of [() => import("@/app/app/parts"), () => import("@/app/g/views")]) {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal);
    const { post } = await load();
    const answer = post("/api/example", {});
    timer.abort(new DOMException("The operation timed out.", "TimeoutError"));
    expect(await answer).toEqual({ status: 0, body: null });
    expect(timeout).toHaveBeenCalledWith(REQUEST_TIMEOUT_MS);
    timeout.mockRestore();
  }
}, 15_000); // two cold imports at the start of a run: since T4.2 (three.js in the browser projects) they took over 5 s in full runs

test("the upload confirmation waits longer than the shared timeout: the server reads every stored file first", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const { post } = await import("@/app/app/parts");
  await post("/api/example", {}, 60_000);
  expect(timeout).toHaveBeenCalledWith(60_000);
  expect(readFileSync(join("src", "app", "app", "upload.tsx"), "utf8")).toMatch(/post<[^>]+>\("\/api\/owner\/upload\/complete", \{[^}]*\}, UPLOAD_COMPLETE_MS\)/);
});
