import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { OpenPlace } from "./model/openPlaces";
import { insertPlace, OVERTURE_RELEASE } from "./placeRefs.test.helpers";
import type { TestBackend } from "./test.setup";

export const cafe = (
  ref: string,
  fields: Partial<OpenPlace> = {},
): OpenPlace => ({
  ref,
  name: "Cafe",
  lat: 38.72,
  lng: -9.14,
  locality: "Lisboa",
  path: ["food_and_drink", "casual_eatery", "cafe"],
  confidence: 0.9,
  ...fields,
});

export const LISBON_CITY = {
  name: "Lisbon",
  countryCode: "PT",
  lat: 38.7223,
  lng: -9.1393,
  timezone: "Europe/Lisbon",
  wikidataId: "Q900001",
  names: [{ name: "Lisboa", locale: "pt" }],
};

export async function seedLisbon(t: TestBackend): Promise<Id<"cities">> {
  await t.mutation(internal.cityIdentity.seedCity, LISBON_CITY);
  return await t.run(async (ctx) => {
    const city = await ctx.db.query("cities").first();
    if (city === null) throw new Error("No city");
    return city._id;
  });
}

export const preview = (
  t: TestBackend,
  places: OpenPlace[],
  release: string = OVERTURE_RELEASE,
) =>
  t.query(internal.placeImportPreview.previewBatch, {
    provider: "overture",
    release,
    places,
    now: Date.now(),
  });

export async function attach(
  t: TestBackend,
  placeId: Id<"places">,
  provider: "overture" | "foursquare",
  ref: string,
  state: "active" | "retired" = "active",
) {
  await t.run((ctx) =>
    ctx.db.insert("placeProviderRefs", {
      placeId,
      provider,
      ref,
      state,
      matchedBy: "import",
      matchedAt: 1,
    }),
  );
}

export async function known(
  t: TestBackend,
  ref: string,
  cityId?: Id<"cities">,
) {
  const placeId = await insertPlace(t, "Cafe", {
    overtureId: ref,
    cityId,
    status: "catalog",
  });
  await attach(t, placeId, "overture", ref);
  return placeId;
}

export const everything = (t: TestBackend) =>
  t.run(async (ctx) => ({
    places: await ctx.db.query("places").collect(),
    refs: await ctx.db.query("placeProviderRefs").collect(),
    sources: await ctx.db.query("placeFieldSources").collect(),
    reviews: await ctx.db.query("placeMatchReviews").collect(),
    history: await ctx.db.query("placeFieldExpirations").collect(),
  }));
