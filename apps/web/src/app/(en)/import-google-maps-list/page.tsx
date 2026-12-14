import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import AppStoreButton from "@/components/AppStoreButton";
import Logo from "@/components/common/Logo";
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
                Your lists and your reels, one map
              </span>
              <span className="leading-relaxed text-muted">
                Places from a Google Maps list sit on the same city map as the
                ones you found in videos, ready for a date or a trip.
              </span>
            </figcaption>
          </figure>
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
