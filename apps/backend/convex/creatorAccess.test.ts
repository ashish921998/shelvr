// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import {
  newConvexTest,
  revenuecatSnapshot,
  stubRevenueCatFetch,
} from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("REVENUECAT_API_KEY", "appl_test");
  vi.stubEnv("REVENUECAT_SECRET_API_KEY", "sk_test");
  vi.stubEnv("REVENUECAT_ENTITLEMENT_ID", "Shelvr Pro");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function fixture(fields: { email: string; deleting?: boolean }) {
  const t = newConvexTest();
  const userId = await t.run(
    async (ctx) =>
      await ctx.db.insert("users", {
        ...fields,
        emailKey: fields.email.toLowerCase(),
      }),
  );
  const row = () =>
    t.run(async (ctx) => await ctx.db.query("subscriptions").unique());
  const grant = (email: string, days = 30) =>
    t.action(internal.creatorAccess.grantCreatorPro, { email, days });
  const drain = () => t.finishAllScheduledFunctions(vi.runOnlyPendingTimers);
  return { t, userId, row, grant, drain };
}

function promoGrant(expiresAt = Date.now() + 30 * 86_400_000) {
  return revenuecatSnapshot({
    productId: "rc_promo_Shelvr_Pro_custom",
    expiresAt,
  });
}

