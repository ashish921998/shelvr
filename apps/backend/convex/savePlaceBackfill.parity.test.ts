import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { restrictedVenues, sweepVenues } from "./restrictedVenues.test.helpers";
import {
  asHistory,
  backfill,
  controls,
} from "./savePlaceBackfill.test.helpers";
import {
  allLinks,
  pin,
  saveConfirmed,
  SPOT,
  venue,
} from "./savePlaceLinks.test.helpers";
import { near } from "./sharedLists.test.helpers";
import { newConvexTest, signedInUser } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 26) });
  controls("true", "true");
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const food = { category: "Restaurant" };
const AROUND = {
  west: SPOT.lng - 0.5,
  south: SPOT.lat - 0.5,
  east: SPOT.lng + 0.5,
  north: SPOT.lat + 0.5,
};
const page = { numItems: 50, cursor: null };

async function account() {
  const t = newConvexTest();
  const person = await signedInUser(t, { pro: true });
  const reader = await signedInUser(t);
  await venue(t, "Ramiro", "I1", near(1));
  await venue(t, "Hidden", "I2", { ...near(2), status: "hidden" });
  await t.mutation(internal.places.reindexPage, {
    cursor: null,
    status: "live",
  });
  const image = await t.run((ctx) => ctx.storage.store(new Blob(["image"])));
  const [reel, corrected] = await asHistory(async () => {
    const reel = await saveConfirmed(
      t,
      person.userId,
      [
        pin("Ramiro", "I1", { ...near(1), ...food }),
        pin("Hidden", "I2", { ...near(2), ...food }),
        pin("Manteigaria", "I3", { ...near(3), category: "Bakery" }),
        pin("Manteigaria", "I4", { ...near(30), category: "Bakery" }),
        pin("No id", undefined, near(5)),
        pin("Rua Augusta 24", "I5", near(6)),
      ],
      {
        title: "Lisbon food",
        searchText: "Lisbon food Ramiro",
        tags: ["food"],
        storageId: image,
        url: "https://example.com/reel",
      },
    );
    const corrected = await saveConfirmed(
      t,
      person.userId,
      [pin("Ramiro", "I1", { ...near(1), ...food })],
      { title: "Second save", placesEdited: true, searchText: "Second" },
    );
    await saveConfirmed(t, person.userId, [], {
      title: "Names",
      places: ["Belcanto"],
      cities: ["Lisbon", "Porto"],
    });
    await saveConfirmed(t, person.userId, [], { title: "Empty", cities: [] });
    return [reel, corrected];
  });
  vi.setSystemTime(Date.now() + 60_000);
  await t.run((ctx) =>
    ctx.db.insert("placeRemovals", {
      userId: person.userId,
      name: "No id",
      city: "Lisbon",
      ...near(5),
    }),
  );
  for (const [itemId, name] of [
    [reel, "Manteigaria"],
    [corrected, "Ramiro"],
  ] as const)
    await person.t.mutation(api.placeVisits.setVisited, {
      itemId,
      name,
      visited: true,
    });
  const { listId } = await person.t.mutation(api.sharedLists.createSharedList, {
    name: "Weekend",
    cities: ["Lisbon"],
  });
  await person.t.mutation(api.sharedLists.addSavePlaces, {
    listId,
    itemId: reel,
    name: "Ramiro",
  });
  const tripId = await person.t.mutation(api.tripPlannerData.createBlankTrip, {
    name: "Lisbon",
    city: "Lisbon",
    countries: ["PT"],
    dayCount: 2,
  });
  const token = await person.t.mutation(api.passportShares.sharePassport, {});
  return { t, person, reader, reel, listId, tripId, token };
}

type Account = Awaited<ReturnType<typeof account>>;

const ids = ({ person }: Account): Id<"users"> => person.userId;

