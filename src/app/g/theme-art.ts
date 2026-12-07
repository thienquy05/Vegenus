// Next's static image types: next-env.d.ts has them too, but it is git-ignored, so CI's typecheck needs this line.
/// <reference types="next/image-types/global" />
// T4.7 (match the canvas): the approved boards' theme pictures, each theme's motif and corner logo (assets/theme-art,
// README there). Static imports, so Next serves them as hashed static files; Vite (the browser tests) gives a plain URL.
// The painted grounds are CSS backgrounds (guest.module.css), so they are not listed here.
import a_motif from "../../../assets/theme-art/a_dreamy/motif.webp";
import b_motif from "../../../assets/theme-art/b_cosmic/motif.webp";
import c_motif from "../../../assets/theme-art/c_cozy/motif.webp";
import d_motif from "../../../assets/theme-art/d_elegant/motif.webp";
import a_logo from "../../../assets/theme-art/a_dreamy/logo.webp";
import b_logo from "../../../assets/theme-art/b_cosmic/logo.webp";
import c_logo from "../../../assets/theme-art/c_cozy/logo.webp";

const url = (art: string | { src: string }) => (typeof art === "string" ? art : art.src);
export const MOTIF_ART: Record<string, string> = { a_dreamy: url(a_motif), b_cosmic: url(b_motif), c_cozy: url(c_motif), d_elegant: url(d_motif) };
// D Elegant's logo is a drawn ribbon (guest-app.tsx), not a picture.
export const LOGO_ART: Record<string, string | undefined> = { a_dreamy: url(a_logo), b_cosmic: url(b_logo), c_cozy: url(c_logo) };
