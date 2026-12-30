// @vitest-environment edge-runtime
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  type TestBackend as Backend,
  insertSave,
  newConvexTest,
  setTestConsent,
  signedInUser,
} from "./test.setup";

const safeFetch = vi.hoisted(() => vi.fn());

vi.mock("./model/safeFetch", async (original) => ({
  ...(await original<typeof import("./model/safeFetch")>()),
  safeFetch,
}));

const json = (body: unknown) => ({
  ok: true,
  status: 200,
  finalUrl: "",
  contentType: "application/json",
  bytes: new TextEncoder().encode(JSON.stringify(body)),
});
const image = {
  ok: true,
  status: 200,
  finalUrl: "",
  contentType: "image/jpeg",
  bytes: new Uint8Array(),
};
const notFound = { ok: false, code: "http_error", status: 404 };

beforeEach(() => {
  vi.useFakeTimers();
  safeFetch.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

async function lookups(backend: Backend) {
  const jobs = await backend.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  return jobs
    .filter((job) => job.name === "cityPhotoLookup:lookUp")
    .map((job) => job.args[0]);
}

async function photoRows(backend: Backend) {
  return await backend.run((ctx) => ctx.db.query("cityPhotos").collect());
}

async function readySave(
  backend: Backend,
  userId: Id<"users">,
  cities: string[],
  heroImageUrl?: string,
) {
  return await backend.run(async (ctx) => {
    return await insertSave(ctx, {
      userId,
      type: "link",
      status: "ready",
      title: "A place",
      cities,
      heroImageUrl,
      placePins: [{ name: "A place", lat: 35, lng: 135.7 }],
      tags: [],
      searchText: "A place",
    });
  });
}

async function finalizeSave(
  backend: Backend,
  userId: Id<"users">,
  cities: string[],
) {
  const itemId = await backend.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      status: "processing",
      title: "Reel",
      tags: [],
      searchText: "Reel",
    }),
  );
  await backend.mutation(internal.items.finalizeItem, {
    itemId,
    reading: {},
    classification: {
      title: "Temples",
      description: "Temples.",
      tags: [],
      cities,
    },
  });
  return itemId;
}

describe("a settled save asks for its cities' photos", () => {
  it("skips bundled covers and their aliases without creating photo requests", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    await finalizeSave(backend, userId, [
      "Osaka",
      "NYC",
      "New York City",
      "LA",
      "SF",
      "Lisboa",
      "Praha",
      "Roma",
      "Milano",
      "Firenze",
      "KØBENHAVN",
      "Vegas",
      "Montréal",
      "  México   City ",
      "Washington, DC",
    ]);
    expect(await lookups(backend)).toEqual([]);
    expect(await photoRows(backend)).toEqual([]);
    expect(
      await backend.run((ctx) => ctx.db.query("cityPhotoRequests").first()),
    ).toBeNull();
  });

  it("looks each new city up once, however often it is saved", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    for (const city of ["Kyoto", "kyoto"]) {
      await finalizeSave(backend, userId, [city, "Nara"]);
    }
    expect(await lookups(backend)).toEqual([{ key: "kyoto" }, { key: "nara" }]);
    expect((await photoRows(backend)).map((row) => row.status)).toEqual([
      "pending",
      "pending",
    ]);
  });

  it("asks for nothing for an account that declined AI", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    await backend.run((ctx) => setTestConsent(ctx, userId, "declined"));
    await finalizeSave(backend, userId, ["Kyoto"]);
    expect(await lookups(backend)).toEqual([]);
    expect(await photoRows(backend)).toEqual([]);
  });
});

