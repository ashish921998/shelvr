import type { Metadata } from "next";
import Link from "next/link";

import Logo from "@/components/common/Logo";
import GuideSteps from "@/components/guides/GuideSteps";
import PragueMapFigure from "@/components/guides/PragueMapFigure";
import Footer from "@/components/home/Footer";
import { pageMetadata } from "@/lib/siteMetadata";

const TITLE = "How to Import a Google Maps List to a City Map | Shelvr";
const DESCRIPTION =
  "Learn how to bring a saved Google Maps list into Shelvr on iPhone, so its places land on a map of their city next to the ones you saved from Reels and TikToks.";

export const metadata: Metadata = {
  ...pageMetadata("/import-google-maps-list", TITLE, DESCRIPTION),
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

const steps = [
  {
    title: "Share the list from Google Maps",
    body: "In Google Maps, open the list from your saved places and tap Share. If Google asks, let anyone with the link view it: Shelvr can only read a list that has a link.",
  },
  {
    title: "Choose Shelvr",
    body: "Tap Shelvr in the app row. If you don’t see it, scroll across to More. Tap Save, then open Shelvr to finish. You can also copy the list’s link, open Shelvr, tap +, choose Google Maps list, and paste the link.",
  },
  {
    title: "Find the places under each city",
    body: "Shelvr reads up to 150 places from the list and files each one under its city, so a list that spans Paris and Lyon lands on both cities’ maps. Open Map to see them as pins.",
  },
];

export default function ImportGoogleMapsListPage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="mx-auto max-w-6xl px-5 pt-5 sm:px-8 sm:pt-6">
        <Logo />
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
        <div className="grid items-start gap-10 pt-10 sm:gap-12 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <div>
            <h1 className="max-w-[15ch] font-display text-[clamp(43px,6vw,76px)] leading-[0.98] text-balance tracking-tight">
              Import a Google Maps list to Shelvr
            </h1>
            <p className="mt-5 max-w-[45ch] text-lg leading-relaxed text-pretty text-muted sm:text-xl">
              Your Google Maps lists already hold places you picked. Share one
              to Shelvr on iPhone, and its places land on a map of their city,
              next to the ones you saved from Reels and TikToks.
            </p>
            <GuideSteps steps={steps} />
          </div>

          <PragueMapFigure title="Your lists and your reels, one map">
            Places from a Google Maps list sit on the same city map as the ones
            you found in videos, ready for a date or a trip.
          </PragueMapFigure>
        </div>

        <div className="mt-12 grid gap-6 border-t border-line pt-6 text-base leading-relaxed text-muted sm:mt-16 sm:grid-cols-2 sm:gap-10">
          <p>
            Wondering whether you need both apps?{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/alternatives/google-maps-lists"
            >
              See how Shelvr and Google Maps lists compare.
            </Link>
          </p>
          <p>
            Saving from videos too?{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-places-from-reels"
            >
              Save places from Reels
            </Link>{" "}
            or{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-tiktok-places-to-map"
            >
              TikTok
            </Link>
            , then{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/trip-planner"
            >
              plan a trip
            </Link>
            .
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
