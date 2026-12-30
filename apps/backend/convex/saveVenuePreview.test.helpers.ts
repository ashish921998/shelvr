import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "./_generated/dataModel";

export const TABERNA = {
  name: "Taberna Moderna",
  lat: 38.7101,
  lng: -9.1401,
  city: "Lisbon",
  appleId: "apple-taberna",
};

export function placeSave(
  userId: Id<"users">,
  fields: Partial<WithoutSystemFields<Doc<"items">>>,
): WithoutSystemFields<Doc<"items">> {
  return {
    userId,
    type: "link",
    status: "ready",
    tags: [],
    searchText: "",
    ...fields,
  };
}

export function tabernaSave(userId: Id<"users">) {
  return placeSave(userId, {
    cities: [TABERNA.city],
    places: [TABERNA.name],
    placePins: [{ ...TABERNA }],
  });
}
