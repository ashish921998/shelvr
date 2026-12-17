import { env } from "../_generated/server";

const API = "https://api.revenuecat.com/v1";
const TIMEOUT_MS = 10_000;

export const PROMOTIONAL_SLACK_MS = 60_000;

export function revenueCatEntitlement(): string {
  return env.REVENUECAT_ENTITLEMENT_ID || "Shelvr Pro";
}

export function revenueCatSecretKey(): string | undefined {
  if (env.REVENUECAT_SECRET_API_KEY) return env.REVENUECAT_SECRET_API_KEY;
  const shared = env.REVENUECAT_API_KEY;
  return shared?.startsWith("sk_") ? shared : undefined;
}

function customerUrl(userId: string): string {
  return `${API}/subscribers/${encodeURIComponent(userId)}`;
}

export type CustomerRead =
  | { ok: true; body: unknown }
  | { ok: false; httpStatus: number };

export async function readCustomer(
  userId: string,
  key: string,
): Promise<CustomerRead> {
  const response = await fetch(customerUrl(userId), {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) return { ok: false, httpStatus: response.status };
  return { ok: true, body: await response.json() };
}

export type PromotionalOutcome =
  | "ok"
  | "refused"
  | "rate_limited"
  | "unanswered";

function promotionalOutcome(status: number): PromotionalOutcome {
  if (status >= 200 && status < 300) return "ok";
  if (status === 429) return "rate_limited";
  return status >= 400 && status < 500 ? "refused" : "unanswered";
}

export async function grantPromotional(
  userId: string,
  endTimeMs: number,
  key: string,
): Promise<{ outcome: PromotionalOutcome; httpStatus: number }> {
  const entitlement = encodeURIComponent(revenueCatEntitlement());
  let httpStatus: number;
  try {
    const response = await fetch(
      `${customerUrl(userId)}/entitlements/${entitlement}/promotional`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ end_time_ms: endTimeMs }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    httpStatus = response.status;
  } catch {
    httpStatus = 0;
  }
  return { outcome: promotionalOutcome(httpStatus), httpStatus };
}
