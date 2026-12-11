# Design 5: 3D approach

**Status:** v0.6, approved by the owner 2026-10-23. Phase 0 design deliverable "3D approach"; replaces plan §7. The motion supplement ([guest motion](vegenus_guest_motion.md)) was approved separately on 2026-10-28. Page-mode art follows Q61 and Q62. No code.
**Date:** 2026-10-23
**Inputs:** PRD §4.1 (S10, S11, S16, S21), §6.4-6.5, §7 (performance, accessibility), FR9, FR13, E2, E17, E18, E26, E30, E41, Q3, Q21, Q50; plan §1-§3, §7; design 2 (G1-G8, Z1, Z2); design 3 §3.10-3.11 (`birth_sky`, `published`); design 4 (token contract, `scene.json`, night panel, decor rule, §7, tests 2, 5, 7).
**Privacy:** placeholders only. Scenes read only what the guest calls already return; no new data, endpoint or third-party host.

**Proposed supplement:** [guest motion](vegenus_guest_motion.md) coordinates the existing modes with menu/route handoffs and dynamic theme grounds (PRD Q69-Q70). This supplement is a draft, not part of the approval above. It keeps the one-canvas budget, native scrolling, no scroll-driven parallax and published-snapshot boundary.
**Labels:** **Verified** = read 2026-10-23 on the publisher's own documentation or data (sources in plan §R). **Unverified** = background knowledge; check before relying on it. All numbers marked "proposal" are set from a prototype on the test phones in Phase 4.

## 1. Principles

1. **Content first, 3D second.** Every mode first renders the same DOM content (the Static layout). 3D is loaded after first content and only adds to it. A failed or slow scene never hides content (E17).
2. **3D is decor or navigation, never the only carrier of content.** Text, photos, forms and buttons are DOM in every mode, so fonts, Vietnamese marks, contrast (design 4) and screen readers work the same everywhere. WebGL draws no text.
3. **One WebGL context per page.** One full-viewport canvas; sections draw into it through scissored views. No canvas per section.
4. **Procedural as the fallback, generated images as Page-mode art (Q62, owner 2026-10-24).** The Codex-generated WebP images are the Page-mode art in every theme (byte targets in the [image brief](vegenus_codex_image_brief.md): motif ≤ 120 KB, galaxy ≤ 250 KB, map ≤ 250 KB, button ≤ 30 KB). The code-drawn three.js and SVG/CSS versions of the four motifs and the night sky are the Static and reduced-motion fallback and the stand-in until an image is approved. No model files (GLB) download until the chibi couple and places map (after core, §9).
5. **Scenes read tokens.** Colours come from the theme's CSS tokens at runtime (design 4 §3); `scene.json` names tokens, never colour values.
6. **Rest when idle.** Render on demand; animate only while something visibly moves; stop when off-screen, hidden or idle.
7. **Mode is decided by rules that can be tested** (§3.2), then corrected by measurement at runtime (§3.3).

## 2. Stack (plan §2 recommendation, unchanged)

three.js via React Three Fiber v9 and drei (all MIT). Features this design relies on, **verified** in the libraries' own docs (read through context7):

| Feature | What it gives | Used for |
|---|---|---|
| drei `View` + `View.Port` | "Views use `gl.scissor` to cut the viewport into segments… multiple views with a single, performant canvas"; each view follows a DOM element as it scrolls and resizes | Page mode: one canvas, a view per section (§4.2) |
| R3F `frameloop="demand"` + `invalidate()` | Renders only when something changes; idle otherwise | Principle 6 |
| drei `PerformanceMonitor` | Averages FPS over fixed time windows; `onDecline` / `onIncline` with bounds; `flipflops` limit, then `onFallback` | Considered, not used: with on-demand rendering a window can hold an idle gap or a short camera flight, so §3.3 uses a small frame-time sampler instead |
| `Canvas dpr` | Device pixel ratio for the canvas | DPR cap (§6) |

No post-processing library (bloom and similar effects cost a full-screen pass on a phone): glow is additive sprites. No physics library.

## 3. Mode selection (FR13)

### 3.1 Signals and what they can tell us (verified, MDN browser-compat-data, 2026-10-23)

| Signal | Support | Use |
|---|---|---|
| WebGL 2 context (`getContext('webgl2', { failIfMajorPerformanceCaveat: true })` on a 1 × 1 probe canvas, released after) | Chrome 56, Firefox 51, Safari 15 (desktop and iOS) | Hard gate: no context → Static |
| `prefers-reduced-motion` | Chrome 74, Firefox 63, Safari 10.1 | Forces Static (design 4 §7, test 7) |
| `navigator.deviceMemory` (GiB, rounded to a power of two, clamped; HTTPS only) | Chromium only (Chrome 63); **not** Safari or Firefox | Low-memory hint where present |
| `navigator.connection.saveData` | Chromium only (Chrome 65); **not** Safari or Firefox | Data-saver hint where present |
| `prefers-reduced-data` | Behind a flag in Chrome; experimental; ships nowhere | Not used |
| `navigator.getBattery()` | Chromium only; removed from Firefox in 52; no Safari. Exposes only level and charging, **no battery-saver flag** | Not used |
| In-app browser (Zalo, Facebook, Messenger, Instagram) | User-agent substrings; the exact strings are **unverified** (checked on real devices in Phase 3, E2/E30) | Caps auto mode at Page |
| Measured frame rate | Everywhere | Runtime downgrade (§3.3) |

Consequence: on iPhones only WebGL 2, reduced motion, the in-app check and the measured frame rate are available. Battery saver cannot be detected on any browser; it is covered by the frame-rate monitor (iOS Low Power Mode lowering the frame rate is **unverified**, checked on the test iPhone). PRD E18's "battery saver" therefore means "if the browser exposes it, else the runtime monitor".

### 3.2 Rules (first match wins; a pure function, test 1)

