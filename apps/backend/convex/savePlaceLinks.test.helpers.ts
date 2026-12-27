import type { WithoutSystemFields } from "convex/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { setProviderRef } from "./model/providerRefs";
import { insertPlace } from "./placeRefs.test.helpers";
import { insertSave, type TestBackend } from "./test.setup";

type Save = Partial<WithoutSystemFields<Doc<"items">>>;

export const SPOT = { lat: 38.72, lng: -9.14 };

export const pin = (name: string, appleId?: string, fields = {}) => ({
  name,
  city: "Lisbon",
  ...SPOT,
  ...(appleId === undefined ? {} : { appleId }),
  ...fields,
});

export const cafe = (name: string, appleId: string, fields = {}) =>
  pin(name, appleId, { category: "Cafe", ...fields });

export const confirmed = (
  ...pins: (ReturnType<typeof pin> & { category?: string })[]
) => ({
  confirmedPlaces: pins.flatMap(({ name, lat, lng, appleId, category }) =>
    appleId === undefined || category === undefined
      ? []
      : [{ name, lat, lng, appleId, category }],
  ),
});

export const savePlacesOf = (
  t: TestBackend,
  userId: Id<"users">,
  placePins: ReturnType<typeof pin>[],
  fields: Save = {},
) =>
  t.run((ctx) =>
    insertSave(ctx, {
      userId,
      type: "link",
      status: "ready",
      tags: [],
      searchText: "",
      cities: ["Lisbon"],
      places: placePins.map(({ name }) => name),
      placePins,
      ...fields,
    }),
  );

export const saveConfirmed = (
  t: TestBackend,
  userId: Id<"users">,
  placePins: ReturnType<typeof pin>[],
  fields: Save = {},
) =>
  savePlacesOf(t, userId, placePins, { ...confirmed(...placePins), ...fields });

export async function venue(
  t: TestBackend,
  name: string,
  appleId: string,
  fields: Partial<Doc<"places">> = {},
) {
  const placeId = await insertPlace(t, name, { ...SPOT, ...fields });
  await t.run((ctx) =>
    setProviderRef(ctx, {
      placeId,
      provider: "apple",
      ref: appleId,
      mode: "attach",
      matchedBy: "editor",
    }),
  );
  return placeId;
}

export const allLinks = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("savePlaceLinks").collect());

export const linksOfSave = async (t: TestBackend, itemId: Id<"items">) =>
  (await allLinks(t))
    .filter((link) => link.itemId === itemId)
    .sort((a, b) => a.order - b.order);

export const linkJobs = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("savePlaceLinkJobs").collect());

export const reconcile = (t: TestBackend, itemId: Id<"items">) =>
  t.mutation(internal.savePlaceLinks.reconcile, { itemId });

export async function runLinkJobs(t: TestBackend) {
  for (const { itemId } of await linkJobs(t)) await reconcile(t, itemId);
}

export async function audit(t: TestBackend, args = {}) {
  const report = await t.action(internal.savePlaceLinks.audit, args);
  if (report === null) throw new Error("The audit did not run");
  return report;
}
