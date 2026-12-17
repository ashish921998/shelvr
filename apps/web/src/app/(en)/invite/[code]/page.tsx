import type { Metadata } from "next";
import { headers } from "next/headers";

import AppStoreButton from "@/components/AppStoreButton";
import PlayStoreButton from "@/components/PlayStoreButton";
import Logo from "@/components/common/Logo";
import AndroidWaitlist from "@/components/home/AndroidWaitlist";
import { APP_LINK_ORIGIN } from "@/lib/appLinkOrigin";
import { PLAY_STORE_LIVE } from "@/lib/bioLink";
import { inviteCodeFrom } from "@/lib/inviteCode";
import { invitesEnabled } from "@/lib/invitesEnabled";

type PageProps = { params: Promise<{ code: string }> };

const TITLE = "You're invited to Shelvr";
const HEADLINE = "Save the places from reels and TikToks";
const PITCH =
  "Shelvr puts them on a map of their city, ready for a date night or a trip.";
const DESCRIPTION = `${HEADLINE}. ${PITCH}`;

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const code = inviteCodeFrom((await params).code);
  const url = code === null ? undefined : `${APP_LINK_ORIGIN}/invite/${code}`;
  return {
    title: `${TITLE} — Shelvr`,
    description: DESCRIPTION,
    alternates: { canonical: url },
    robots: { index: false, follow: false },
    openGraph: {
      title: TITLE,
      description: DESCRIPTION,
      url,
      siteName: "Shelvr",
    },
  };
}

export default async function InvitePage({ params }: PageProps) {
  const code = inviteCodeFrom((await params).code);
  const enabled = await invitesEnabled();
  const android = /android/i.test((await headers()).get("user-agent") ?? "");

  return (
    <main className="min-h-screen bg-paper">
      <div className="container max-w-xl py-10 sm:py-16">
        <Logo />

        <div className="mt-10 rounded-3xl border border-line bg-card p-6 shadow-[0_20px_60px_rgba(43,36,24,0.08)] sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-shelf">
            {TITLE}
          </p>
          <h1 className="mt-2 font-display text-2xl text-ink sm:text-3xl">
            {HEADLINE}
          </h1>
          <p className="mt-3 text-[15px] leading-7 text-ink/90">{PITCH}</p>

          {!enabled ? null : code ? (
            <div className="mt-6 rounded-2xl border border-line bg-paper p-5">
              <p className="text-sm text-muted">Your invite code</p>
              <p className="mt-1 font-mono text-3xl font-semibold tracking-[0.18em] text-ink">
                {code}
              </p>
              <p className="mt-3 text-sm leading-6 text-ink/90">
                Get Shelvr and sign in. Then open Profile, tap{" "}
                <strong>Got an invite code?</strong> and enter it within 7 days.
              </p>
            </div>
          ) : (
            <p className="mt-6 text-sm text-muted">
              This invite link is incomplete. Ask your friend to send it again.
            </p>
          )}

          <div className="mt-6">
            {!android ? (
              <AppStoreButton source="invite" compact />
            ) : PLAY_STORE_LIVE ? (
              <PlayStoreButton source="invite" />
            ) : (
              <AndroidWaitlist source="invite" tone="light" />
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
