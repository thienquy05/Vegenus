// Next's static image types: next-env.d.ts has them too, but it is git-ignored, so CI's typecheck needs this line.
/// <reference types="next/image-types/global" />
// Z2 sign art (Q91): the traced SVG stand-ins from assets/zodiac-sign until the approved WebP renders return (design 6
// §8). Static imports, so Next serves them as hashed static files; Vite (the browser tests) gives a plain URL.
import w_aries from "../../../assets/zodiac-sign/western/aries.svg";
import w_taurus from "../../../assets/zodiac-sign/western/taurus.svg";
import w_gemini from "../../../assets/zodiac-sign/western/gemini.svg";
import w_cancer from "../../../assets/zodiac-sign/western/cancer.svg";
import w_leo from "../../../assets/zodiac-sign/western/leo.svg";
import w_virgo from "../../../assets/zodiac-sign/western/virgo.svg";
import w_libra from "../../../assets/zodiac-sign/western/libra.svg";
import w_scorpio from "../../../assets/zodiac-sign/western/scorpio.svg";
import w_sagittarius from "../../../assets/zodiac-sign/western/sagittarius.svg";
import w_capricorn from "../../../assets/zodiac-sign/western/capricorn.svg";
import w_aquarius from "../../../assets/zodiac-sign/western/aquarius.svg";
import w_pisces from "../../../assets/zodiac-sign/western/pisces.svg";
import v_ty from "../../../assets/zodiac-sign/vietnamese/ty.svg";
import v_suu from "../../../assets/zodiac-sign/vietnamese/suu.svg";
import v_dan from "../../../assets/zodiac-sign/vietnamese/dan.svg";
import v_mao from "../../../assets/zodiac-sign/vietnamese/mao.svg";
import v_thin from "../../../assets/zodiac-sign/vietnamese/thin.svg";
import v_ti from "../../../assets/zodiac-sign/vietnamese/ti.svg";
import v_ngo from "../../../assets/zodiac-sign/vietnamese/ngo.svg";
import v_mui from "../../../assets/zodiac-sign/vietnamese/mui.svg";
import v_than from "../../../assets/zodiac-sign/vietnamese/than.svg";
import v_dau from "../../../assets/zodiac-sign/vietnamese/dau.svg";
import v_tuat from "../../../assets/zodiac-sign/vietnamese/tuat.svg";
import v_hoi from "../../../assets/zodiac-sign/vietnamese/hoi.svg";

const url = (art: string | { src: string }) => (typeof art === "string" ? art : art.src);
export const WESTERN_ART = [w_aries, w_taurus, w_gemini, w_cancer, w_leo, w_virgo, w_libra, w_scorpio, w_sagittarius, w_capricorn, w_aquarius, w_pisces].map(url);
export const VIETNAMESE_ART = [v_ty, v_suu, v_dan, v_mao, v_thin, v_ti, v_ngo, v_mui, v_than, v_dau, v_tuat, v_hoi].map(url);
