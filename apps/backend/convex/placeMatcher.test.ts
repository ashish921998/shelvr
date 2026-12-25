import { describe, expect, it } from "vitest";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { LATITUDE_REACH } from "./model/matchDistance";
import { type MatchRecord, matchVenue } from "./model/placeMatcher";
import { foldedSearchName } from "./model/placeName";
import {
  addCity,
  addPointSource,
  addRef,
  addVenue,
  addVenues,
  CAP,
  compareMatchers,
  decisionOf,
  HERE,
  northOf,
  recordOf,
  RUN,
} from "./placeMatcher.test.helpers";
import { newConvexTest } from "./test.setup";

type Scene = Partial<MatchRecord> | void;
type Seed = (ctx: MutationCtx) => Promise<Scene>;

const compare = (seed: Seed) =>
  newConvexTest().run(async (ctx) => {
    const fields = await seed(ctx);
    return await compareMatchers(ctx, recordOf(fields ?? {}));
  });

const at = (km: number) => ({ lat: northOf(HERE.lat, km) });
const elsewhere = { city: "Elsewhere", lat: -30, lng: 100 };
const lisbon = (ctx: MutationCtx) =>
  addCity(ctx, "Lisbon", "PT", ["Lisbon", "Lisboa"]);

const settled: [string, string, Seed][] = [
  ["nothing of that name", "new", async () => {}],
  [
    "another name at the same point",
    "new",
    async (ctx) => {
      await addVenue(ctx, { name: "Cafe Bar", searchName: "cafe bar" });
      await addVenue(ctx, { name: "Cafes", searchName: "cafes" });
    },
  ],
  ["the same venue", "match", async (ctx) => void (await addVenue(ctx))],
  [
    "a hidden venue",
    "match",
    async (ctx) => void (await addVenue(ctx, { status: "hidden" })),
  ],
  [
    "a name in two cities",
    "new",
    async (ctx) => {
      const cityId = await lisbon(ctx);
      const porto = await addCity(ctx, "Porto", "PT", ["Porto"]);
      await addVenue(ctx, { city: "Porto", cityId: porto, lat: 41.15 });
      return { cityId };
    },
  ],
  [
    "a venue of another known city at the same point",
    "ambiguous_match",
    async (ctx) => {
      const cityId = await lisbon(ctx);
      const almada = await addCity(ctx, "Almada", "PT", ["Almada"]);
      await addVenue(ctx, { city: "Almada", cityId: almada });
      return { cityId };
    },
  ],
  [
    "a venue with no city id beside one of another city",
    "ambiguous_match",
    async (ctx) => {
      const cityId = await lisbon(ctx);
      const almada = await addCity(ctx, "Almada", "PT", ["Almada"]);
      await addVenue(ctx);
      await addVenue(ctx, { cityId: almada });
      return { cityId };
    },
  ],
  [
    "a branch 2 km away that this provider has not listed",
    "ambiguous_match",
    async (ctx) => void (await addVenue(ctx, at(2))),
  ],
  [
    "a branch 2 km away that this provider lists under another id",
    "new",
    async (ctx) => void (await addRef(ctx, await addVenue(ctx, at(2)), "one")),
  ],
  [
    "another id of the provider at the same point",
    "provider_conflict",
    async (ctx) => void (await addRef(ctx, await addVenue(ctx), "one")),
  ],
  [
    "a newer release of the same venue",
    "outdated",
    async (ctx) =>
      void (await addRef(ctx, await addVenue(ctx), "one", {
        newestRelease: RUN.observedAt + 1,
      })),
  ],
  [
    "an Apple point on another continent under a name of this city",
    "ambiguous_match",
    async (ctx) => {
      const cityId = await lisbon(ctx);
      await addVenue(ctx, { ...elsewhere, city: "Lisbon", appleId: "I1" });
      return { cityId };
    },
  ],
  [
    "an Apple point here that is said to be in another city",
    "new",
    async (ctx) => void (await addVenue(ctx, { city: "Porto", appleId: "I1" })),
  ],
  [
    "an Apple venue whose point came from open data",
    "match",
    async (ctx) =>
      void (await addPointSource(ctx, await addVenue(ctx, { appleId: "I1" }))),
  ],
  [
    "a merged venue and its survivor",
    "match",
    async (ctx) => {
      const mergedInto = await addVenue(ctx, {
        name: "Bar",
        searchName: "bar",
      });
      await addVenue(ctx, { mergedInto, status: "hidden" });
    },
  ],
  [
    "a merge that ends in another merge",
    "ambiguous_match",
    async (ctx) => {
      const last = await addVenue(ctx, { searchName: "last" });
      const next = await addVenue(ctx, {
        searchName: "next",
        mergedInto: last,
      });
      await addVenue(ctx, { mergedInto: next });
    },
  ],
  ...["Café", "CAFÉ", "Cafe\u0301", "東京 コーヒー", "Кафе Ёлка", "مقهى"].map(
    (name): [string, string, Seed] => [
      `the name ${name}`,
      "match",
      async (ctx) => {
        const searchName = foldedSearchName(name);
        await addVenue(ctx, { name, searchName });
        return { searchName };
      },
    ],
  ),
  [
    "a name with more words than one search takes",
    "match",
    async (ctx) => {
      const searchName = Array.from({ length: 20 }, (_, i) => `w${i}`).join(
        " ",
      );
      await addVenue(ctx, { searchName });
      await addVenue(ctx, { searchName: `${searchName} more` });
      return { searchName };
    },
  ],
  [
    "120 venues that share one word",
    "match",
    async (ctx) => {
      await addVenues(ctx, 120, (i) => ({ searchName: `cafe ${i}` }));
      await addVenue(ctx);
    },
  ],
];

