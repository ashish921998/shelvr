import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import AppStoreButton from "@/components/AppStoreButton";
import Logo from "@/components/common/Logo";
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
    body: "Shelvr reads the Short’s title and description and finds the places they name. Open Map to see them as pins under their city, and each save links back to the Short.",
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
            <ol className="mt-8 grid list-decimal gap-5 border-t border-line pt-6 pl-5 marker:font-bold">
              {steps.map((step) => (
                <li key={step.title} className="pl-1">
                  <h2 className="text-lg font-bold">{step.title}</h2>
                  <p className="mt-1 max-w-[52ch] leading-relaxed text-pretty text-muted">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
            <div className="mt-6">
              <AppStoreButton source="hero" />
            </div>
          </div>

          <figure className="w-full max-w-xl overflow-hidden rounded-3xl border border-line bg-cream shadow-card">
            <Image
              src="/images/landing/app-prague-map.jpg"
              alt="Shelvr’s map of Prague with pins for Kampa Park, Hemingway Bar, and Café Louvre"
              width={1056}
              height={863}
              sizes="(min-width: 1024px) 460px, (min-width: 640px) 576px, 94vw"
              className="block h-auto w-full"
            />
            <figcaption className="grid gap-2 border-t border-line p-5 sm:p-6">
              <span className="font-display text-3xl leading-tight">
                Shorts, reels and TikToks on one map
              </span>
              <span className="leading-relaxed text-muted">
                Whichever app you found a place in, it lands on the same city
                map, ready for a date or a trip.
              </span>
            </figcaption>
          </figure>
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
