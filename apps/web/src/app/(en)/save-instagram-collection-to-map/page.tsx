import type { Metadata } from "next";
import Link from "next/link";

import Logo from "@/components/common/Logo";
import GuideSteps from "@/components/guides/GuideSteps";
import PragueMapFigure from "@/components/guides/PragueMapFigure";
import Footer from "@/components/home/Footer";
import { pageMetadata } from "@/lib/siteMetadata";

const TITLE = "How to Put an Instagram Saved Collection on a Map | Shelvr";
const DESCRIPTION =
  "Instagram has no link for a saved collection, but you can share its reels to Shelvr one by one on iPhone and see every place on a city map.";

export const metadata: Metadata = {
  ...pageMetadata("/save-instagram-collection-to-map", TITLE, DESCRIPTION),
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

const steps = [
  {
    title: "Open the collection",
    body: "In Instagram, go to your profile, tap the menu, then Saved, and open the collection. Instagram keeps collections private and has no link for a whole one, so you save its reels one at a time.",
  },
  {
    title: "Share a reel to Shelvr",
    body: "Open a reel and tap Share. If Instagram opens its own sharing menu, tap Share to… to see your iPhone apps, then tap Shelvr. Shelvr saves the reel and starts finding its places. If it says to open Shelvr to finish, open it once, then switch back to Instagram.",
  },
  {
    title: "Go on to the next reel",
    body: "When Shelvr is done, its panel closes on its own or shows Done, so tap Done if it’s still open. You’re still in Instagram, so go back to the collection and share the next reel the same way.",
  },
  {
    title: "Find the places on your map",
    body: "Open Shelvr and tap Map. Each reel’s places appear as pins under their city, and each save links back to its reel.",
  },
];

export default function SaveInstagramCollectionToMapPage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="mx-auto max-w-6xl px-5 pt-5 sm:px-8 sm:pt-6">
        <Logo />
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
        <div className="grid items-start gap-10 pt-10 sm:gap-12 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <div>
            <h1 className="max-w-[15ch] font-display text-[clamp(43px,6vw,76px)] leading-[0.98] text-balance tracking-tight">
              Put an Instagram saved collection on a map
            </h1>
            <p className="mt-5 max-w-[45ch] text-lg leading-relaxed text-pretty text-muted sm:text-xl">
              A saved collection keeps the reels, but not a map of where they
              are. Share each reel from the collection to Shelvr, usually
              without leaving Instagram, and its places land on a map of their
              city.
            </p>
            <GuideSteps steps={steps} />
          </div>

          <PragueMapFigure title="Every reel you saved, on one map">
            Places from your collections, TikToks and Google Maps lists land on
            the same city map, ready for a date or a trip.
          </PragueMapFigure>
        </div>

        <div className="mt-12 grid gap-6 border-t border-line pt-6 text-base leading-relaxed text-muted sm:mt-16 sm:grid-cols-2 sm:gap-10">
          <p>
            Saving from other apps too?{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-places-from-reels"
            >
              Save a single Reel
            </Link>
            ,{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-tiktok-places-to-map"
            >
              TikTok
            </Link>
            ,{" "}
            <Link
              className="font-bold text-ink underline underline-offset-4"
              href="/save-youtube-shorts-places"
            >
              YouTube Shorts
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