describe("lookUp", () => {
  it("retires a queued lookup for a bundled city even with an eligible save", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const itemId = await readySave(backend, userId, ["Lisboa"]);
    const key = "lisboa";
    await backend.run(async (ctx) => {
      await ctx.db.insert("cityPhotoRequests", { key, itemId, userId });
      await ctx.db.insert("cityPhotos", {
        key,
        city: "Lisboa",
        status: "pending",
        checkedAt: Date.now(),
      });
    });
    expect(
      await backend.query(internal.cityPhotos.hasPhotoSource, { key }),
    ).toBe(false);
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key,
      city: "Lisboa",
    });
    expect(safeFetch).not.toHaveBeenCalled();
    expect(await photoRows(backend)).toEqual([]);
    expect(
      await backend.run((ctx) => ctx.db.query("cityPhotoRequests").first()),
    ).toBeNull();
  });

  it("keeps a second save of the same city when its owner deletes the first", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const first = await readySave(backend, userId, ["Kyoto", "kyoto"]);
    await readySave(backend, userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    await backend.run((ctx) => ctx.db.delete(first));
    const jobs = await lookups(backend);
    expect(jobs).toHaveLength(1);
    safeFetch.mockResolvedValue(notFound);
    await backend.action(internal.cityPhotoLookup.lookUp, jobs[0]);
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("attaches a new source to the pending job after its original owner leaves", async () => {
    const backend = newConvexTest();
    const first = await signedInUser(backend);
    await readySave(backend, first.userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    const [job] = await lookups(backend);
    await first.t.mutation(api.users.deleteCurrentUserAccount, {});
    const other = await signedInUser(backend);
    await readySave(backend, other.userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    expect(await lookups(backend)).toHaveLength(1);
    safeFetch.mockResolvedValue(notFound);
    await backend.action(internal.cityPhotoLookup.lookUp, job);
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it.each(["failed", "found"] as const)(
    "keeps a photo when overlapping requests return %s first",
    async (first) => {
      const backend = newConvexTest();
      await pending(backend, "Kyoto");
      const key = "kyoto";
      for (let i = 0; i < 2; i++) {
        expect(
          await backend.mutation(internal.cityPhotos.cityToLookUp, { key }),
        ).toBe("Kyoto");
      }
      const results = [
        { key, status: "failed" },
        { key, status: "found", url: "https://w/kyoto.jpg" },
      ] as const;
      const order = first === "failed" ? results : [...results].reverse();
      for (const result of order)
        await backend.mutation(internal.cityPhotos.store, result);
      expect(await photoRows(backend)).toMatchObject([results[1]]);
    },
  );

  it.each(["declined", "deleting", "deleted", "save deleted"])(
    "does not send a queued city when its source is %s",
    async (reason) => {
      const backend = newConvexTest();
      const { userId, t } = await signedInUser(backend);
      const itemId = await readySave(backend, userId, ["Kyoto", "Nara"]);
      await backend.mutation(internal.cityPhotos.backfillPage, {
        cursor: null,
      });
      const job = (await lookups(backend))[1];
      if (reason === "declined") {
        await backend.run((ctx) => setTestConsent(ctx, userId, "declined"));
      } else if (reason === "deleting") {
        await backend.run((ctx) => ctx.db.patch(userId, { deleting: true }));
      } else if (reason === "deleted") {
        await t.mutation(api.users.deleteCurrentUserAccount, {});
      } else {
        await backend.run((ctx) => ctx.db.delete(itemId));
      }
      safeFetch.mockResolvedValue(notFound);
      await backend.action(internal.cityPhotoLookup.lookUp, job);
      expect(safeFetch).not.toHaveBeenCalled();
      expect(
        (await photoRows(backend)).some((row) => row.key === job.key),
      ).toBe(false);
    },
  );

  it("can use another eligible save of a shared city and forgets the sources on settlement", async () => {
    const backend = newConvexTest();
    const first = await signedInUser(backend);
    const second = await signedInUser(backend);
    await readySave(backend, first.userId, ["Kyoto"]);
    await readySave(backend, second.userId, ["kyoto"]);
    await readySave(backend, first.userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    await backend.run((ctx) => setTestConsent(ctx, first.userId, "declined"));
    safeFetch.mockResolvedValue(notFound);
    const jobs = await lookups(backend);
    expect(jobs).toHaveLength(1);
    await backend.action(internal.cityPhotoLookup.lookUp, jobs[0]);
    expect(safeFetch).toHaveBeenCalledTimes(1);
    expect((await photoRows(backend))[0].status).toBe("missing");
    expect(
      await backend.run((ctx) => ctx.db.query("cityPhotoRequests").first()),
    ).toBeNull();
  });

  it("keeps the valid source when replacing a stale one", async () => {
    const backend = newConvexTest();
    const first = await signedInUser(backend);
    const second = await signedInUser(backend);
    const third = await signedInUser(backend);
    await finalizeSave(backend, first.userId, ["Kyoto"]);
    const stale = await finalizeSave(backend, second.userId, ["Kyoto"]);
    await backend.run((ctx) => ctx.db.patch(stale, { cities: [] }));
    const latest = await finalizeSave(backend, third.userId, ["Kyoto"]);
    await backend.run((ctx) => ctx.db.delete(latest));
    const jobs = await lookups(backend);
    expect(jobs).toHaveLength(1);
    safeFetch.mockResolvedValue(notFound);
    await backend.action(internal.cityPhotoLookup.lookUp, jobs[0]);
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("uses a fresh save when both of the prior sources stopped naming the city", async () => {
    const backend = newConvexTest();
    const first = await signedInUser(backend);
    const second = await signedInUser(backend);
    const previous = await readySave(backend, first.userId, ["Kyoto"]);
    const other = await readySave(backend, second.userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    await backend.run(async (ctx) => {
      await ctx.db.patch(previous, { cities: [] });
      await ctx.db.patch(other, { cities: [] });
    });
    await readySave(backend, first.userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    safeFetch.mockResolvedValue(notFound);
    expect(await lookups(backend)).toHaveLength(1);
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "kyoto",
      city: "Kyoto",
    });
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("drops a pre-deploy job without any eligible save", async () => {
    const backend = newConvexTest();
    await backend.run((ctx) =>
      ctx.db.insert("cityPhotos", {
        key: "kyoto",
        city: "Kyoto",
        status: "pending",
        checkedAt: Date.now(),
      }),
    );
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "kyoto",
      city: "Kyoto",
    });
    expect(safeFetch).not.toHaveBeenCalled();
    expect(await photoRows(backend)).toEqual([]);
  });

  async function pending(backend: Backend, city: string) {
    const { userId } = await signedInUser(backend);
    await readySave(backend, userId, [city]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
  }

  it.each([1, 2, 3, 4])(
    "stops when consent is withdrawn during photo request %i",
    async (stopAfter) => {
      const backend = newConvexTest();
      const { userId } = await signedInUser(backend);
      await finalizeSave(backend, userId, ["Kyoto"]);
      const replies = [
        json({
          type: "standard",
          coordinates: { lat: 1, lon: 1 },
          wikibase_item: "Q34600",
          thumbnail: { source: "https://images.test/320px-Kyoto.jpg" },
        }),
        json({
          claims: {
            P18: [{ mainsnak: { datavalue: { value: "Temple.jpg" } } }],
          },
        }),
        notFound,
        notFound,
        image,
      ];
      let calls = 0;
      safeFetch.mockImplementation(async () => {
        const reply = replies[calls++];
        if (calls === stopAfter)
          await backend.run((ctx) => setTestConsent(ctx, userId, "declined"));
        return reply;
      });
      await backend.action(internal.cityPhotoLookup.lookUp, { key: "kyoto" });
      expect(safeFetch).toHaveBeenCalledTimes(stopAfter);
      expect(await photoRows(backend)).toEqual([]);
    },
  );

  it("continues when a different save still permits the city lookup", async () => {
    const backend = newConvexTest();
    const first = await signedInUser(backend);
    const other = await signedInUser(backend);
    await finalizeSave(backend, first.userId, ["Kyoto"]);
    await finalizeSave(backend, other.userId, ["Kyoto"]);
    safeFetch
      .mockImplementationOnce(async () => {
        await backend.run((ctx) =>
          ctx.db.patch(first.userId, { deleting: true }),
        );
        return json({
          type: "standard",
          coordinates: { lat: 1, lon: 1 },
          thumbnail: { source: "https://images.test/320px-Kyoto.jpg" },
        });
      })
      .mockResolvedValueOnce(image);
    await backend.action(internal.cityPhotoLookup.lookUp, { key: "kyoto" });
    expect(safeFetch).toHaveBeenCalledTimes(2);
    expect(await photoRows(backend)).toMatchObject([{ status: "found" }]);
  });

  it("stores the city's Wikidata photo when Commons serves it", async () => {
    const backend = newConvexTest();
    await pending(backend, "Kyoto");
    safeFetch.mockImplementation(async (url: string) => {
      if (url.includes("/page/summary/Kyoto")) {
        return json({
          type: "standard",
          description: "City in Japan",
          wikibase_item: "Q34600",
          coordinates: { lat: 1, lon: 1 },
        });
      }
      if (url.includes("wbgetclaims")) {
        return json({
          claims: {
            P18: [{ mainsnak: { datavalue: { value: "Kiyomizu dera.jpg" } } }],
          },
        });
      }
      if (url.startsWith("https://upload.wikimedia.org/")) return image;
      return notFound;
    });
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "kyoto",
      city: "Kyoto",
    });
    const [row] = await photoRows(backend);
    expect(row).toMatchObject({ status: "found", file: "Kiyomizu_dera.jpg" });
    expect(row.url).toMatch(
      /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/Kiyomizu_dera\.jpg\/960px-Kiyomizu_dera\.jpg$/,
    );
  });

  it("falls back to the page's lead photo when the Wikidata one will not load", async () => {
    const backend = newConvexTest();
    await pending(backend, "Tbilisi");
    const lead =
      "https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Old_Tbilisi.jpg/320px-Old_Tbilisi.jpg?utm_source=en.wikipedia.org";
    safeFetch.mockImplementation(async (url: string) => {
      if (url.includes("/page/summary/")) {
        return json({
          type: "standard",
          description: "Capital of Georgia",
          wikibase_item: "Q994",
          coordinates: { lat: 1, lon: 1 },
          thumbnail: { source: lead },
        });
      }
      if (url.includes("wbgetclaims")) {
        return json({
          claims: {
            P18: [{ mainsnak: { datavalue: { value: "Narikala.jpg" } } }],
          },
        });
      }
      if (url.endsWith("/960px-Old_Tbilisi.jpg")) return image;
      return notFound;
    });
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "tbilisi",
      city: "Tbilisi",
    });
    const [row] = await photoRows(backend);
    expect(row).toMatchObject({
      status: "found",
      url: "https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/Old_Tbilisi.jpg/960px-Old_Tbilisi.jpg",
    });
    expect(row.file).toBeUndefined();
  });

  it("stores a miss for a name that is not one place", async () => {
    const backend = newConvexTest();
    await pending(backend, "Springfield");
    safeFetch.mockResolvedValue(json({ type: "disambiguation" }));
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "springfield",
      city: "Springfield",
    });
    const [row] = await photoRows(backend);
    expect(row).toMatchObject({ status: "missing" });
    expect(row.url).toBeUndefined();
  });

  it("stores a failure, not a miss, when the photo host refuses for now", async () => {
    const backend = newConvexTest();
    await pending(backend, "Kyoto");
    safeFetch.mockImplementation(async (url: string) => {
      if (url.includes("/page/summary/")) {
        return json({
          type: "standard",
          description: "City in Japan",
          wikibase_item: "Q34600",
          coordinates: { lat: 1, lon: 1 },
        });
      }
      if (url.includes("wbgetclaims")) {
        return json({
          claims: {
            P18: [{ mainsnak: { datavalue: { value: "Kyoto skyline.jpg" } } }],
          },
        });
      }
      return { ok: false, code: "http_error", status: 429 };
    });
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "kyoto",
      city: "Kyoto",
    });
    expect((await photoRows(backend))[0]).toMatchObject({ status: "failed" });
  });

  it("stores a failure to retry when Wikipedia is down", async () => {
    const backend = newConvexTest();
    await pending(backend, "Kyoto");
    safeFetch.mockResolvedValue({ ok: false, code: "timeout" });
    await backend.action(internal.cityPhotoLookup.lookUp, {
      key: "kyoto",
      city: "Kyoto",
    });
    expect((await photoRows(backend))[0]).toMatchObject({ status: "failed" });
  });
});

