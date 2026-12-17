import { env } from "../_generated/server";
import { logEvent } from "./log";

const REVENUECAT_TIMEOUT_MS = 10_000;

export function revenueCatSecretKey(): string | undefined {
  if (env.REVENUECAT_SECRET_API_KEY) return env.REVENUECAT_SECRET_API_KEY;
  const shared = env.REVENUECAT_API_KEY;
  return shared?.startsWith("sk_") ? shared : undefined;
}

export type RevenueCatOutcome = "ok" | "refused" | "unanswered";

export async function revenueCat(
  path: string,
  key: string,
  init: { method: "GET" } | { method: "POST"; body: unknown },
  failureEvent: string,
  { retryRateLimit = false }: { retryRateLimit?: boolean } = {},
): Promise<RevenueCatOutcome> {
  let status: number;
  try {
    const response = await fetch(`https://api.revenuecat.com/v1/${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      ...(init.method === "POST" ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(REVENUECAT_TIMEOUT_MS),
    });
    status = response.status;
  } catch {
    status = 0;
  }
  if (status >= 200 && status < 300) return "ok";
  logEvent("error", failureEvent, {
    method: init.method,
    http_status: status,
  });
  if (retryRateLimit && status === 429) return "unanswered";
  return status >= 400 && status < 500 ? "refused" : "unanswered";
}
