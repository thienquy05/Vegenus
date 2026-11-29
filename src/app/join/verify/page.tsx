import type { Metadata } from "next";
import { VerifyPage } from "../../g/standalone";

// G24 from the verification email (T3.6b): the secret in the fragment; only Confirm posts it (E48).
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

export default function Verify() {
  return <VerifyPage />;
}
