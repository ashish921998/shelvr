import type { FunctionArgs, WithoutSystemFields } from "convex/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { foldedSearchName } from "./model/placeName";
import type { TestBackend } from "./test.setup";

type PlaceFields = Partial<WithoutSystemFields<Doc<"places">>>;

export const LISBON = { lat: 38.72, lng: -9.14 };
export const OVERTURE_RELEASE = "2026-12-16.0";

export async function insertPlace(
  t: TestBackend,
  name: string,
  fields: PlaceFields = {},
) {
  return await t.run((ctx) =>
    ctx.db.insert("places", {
      name,
      searchName: foldedSearchName(name),
      city: "Lisbon",
      ...LISBON,
      status: "live",
      addedAt: 0,
      ...fields,
    }),
  );
}

export async function snapshot(t: TestBackend) {
  return await t.run(async (ctx) => ({
    places: await ctx.db.query("places").collect(),
    refs: await ctx.db.query("placeProviderRefs").collect(),
    reviews: await ctx.db.query("placeMatchReviews").collect(),
  }));
}

export const brief = (refs: Doc<"placeProviderRefs">[]) =>
  refs.map(({ placeId, provider, ref, state }) => ({
    placeId,
    provider,
    ref,
    state,
  }));

export const store = (
  t: TestBackend,
  appleId: string,
  name = appleId,
  source?: string,
) =>
  t.mutation(internal.places.store, {
    city: "Lisbon",
    places: [{ name, ...LISBON, appleId }],
    ...(source ? { source } : {}),
  });

export const importCatalog = (
  t: TestBackend,
  places: FunctionArgs<typeof internal.places.storeCatalog>["places"],
) =>
  t.mutation(internal.places.storeCatalog, {
    release: OVERTURE_RELEASE,
    places,
  });

export const catalog = (
  overtureId: string,
  appleId?: string,
  name = overtureId,
) => ({
  overtureId,
  name,
  city: "Lisbon",
  ...LISBON,
  kind: "coffee" as const,
  ...(appleId ? { appleId } : {}),
});
