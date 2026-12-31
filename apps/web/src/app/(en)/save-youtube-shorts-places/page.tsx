import type { Metadata } from "next";
import Link from "next/link";

import Logo from "@/components/common/Logo";
import GuideSteps from "@/components/guides/GuideSteps";
import PragueMapFigure from "@/components/guides/PragueMapFigure";
import Footer from "@/components/home/Footer";
import { pageMetadata } from "@/lib/siteMetadata";

const TITLE = "How to Save Places from YouTube Shorts to a Map | Shelvr";
const DESCRIPTION =
  "Learn how to save the restaurants, cafés and sights in a YouTube Short to a city map on iPhone, with a link back to the original video.";

export const metadata: Metadata = {
  ...pageMetadata("/save-youtube-shorts-places", TITLE, DESCRIPTION),
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

const steps = [
  {
    title: "Open the iPhone share sheet",
    body: "Tap Share on the Short. If YouTube opens its own sharing panel, tap More to see your iPhone apps.",
  },
  {
    title: "Choose Shelvr",
    body: "Tap Shelvr in the app row. If you don’t see it, scroll across to More. Tap Save, then open Shelvr to finish. You can also tap Copy link in YouTube, open Shelvr, tap +, choose Paste a link, and paste it.",
  },
  {
    title: "Find the places on your map",
    body: "Shelvr reads the Short and finds the places it names. Open Map to see them as pins under their city, and each save links back to the Short.",
  },
];

export default function SaveYouTubeShortsPlacesPage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="mx-auto max-w-6xl px-5 pt-5 sm:px-8 sm:pt-6">
        <Logo />
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
        <div className="grid items-start gap-10 pt-10 sm:gap-12 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <div>
            <h1 className="max-w-[15ch] font-display text-[clamp(43px,6vw,76px)] leading-[0.98] text-balance tracking-tight">
              Save places from YouTube Shorts to a map
            </h1>
            <p className="mt-5 max-w-[45ch] text-lg leading-relaxed text-pretty text-muted sm:text-xl">
              Saving a Short keeps the video, and the place’s name is often only
              in its description. Share the Short to Shelvr on iPhone, and the
              places it names land on a map of their city.
            </p>
            <GuideSteps steps={steps} />
          </div>

          <PragueMapFigure title="Shorts, reels and TikToks on one map">
            Whichever app you found a place in, it lands on the same city map,
            ready for a date or a trip.
          </PragueMapFigure>
        </div>

        <div className="mt-12 grid gap-6 border-t border-line pt-6 text-base leading-relaxed text-muted sm:mt-16 sm:grid-cols-2 sm:gap-10">
          <p>
            Saving from other apps too?{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-places-from-reels"
            >
              Save places from Reels
            </Link>
            ,{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-tiktok-places-to-map"
            >
              TikTok
            </Link>{" "}
            or{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/import-google-maps-list"
            >
              a Google Maps list
            </Link>
            .
          </p>
          <p>
            Then put them to use:{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/date-night-planner"
            >
              plan a date
            </Link>{" "}
            or{" "}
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
