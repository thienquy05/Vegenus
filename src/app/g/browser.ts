// What the browser says about itself (T3.5, G-E2; Q167). An in-app browser names its app in the user agent; the strings
// on real phones are unverified until Phase 6 (E2, E30), so this matches the app names, not exact formats.
const IN_APP = /\b(?:Zalo|FBAN|FBAV|FB_IAB|Instagram)\b/i;

export const inAppBrowser = (ua: string) => IN_APP.test(ua);

// iPhone gets the Camera app's name; an iPad or anything else gets the general step.
export const phoneOf = (ua: string): "iphone" | "android" | "unknown" =>
  /\biPhone\b|\biPod\b/.test(ua) ? "iphone" : /\bAndroid\b/.test(ua) ? "android" : "unknown";
