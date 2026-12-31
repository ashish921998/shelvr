import { NextResponse } from "next/server";

import { convexJsonHeaders, forwardErrorCategory } from "@/lib/convexForward";
import { convexSiteUrl } from "@/lib/convexSiteUrl";
import { serverLog } from "@/lib/serverLog";
import {
  BodyTooLargeError,
  readBoundedText,
  authorizeRequestBody,
  message,
} from "@/lib/requestBody";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type WaitlistSource = "hero" | "footer" | "plan" | "invite" | "bio" | "unknown";

type JoinWaitlistResult = {
  saved: boolean;
  emailProviderSynced: boolean;
  confirmationSent?: boolean;
};

function normalizeSource(value: unknown): WaitlistSource {
  return value === "hero" ||
    value === "footer" ||
    value === "plan" ||
    value === "invite" ||
    value === "bio"
    ? value
    : "unknown";
}

export async function POST(request: Request) {
  const refused = await authorizeRequestBody(request, "waitlist");
  if (refused) return refused;
  let body: { email?: unknown; company?: unknown; source?: unknown };

  try {
    body = JSON.parse(await readBoundedText(request, 4096));
  } catch (error) {
    return message(
      "Invalid request.",
      error instanceof BodyTooLargeError ? 413 : 400,
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return message("Invalid request.", 400);
  }

  if (body.company) return NextResponse.json({ ok: true });

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!emailPattern.test(email) || email.length > 254) {
    return message("Enter a valid email address.", 400);
  }

  const siteUrl = convexSiteUrl();
  const secret = process.env.WAITLIST_SHARED_SECRET;
  if (!siteUrl || !secret) {
    serverLog("error", "android_waitlist_unconfigured", {
      has_site_url: siteUrl !== undefined,
      has_shared_secret: Boolean(secret),
    });
    return message(
      "The waitlist is being connected. Please try again shortly.",
      503,
    );
  }

  try {
    const response = await fetch(`${siteUrl}/waitlist/join`, {
      method: "POST",
      headers: convexJsonHeaders(request, secret),
      body: JSON.stringify({
        email,
        product: "shelvr-android",
        source: normalizeSource(body.source),
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (response.status === 429) {
      return message("Too many attempts. Please try again later.", 429);
    }
    if (response.status === 400) {
      return message("Enter a valid email address.", 400);
    }
    if (!response.ok) {
      throw new Error(`Convex waitlist endpoint returned ${response.status}.`);
    }

    const result = (await response.json()) as Partial<JoinWaitlistResult>;
    if (result.saved !== true) {
      throw new Error("Convex did not confirm the signup.");
    }

    if (result.confirmationSent === false)
      return message(
        "Confirmation email is temporarily unavailable. Please try again later.",
        503,
      );
    return NextResponse.json({
      ok: true,
      emailProviderSynced: result.emailProviderSynced === true,
      ...(result.confirmationSent === true ? { confirmationSent: true } : {}),
    });
  } catch (error) {
    serverLog("error", "android_waitlist_failed", {
      error_category: forwardErrorCategory(error),
    });
    return message("Could not join right now. Please try again.", 502);
  }
}