describe("listCities", () => {
  it("covers a city with a save's photo first and its stored photo after", async () => {
    const backend = newConvexTest();
    const { userId, t } = await signedInUser(backend);
    await readySave(backend, userId, ["Tokyo"], "https://cdn/reel.jpg");
    await readySave(backend, userId, ["Osaka"], "https://cdn/osaka-reel.jpg");
    await readySave(backend, userId, ["Nara"]);
    for (const [key, city] of [
      ["tokyo", "Tokyo"],
      ["nara", "Nara"],
    ]) {
      await backend.run((ctx) =>
        ctx.db.insert("cityPhotos", {
          key,
          city,
          status: "found",
          url: `https://upload.wikimedia.org/${key}.jpg`,
          checkedAt: Date.now(),
        }),
      );
    }
    const cities = await t.query(api.items.listCities, {});
    expect(
      Object.fromEntries(
        cities.map(({ city, cover, photo }) => [city, { cover, photo }]),
      ),
    ).toEqual({
      Tokyo: {
        cover: "https://cdn/reel.jpg",
        photo: "https://upload.wikimedia.org/tokyo.jpg",
      },
      Osaka: { cover: "https://cdn/osaka-reel.jpg", photo: undefined },
      Nara: {
        cover: "https://upload.wikimedia.org/nara.jpg",
        photo: "https://upload.wikimedia.org/nara.jpg",
      },
    });
  });

  it("shows a stored photo only once it is found with an address", async () => {
    const backend = newConvexTest();
    const { userId, t } = await signedInUser(backend);
    const rows = [
      { key: "kyoto", city: "Kyoto", status: "pending" },
      { key: "nara", city: "Nara", status: "missing" },
      { key: "osaka", city: "Osaka", status: "failed" },
      { key: "kobe", city: "Kobe", status: "found" },
      { key: "uji", city: "Uji", status: "found", url: "https://w/uji.jpg" },
    ] as const;
    for (const row of rows) {
      await readySave(backend, userId, [row.city]);
      await backend.run((ctx) =>
        ctx.db.insert("cityPhotos", { ...row, checkedAt: Date.now() }),
      );
    }
    await readySave(backend, userId, ["Otsu"]);

    const cities = await t.query(api.items.listCities, {});
    expect(cities.map(({ city, photo }) => [city, photo])).toEqual([
      ["Kobe", undefined],
      ["Kyoto", undefined],
      ["Nara", undefined],
      ["Osaka", undefined],
      ["Otsu", undefined],
      ["Uji", "https://w/uji.jpg"],
    ]);
    expect(cities.find(({ city }) => city === "Uji")?.cover).toBe(
      "https://w/uji.jpg",
    );
    expect(cities.filter(({ cover }) => cover !== null)).toHaveLength(1);
  });

  it("refuses a city with two stored photo rows rather than pick one", async () => {
    const backend = newConvexTest();
    const { userId, t } = await signedInUser(backend);
    await readySave(backend, userId, ["Kyoto"]);
    for (const url of ["https://w/a.jpg", "https://w/b.jpg"]) {
      await backend.run((ctx) =>
        ctx.db.insert("cityPhotos", {
          key: "kyoto",
          city: "Kyoto",
          status: "found",
          url,
          checkedAt: Date.now(),
        }),
      );
    }
    await expect(t.query(api.items.listCities, {})).rejects.toThrow();
  });
});

