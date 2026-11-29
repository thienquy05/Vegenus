import type { Metadata } from "next";
import { SignInPage } from "../g/standalone";

// G25 as a page (T3.6b): typed or bookmarked; on success straight to the page.
export const metadata: Metadata = { title: "Vegenus", robots: { index: false } };

export default function SignIn() {
  return <SignInPage />;
}
