import { convexSiteUrl } from "@/lib/convexSiteUrl";
import { serverLog } from "@/lib/serverLog";

const failureEvents = {
  "/list/invites": "list_invite_failed",
  "/plan/shares": "plan_share_failed",
  "/passport/shares": "passport_share_failed",
  "/share/links": "share_preview_failed",
};

type PublicLinkResult<T> =
  | { outcome: "found"; data: T }
  | { outcome: "missing" | "unavailable" };

export type PublicLinkOutcome = PublicLinkResult<unknown>["outcome"];

export async function loadPublicLink<T>(
  path: keyof typeof failureEvents,
  token: string,
  signal?: AbortSignal,
): Promise<PublicLinkResult<T>> {
  const siteUrl = convexSiteUrl();
  if (!siteUrl) return { outcome: "unavailable" };

  try {
    const response = await fetch(
      `${siteUrl}${path}/${encodeURIComponent(token)}`,
      { cache: "no-store", signal },
    );
    if (response.status === 404) return { outcome: "missing" };
    if (!response.ok) {
      serverLog("error", failureEvents[path], { status: response.status });
      return { outcome: "unavailable" };
    }
    return { outcome: "found", data: await response.json() };
  } catch (error) {
    serverLog("error", failureEvents[path], {
      error_name: error instanceof Error ? error.name : "unknown",
    });
    return { outcome: "unavailable" };
  }
}
