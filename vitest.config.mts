import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Browsers live in node_modules, not the user cache (design 6 §7.1), as in playwright.config.ts.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

// Browser tests share one setup; dependencies are optimized up front: discovering them mid-run reloads the page, which
// can load a second React and fail a test on a cold cache (CI). Vite's own optimizeDeps is the list that holds for every
// import, the test's own included (T4.3: a test importing three still triggered a reload with only the test list).
const OPTIMIZE = ["react", "react-dom", "react-dom/client", "react/jsx-dev-runtime", "qrcode.react", "next/dynamic", "three", "@react-three/fiber", "@react-three/drei", "three/examples/jsm/loaders/SVGLoader.js", "three/examples/jsm/environments/RoomEnvironment.js", "three/examples/jsm/geometries/RoundedBoxGeometry.js"];
const browser = (name: string) => ({
  deps: { optimizer: { client: { include: OPTIMIZE } } },
  name,
  browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: "chromium" as const, name: `${name} (chromium)` }] },
});

export default defineConfig({
  // Same "@/..." imports as tsconfig.json, so route handlers can be tested directly.
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: {
    projects: [
      { extends: true, test: { name: "node", include: ["src/**/*.test.ts"], exclude: ["src/**/*.browser.test.ts", "src/**/*.webgl.test.ts"] } },
      // Media processing needs a real canvas and WebCodecs (T2.3b), so these run in Playwright's Chromium.
      { extends: true, define: { "process.env.VEGENUS_PREVIEW": JSON.stringify("") }, optimizeDeps: { include: OPTIMIZE }, test: { include: ["src/**/*.browser.test.ts"], ...browser("browser") } },
      // 3D scenes (T4.2): WebGL renders in software here, and animating it beside the other tests starved their timing,
      // so these run after every other project has finished, and one file at a time, each test with a minute (T5.2: World's
      // flights and dives take several seconds on CI's runner).
      // VEGENUS_PREVIEW (next.config.ts) as a Vercel preview build sets it, for the phone readout test (T5.4).
      { extends: true, define: { "process.env.VEGENUS_PREVIEW": JSON.stringify("1") }, optimizeDeps: { include: OPTIMIZE }, test: { include: ["src/**/*.webgl.test.ts"], sequence: { groupOrder: 1 }, fileParallelism: false, testTimeout: 60_000, ...browser("webgl") } },
    ],
  },
});
