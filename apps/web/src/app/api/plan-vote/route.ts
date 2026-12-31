import { NextResponse } from "next/server";

import { convexJsonHeaders, forwardErrorCategory } from "@/lib/convexForward";
import { convexSiteUrl } from "@/lib/convexSiteUrl";
import { serverLog } from "@/lib/serverLog";
import { BodyTooLargeError, message, readBoundedText } from "@/lib/requestBody";

export async function POST(request: Request) {
  let body: string;
  try {
    body = await readBoundedText(request, 2048);
  } catch (error) {
    return message(
      "Invalid request.",
      error instanceof BodyTooLargeError ? 413 : 400,
    );
  }

  const siteUrl = convexSiteUrl();
  const secret = process.env.WAITLIST_SHARED_SECRET;
  if (!siteUrl || !secret) {
    serverLog("error", "plan_vote_unconfigured", {
      has_site_url: siteUrl !== undefined,
      has_shared_secret: Boolean(secret),
    });
    return message("Votes can't be saved right now.", 503);
  }

  try {
    const response = await fetch(`${siteUrl}/plan/votes`, {
      method: "POST",
      headers: convexJsonHeaders(request, secret),
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return NextResponse.json({ ok: true });
    if (response.status === 400) return message("Invalid request.", 400);
    if (response.status === 404) {
      return message("This shortlist has closed.", 404);
    }
    if (response.status === 409) {
      return message("This shortlist has all the votes it can take.", 409);
    }
    if (response.status === 429) {
      return message("Too many votes. Try again in a bit.", 429);
    }
    throw new Error(`Convex plan vote endpoint returned ${response.status}.`);
  } catch (error) {
    serverLog("error", "plan_vote_failed", {
      error_category: forwardErrorCategory(error),
    });
    return message("Couldn't save your vote. Try again.", 502);
  }
}
