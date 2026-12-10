# Theme art (T4.7)

The approved art of the four guest themes, taken unmodified from the Theme Preview canvas boards, so the built guest
screens look like the boards (unit T4.7, match the canvas). Repainted at higher fidelity on 2026-12-09 (Q182): same
subjects and compositions, generated again by Codex (built-in image generation) from the board pictures, exported
from lossless PNG instead of the boards' heavily compressed copies.

| File | Use |
|---|---|
| `<theme>/ground-tall.webp` (941 × 1672) | the painted ground behind every guest page, phone and tablet |
| `<theme>/ground-wide.webp` (1672 × 941) | the same ground on a wide screen (laptop) |
| `<theme>/motif.webp` (960 × 960) | the theme motif picture: Home's hero, still in Static and Reduce motion, floating in CSS in Page mode |
| `<theme>/logo.webp` (256 × 256) | the corner logo that opens the menu (D draws its ribbon in code, so it has none) |

Themes: `a_dreamy` (glass heart, cloud sky), `b_cosmic` (ringed planets, nebula), `c_cozy` (toy blocks with a heart,
nursery wall), `d_elegant` (wire globe, gallery wall).

## Privacy and provenance

- Decorative, AI-generated artwork made for the canvas boards. No person, photo, name, date, place or other personal
  data is in any of these pictures (checked by eye on 2026-12-06, and again for the repaints on 2026-12-09, before
  they were added).
- Every file is listed with its size and sha256 in `manifest.json`; the `privacy-scan` job (plan §12.2) accepts an
  image here only if it matches its entry exactly, and `.gitignore` lets through only the listed files.
- The couple's own pictures never come here: they are page media in the private bucket.
