import type { Metadata } from "next";
import { ConfirmPage } from "../../g/standalone";

// The email updates confirmation link's page (T3.7): the secret in the fragment; only the button posts it.
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

export default function Confirm() {
  return <ConfirmPage />;
}
