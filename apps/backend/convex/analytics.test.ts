// @vitest-environment edge-runtime
import { afterEach, describe, expect, it, vi } from "vitest";
import { newConvexTest } from "./test.setup";
import { internal } from "./_generated/api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("save telemetry delivery", () => {
  it("retries delivery with the same event UUID and original save time", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    vi.stubEnv("POSTHOG_HOST", "https://analytics.example");
    vi.stubEnv("OBSERVABILITY_ENV", "development");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      }),
    );
    const args = {
      itemId,
      userId,
      itemType: "note" as const,
      savedAt: 1000,
      sessionId: "0193f1c2-5d6e-7a8b-9c0d-1e2f3a4b5c6d",
      saveSource: "share_extension" as const,
      operationId: "share:7c9e6679-7425-40de-944b-e07fc1f90ae7:0",
    };
    await t.action(internal.analytics.captureSave, args);
    const jobs = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(jobs).toHaveLength(1);
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(firstBody.uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(firstBody.timestamp).toBe("1970-01-01T00:00:01.000Z");
    expect(jobs[0].args).toEqual([
      { ...args, attempt: 1, eventId: firstBody.uuid },
    ]);
    await t.action(internal.analytics.captureSave, {
      ...args,
      attempt: 1,
      eventId: firstBody.uuid,
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(firstBody);
    expect(firstBody.properties.save_session_id).toBe(
      "0193f1c2-5d6e-7a8b-9c0d-1e2f3a4b5c6d",
    );
    expect(firstBody.properties.save_source).toBe("share_extension");
    expect(firstBody.properties.operation_id).toBe(
      "share:7c9e6679-7425-40de-944b-e07fc1f90ae7:0",
    );
    expect(firstBody.properties.environment).toBe("development");
  });

  it("delivers processing outcomes with bounded fields and the original time", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    vi.stubEnv("POSTHOG_HOST", "https://analytics.example");
    vi.stubEnv("OBSERVABILITY_ENV", "development");
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "link",
        status: "processing",
        tags: [],
        searchText: "",
      }),
    );

    await t.action(internal.analytics.captureItemProcessed, {
      itemId,
      userId,
      itemType: "link",
      outcome: "ready",
      enrichment: "partial",
      processingMs: 250,
      finishedAt: 2000,
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.event).toBe("item_processed");
    expect(body.timestamp).toBe("1970-01-01T00:00:02.000Z");
    expect(body.properties).toMatchObject({
      item_id: itemId,
      item_type: "link",
      outcome: "ready",
      enrichment: "partial",
      processing_ms: 250,
      analytics_version: 1,
    });
    expect(body.properties).not.toHaveProperty("failure_reason");
  });

  it("is a no-op when analytics is not configured", async () => {
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const t = newConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const itemId = await t.run((ctx) =>
      ctx.db.insert("items", {
        userId,
        type: "note",
        status: "ready",
        tags: [],
        searchText: "",
      }),
    );
    await t.action(internal.analytics.captureSave, {
      itemId,
      userId,
      itemType: "note",
      savedAt: 1000,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