| # | Condition | Mode | G8 shows |
|---|---|---|---|
| 1 | No WebGL 2 context, or the probe fails the performance-caveat check | Static | World and Page disabled: "3D isn't available on this device" |
| 2 | Reduce motion is on: the G8 switch's value if the guest has set it on this device, else the media query | Static | World and Page disabled: "Turn off Reduce motion to use 3D". The G8 switch starts at the media-query value; turning it off is an explicit choice for this device and overrides the device setting |
| 3 | The guest picked a mode in G8, and 3D has not failed on this device since that pick | that mode if this release offers it; a stored World choice while World is not offered counts as Page | all enabled |
| 4 | `saveData` true | Static | all enabled |
| 5 | `deviceMemory` < 2 (proposal) | Static | all enabled |
| 6 | `deviceMemory` < 4 (proposal), or an in-app browser | Page | all enabled |
| 7 | Otherwise | World once built and kept by the owner (Phase 5 go/no-go); Page until then | all enabled |

- **Cap:** if 3D failed on this device (§3.3) after the guest's last G8 pick (or with no pick), the result of rules 3-7 is capped at the remembered lower mode. A newer G8 pick clears the cap.
- Rules 1-2 are hard: no manual choice overrides them. Rules 4-6 are hints: an explicit G8 choice (rule 3) wins over them.
- G8 lists World only once it is built and kept.
- Remembered per device in `localStorage` (keys hold the mode and a "downgraded" flag only; no token, page id or content). If storage is blocked (E30), the choice lasts for the visit.
- The decision runs before the 3D chunk is requested, so Static devices never download it.

### 3.3 Runtime downgrade (E17, E43)