async function answers(all: Account) {
  const { t, person, reader, reel, listId, tripId, token } = all;
  const city = "Lisbon";
  const signedIn = async (as: typeof person.t) => ({
    map: await as.query(api.mapPlaces.listMapPlaces, {}),
    cities: await as.query(api.items.listCities, {}),
    citySaves: await as.query(api.items.listCitySaves, { city }),
    cityItems: await as.query(api.items.listCityItems, { city }),
    items: await as.query(api.items.listItemsPage, { paginationOpts: page }),
    search: await as.query(api.items.searchItems, { query: "Ramiro" }),
    citySearch: await as.query(api.items.searchCityItemsPage, {
      query: "Lisbon",
      city,
      paginationOpts: page,
    }),
    waiting: await as.query(api.places.searchCatalog, { text: "Manteigaria" }),
    catalog: await as.query(api.places.searchCatalog, { text: "Ramiro" }),
    discover: await as.query(api.places.inArea, { box: AROUND }),
    visits: await as.query(api.placeVisits.listVisits, {}),
    stamps: await as.query(api.placeVisits.listPassportStamps, {}),
    badges: await as.query(api.placeVisits.listBadgeStamps, {}),
    unstamped: await as.query(api.placeVisits.listUnstampedPlaces, {}),
    inCity: await as.query(api.placeVisits.listUnstampedPlacesInCity, { city }),
    completion: await as.query(api.placeVisits.cityCompletion, {}),
    cityStamps: await as.query(api.cityStamps.listCityStamps, {}),
    lists: await as.query(api.sharedLists.listSharedLists, {}),
    list: await as.query(api.sharedLists.getSharedList, { listId }),
    dates: await as.query(api.datePlanData.listDateStarts, { city }),
    dateKinds: await as.query(api.datePlanData.listDateKinds, { city }),
    trips: await as.query(api.tripPlannerData.listTripPlans, {
      paginationOpts: page,
    }),
    trip: await as.query(api.tripPlannerData.getTripPlan, { tripId }),
    tripPlaces: await as.query(api.tripPlannerData.tripSavePlaces, { tripId }),
  });
  const trip = await person.t.mutation(
    internal.tripPlannerData.claimTripPlanInternal,
    { city, days: 2, interests: [] },
  );
  if (trip.from !== "saves") throw new Error("The trip has no saves to use");
  const { lease, ...tripInputs } = trip;
  if (lease !== undefined)
    await person.t.mutation(
      internal.tripPlannerData.releaseTripPlanLeaseInternal,
      { lease },
    );
  return {
    mine: await signedIn(person.t),
    theirs: await signedIn(reader.t),
    item: await person.t.query(api.items.getItem, { id: reel }),
    corrections: await person.t.query(api.placeCorrections.getPlaces, {
      itemId: reel,
    }),
    passport: await t.query(api.passportShares.passportPreview, { token }),
    dateInputs: await person.t.mutation(
      internal.datePlanData.claimDatePlanInternal,
      { city },
    ),
    tripInputs,
    projections: await t.run((ctx) =>
      ctx.db
        .query("savePlaces")
        .withIndex("by_user_and_savedAt", (q) => q.eq("userId", ids(all)))
        .collect(),
    ),
  };
}

it("changes no answer an app or a planner gets, for the owner or anyone else", async () => {
  const all = await account();
  const before = await answers(all);
  expect(before.mine.map.map(({ name }) => name)).toContain("Ramiro");
  expect(before.mine.map.some(({ imageUrl }) => imageUrl)).toBe(true);
  for (const list of [
    before.mine.search,
    before.mine.visits,
    before.mine.stamps,
    before.mine.unstamped,
    before.mine.completion,
    before.mine.lists,
    before.mine.dates,
    before.mine.tripPlaces,
  ])
    expect(list.length).toBeGreaterThan(0);

  expect((await backfill(all.t)).state).toBe("finished");
  expect((await allLinks(all.t)).length).toBe(8);
  const shared = await restrictedVenues(all.t);
  expect(shared.map(({ ref }) => ref)).toEqual(["I3", "I4"]);
  const after = await answers(all);
  expect(after).toEqual(before);
  for (const { waiting, catalog, discover } of [after.mine, after.theirs]) {
    expect(waiting).toEqual([]);
    expect(catalog.map(({ name }) => name)).toEqual(["Ramiro"]);
    expect(discover.places.map(({ name }) => name)).toEqual(["Ramiro"]);
  }
  for (const { _id } of shared)
    expect(JSON.stringify(after)).not.toContain(_id);
  await sweepVenues(all.t);
  expect(await answers(all)).toEqual(before);
});