describe("backfillPage", () => {
  it("asks for every city an allowed account has saved, once each", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const { userId: declined } = await signedInUser(backend);
    await backend.run((ctx) => setTestConsent(ctx, declined, "declined"));
    await readySave(backend, userId, ["Kyoto", "Osaka", "Nara", "Lisboa"]);
    await readySave(backend, userId, ["kyoto"]);
    await readySave(backend, declined, ["Hanoi"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    expect((await lookups(backend)).map((job) => job.key).sort()).toEqual([
      "kyoto",
      "nara",
    ]);
  });
});

describe("the ten-city limit", () => {
  it("attaches a replacement save after scheduling ten new lookups", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const original = await finalizeSave(backend, userId, ["Kyoto"]);
    await backend.run((ctx) => ctx.db.delete(original));
    const cities = Array.from({ length: 10 }, (_, i) => `City ${i}`);
    await finalizeSave(backend, userId, [...cities, "Kyoto", "Nara"]);
    const jobs = await lookups(backend);
    expect(jobs).toHaveLength(11);
    safeFetch.mockResolvedValue(notFound);
    await backend.action(internal.cityPhotoLookup.lookUp, jobs[0]);
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("counts only cities that still need a photo", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const cities = Array.from({ length: 12 }, (_, i) => `City ${i}`);
    await backend.run(async (ctx) => {
      for (const city of cities.slice(0, 2)) {
        await ctx.db.insert("cityPhotos", {
          key: city.toLowerCase(),
          city,
          status: "found",
          url: "https://x/photo.jpg",
          checkedAt: Date.now(),
        });
      }
    });
    await finalizeSave(backend, userId, ["London", "NYC", ...cities]);
    expect((await lookups(backend)).map((job) => job.key)).toEqual(
      cities.slice(2).map((city) => city.toLowerCase()),
    );
  });
});

describe("recoverStale", () => {
  it("does not retry a revoked request or a legacy row without a source", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    await readySave(backend, userId, ["Kyoto"]);
    await backend.mutation(internal.cityPhotos.backfillPage, { cursor: null });
    const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const [row] = await photoRows(backend);
    await backend.run(async (ctx) => {
      await setTestConsent(ctx, userId, "declined");
      await ctx.db.patch(row._id, { status: "failed", checkedAt: old });
      await ctx.db.insert("cityPhotos", {
        key: "nara",
        city: "Nara",
        status: "pending",
        checkedAt: old,
      });
    });
    await backend.mutation(internal.cityPhotos.recoverStale, {});
    expect(await lookups(backend)).toHaveLength(1);
    expect(await photoRows(backend)).toEqual([]);
  });

  it("looks up again a failed or stuck city a day later, and nothing else", async () => {
    const backend = newConvexTest();
    const { userId } = await signedInUser(backend);
    const itemId = await readySave(backend, userId, [
      "Houston",
      "Austin",
      "Kyoto",
      "Nara",
      "Uji",
    ]);
    const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
    await backend.run(async (ctx) => {
      const rows = [
        { city: "Houston", status: "failed" as const, checkedAt: old },
        { city: "Austin", status: "pending" as const, checkedAt: old },
        { city: "Kyoto", status: "failed" as const, checkedAt: old },
        { city: "Nara", status: "pending" as const, checkedAt: old },
        { city: "Uji", status: "failed" as const, checkedAt: Date.now() },
        { city: "Hana", status: "missing" as const, checkedAt: old },
        { city: "Maui", status: "found" as const, checkedAt: old },
      ];
      for (const row of rows) {
        if (row.status === "failed" || row.status === "pending") {
          await ctx.db.insert("cityPhotoRequests", {
            key: row.city.toLowerCase(),
            userId,
            itemId,
          });
        }
        await ctx.db.insert("cityPhotos", {
          key: row.city.toLowerCase(),
          ...row,
        });
      }
    });
    await backend.mutation(internal.cityPhotos.recoverStale, {});
    expect((await lookups(backend)).map((job) => job.key).sort()).toEqual([
      "kyoto",
      "nara",
    ]);
    const sources = await backend.run((ctx) =>
      ctx.db.query("cityPhotoRequests").collect(),
    );
    expect(sources.map((source) => source.key).sort()).toEqual([
      "kyoto",
      "nara",
      "uji",
    ]);
    expect((await photoRows(backend)).map((row) => row.key).sort()).toEqual([
      "hana",
      "kyoto",
      "maui",
      "nara",
      "uji",
    ]);
  });
});