- **Frame-time sampler.** A sample is the time between two consecutive animation frames of a visible scene; an idle gap is never a sample (on-demand rendering rests on purpose). Samples add up across animations, so repeated short camera flights count in full; the last 120 samples are kept (proposal). Only the first 1 s after a scene mounts is skipped (shader compile); the window is cleared when the DPR or mode changes.
- **Decline:** decided only on a full window (120 samples, about 2-4 s of animation), when its 75th-percentile frame time is above 36 ms (below about 28 FPS; proposal; a browser capped at 30 Hz to save battery, whose vsync frames are 33.3 ms with jitter, holds §6's 30 FPS and is not downgraded, review of T4.3). A few stalled frames cannot reach the 75th percentile. First lower DPR in steps down to 1; if still declining, step the mode down (World → Page → Static). DPR never rises again during the visit, so it cannot flip-flop.
- WebGL context lost: call `preventDefault()` so the browser may restore it (MDN), and show the Static presentation of the current section meanwhile (the DOM is already there). If the context is not restored within 3 s (proposal), the visit settles on Static and the cap is recorded. A second loss in the same visit, while the page is shown, steps the mode down.
- Each step down is remembered (the cap in §3.2) and announced once in a polite live region ("Switched to a lighter view"), with a link to G8. Never automatically up during a visit.
- Switching mode, by the guest or automatically, keeps the route, section, language, open sheet and any unsent input, such as a half-written wish in G6 (E26): that state lives above the mode layer, not in a mode's components. The old scene is disposed (§6.3).

**Built (T4.3, `src/app/g/three/stage.tsx` `Health`, `src/app/g/three/monitor.ts`):** a frame is a sample only when the frame before it asked for a continuation (R3F's demand loop: a scene that calls `invalidate()` inside its frame callback leaves frames pending), so a rest, a one-off redraw after a scroll and a hidden tab (which clears the flag) are never samples. The DPR cap starts at 1.5 (§6.2) and each decline lowers it by 0.25 (proposal) to 1, clearing the window; a decline at DPR 1 steps the mode down. While a context draws, `<html data-scene="live">` is set; it is removed on a context loss and when the canvas unmounts, and the 2D art in each View box shows whenever it is absent. The cap is stored as `downgraded: true` beside the mode in the guest preferences (`vegenus_prefs`); a G8 mode pick removes it. The announcement uses the guest page's status line (`#guest-said`, "Switched to a lighter view.") with a "View settings" button that opens G8; a G8 mode pick clears it, so a later downgrade in the visit is announced again. A renderer that cannot start (an error in the 3D layer) is a failure like the others: remembered and announced. A 3D chunk that cannot load (offline, a slow or blocked network) is not: the loader settles on an empty layer, the 2D art stays, and nothing is stored or announced. A loss while the page is hidden is no failure (a phone drops a background page's context and restores it only once the page is shown): its 3 s wait starts when the page is shown, and it never counts as the second loss. Shortcut: the 1 s settle time starts when the stage mounts, not when each section's scene mounts; a later scene's single compile stall is left to the 75th percentile.

## 4. Modes

### 4.1 Static
The base layout from design 2. The theme's centre object is a 2D SVG drawn from tokens (design 4 §7); under reduced motion it is the still frame. Zodiac uses the 2D Moon (§5.3). No WebGL code is downloaded.

### 4.2 Page (Phase 4)
Normal scrolling layout. One `<Canvas>` fixed behind the DOM (`pointer-events: none`, `aria-hidden="true"`, transparent; pointer events reach the scenes through R3F's `eventSource` on the page container, the pattern drei documents for `View`, so the canvas never blocks scrolling or taps on the DOM; so the CSS `--bg-image` stays the ground and design 4's contrast numbers still hold). Each section owns at most one `View` box:

| Section | View | Content |
|---|---|---|
| G1 Home | Hero box, about 45 % of the viewport height | The theme motif (§4.4), large, with its idle motion |
| G2 Memories, G5 Guestbook | Header band, about 160 px | The same motif family in a small arrangement (A: two drifting orbs; B: a planet arc; C: a block row; D: a wire ring) |
| G4 Together | Map box (Q175, owner 2026-11-30; replaces its header band) | The approved v5.2 illustrated map as a tilted slab with standing photo pins. Turning (45° steps) and picking a place stay DOM controls (the two buttons, the place list); a pin tap through `eventSource` is a shortcut to the same sheet, and a scroll or pinch that starts on a pin never opens it. The box and its ancestors are transparent (layer rule); the 2D art inside the box is hidden only while the scene is live, and the buttons and list sit outside the box. Static and any downgrade: the 2D map and the list. Budget measured with design 5 test 11 |
| Z2 Zodiac | Inside the night panel | The Zodiac scene (§5) |
| G3, G6-G11, errors | none | DOM only |

**Built (T4.3, `src/app/g/motif.tsx`, `src/app/g/three/motifs.tsx`):** each box is `<div data-motif data-kind="hero|band" data-theme aria-hidden="true">` in the DOM, always holding the theme's 2D art (an SVG in the scene preset's palette tokens: the Static version and the reduced-motion still). In Page mode a lazily loaded drei `View` (its own chunk, about 5 KB gzip, loaded with the stage) draws the 3D motif into the box; the 2D art is hidden only while `html[data-scene=live]` is set and the box carries `data-drawn` (set after the first frame that drew its motif, removed when the motif unmounts), so loading, a theme switch (until the new motif has drawn), a lost context and a chunk that fails to load (an error boundary) all leave the 2D art. Placement follows the approved Home boards: the hero is the first thing in G1 on the phone (`clamp(220px, 40dvh, 380px)` high, about 45 % of the boards' height after the menu row); on the tablet it is a square beside the names and the note, with the photos below; on the laptop it is the square middle of three columns (words and note, motif, photos). The band (160 px, at most 720 px wide) sits under the G2 and G5 heading; in the laptop's 280 px header column the arrangement scales down to fit (from the View's own size). The G4 Together box is T4.5.

**Built (T4.5, `src/app/g/together-map.tsx`, `src/app/g/three/map.tsx`):** G4's box is `<div data-map data-theme aria-hidden="true">` in the band's place, outside the header, holding the 2D map (the theme's v5.2 face with one emblem marker per loaded pin, the open place's route and lift): the Static map and the still of Page mode, in the drawing's 500 × 580 frame (Static) or the boards' live 616 × 438 frame (Page). In Page mode a lazily loaded View draws the live map: the face as a canvas texture (960 × 1120, drawn from a blob URL of the approved markup, released once loaded) on a slab seen from above at the boards' tilt (depth squashed by cos 56°), the four edge layers as flat shapes stacked below, and per pin a foot, a stem and a head (heart, star, toy badge or cameo; with a photo the boards' standing frame) at its stored anchor, head size by density (1, .68, .42). The slab, feet and stems turn about the drawing's centre; the heads face the camera and are painted back to front, the open place last. An orthographic camera is fitted to the View's own size at every angle (slab corners and every head at full lift), so nothing is cut off at any turn or size (a test at 390, 820 and 1440 px through all eight turns). Draw calls: four edges, face, feet, stems, heads (8 at any density); textures: the face and a 768 × 600 heads atlas drawn in 2D from the card's thumb URLs (about 8 MB with mipmaps); budget test 11 with 40 photo pins in every theme. Two buttons after the box turn the map 45° (0.7 s, `cubic-bezier(.22,1,.36,1)`), keep focus and announce the angle; Static has no buttons, and a drop to Static with focus on one moves focus to the section heading. Reduced motion is Static (mode rule), so the live map never runs with it. A pin tap is read from DOM pointer events on the whole document: one primary contact down and up on the page under the map (never on a dialog, its backdrop or the menu above it) and on the same head's drawn rectangle (the emblem, or the photo frame and emblem; not the rest of its atlas cell) within 8 CSS px, with no second contact, cancel or map change in between (turn, pins); nothing is prevented, so scroll and pinch stay the page's. A valid tap lifts the pin (0.36 s), then opens the place's sheet from DOM state; a withdrawn pin cancels its lift; an unmount mid-lift (downgrade, theme switch) opens the sheet without it. A tap on a place the search hides clears the search, so Close returns focus to its card. The still hides only while the scene is live and the box carries `data-drawn` (after the face texture has loaded and drawn). Textures and owned geometries are released on unmount and theme change (a test); a dropped thumb's download is stopped. Settled, the map asks for no frames (a test). Shortcut: the heads load each thumb with `crossorigin` beside the card's `<img>` (same signed URL, a second request); without storage CORS a head falls back to the emblem (the open storage CORS check, §4.3).

- Body text and controls do not sit directly on a moving View. Titles go above or below the box. **Exception for Zodiac (Q61, owner 2026-10-24):** the reading and labels may overlap the night scene as long as the main part of it (galaxy core, sign art) stays uncovered; any reading text sits in a card of 72 % night glass with blur, and its contrast is checked against the brightest frame of the scene.
- **Layer rule.** The canvas is behind the DOM, so nothing opaque may sit between a View box and the canvas: every ancestor of a View box is transparent over the box's area. Where a section needs its own ground, the scene paints it: the Zodiac night panel's text areas carry the panel background, while its View box is transparent and the scene clears that box to the panel's `--bg`. The View box is kept away from the panel's rounded corners (text areas above and below it), since the scissor is rectangular.
- Views outside the viewport do not render. Touch scrolling is never captured by the canvas; pinch-zoom is never disabled.
- A tap on the motif (for example A's "tap a glowing orb") is optional delight: decorative only, and given a DOM button if it ever carries meaning.

**Route continuity (draft):** preserve the same-page guest ground and motif phase across authorized section changes; incoming and outgoing content share the interval in [guest motion §§2-4](vegenus_guest_motion.md#2-continuity-contract). During the menu's card transform, pause/hide section Views and use token-based still motifs in their DOM boxes; restore the live View only when aligned. This avoids moving a fixed canvas with the card or allocating another context. Static gets the same composition without movement. New atmospheric layers stay outside View boxes or below the shared canvas so the layer rule still holds.

### 4.3 World (Phase 5, after Page mode is evaluated)
The whole site is one scene of **stations**, one per enabled section; disabled sections have no station.

- **Navigation (Q58, owner 2026-10-23): a rail, not free roam.** No joystick, no free camera: one-hand use, no motion sickness, no getting lost. The DOM menu button (design 4 §2) stays.
- **The route is the only state.** Routes are the same as Page mode, and every guest route belongs to one section's station (G3 → Memories, G6 and G7 → Guestbook, G8 opens over any station), so deep links, refresh and Back work as in Page mode. A nav tap, a station tap or a horizontal swipe on the open scene is a normal navigation to a section route. The camera always flies (≤ 1.2 s, `--ease`) towards the current route's station; a newer navigation retargets it, so the latest one wins. On arrival the sheet opens on that exact route (for example the memory detail, not the Memories list) as a DOM sheet on `--surface` over the scene, with the same components as Page mode, and focus moves to its heading.
- **The sheet** has a visible close button (≥ 44 px) and a drag-down handle. Open or closed is screen state, not part of the URL: closing it shows the scene at the same station. While the sheet is open, all gestures belong to it (for example swiping between photos in G3).
- **Per theme layout (proposal):** A floating islands of light; B planets on one orbit, a section per planet; C a toy-block town on a play mat; D a quiet gallery of wireframe plinths. Zodiac's station is the night-sky dome (§5).
- **Photos in the world** (memory thumbnails on frames) need the signed media URLs to be usable as WebGL textures, which needs CORS headers on the storage responses (**unverified**, checked in Phase 2 with the other storage facts, design 3 §3.4). If they cannot be, stations show the motif only and photos appear in the DOM sheet.

#### 4.3.1 Approved World design (T5.1; owner 2026-12-10, Q185: "Fabulous, this is what I want")

Boards: real three.js scenes (the installed package, no download) in the git-ignored `.design/world/` (`world.html`, `stage.js`, `interior.js`, `scenery.js`, `world-a..d.js`, `board.js`), published to the owner's private canvas page "World". Four rounds (progress file, Phase 5). Where this section and the proposal bullets above differ, this section wins. Motion: [guest motion §8.1](vegenus_guest_motion.md#81-world-mode-motion-t51-approved-2026-12-10).

- **Worlds.** One continuous scene per theme, its stations on one curved rail (26-32 scene units apart), the theme's ground art (or token gradient) behind as the sky:

  | Theme | World | Home | Memories | Together | Wishes | Zodiac |
  |---|---|---|---|---|---|---|
  | A Dreamy | Floating islands joined by raised bridges of light; trees, light falls, sky lanterns, petals, two bird flocks | Glass heart | Three leaning frames on a pearl shelf | Tilted pearl map | Rose post box | Glass dome on the last island |
  | B Cosmic | Five planets on one elliptical orbit around a gold star, each with its own procedural surface shader (banded gas with a storm, marbled cloud, ice with caps), a terminator towards the star, a sunlit atmosphere limb; a banded ring on Together's planet; asteroid belt, moons, comets, twinkling stars | Paired satellites | Frames above a ringed planet | Chart on a gold planet | Dispatch box | Dome above the last planet |
  | C Cozy | A toy-block town on a play mat with a dashed road; cars, windmills, hot-air balloons, lamp posts, flower beds, birds | Rounded blocks with a heart topper | Card frames on a play tile | Table-top map with peg pins | Toy mailbox | Planetarium dome |
  | D Elegant | A gallery of wire-edged plinths in warm light pools on a charcoal floor; pendant lamps with light cones, turning wire sculptures, benches, dust | Tilted globe with one red point | Ink-edged frames | Ruled map with graphite pins | Letter and mailbox | Glass dome |

  Surroundings are instanced or one draw call each. The Zodiac station is a glass dome with the procedural spiral galaxy inside (§5.1), the 12-sector wheel in the galaxy's plane, both partners' signs lit and joined by the constellation line (Q179).
- **Composition.** The current station is the hero (projected width: phone 60-75 %, tablet about 52-57 %, laptop 40-50 %), the next one visible aside; at most two in-scene station labels (current and next), each placed clear of every landmark and of the chrome; no landmark covers more than a third of the view, except the Together and Zodiac close-ups, where filling the frame is the point.
- **Sizes.** Phone 390×844: station bar at the bottom; the sheet rises from the bottom (at most 66 %), the scene keeps the top third and the names step aside while it is up. Tablet 820×1180: the phone's camera poses with a 20 % wider lens (more world around the hero); a centred station bar (≤ 560 px) and a docked sheet (≤ 640 px wide, ≤ 52 % high, rounded on all corners) over the lower half; while it is up the camera lifts the station less than on the phone and the names step aside, so the landmark stays whole above the sheet. Laptop 1440×900: station card bottom left; the sheet is a 410 px panel on the right and the camera shifts the landmark into the free left part.
- **When the sheet opens (replaces "on arrival the sheet opens" for three stations).** Memories and Wishes are lists: their sheet opens on arrival. Home, Together and Zodiac are the 3D object itself: the scene stays, focus moves to the station heading, and the sheet opens from a pin, a sign, the open button or the station's own label. A deep link to a route below a station (G3 memory detail, a place, G6) still opens that exact sheet on arrival.
- **Station interactions.** Together: on arrival the camera moves part way in; numbered 44 px targets sit over the 3D pin heads; a tap lifts the pin, then opens its place; previous/next in the sheet moves the lift; two buttons turn the map 45° and announce the angle. Zodiac: a tap on a sign turns it to the front and that partner's approved sign render forms inside the dome, then the Zodiac sheet opens; the Western/Vietnamese switch swaps the wheel positions and the art. Wishes: on send the envelope drops into the post box, then the status note says the wish was sent and waits for approval.
- **Walk-in rooms (Q185, new scope).** Every station's block is a room with the same data as Page mode, built on first entry: Home (names, note, a turning ring of photos), Memories (a round gallery of framed memories), Together (the map as a table-top diorama with the route and pins), Wishes (inside the post box: drifting envelopes that open to their letter; a sent wish drops in through the slot), Zodiac (inside the dome: the galaxy below, the ring of twelve, both signs and the constellation line). Enter: tap the station's block (a raycast) or the door button. Leave: the back-outside button, Esc or browser Back (being inside is a history entry, so refresh restores it); another station from the menu leaves the room first, then flies. Inside, drag turns the room with inertia; a tap brings an item forward (again puts it back) or opens its sheet (Together's place, Zodiac's partner). Every item has a focusable 44 px DOM target with its label; the hint "Drag to look around · tap to open" shows on arrival and fades. New copy keys for `copy.ts` (T5.2): enter "Step inside {s} / Bước vào {s}", exit "Back outside / Ra ngoài", the hint "Drag to look around · tap to open / Kéo để ngắm quanh · chạm để mở", and G8's "World / Thế giới" (guest UI §9).
- **Render.** Neutral tone mapping, a procedural studio environment (three.js `RoomEnvironment`, no download) and standard materials; the owner found round 3's fixed DPR 1.5 pixelated, so World starts at the screen's density capped at 2 and §3.3's monitor still steps it down (a change to the §6.1 World column; §6.2's antialias rule is checked on the test phones in T5.4).
- **States (all four themes, three sizes).**
  - *Hard rules first:* no WebGL (rule 1) or effective Reduce motion (rule 2) is decided before any 3D is requested: no renderer is created, the guest gets the Static page, and G8 shows World and Page disabled with the rule's reason ("3D isn't available on this device." or "Turn off Reduce motion to use 3D.").
  - *Loading:* the DOM comes first: menu, names, station bar and the sheet button work at once (the sheet's content is DOM). The ground art shows with one pill "Loading… / Đang tải…" where the scene will be; the door button and in-scene labels appear with the first drawn frame. A chunk that cannot load leaves this state as Page does (§3.3): nothing stored or announced.
  - *Context lost:* the scene goes. An open sheet stays as it is, with its view (G3, a place, a drafted wish), input and focus. With no sheet open, the station's own sheet opens over the still ground (the Static presentation, §3.3) and its heading takes focus, since the focused thing was on the scene. The browser may restore the context (3 s): the scene comes back under that sheet, nothing moves and nothing is announced; else the visit settles on Static with the announcement below. On the page (Page or Static), the menu changes the page: the new section shows, the address follows and its heading takes focus, as in Page mode.
  - *Downgraded:* the page, not a sheet: the section's content on the ground in Page mode's column (phone full width, tablet 720 px, laptop 960 px with four memory columns), under the polite status line "Switched to a lighter view. / Đã chuyển sang chế độ xem nhẹ hơn." with "View settings / Cài đặt chế độ xem" (opens G8). An open sheet becomes the page without closing: the same view (G3 stays G3, a drafted wish keeps its words) and the same focused control; with nothing focused, focus does not move (§3.3). G8 then selects the mode the step settled on, Page after a frame-rate decline (World → Page) or Static after a context that did not come back, with all three options enabled: a pick clears the remembered downgrade. A World → Page step shows Page's motif Views in their boxes; the board shows the still frame.
  - *Offline:* the scene and rooms keep what has already loaded; the status line says "You’re offline. Reconnect to continue." (`state.offline`). The wish form keeps the draft, says `wish.offline` and Send is `aria-disabled` (a press sends and erases nothing, as built in Page mode); back online the notice goes (a standing line such as the downgrade's comes back) and Send works again, nothing is sent by itself. A send that fails keeps the draft and says `wish.notSent` in the form.
  - *A room that cannot open yet:* the dive holds in the doorway glow with the loading pill, and Back outside cancels. A room that fails to load returns to the station: the status line says "Couldn’t load this. Try again." (`state.readFailed`) with "Try again" (`state.retry`), and focus stays on the door button.
  - *Empty section:* the station keeps its landmark (the motif, not content); its sheet shows the owner's saved empty wording for that section (editable copy), and there is no room to enter (the door is hidden).
  - *Disabled section:* no station (§4.3); the rail is rebuilt through the remaining stations, Home first and Zodiac last (each theme's layout for any subset of stations is T5.3). A link to a disabled section opens the existing unavailable state over Home, as in Page mode.
  - *The daily wish limit (Q75):* the same notice as Page mode in the Wishes sheet; "I understand" returns to the form with the draft, "View the wishes" to the list.
  - *Long Vietnamese text:* every label wraps (station bar, status line, sheets, place list, partner names, room hint, G8); a sheet title over 28 characters (a long place name) steps down to 0.62 of the display size instead of running to six lines. The two in-scene station labels are fixed section names and stay on one line; a label that finds no free spot is not shown (the menu reaches every station). Checked at 320 px with 200 % text.
  - *G3 in the sheet:* the memory's book from Page mode, one page at a time (scroll-snap); swipe or Previous/Next turns it, the page is read from the nearest snap position and "Page n of total" is announced once a gliding turn settles; while the sheet is open its gestures are its own.
  - *G8 with World:* G8 is its own overlay over any station or room (phone bottom sheet, tablet 560 px and laptop 600 px centred dialogs, guest UI §9), reached from the menu's last item, with every built group (language, theme as cards on each theme's own ground with the suggested badge, View with World, Page and Static, Reduce motion, intro animations, menu corner, the device note, which says `settings.visitOnly` when storage is blocked; the tour row waits for G9). The menu steps aside while it is up; focus starts at the first control; the first Esc closes only G8 (never the room under it) and returns focus to the menu.
  - *Announcements:* one polite live region stays mounted and empty, and each message (offline, lighter view, read failure) is written into it, so screen readers hear it; the loading pill is a status too.
  - *Reduced motion:* World never runs under effective Reduce motion (§3.2 rule 2, a hard rule): the guest gets Static, and G8 shows World and Page disabled with "Turn off Reduce motion to use 3D." If the preference turns on during a visit, the current move settles at once (a cut) and the mode steps down.
- **Measured on the boards** (Chromium with SwiftShader, not a phone; phones are T5.4): the heaviest world view 135 of 150 draw calls, about 80 k of 300 k triangles, textures about 14 MB of 64 MB; rooms at most 32 draw calls. Board checks: `.design/world/check-world.cjs` (geometry at three sizes; browser: budgets, 44 px targets, AA contrast, focus and Escape, text allowlist, every state above).

### 4.4 Theme scene presets (`themes/<id>/scene.json`)

Design 4 §3 fixed that scenes take colours from tokens; this is the scene side.

```json
{
  "motif": "glass_heart | twin_planets | toy_blocks | wire_sphere",
  "palette": ["--accent", "--text-muted", "--surface-border"],
  "fog": { "token": "--bg", "density": 0.04 },
  "ambient": 0.6,
  "particles": { "kind": "orbs | stars | circles | none", "count": 60 },
  "idle": { "kind": "float | orbit | bob | rotate | none", "speed": 1.0 }
}
```

| Theme | Motif (mood board centre object) | Built from | Particles | Idle |
|---|---|---|---|---|
| A Dreamy | Glowing glass heart | Extruded heart shape with a fresnel shader and an additive glow sprite (no real transmission) | Soft pink and lilac orbs | Float |
| B Cosmic | Two planets on a dashed orbit | Two spheres, a dashed line loop | Star points | Orbit |
| C Cozy | Stacked toy blocks with a heart | Rounded boxes, flat toon shading, one extruded heart | Yellow and mint circles (billboards) | Bob |
| D Elegant | Wireframe sphere with one red dot | Line-segment sphere, one small `--accent` sphere | none | Rotate (slow) |

**Built (T4.3):** all four are procedural (no texture and no model, so the texture budget is 0). B's planets use Lambert shading (no lighting lookup texture, cheaper on phones); A's glass is a rim-lit shader with an additive glow plane; C uses toon shading on drei `RoundedBox`es; D's sphere is six meridians and five parallels of line segments. Particles are one draw call of round points, seeded so a scene looks the same on every visit. Token values are passed through the browser's 2D canvas to get a colour three.js can read (three.js reads neither alpha nor `color-mix()`); a token's alpha becomes the material's opacity. Every solid part stays inside its box through its motion on the phone, tablet and laptop sizes (a test).

Token names are resolved with `getComputedStyle` on the theme root when the scene mounts and when the theme changes, so the O3 and "view as guest" previews (design 4 §9) colour their scenes from their own container. Every other value in `scene.json` is a number or a keyword, never a colour, so design 4 test 3 (no hard-coded colours) holds.

**Idle rule:** after 20 s (proposal) without scroll, tap or section change, idle motion eases to rest and rendering stops; any interaction resumes it. Hidden tabs render nothing.

**Scene contract (built in T4.2, `src/app/g/three/stage.tsx`):** the canvas renders on demand and never switches its loop off. A scene reads `useAwake().current` inside its frame callback. While it is true, the scene advances its motion by the frame's `delta` and asks for its next frame; once it is false, the scene finishes easing to rest and then stops asking, so rendering stops. Scenes keep their own time from `delta` and never read the renderer clock's elapsed time, which also runs through rests and through the redraw frames a scroll or a layout change causes; for the same reason drei helpers that animate from that clock (Float, Sparkles, Stars, the wobble and distort materials) are not used as they are. Waking resets the step, so the first frame after a rest moves by one frame, not by the whole rest.

### 4.5 Depth per theme and build order (Q57, owner 2026-10-23)

- **Basic set first, all four themes (Phase 4):** the Home motif, the section header bands, the Zodiac scene (shared, on the night panel) and the 2D Static versions. This is enough to evaluate Page mode in every theme.
- **Then improve during the work, all four themes equally:** the goal is the rich version in every theme (an interactive motif such as tap the orb, spin the planets, knock the blocks; one bespoke scene per section; the theme's World layout in Phase 5). No theme goes first: each improvement step is done for all four themes before the next step starts, and each theme's step is reviewed by the owner.

## 5. Zodiac scenes (S21, Z2; design 3 §3.10-3.11)

The scene sits on the night panel (design 4 §6) in every theme, takes its colours from the panel's tokens, and reads **only the published snapshot** (`published` in design 3 §3.10). The scene's input type has no date, time or place field (test 8).

### 5.1 Basic level (always, when Zodiac is enabled)
- **Page mode uses the approved night-sky image (Q62; image brief, row 5 v2) behind the DOM; the procedural galaxy below is the Static, reduced-motion and image-failure fallback and the World-mode scene.** A procedural star field from a fixed seed (not the real sky, so it implies nothing about a date), slow twinkle, gathered into a **spiral galaxy** (owner, 2026-10-23: "it still needs to look like the galaxy"): two arms and a halo as one instanced point cloud, a glowing core sprite, tilted towards the viewer and turning slowly (one turn in about 4 minutes, idle rule §4.4). The 12-sector ring circles the core in the same tilted plane. Static and reduced motion get the same picture still (§5.3; preview canvas, Zodiac row).
- A ring of 12 sectors: Western signs with each partner's sun sign lit, or the 12 earthly branches with each partner's year animal lit, following the Western / Vietnamese switch. The scene draws only values present in `published`: a partner whose year animal the owner hid (Tết warning, Q49) has no lit branch.
- The two sign artworks with a soft constellation line between them. **Page mode: the artworks are DOM `<img>` elements** (alt text, no texture, no CORS question) placed in the night panel next to the View box. World mode: textured planes; built-in art is same-origin, uploaded art needs the CORS check in §4.3, else the DOM sheet shows it.
- No text in WebGL: sign names, labels and the reading are DOM below the scene.

**Built (T4.4), partly:** the night panel and the approved backdrop (`sky-tall.webp`, `sky-wide.webp` from a 1:1 aspect) sit behind the whole Zodiac page in every mode, over the panel's `--bg-image` gradient, which shows if the image fails. The two sign artworks are DOM `<img>` from the 24 approved WebP renders (Q91). **Not built:** the procedural galaxy, the 12-sector ring with lit signs and the constellation line between the artworks. No approved board shows them (the approved Z2 boards show the sign cards on the backdrop), so they are not built now (owner, 2026-12-02, PRD Q179): the procedural galaxy comes with World mode (Phase 5), the ring and the constellation line only after an approved board; Static and reduced motion show the same still backdrop as Page.

### 5.2 Sky at birth (only for a partner whose details the owner published; Q50)
A **geocentric ecliptic ring**, matching what `birth_sky` stores (ecliptic longitudes as seen from Earth).

- The ring is the 12-sign wheel; the Sun, Moon and the seven planets sit on it at their stored longitudes (test 9). Ecliptic latitude is not stored and not drawn.
- The Moon is a sphere lit from the Sun's direction. Because both sit on the ring, the lit fraction follows from their angle and matches the stored phase name and illumination to within a few percentage points (latitude ignored); the DOM line shows the stored values, so the text is exact.
- With a birth time and place: bodies flagged below the horizon in `birth_sky` are dimmed. No horizon line is drawn: locating it needs the place and time, which guests never receive. Without a time (`approximate: true`) nothing is dimmed and the DOM line says the values are for midday.
- The ring shows the moment of birth only. Nearby events (design 3 §3.11: an eclipse within 14 days, a conjunction within 3 days, and so on) did not happen at that moment, so they are named in the DOM line only, never drawn on the ring. The one exception is a meteor shower active on the birth date: faint streaks, at most one every 2 s. No effect flashes more than 3 times a second (WCAG 2.3.1).
- One partner at a time, with a switch "[PARTNER_A] / [PARTNER_B]"; a partner without published details has no entry in the switch.

**Built (T4.4, `src/app/g/three/sky.tsx`, `src/app/g/sky.tsx`, `src/app/g/zodiac.tsx`):** the sky closes the Zodiac page (`section#z2-sky`). In Page mode an inert box (`data-sky-box`, `aria-hidden`, `pointer-events: none`, `touch-action: pan-y pinch-zoom`) holds the 2D wheel and, once the 3D chunk loads, a drei `View`: the ring (R 1.5, tilted 0.5 rad towards the viewer) with 12 ticks, a point light at the Sun for the planets, the Sun unlit, the Moon a disc facing the camera with the stored lit fraction drawn as in the 2D Moon and its lit side turned to the Sun on screen (a lit sphere would show the phase seen from the camera, not from Earth: a full Moon looked half lit), bodies below the horizon on a timed sky at 0.36 opacity. Nothing moves; it draws once per change. The 2D wheel is hidden only after the View's first drawn frame (`data-drawn`, as the motifs). A switch (`aria-pressed`, the chosen partner filled with the page accent) appears only when both partners have a published sky. A meteor shower on the birth date gives one CSS streak per view (`--dur-meteor`, 2.8 s, the same in every theme; kept mounted and only made invisible on a sky without a shower, so a switch never starts it again; none under reduced motion). The visually hidden "Sky for [partner]" line is a status region, so a switch is announced. From 760 px the wheel sits beside the facts; a phone stacks them.

### 5.3 2D and accessible version
Static mode, reduced motion and screen readers get the same facts: a 2D SVG Moon drawn from the stored illumination and waxing/waning (terminator as an ellipse), the generated sky line (the owner cannot reword it, Q82), and a DOM list "Moon: [phase], [n] %, in [sign]; Venus in [sign]; …". This list is the DOM equivalent of the 3D ring and is present in every mode (the canvas stays `aria-hidden`).

**Built (T4.4):** `SkyFacts` (Moon disc, the "for fun" label, the line, the midday note when approximate, and the list under a heading) is present in every mode; the 2D wheel is drawn only in Page mode (Static shows the facts alone, as the approved boards). The Moon's lit area is exactly the stored fraction (half disc plus or minus half an ellipse of x radius |1 - 2k| r), mirrored when waning. The text comes from `src/lib/zodiac/sky-text.ts` (EN and VI; at most two events, ranked eclipse, supermoon, meteor peak, season, opposition, conjunction, elongation, active shower; ties by nearest day), which imports only types from the astronomy module, so the guest bundle carries no astronomy code (a test).

### 5.4 Owner screens
Z1 (neutral `/app`) shows the 2D version. The real scene is seen through "view as guest" (design 4 §9).

**Built (T4.4, `src/app/app/zodiac-view.tsx`):** each saved partner's results end with "Sky at birth": the same `SkyFacts` with English and Vietnamese together (no wheel), or, for a profile saved before T4.4, a line saying the sky is computed from the saved birth data at the next Publish. The "show details" warning says the sky pins the exact date where a sky exists or can be calculated (otherwise the earlier wording). When Publish answers the narrowing error and a reported partner showed details without a sky, Z1 re-reads the profiles (drafts kept, Publish busy until it ends; a moved version shows the conflict instead) so the consent dialog names the sky; a partner with a sky gets only the consent choice (hiding the animal no longer narrows it).

## 6. Budgets and runtime rules

### 6.1 Budgets (proposals; the former plan §7 numbers kept, new ones added)

| Item | Page mode | World mode |
|---|---|---|
| First content (mid-range phone, 4G profile) | ≤ 3 s, before any 3D request | same |
| 3D code chunk (three + R3F + drei + scenes), gzip | ≤ 300 KB, requested after first content when the browser is idle | ≤ 450 KB incl. world |
| Model and texture bytes | No models. Approved Page-mode image art within the image-brief targets (Q62), loaded after first content and **counted inside the 3 MB first-visit budget** (plan §3); 0 for the procedural fallback | Photo textures reuse the thumbnails already in the 3 MB first-visit budget (plan §3); other textures and models ≤ 1.5 MB, from Vercel |
| Draw calls per frame | ≤ 50 | ≤ 150 |
| Triangles on screen | ≤ 100 k | ≤ 300 k |
| GPU texture memory | ≤ 16 MB | ≤ 64 MB; textures ≤ 1024 px |
| DPR | start 1.5, between 1 and 2 by the monitor | same |
| Frame rate | ≥ 30 FPS sustained on the test phones, else downgrade (§3.3) | same |

Code and site assets come from Vercel (100 GB transfer), not Supabase egress (5 GB), so they do not eat the media budget; only owner uploads come from Supabase.

### 6.2 Renderer settings
`powerPreference: 'default'` (not high-performance, to save battery); `alpha: true`; antialiasing off when DPR ≥ 2 (proposal); instancing for particles and repeated blocks; no shadow maps (fake contact shadows instead); no synchronous GL reads (MDN WebGL best practices, verified; plan §R).

### 6.3 Disposal (E26)
Leaving a mode or a section disposes its geometries, materials and textures; leaving 3D entirely disposes the renderer and releases the context. Ten mode switches end with the same GPU object counts as one (`renderer.info.memory`, test 6).

The proposed guest handoff retains only the shared same-page ground state and motif phase across routes; it does not retain outgoing section resources or guest media. Dispose persistent scene resources on page/theme replacement, access denial or leaving 3D. Measure the atmospheric work inside the existing budgets. See [guest motion §§7-9](vegenus_guest_motion.md#7-interruptions-loading-and-access) for interruption, access-loss and repeated-navigation checks.

## 7. Accessibility
- Canvas `aria-hidden="true"`; every 3D thing that means something has a DOM equivalent (World stations = nav buttons; Zodiac ring = the §5.3 list).
- Reduced motion always gives Static (§3.2 rule 2), so no scripted or particle animation runs (design 4 test 7).
- World camera moves happen only when the guest asks, never on a timer.
- Touch targets ≥ 44 px are DOM; nothing interactive exists only in WebGL.
- No flashing above 3 per second; no parallax tied to scroll in Page mode.

## 8. Privacy and security
- No new endpoint: scenes read the page summary and section data already returned by `guest_*`, `public_*`, `account_*` (design 1 §5.1). Zodiac reads only `published`.
- No third-party host at runtime: three.js, decoders (when GLB arrives) and fonts are self-hosted; no CDN, no analytics in the 3D layer.
- `localStorage` holds only the mode and the downgrade flag (§3.2).
- Owner photos are never sent to a 3D or art generator without a specific owner-approved host (PRD §6.4, rules 1 and 3).

## 9. Later: chibi couple and places map (PRD §6.4, after core)
GLB only, geometry compressed (Draco or Meshopt) and textures KTX2, optimised with glTF-Transform, decoders self-hosted (from three.js forum threads, a secondary source in plan §R; still **unverified**). The art tool is undecided (Q20). Their budgets are added to §6.1 when they are designed.

## 10. Alternatives considered
- **A canvas per section.** Rejected: browsers limit live WebGL contexts per page (count **unverified**), each context costs memory, and context loss would hit sections one by one. Views share one context.
- **Free-roam World with a joystick.** Rejected (Q58, owner chose the rail): two-hand control, motion sickness, easy to get lost on a phone.
- **Text and photos rendered in WebGL.** Rejected: loses the self-hosted fonts' Vietnamese shaping, text selection, screen readers and the token contrast checks.
- **A heliocentric orrery for the sky at birth.** Rejected: needs data that is not stored, and shows the solar system rather than the sky the partner was born under.
- **Starting every visit in World.** Rejected: content first and the 3 s rule; World mounts after first content when rule 7 allows it.

## 11. Tests to write first (RED before GREEN; Phase 3 for 1-3, Phases 4-5 for the rest)

1. Mode rules (§3.2) as a table-driven unit test: every row, plus precedence (reduced motion beats a G8 choice; with the media query on and the G8 switch explicitly off, 3D is allowed; a stored World choice gives Page when World is not offered; a G8 choice beats `saveData`; a downgrade after the last pick caps every later result, including the hints; a newer pick clears the cap). Signals are injected, so the test runs without a browser.
2. Static devices never request the 3D chunk (Playwright network log, with WebGL disabled and with reduced motion).
3. First content within budget with the 3D chunk blocked, then allowed: content timing is unchanged (Playwright, CPU throttling, 4G profile).
4. Runtime downgrade: simulated low FPS during animation lowers DPR, then steps the mode down once, announces it once, remembers it, and never steps up during the visit. A healthy scene left idle for 60 s and then animated again is not downgraded. Ten slow 1.2 s camera flights with the scene resting between them do trigger the downgrade. Isolated stalls (5 frames of 200 ms among healthy frames) do not.
5. Context loss (`WEBGL_lose_context`): the current section stays readable; a loss that is never restored settles on Static after the timeout and records the cap (the next visit starts capped); a second loss steps the mode down; no blank screen (E17).
6. Mode switching (E26), by the guest and by an automatic downgrade: route, section, language, open sheet and a partly typed G6 name and message are kept; after 10 switches `renderer.info.memory` matches the count after 1, and the JS heap does not grow (Chromium heap snapshot).
7. Scene tokens: every theme's `scene.json` names only tokens from design 4 §3 and holds no colour literal; the O3 preview scene takes the preview container's colours, not the dashboard's.
8. Zodiac privacy: the scene's input type has no date, time or place field; for a partner without published details, the guest response and the scene receive no `birth_sky` and the scene draws no planets.
9. Sky placement: for a fixture `birth_sky`, each body's angle on the ring equals its stored longitude (±0.5°); the Moon's lit fraction is within 5 percentage points of the stored illumination; bodies flagged below the horizon are dimmed and no horizon line exists. A fixture with an eclipse 5 days from birth draws no Sun-Moon overlap and names the eclipse in the DOM line.
10. DOM equivalence: in Page and World mode, the accessibility tree holds every section's content and the Zodiac list, with the canvas hidden.
11. Budgets (§6.1), in every theme: draw calls and triangles from `renderer.info`; texture memory as the sum of width × height × bytes per pixel (× 4/3 with mipmaps) over the loaded textures, because `renderer.info` counts textures but not bytes. Measured on the heaviest Page view (Home, and Zodiac with details) and, from Phase 5, on every World station; frame rate on the test phones.
12. In Page mode no canvas captures touch scrolling, and the viewport allows pinch-zoom.
13. Layer rule: in every theme, for each View box (Home, header bands, Zodiac), `document.elementsFromPoint` at sample points inside the box finds no element with an opaque background above the canvas; a screenshot of the Zodiac panel shows the scene (it differs from the same panel with the scene not mounted).
14. World navigation: with the G3 sheet open, a photo swipe changes the photo and not the station. With the sheet closed, a swipe moves one station and the URL becomes that section's; refresh and Back behave as in Page mode. Two quick nav taps end with the camera, URL and open sheet all on the second section. A direct G3 link opens the Memories station with that memory's sheet; G2 → G3 → Back shows the Memories list.
