import type { Metadata } from "next";
import Link from "next/link";

import Logo from "@/components/common/Logo";
import GuideSteps from "@/components/guides/GuideSteps";
import PragueMapFigure from "@/components/guides/PragueMapFigure";
import Footer from "@/components/home/Footer";
import { pageMetadata } from "@/lib/siteMetadata";

const TITLE = "How to Save Places from TikTok to a Map | Shelvr";
const DESCRIPTION =
  "Learn how to save the restaurants, cafés and sights in a TikTok to a city map on iPhone, with a link back to the original video.";

export const metadata: Metadata = {
  ...pageMetadata("/save-tiktok-places-to-map", TITLE, DESCRIPTION),
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

const steps = [
  {
    title: "Open the iPhone share sheet",
    body: "Tap Share on the TikTok. If TikTok opens its own sharing panel, tap More to see your iPhone apps.",
  },
  {
    title: "Choose Shelvr",
    body: "Tap Shelvr in the app row. If you don’t see it, scroll across to More. You can also tap Copy link in TikTok, open Shelvr, tap +, and paste the link.",
  },
  {
    title: "Find the places on your map",
    body: "Open Map when the save is ready. The places Shelvr finds appear as pins under their city, and each save links back to the TikTok.",
  },
];

export default function SaveTikTokPlacesPage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="mx-auto max-w-6xl px-5 pt-5 sm:px-8 sm:pt-6">
        <Logo />
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
        <div className="grid items-start gap-10 pt-10 sm:gap-12 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <div>
            <h1 className="max-w-[15ch] font-display text-[clamp(43px,6vw,76px)] leading-[0.98] text-balance tracking-tight">
              Save places from TikTok to a map
            </h1>
            <p className="mt-5 max-w-[45ch] text-lg leading-relaxed text-pretty text-muted sm:text-xl">
              TikTok Favorites keep the video, and the place’s name is often
              only in the caption. Share the TikTok to Shelvr on iPhone, and the
              places it names land on a map of their city.
            </p>
            <GuideSteps steps={steps} />
          </div>

          <PragueMapFigure title="One map for every app">
            TikToks and Reels land on the same city map, so everything you saved
            for Prague is in one place, whichever app you found it in.
          </PragueMapFigure>
        </div>

        <div className="mt-12 grid gap-6 border-t border-line pt-6 text-base leading-relaxed text-muted sm:mt-16 sm:grid-cols-2 sm:gap-10">
          <p>
            Want to see the places in a TikTok first?{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/reel-place-finder"
            >
              Paste its link into the free Reel Place Finder.
            </Link>
          </p>
          <p>
            Saving from Instagram too?{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-places-from-reels"
            >
              Save places from Reels
            </Link>
            , then{" "}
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