describe("the matcher without its text searches", () => {
  it.each(settled)("decides as before over %s", async (_, expected, seed) => {
    const { previous, current } = await compare(seed);
    expect(current).toEqual(previous);
    expect(current.reason ?? current.kind).toBe(expected);
  });

  it.each([0, 45, 70, 85, 89.4, -89.4])(
    "treats every distance limit as before at latitude %s",
    async (lat) => {
      const limits = [0.05, 0.3, 50, LATITUDE_REACH * 111.195];
      for (const limit of limits)
        for (const km of [limit * 0.999, limit, limit * 1.001])
          for (const lng of [HERE.lng, 0, 170]) {
            const { previous, current } = await compare(async (ctx) => {
              await addVenue(ctx, { lat: northOf(lat, km), lng });
              return { lat };
            });
            expect(current).toEqual(previous);
          }
    },
  );

  it("sees a venue across the pole", async () => {
    const { previous, current } = await compare(async (ctx) => {
      await addVenue(ctx, { lat: 89.9, lng: 180 });
      return { lat: 89.9, lng: 0 };
    });
    expect(current).toEqual(previous);
    expect(current.reason).toBe("ambiguous_match");
  });
});

describe("an index read at its limit", () => {
  const crowds: [string, Parameters<typeof addVenues>[2]][] = [
    ["the latitude index", () => ({ lng: 100, city: "Elsewhere" })],
    [
      "the Apple index",
      (i) => ({ ...elsewhere, appleId: `I${String(i).padStart(3, "0")}` }),
    ],
    [
      "both indexes",
      (i) => ({ lng: 100, city: "Elsewhere", appleId: `I${i}` }),
    ],
  ];

  it.each(
    crowds.flatMap(([index, fields]) =>
      [CAP - 1, CAP, CAP + 1].map((count) => ({ index, count, fields })),
    ),
  )("of $index decides as before with $count venues", async (crowd) => {
    const { previous, current, crowded } = await compare(
      async (ctx) => void (await addVenues(ctx, crowd.count, crowd.fields)),
    );
    const full = crowd.count >= CAP;
    expect(crowded.band || crowded.apple).toBe(full);
    expect(decisionOf(current)).toEqual(decisionOf(previous));
    expect(current.reason ?? current.kind).toBe(
      full ? "incomplete_candidates" : "new",
    );
  });

  it("is not reached by any number of venues beyond both indexes", async () => {
    const { previous, current } = await compare(async (ctx) => {
      await addVenues(ctx, CAP + 1, () => elsewhere);
      await addVenue(ctx);
    });
    expect(current).toEqual(previous);
    expect(current.kind).toBe("match");
  });

  const listed = (seed: (ctx: MutationCtx) => Promise<Id<"places">[]>) =>
    newConvexTest().run(async (ctx) => {
      const expected = await seed(ctx);
      const first = await matchVenue(ctx, recordOf(), RUN);
      expect(await matchVenue(ctx, recordOf(), RUN)).toEqual(first);
      const { previous, current } = await compareMatchers(ctx, recordOf());
      expect(decisionOf(current)).toEqual(decisionOf(previous));
      expect(current.reason).toBe("incomplete_candidates");
      return { expected, previous, current };
    });

  it("still lists the venue at the record's own point first", async () => {
    const { expected, previous, current } = await listed(async (ctx) => {
      await addVenues(ctx, CAP, (i) => ({ lat: 38.5, lng: 20 + i * 0.01 }));
      return [await addVenue(ctx)];
    });
    expect(current.placeIds?.[0]).toBe(expected[0]);
    expect(previous.placeIds).not.toContain(expected[0]);
  });

  it("lists the nearest branches of a chain in order", async () => {
    const { expected, current } = await listed(async (ctx) => {
      const ids = await addVenues(ctx, 150, (i) => at((i - 75) * 0.6));
      return [75, 74, 76, 73, 77].map((i) => ids[i]);
    });
    expect(new Set(current.placeIds)).toEqual(new Set(expected));
    expect(current.placeIds?.[0]).toBe(expected[0]);
  });

  it("narrows once more when the nearest 5 km are full too", async () => {
    const { expected, current } = await listed(async (ctx) => {
      await addVenues(ctx, CAP, () => at(-4));
      return [await addVenue(ctx, at(0.2))];
    });
    expect(current.placeIds?.[0]).toBe(expected[0]);
  });

  it("no longer lists venues beyond both indexes", async () => {
    const { expected, previous, current } = await listed(async (ctx) => {
      const far = await addVenue(ctx, elsewhere);
      await addVenues(ctx, CAP, (i) => ({ ...elsewhere, appleId: `I${i}` }));
      return [far];
    });
    expect(previous.placeIds).toContain(expected[0]);
    expect(current.placeIds).not.toContain(expected[0]);
    expect(current.placeIds).toHaveLength(5);
  });
});
