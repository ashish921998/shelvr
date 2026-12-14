import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import AppStoreButton from "@/components/AppStoreButton";
import Logo from "@/components/common/Logo";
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
                Every reel you saved, on one map
              </span>
              <span className="leading-relaxed text-muted">
                Places from your collections, TikToks and Google Maps lists land
                on the same city map, ready for a date or a trip.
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
