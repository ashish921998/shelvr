import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import AppStoreButton from "@/components/AppStoreButton";
import Logo from "@/components/common/Logo";
import FaqList, { SECTION_HEADING } from "@/components/guides/FaqList";
import Footer from "@/components/home/Footer";
import { pageMetadata } from "@/lib/siteMetadata";

const TITLE = "How to Save Places from Instagram to a Map | Shelvr";
const DESCRIPTION =
  "Save places from Instagram Reels to a map on your iPhone. Share a Reel to the Shelvr app and its restaurants, cafés and sights are pinned by city.";

export const metadata: Metadata = {
  ...pageMetadata("/save-places-from-reels", TITLE, DESCRIPTION),
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

const steps = [
  {
    title: "Open the iPhone share sheet",
    body: "Tap Share on the Reel. If Instagram opens its own sharing menu first, tap Share to… to see your iPhone apps.",
  },
  {
    title: "Choose Shelvr",
    body: "Tap Shelvr in the app row. If you don’t see it, scroll across to More. You can also copy the video link, open Shelvr, tap +, and paste it.",
  },
  {
    title: "Find the places on your map",
    body: "Open Map when the save is ready. Places Shelvr can put on the map appear as pins, and each save links back to the original video.",
  },
];

const LINK = "font-bold text-ink underline underline-offset-4";
const BODY = "mt-4 text-[17px] leading-relaxed text-pretty text-muted";

const FAQS = [
  {
    q: "Is there an app to save places from Instagram?",
    a: "Yes. Shelvr does this on iPhone. Share a Reel to it, and the places it finds are pinned under their city.",
  },
  {
    q: "How do I save an Instagram location to Google Maps?",
    a: (
      <>
        Paste the Reel’s link into the free{" "}
        <Link className={LINK} href="/reel-place-finder">
          Reel Place Finder
        </Link>
        . It gives you a Google Maps link for each place it finds in the
        caption, and you can save the place from there. Places saved in the
        Shelvr app open in Apple Maps.
      </>
    ),
  },
  {
    q: "Can I save several places from one Reel?",
    a: "Yes. If a Reel names several places, Shelvr can pin each one it finds.",
  },
  {
    q: "Does it work with TikTok and YouTube Shorts?",
    a: (
      <>
        Yes. See the guides for{" "}
        <Link className={LINK} href="/save-tiktok-places-to-map">
          TikTok
        </Link>{" "}
        and{" "}
        <Link className={LINK} href="/save-youtube-shorts-places">
          YouTube Shorts
        </Link>
        .
      </>
    ),
  },
  {
    q: "Can Shelvr read private Instagram posts?",
    a: "Don’t count on it. Shelvr works from what a post shows publicly.",
  },
  {
    q: "Is Shelvr on Android?",
    a: (
      <>
        Not yet. You can join the Android waitlist on{" "}
        <Link className={LINK} href="/#android-waitlist-email">
          our homepage
        </Link>
        .
      </>
    ),
  },
];

export default function SavePlacesFromReelsPage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="mx-auto max-w-6xl px-5 pt-5 sm:px-8 sm:pt-6">
        <Logo />
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-8 sm:pb-24">
        <div className="grid items-start gap-10 pt-10 sm:gap-12 sm:pt-16 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <div>
            <h1 className="max-w-[15ch] font-display text-[clamp(43px,6vw,76px)] leading-[0.98] text-balance tracking-tight">
              Save places from Instagram to a map
            </h1>
            <p className="mt-5 max-w-[45ch] text-lg leading-relaxed text-pretty text-muted sm:text-xl">
              Shelvr is an iPhone app that saves places from Instagram Reels and
              TikToks. Share a video, and Shelvr looks for the restaurants,
              cafés and sights it names, then pins them on a map of their city.
            </p>
            <div className="mt-6">
              <AppStoreButton source="hero" />
            </div>
            <h2 className="mt-10 border-t border-line pt-6 font-display text-3xl leading-tight">
              How to save a place from a Reel
            </h2>
            <ol className="mt-5 grid list-decimal gap-5 pl-5 marker:font-bold">
              {steps.map((step) => (
                <li key={step.title} className="pl-1">
                  <h3 className="text-lg font-bold">{step.title}</h3>
                  <p className="mt-1 max-w-[52ch] leading-relaxed text-pretty text-muted">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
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
                Three saves in Prague
              </span>
              <span className="leading-relaxed text-muted">
                Kampa Park, Hemingway Bar, and Café Louvre appear on one city
                map. Each save links back to its original video.
              </span>
            </figcaption>
          </figure>
        </div>

        <div className="max-w-2xl">
          <section className="mt-16">
            <h2 className={SECTION_HEADING}>Example: three saves in Prague</h2>
            <p className={BODY}>
              Say you’re planning a weekend in Prague and three videos catch
              your eye: one for Kampa Park, one for Hemingway Bar and one for
              Café Louvre. Share each one to Shelvr as you find it.
            </p>
            <p className={BODY}>
              All three places land on the same Prague map, so you can see
              what’s close together. When you forget why you saved one, open the
              save and go back to its video.
            </p>
          </section>

          <section className="mt-16">
            <h2 className={SECTION_HEADING}>
              Why not just save the Reel in Instagram?
            </h2>
            <p className={BODY}>
              Instagram’s Saved folder keeps the video, not a map of the places
              in it. To find that wine bar again, you have to remember which
              Reel it was in and watch it back.
            </p>
            <p className={BODY}>
              Shelvr files places by city, so you can start with where you’re
              going. Already have a full Saved folder? See{" "}
              <Link className={LINK} href="/save-instagram-collection-to-map">
                how to put an Instagram collection on a map
              </Link>
              .
            </p>
          </section>

          <section className="mt-16">
            <h2 className={SECTION_HEADING}>If a place is missing or wrong</h2>
            <p className={BODY}>
              Some Reels never name the place, and some names match more than
              one spot. If Shelvr can’t find a place, it still keeps your save.
              Open the save to edit its places: you can replace a wrong match,
              remove one, or search for a place it missed. Replacing and
              searching need Shelvr Pro.
            </p>
          </section>

          <section className="mt-16">
            <h2 className={SECTION_HEADING}>Turn your saves into a plan</h2>
            <p className={BODY}>
              Once a city has a few pins, use them to{" "}
              <Link className={LINK} href="/date-night-planner">
                plan a date
              </Link>{" "}
              or{" "}
              <Link className={LINK} href="/trip-planner">
                plan a trip
              </Link>
              .
            </p>
          </section>

          <FaqList faqs={FAQS} />

          <div className="mt-10">
            <AppStoreButton source="footer" />
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
