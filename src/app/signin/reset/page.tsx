import type { Metadata } from "next";
import { ResetPage } from "../../g/standalone";

// The password-reset link's page (T3.6b): the token in the fragment; only the button posts it.
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

export default function Reset() {
  return <ResetPage />;
}
