import { isRateLimitError } from "@convex-dev/rate-limiter";
import { describe, expect, it, vi } from "vitest";
import { rateLimiter } from "./rateLimiter";

const cloudContext = (ok: boolean) => ({
  runQuery: vi.fn() as never,
  runMutation: vi.fn(
    async (_component: unknown, args: { throws?: boolean }) => {
      if (!ok && args.throws) throw new Error("Uncaught ConvexError");
      return ok ? { ok } : { ok, retryAfter: 60_000 };
    },
  ) as never,
});
const attempt = (ok: boolean, throws?: boolean) =>
  rateLimiter
    .limit(cloudContext(ok), "oracleIp", { key: "visitor", throws })
    .catch((error: unknown) => error);

describe("rateLimiter.limit on Convex Cloud", () => {
  it("names a reached limit when the component's error arrives without data", async () => {
    const error = await attempt(false, true);
    expect(isRateLimitError(error)).toBe(true);
    expect(error).toMatchObject({
      data: { kind: "RateLimited", name: "oracleIp", retryAfter: 60_000 },
    });
  });

  it("returns the status when the caller did not ask it to throw", async () => {
    expect(await attempt(false)).toEqual({ ok: false, retryAfter: 60_000 });
    expect(await attempt(true, true)).toEqual({ ok: true });
  });
});
