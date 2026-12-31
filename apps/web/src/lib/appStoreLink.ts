"use client";

import { captureWebAnalyticsEvent } from "@/lib/analytics";
import { appStoreUrl, arrivalCampaign } from "@/lib/appStore";
import { bioAppStoreUrl } from "@/lib/bioLink";
import { useBrowserValue } from "@/lib/browserValue";
import { shareRef } from "@/lib/shareRef";

type AppStoreLinkSource =
  | "header"
  | "hero"
  | "footer"
  | "share"
  | "invite"
  | "oracle"
  | "plan"
  | "bio"
  | "alternative"
  | "landing"
  | "place_tool"
  | "place_banner";

export function useArrivalCampaign(fallback: string) {
  return useBrowserValue(
    () => arrivalCampaign(window.location.search) ?? fallback,
    fallback,
  );
}

export function useAppStoreLink(
  source: AppStoreLinkSource,
  shareToken?: string,
) {
  const campaign = useArrivalCampaign(
    source === "share" ? "share" : `web_${source}`,
  );

  const onClick = () => {
    if (!shareToken) {
      captureWebAnalyticsEvent("app_store_clicked", { source, campaign });
      return;
    }
    void shareRef(shareToken).then((ref) =>
      captureWebAnalyticsEvent("app_store_clicked", {
        source,
        campaign,
        ...(ref ? { share_ref: ref } : {}),
      }),
    );
  };

  return {
    href: source === "bio" ? bioAppStoreUrl(campaign) : appStoreUrl(campaign),
    onClick,
  };
}
