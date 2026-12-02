// Next's static image types: next-env.d.ts has them too, but it is git-ignored, so CI's typecheck needs this line.
/// <reference types="next/image-types/global" />
// Z2 sign art (Q91): the 24 approved WebP renders, each listed in assets/zodiac-sign/renders.json (design 6 §8; T4.4).
// Static imports, so Next serves them as hashed static files; Vite (the browser tests) gives a plain URL.
import w_aries from "../../../assets/zodiac-sign/western/aries.webp";
import w_taurus from "../../../assets/zodiac-sign/western/taurus.webp";
import w_gemini from "../../../assets/zodiac-sign/western/gemini.webp";
import w_cancer from "../../../assets/zodiac-sign/western/cancer.webp";
import w_leo from "../../../assets/zodiac-sign/western/leo.webp";
import w_virgo from "../../../assets/zodiac-sign/western/virgo.webp";
import w_libra from "../../../assets/zodiac-sign/western/libra.webp";
import w_scorpio from "../../../assets/zodiac-sign/western/scorpio.webp";
import w_sagittarius from "../../../assets/zodiac-sign/western/sagittarius.webp";
import w_capricorn from "../../../assets/zodiac-sign/western/capricorn.webp";
import w_aquarius from "../../../assets/zodiac-sign/western/aquarius.webp";
import w_pisces from "../../../assets/zodiac-sign/western/pisces.webp";
import v_ty from "../../../assets/zodiac-sign/vietnamese/ty.webp";
import v_suu from "../../../assets/zodiac-sign/vietnamese/suu.webp";
import v_dan from "../../../assets/zodiac-sign/vietnamese/dan.webp";
import v_mao from "../../../assets/zodiac-sign/vietnamese/mao.webp";
import v_thin from "../../../assets/zodiac-sign/vietnamese/thin.webp";
import v_ti from "../../../assets/zodiac-sign/vietnamese/ti.webp";
import v_ngo from "../../../assets/zodiac-sign/vietnamese/ngo.webp";
import v_mui from "../../../assets/zodiac-sign/vietnamese/mui.webp";
import v_than from "../../../assets/zodiac-sign/vietnamese/than.webp";
import v_dau from "../../../assets/zodiac-sign/vietnamese/dau.webp";
import v_tuat from "../../../assets/zodiac-sign/vietnamese/tuat.webp";
import v_hoi from "../../../assets/zodiac-sign/vietnamese/hoi.webp";

const url = (art: string | { src: string }) => (typeof art === "string" ? art : art.src);
export const WESTERN_ART = [w_aries, w_taurus, w_gemini, w_cancer, w_leo, w_virgo, w_libra, w_scorpio, w_sagittarius, w_capricorn, w_aquarius, w_pisces].map(url);
export const VIETNAMESE_ART = [v_ty, v_suu, v_dan, v_mao, v_thin, v_ti, v_ngo, v_mui, v_than, v_dau, v_tuat, v_hoi].map(url);
