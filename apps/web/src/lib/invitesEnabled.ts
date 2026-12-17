import { convexSiteUrl } from "@/lib/convexSiteUrl";
import { serverLog } from "@/lib/serverLog";

export async function invitesEnabled(): Promise<boolean> {
  const siteUrl = convexSiteUrl();
  if (!siteUrl) return false;
  try {
    const response = await fetch(`${siteUrl}/invites/enabled`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      serverLog("error", "invites_enabled_failed", { status: response.status });
      return false;
    }
    const body = (await response.json()) as { enabled?: unknown };
    return body.enabled === true;
  } catch (error) {
    serverLog("error", "invites_enabled_failed", {
      error_name: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}
