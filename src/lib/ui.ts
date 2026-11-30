// Minimum size of every tap target, in px (owner's "complete designs" rule, 2026-10-26; guest UI §6).
export const MIN_TARGET_PX = 44;

// Q161 (Phase 3 gate): every request a screen makes gives up after this long, so a request that never answers ends in
// that screen's own offline or error state instead of loading forever. One value for owner, guest and Member screens.
export const REQUEST_TIMEOUT_MS = 15_000;
export const requestSignal = (ms = REQUEST_TIMEOUT_MS) => AbortSignal.timeout(ms);