describe("grantCreatorPro", () => {
  it("grants Pro through RevenueCat to the account with that email", async () => {
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    const result = await f.grant(" Creator@Example.com ");

    expect(result.userId).toBe(f.userId);
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(post?.[0]).toBe(
      `https://api.revenuecat.com/v1/subscribers/${f.userId}/entitlements/Shelvr%20Pro/promotional`,
    );
    const init = post?.[1] as RequestInit;
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer sk_test",
    );
    expect(JSON.parse(init.body as string)).toEqual({
      end_time_ms: Date.now() + 30 * 86_400_000,
    });
    expect(await f.row()).toMatchObject({ userId: f.userId, status: "pro" });
  });

  it("returns the longer expiry RevenueCat kept, not the one asked for", async () => {
    const f = await fixture({ email: "creator@example.com" });
    const kept = Date.now() + 120 * 86_400_000;
    stubRevenueCatFetch(promoGrant(kept));

    const result = await f.grant("creator@example.com", 30);

    expect(result.expiresAt).toBe(kept);
  });

  it("does not confirm when RevenueCat kept a shorter expiry than asked", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(
      promoGrant(Date.now() + 7 * 86_400_000),
    );

    await expect(f.grant("creator@example.com", 30)).rejects.toThrow(
      "could not confirm Pro",
    );
    await f.drain();

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/capture/")),
    ).toHaveLength(0);
  });

  it("keeps an unanswered extension unconfirmed while the old shorter promotion shows", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).includes("/capture/"))
          return Response.json({ status: 1 });
        if (init?.method === "POST")
          return new Response("busy", { status: 503 });
        return Response.json(promoGrant(Date.now() + 86_400_000));
      });
    vi.stubGlobal("fetch", fetchMock);

    await expect(f.grant("creator@example.com", 90)).rejects.toThrow(
      "did not answer the grant",
    );
    await f.drain();

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/capture/")),
    ).toHaveLength(0);
  });

  it("keeps the grant unconfirmed while Shelvr keeps a shorter, newer subscription", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const trialEnd = Date.now() + 86_400_000;
    await f.t.run(async (ctx) => {
      await ctx.db.insert("subscriptions", {
        userId: f.userId,
        status: "trialing",
        expiresAt: trialEnd,
        eventTimestampMs: Date.now() + 86_400_000,
        updatedAt: Date.now(),
      });
    });
    const fetchMock = stubRevenueCatFetch(
      promoGrant(Date.now() + 90 * 86_400_000),
    );

    await expect(f.grant("creator@example.com", 90)).rejects.toThrow(
      "could not confirm Pro",
    );
    await f.drain();

    expect(await f.row()).toMatchObject({ expiresAt: trialEnd });
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/capture/")),
    ).toHaveLength(0);
  });

  it("returns RevenueCat's expiry even when the stored row runs longer", async () => {
    const f = await fixture({ email: "creator@example.com" });
    const stored = Date.now() + 90 * 86_400_000;
    await f.t.run(async (ctx) => {
      await ctx.db.insert("subscriptions", {
        userId: f.userId,
        status: "pro",
        expiresAt: stored,
        updatedAt: Date.now(),
      });
    });
    const kept = Date.now() + 30 * 86_400_000;
    stubRevenueCatFetch(promoGrant(kept));

    const result = await f.grant("creator@example.com", 30);

    expect(result.expiresAt).toBe(kept);
    expect(await f.row()).toMatchObject({ expiresAt: stored });
  });

  it("reports no expiry when RevenueCat says the access is lifetime", async () => {
    const f = await fixture({ email: "creator@example.com" });
    const body = promoGrant();
    body.subscriber.entitlements = {
      "Shelvr Pro": {
        product_identifier: "lifetime",
        expires_date: null,
      },
    } as unknown as typeof body.subscriber.entitlements;
    stubRevenueCatFetch(body);

    const result = await f.grant("creator@example.com");

    expect(result.expiresAt).toBeNull();
    expect(await f.row()).toMatchObject({ status: "lifetime" });
  });

  it("does not report success or tag a creator RevenueCat shows without Pro", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(revenuecatSnapshot());

    await expect(f.grant("creator@example.com")).rejects.toThrow(
      "could not confirm Pro",
    );
    await f.drain();

    expect(await f.row()).toBeNull();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/capture/")),
    ).toHaveLength(0);
    expect(
      fetchMock.mock.calls.filter(
        ([, init]) => (init as RequestInit | undefined)?.method === "POST",
      ),
    ).toHaveLength(1);
  });

  it("confirms and tags later when the read-back fails, without granting twice", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    let reads = 0;
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).includes("/capture/"))
          return Response.json({ status: 1 });
        if (init?.method !== "POST") reads += 1;
        return reads === 2 && init?.method !== "POST"
          ? new Response("busy", { status: 503 })
          : Response.json(promoGrant());
      });
    vi.stubGlobal("fetch", fetchMock);

    await expect(f.grant("creator@example.com")).rejects.toThrow(
      "check again in the background",
    );
    expect(await f.row()).toBeNull();
    await f.drain();

    expect(await f.row()).toMatchObject({ userId: f.userId, status: "pro" });
    const calls = fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      method: (init as RequestInit | undefined)?.method,
    }));
    expect(
      calls.filter(
        (call) => call.method === "POST" && !call.url.includes("/capture/"),
      ),
    ).toHaveLength(1);
    expect(calls.filter((call) => call.url.includes("/capture/"))).toHaveLength(
      1,
    );
  });

  it("leaves the grant unconfirmed while Shelvr still denies Pro", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    await f.t.run(async (ctx) => {
      await ctx.db.insert("subscriptions", {
        userId: f.userId,
        status: "lapsed",
        expiresAt: 0,
        eventTimestampMs: Date.now() + 86_400_000,
        updatedAt: Date.now(),
      });
    });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await expect(f.grant("creator@example.com")).rejects.toThrow(
      "could not confirm Pro",
    );
    await f.drain();

    expect(await f.row()).toMatchObject({ status: "lapsed" });
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/capture/")),
    ).toHaveLength(0);
  });

  it("confirms an unanswered grant once RevenueCat shows the promotion, without posting again", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).includes("/capture/"))
          return Response.json({ status: 1 });
        if (init?.method === "POST")
          throw new DOMException("timed out", "TimeoutError");
        return Response.json(promoGrant());
      });
    vi.stubGlobal("fetch", fetchMock);

    const result = await f.grant("creator@example.com");
    await f.drain();

    expect(result.userId).toBe(f.userId);
    expect(await f.row()).toMatchObject({ status: "pro" });
    const calls = fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      method: (init as RequestInit | undefined)?.method,
    }));
    expect(
      calls.filter(
        (call) => call.method === "POST" && !call.url.includes("/capture/"),
      ),
    ).toHaveLength(1);
    expect(calls.filter((call) => call.url.includes("/capture/"))).toHaveLength(
      1,
    );
  });

  it("does not tag after an unanswered grant when only a store purchase shows", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (String(url).includes("/capture/"))
          return Response.json({ status: 1 });
        if (init?.method === "POST")
          return new Response("busy", { status: 503 });
        return Response.json(
          revenuecatSnapshot({
            productId: "yearly",
            expiresAt: Date.now() + 300 * 86_400_000,
          }),
        );
      });
    vi.stubGlobal("fetch", fetchMock);

    await expect(f.grant("creator@example.com")).rejects.toThrow(
      "did not answer the grant",
    );
    await f.drain();

    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/capture/")),
    ).toHaveLength(0);
  });

  it("reads the customer back with the secret key when it is the only key", async () => {
    vi.stubEnv("REVENUECAT_API_KEY", "");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await f.grant("creator@example.com");

    for (const [, init] of fetchMock.mock.calls) {
      expect(
        new Headers((init as RequestInit).headers).get("Authorization"),
      ).toBe("Bearer sk_test");
    }
    expect(await f.row()).toMatchObject({ status: "pro" });
  });

  it("refuses when too many accounts share the email to check them all", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      for (let i = 0; i < 9; i++) {
        await ctx.db.insert("users", {
          email: "shared@example.com",
          emailKey: "shared@example.com",
          deleting: true,
        });
      }
      await ctx.db.insert("users", {
        email: "shared@example.com",
        emailKey: "shared@example.com",
      });
    });

    expect(
      await t.query(internal.creatorAccess.liveUserByEmail, {
        email: "shared@example.com",
      }),
    ).toEqual({ status: "ambiguous" });
  });

  it("refuses when two live accounts differ only by email case", async () => {
    const t = newConvexTest();
    await t.run(async (ctx) => {
      await ctx.db.insert("users", { email: "Creator@example.com" });
      await ctx.db.insert("users", { email: "creator@example.com" });
    });
    await t.mutation(internal.emailKeys.backfillPage, { cursor: null });

    for (const email of ["creator@example.com", "Creator@example.com"]) {
      expect(
        await t.query(internal.creatorAccess.liveUserByEmail, { email }),
      ).toEqual({ status: "ambiguous" });
    }
  });

  it("uses the shared key when it is already a secret key", async () => {
    vi.stubEnv("REVENUECAT_SECRET_API_KEY", "");
    vi.stubEnv("REVENUECAT_API_KEY", "sk_shared");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await f.grant("creator@example.com");

    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(
      new Headers((post?.[1] as RequestInit).headers).get("Authorization"),
    ).toBe("Bearer sk_shared");
  });

  it("refuses an email no live account uses, before calling RevenueCat", async () => {
    const f = await fixture({ email: "gone@example.com", deleting: true });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await expect(f.grant("gone@example.com")).rejects.toThrow(
      /No account uses this email/,
    );
    await expect(f.grant("nobody@example.com")).rejects.toThrow(
      /No account uses this email/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["deleting", "deleted"])(
    "stops before the grant if the account is %s during the customer read",
    async (state) => {
      const email = "creator@example.com";
      const f = await fixture({ email });
      const fetchMock = stubRevenueCatFetch(promoGrant());
      fetchMock.mockImplementationOnce(async () => {
        await f.t.run(async (ctx) => {
          if (state === "deleted") await ctx.db.delete(f.userId);
          else await ctx.db.patch(f.userId, { deleting: true });
        });
        return Response.json(revenuecatSnapshot());
      });

      await expect(f.grant(email)).rejects.toThrow("Nothing was granted");
      await f.drain();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await f.row()).toBeNull();
    },
  );

  it("refuses to grant with only a public RevenueCat key", async () => {
    vi.stubEnv("REVENUECAT_SECRET_API_KEY", "");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await expect(f.grant("creator@example.com")).rejects.toThrow(
      /REVENUECAT_SECRET_API_KEY/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a length that is not a whole number of days", async () => {
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await expect(f.grant("creator@example.com", 0)).rejects.toThrow(/days/);
    await expect(f.grant("creator@example.com", 1.5)).rejects.toThrow(/days/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops when RevenueCat refuses the grant", async () => {
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = vi
      .fn()
      .mockImplementation(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? new Response("forbidden", { status: 403 })
          : Response.json(promoGrant()),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(f.grant("creator@example.com")).rejects.toThrow(
      "refused the grant",
    );
    expect(await f.row()).toBeNull();
  });

  it("tags the creator in PostHog, retrying a failed send", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    let posthogCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (!url.includes("/capture/"))
        return Response.json(promoGrant(Date.now() + 90 * 86_400_000));
      posthogCalls += 1;
      return posthogCalls === 1
        ? new Response("busy", { status: 503 })
        : Response.json({ status: 1 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await f.grant("creator@example.com", 90);
    await f.drain();

    const captures = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("/capture/"),
    );
    expect(captures).toHaveLength(2);
    const bodies = captures.map(([, init]) =>
      JSON.parse((init as RequestInit).body as string),
    );
    expect(bodies[0].uuid).toBe(bodies[1].uuid);
    expect(bodies[1]).toMatchObject({
      event: "creator_pro_granted",
      properties: {
        distinct_id: f.userId,
        days: 90,
        $set: { creator: true },
      },
    });
  });

  it("does not tag a creator whose account is deleting by the time the tag runs", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    const f = await fixture({ email: "creator@example.com" });
    const fetchMock = stubRevenueCatFetch(promoGrant());

    await f.grant("creator@example.com");
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.userId, { deleting: true });
    });
    await f.drain();

    const captures = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("/capture/"),
    );
    expect(captures).toHaveLength(0);
  });
});
