import { expect } from "vitest";
import { internal } from "./_generated/api";
import { allLinks } from "./savePlaceLinks.test.helpers";
import type { TestBackend } from "./test.setup";

export const restrictedVenues = (t: TestBackend) =>
  t.run((ctx) => ctx.db.query("restrictedVenues").collect());

export const sweepVenues = (t: TestBackend, cursor?: string) =>
  t.mutation(internal.savePlaceLinks.sweepVenues, { cursor });

export async function expectOneForEachRef(t: TestBackend) {
  await sweepVenues(t);
  const venues = await restrictedVenues(t);
  const refOf = new Map(venues.map(({ _id, ref }) => [_id, ref]));
  const links = await allLinks(t);
  const wanted = links.map(({ itemId, resolution, appleId, category }) =>
    resolution === "candidate" &&
    category === "Cafe" &&
    !links.some(
      (other) =>
        other.itemId === itemId &&
        other.appleId === appleId &&
        other.category !== category,
    )
      ? appleId
      : undefined,
  );
  expect(links.map(({ restrictedVenueId: id }) => id && refOf.get(id))).toEqual(
    wanted,
  );
  const used = new Set(wanted.filter((ref) => ref !== undefined));
  expect(venues.map(({ ref }) => ref).sort()).toEqual([...used].sort());
}
