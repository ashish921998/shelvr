import { APP_LINK_ORIGIN } from "@/lib/appLinkOrigin";
import { MapPinIcon } from "@heroicons/react/24/solid";
import type { Metadata } from "next";
import { headers } from "next/headers";

import AppStoreButton from "@/components/AppStoreButton";
import PlanVote from "@/components/PlanVote";
import Logo from "@/components/common/Logo";
import AndroidWaitlist from "@/components/home/AndroidWaitlist";
import { loadPlanShare, planTitle } from "@/lib/planShare";
import { SUPPORT_EMAIL } from "@/lib/support";

type PageProps = { params: Promise<{ token: string }> };

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { token } = await params;
  const { share } = await loadPlanShare(token);
  const title = planTitle(share);
  const description = share
    ? `Tap ✓ on the ones you'd go to: ${share.places
        .map((place) => place.name)
        .join(", ")}.`
    : "A shortlist of places, made with Shelvr.";

  return {
    title: `${title} — Shelvr`,
    description,
    // Without its own canonical and og:url the page inherits "/", and Facebook and Messenger preview the homepage.
    alternates: { canonical: `${APP_LINK_ORIGIN}/p/${token}` },
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      url: `${APP_LINK_ORIGIN}/p/${token}`,
      siteName: "Shelvr",
      type: "website",
    },
    twitter: { card: "summary", title, description },
  };
}

export default async function PlanVotePage({ params }: PageProps) {
  const { token } = await params;
  const { outcome, share } = await loadPlanShare(token);
  const android = /android/i.test((await headers()).get("user-agent") ?? "");

  return (
    <main className="min-h-dvh bg-dark text-dark-text">
      <div className="mx-auto max-w-lg px-4 pt-4 pb-10 sm:px-6 sm:pt-8">
        <header className="flex items-center justify-between gap-4 [&_span]:text-dark-text">
          <Logo />
          {share?.city && (
            <p className="flex min-w-0 items-center gap-1 text-right text-sm font-semibold text-ember-light">
              <MapPinIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="[overflow-wrap:anywhere]">{share.city}</span>
            </p>
          )}
        </header>
        {share ? (
          <>
            <div className="mt-3 mb-4 text-center">
              {share.senderName && (
                <p className="mb-1 text-sm font-bold text-ember-light [overflow-wrap:anywhere]">
                  {share.senderName}’s shortlist
                </p>
              )}
              <h1 className="text-[clamp(1.55rem,6.9vw,2rem)] leading-tight font-bold tracking-tight text-balance">
                {share.places.length === 1
                  ? "Would you go?"
                  : "Which ones are you in for?"}
              </h1>
              <p className="mt-1 text-sm text-line-strong">
                Tap ✓ for yes or ✕ to pass. Votes save as you go.
              </p>
            </div>
            <PlanVote
              key={token}
              token={token}
              places={share.places}
              senderName={share.senderName}
            />
          </>
        ) : (
          <div className="mt-10">
            <h1 className="text-[32px] leading-tight font-bold">
              {outcome === "missing"
                ? "This shortlist has closed"
                : "This shortlist didn't load"}
            </h1>
            <p className="mt-2 text-[15px] text-line-strong">
              {outcome === "missing"
                ? "Vote links stay open for a week. Ask for a fresh one."
                : "Try again in a moment."}
            </p>
          </div>
        )}

        {android ? (
          <div className="mt-8 flex flex-col items-center gap-1 rounded-2xl border border-line bg-card p-4 text-center">
            <p className="text-[15px] font-semibold text-ink">
              Save places like these
            </p>
            <AndroidWaitlist source="plan" tone="light" />
          </div>
        ) : (
          <div className="mt-8 flex flex-wrap items-center gap-3 rounded-2xl border border-dark-line bg-dark-2 p-4 [&>a]:bg-dark-3">
            <div className="min-w-28 flex-1">
              <p className="text-[15px] font-semibold text-dark-text">
                Save places like these
              </p>
              <p className="text-sm text-line-strong">Shelvr for iPhone</p>
            </div>
            <AppStoreButton source="plan" compact />
          </div>
        )}

        <p className="mt-6 text-xs text-line-strong">
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
              `Report Shelvr shortlist page /p/${token}`,
            )}`}
            className="underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream"
          >
            Report this page
          </a>{" "}
          or email <span className="select-all">{SUPPORT_EMAIL}</span>
        </p>
      </div>
    </main>
  );
}
