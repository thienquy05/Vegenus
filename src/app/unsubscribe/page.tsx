import type { Metadata } from "next";
import { UnsubscribePage } from "../g/standalone";

// The unsubscribe link's page (T3.7): the secret in the fragment, passed unchanged; only the button posts it.
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

export default function Unsubscribe() {
  return <UnsubscribePage />;
}
