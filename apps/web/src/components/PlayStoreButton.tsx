"use client";

import { captureWebAnalyticsEvent } from "@/lib/analytics";
import { useArrivalCampaign } from "@/lib/appStoreLink";
import { playStoreUrl } from "@/lib/bioLink";

export default function PlayStoreButton({
  source,
}: {
  source: "bio" | "invite";
}) {
  const campaign = useArrivalCampaign(`web_${source}`);
  return (
    <a
      href={playStoreUrl(campaign)}
      onClick={() =>
        captureWebAnalyticsEvent("play_store_clicked", { source, campaign })
      }
      className="inline-flex min-h-14 items-center justify-center rounded-xl bg-[#111] px-6 text-lg font-semibold text-white"
    >
      Get it on Google Play
    </a>
  );
}
