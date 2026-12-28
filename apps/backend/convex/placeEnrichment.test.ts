import { MockAgent } from "undici";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type OfficialFacts, readOfficialFacts } from "./model/officialFacts";
import {
  CASA,
  htmlOf,
  restaurant,
  SITE,
  WEEK,
} from "./officialVenue.test.helpers";
import { newConvexTest } from "./test.setup";

type Backend = ReturnType<typeof newConvexTest>;

const network = vi.hoisted(() => ({ agent: undefined as unknown }));

vi.mock("./model/safeFetch", async (original) => {
  const real = await original<typeof import("./model/safeFetch")>();
  return {
    ...real,
    safeFetch: (url: string, options: object) =>
      real.safeFetch(url, { ...options, dispatcher: network.agent } as never),
  };
});

const NOW = Date.UTC(2026, 11, 20, 12);
const MINUTE = 60_000;
const DETAILS = {
  openingHoursSpecification: WEEK,
  acceptsReservations: true,
  menu: "/menu",
};

let agent: MockAgent;
let requests: string[];
let logs: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("PLACE_ENRICHMENT_MODE", "write");
  agent = new MockAgent();
  agent.disableNetConnect();
  network.agent = agent;
  requests = [];
  logs = [];
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation((...line) => {
      logs.push(line.join(" "));
    });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function serve(
  body: string | Buffer,
  {
    status = 200,
    headers = { "content-type": "text/html; charset=utf-8" },
  }: { status?: number; headers?: Record<string, string> } = {},
) {
  agent
    .get(new URL(SITE).origin)
    .intercept({ method: "GET", path: "/" })
    .reply(() => {
      requests.push(SITE);
      vi.advanceTimersByTime(5);
      return { statusCode: status, data: body, responseOptions: { headers } };
    });
}

const servePage = (fields: Record<string, unknown> = DETAILS) =>
  serve(htmlOf(restaurant(fields)));

async function addVenue(
  t: Backend,
  fields: Partial<Doc<"places">> = {},
  { website = SITE, approve = website as string | undefined } = {},
): Promise<Id<"places">> {
  const placeId = await t.run(
    async (ctx) =>
      await ctx.db.insert("places", {
        ...CASA,
        timezone: "Europe/Lisbon",
        status: "catalog",
        addedAt: 1,
        ...fields,
      }),
  );
  await propose(
    t,
    placeId,
    "editor",
    { field: "contact", website },
    10,
    approve,
  );
  return placeId;
}

async function propose(
  t: Backend,
  placeId: Id<"places">,
  source: "editor" | "official" | "overture" | "foursquare",
  group: { field: string } & Record<string, unknown>,
  observedAt = 10,
  sourceUrl?: string,
) {
  return await t.mutation(internal.placeProvenance.propose, {
    placeId,
    source,
    observedAt,
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    ref: `${source}:${placeId}`,
    groups: [group],
  });
}

async function confirmWebsite(
  t: Backend,
  placeId: Id<"places">,
  website: string,
) {
  const venue = await t.query(internal.placeEditor.venue, { placeId });
  return await t.mutation(internal.placeEditor.saveFacts, {
    placeId,
    revision: venue!.revision,
    sourceUrl: website,
    facts: { website: { url: website, checkedOfficial: true } },
  });
}

function serveLater() {
  let arrived = () => {};
  let release = () => {};
  const arrival = new Promise<void>((resolve) => (arrived = resolve));
  const body = new Promise<string>((resolve) => {
    release = () => resolve(htmlOf(restaurant(DETAILS)));
  });
  agent
    .get(new URL(SITE).origin)
    .intercept({ method: "GET", path: "/" })
    .reply(
      200,
      () => {
        arrived();
        return body as unknown as string;
      },
      { headers: { "content-type": "text/html; charset=utf-8" } },
    );
  return { arrival, release };
}

const preview = async (t: Backend, placeId: Id<"places">) =>
  await t.action(internal.placeEnrichmentPage.preview, { placeId });

const apply = async (t: Backend, placeId: Id<"places">, confirmation: string) =>
  await t.action(internal.placeEnrichmentPage.apply, { placeId, confirmation });

async function planned(t: Backend, placeId: Id<"places">) {
  const shown = await preview(t, placeId);
  if ("problem" in shown) throw new Error(shown.problem);
  return {
    ...shown,
    outcomes: Object.fromEntries(
      shown.groups.map(({ field, outcome }) => [field, outcome]),
    ),
  };
}

async function confirmed(t: Backend, placeId: Id<"places">) {
  const { confirmation } = await planned(t, placeId);
  if (confirmation === undefined) throw new Error("Nothing to write");
  vi.advanceTimersByTime(MINUTE);
  return confirmation;
}

const everything = async (t: Backend) =>
  await t.run(async (ctx) => ({
    places: await ctx.db.query("places").collect(),
    details: await ctx.db.query("placeDetails").collect(),
    sources: await ctx.db.query("placeFieldSources").collect(),
    expirations: await ctx.db.query("placeFieldExpirations").collect(),
    reviews: await ctx.db.query("placeMatchReviews").collect(),
    scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
  }));

const detailsOf = async (t: Backend) => (await everything(t)).details[0];

describe("the switch", () => {
  it.each([undefined, "", "true", "WRITE", "off"])(
    "fetches and writes nothing when the mode is %s",
    async (mode) => {
      const t = newConvexTest();
      const placeId = await addVenue(t);
      servePage();
      const confirmation = await confirmed(t, placeId);
      vi.stubEnv("PLACE_ENRICHMENT_MODE", mode);
      requests = [];
      const before = await everything(t);
      const disabled = { problem: "disabled" };
      expect(await preview(t, placeId)).toEqual(disabled);
      expect(await apply(t, placeId, confirmation)).toEqual(disabled);
      const observed = { observedAt: Date.now(), facts: { walkIns: true } };
      expect(
        await t.mutation(internal.placeEnrichment.write, {
          placeId,
          confirmation,
          ...observed,
        }),
      ).toEqual(disabled);
      expect(requests).toEqual([]);
      expect(await everything(t)).toEqual(before);
    },
  );

  it("previews but does not fetch or write for an apply in preview mode", async () => {
    vi.stubEnv("PLACE_ENRICHMENT_MODE", "preview");
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage();
    const confirmation = await confirmed(t, placeId);
    expect(await apply(t, placeId, confirmation)).toEqual({
      problem: "disabled",
    });
    expect(requests).toHaveLength(1);
  });
});

describe("a preview", () => {
  it("shows what would change and writes nothing", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    const before = await everything(t);
    servePage({ ...DETAILS, priceRange: "$$" });
    const shown = await planned(t, placeId);
    expect(shown).toMatchObject({
      url: SITE,
      outcomes: { hours: "change", booking: "change" },
      readAt: NOW,
      unreadable: ["priceLevel"],
      rejections: [],
      confirmation: expect.stringMatching(/^\d+-[0-9a-f]{64}$/),
    });
    expect(await everything(t)).toEqual(before);
  });

  it("offers no confirmation when there is nothing to write", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage({});
    const shown = await preview(t, placeId);
    expect(shown).toMatchObject({ groups: [] });
    expect(shown).not.toHaveProperty("confirmation");
  });
});

describe("the approved website", () => {
  const refused = async (t: Backend, placeId: Id<"places">) => {
    const result = await preview(t, placeId);
    expect(requests).toEqual([]);
    return "problem" in result ? result.problem : "read";
  };

  it("accepts a website that the venue editor confirmed", async () => {
    const t = newConvexTest();
    const other = "https://old.example/";
    const placeId = await addVenue(t, {}, { website: other, approve: "" });
    expect(await refused(t, placeId)).toBe("website_not_approved");
    expect(await confirmWebsite(t, placeId, SITE)).toMatchObject({
      kind: "saved",
    });
    servePage();
    expect(await planned(t, placeId)).toHaveProperty("confirmation");
  });

  it("needs an editor's lock on that exact address", async () => {
    const t = newConvexTest();
    const bare = await t.run(
      async (ctx) =>
        await ctx.db.insert("places", { ...CASA, status: "live", addedAt: 1 }),
    );
    expect(await refused(t, bare)).toBe("no_website");
    await propose(
      t,
      bare,
      "official",
      { field: "contact", website: SITE },
      5,
      SITE,
    );
    expect(await refused(t, bare)).toBe("website_not_approved");
    await propose(t, bare, "editor", {
      field: "contact",
      phone: "+351210000000",
    });
    expect(await refused(t, bare)).toBe("website_not_approved");
    await propose(
      t,
      bare,
      "editor",
      { field: "contact", website: SITE },
      11,
      SITE,
    );
    servePage({});
    expect(await preview(t, bare)).toHaveProperty("groups");
    requests = [];
    await propose(
      t,
      bare,
      "editor",
      { field: "contact", website: "https://new.example/" },
      12,
    );
    expect(await refused(t, bare)).toBe("website_not_approved");
  });

  it.each([
    "http://casa-exemplo.example/",
    "https://www.instagram.com/casaexemplo",
    "https://m.facebook.com/casaexemplo",
    "https://linktr.ee/casaexemplo",
    "https://www.thefork.pt/casa",
    "https://www.tripadvisor.co.uk/casa",
    "https://www.google.pt/maps/place/casa",
    "https://wa.me/351210000000",
    "https://resy.com/casa",
    "https://www.quandoo.pt/casa",
    "https://resy.com./casa",
    "https://x.com./casa",
    "https://casa-exemplo.example:8443/",
  ])("does not read %s even when it is approved", async (website) => {
    const t = newConvexTest();
    const placeId = await addVenue(t, {}, { website });
    expect(await refused(t, placeId)).toBe("website_not_supported");
  });

  it("reads only a current, open and undisputed venue", async () => {
    const t = newConvexTest();
    const other = await addVenue(t);
    const problems = async (fields: Partial<Doc<"places">>) =>
      await refused(t, await addVenue(t, fields));
    expect(await problems({ mergedInto: other, status: "hidden" })).toBe(
      "merged",
    );
    expect(await problems({ status: "hidden" })).toBe("hidden");
    expect(await problems({ operatingStatus: "closed" })).toBe("not_operating");
    expect(await problems({ operatingStatus: "temporarily_closed" })).toBe(
      "not_operating",
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("placeMatchReviews", {
        reason: "value_conflict",
        placeIds: [other],
        placeId: other,
        field: "point",
        status: "open",
        createdAt: 1,
      });
    });
    expect(await refused(t, other)).toBe("venue_in_dispute");
    await t.run(async (ctx) => await ctx.db.delete(other));
    expect(await refused(t, other)).toBe("not_found");
  });
});

describe("the page", () => {
  const html = { "content-type": "text/html" };

  it.each<[string, string | Buffer, Parameters<typeof serve>[1], string]>([
    [
      "a redirect to another site",
      "",
      { status: 302, headers: { location: "https://other.example/" } },
      "redirect_limit",
    ],
    [
      "a redirect on the same site",
      "",
      { status: 301, headers: { location: "/en" } },
      "redirect_limit",
    ],
    ["a missing page", "", { status: 404 }, "http_error"],
    [
      "a PDF",
      "%PDF",
      { headers: { "content-type": "application/pdf" } },
      "unsupported_content_type",
    ],
    ["no content type", "<html>", { headers: {} }, "unsupported_content_type"],
    [
      "a page over one megabyte",
      Buffer.alloc(1024 * 1024 + 1, " "),
      { headers: html },
      "response_too_large",
    ],
    ["a page with no data", "<p>Open daily</p>", {}, "no_data"],
    ["a broken page", htmlOf("{"), {}, "malformed_data"],
    [
      "another venue",
      htmlOf(restaurant({ name: "Casa Outra" })),
      {},
      "another_venue",
    ],
    [
      "two branches",
      htmlOf(restaurant(), restaurant({ name: "Casa Exemplo Porto" })),
      {},
      "several_venues",
    ],
  ])("refuses %s after one request", async (_name, body, options, problem) => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    const before = await everything(t);
    serve(body, options);
    expect(await preview(t, placeId)).toEqual({ problem });
    expect(requests).toHaveLength(1);
    expect(await everything(t)).toEqual(before);
  });

  it("keeps the address and the content out of the logs", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage({ ...DETAILS, secretField: "do not log" });
    servePage({ ...DETAILS, secretField: "do not log" });
    await apply(t, placeId, await confirmed(t, placeId));
    serve(htmlOf(restaurant({ name: "do not log" })));
    await preview(t, placeId);
    const all = logs.join("\n");
    expect(all).toContain("place_enrichment_written");
    expect(all).toContain("another_venue");
    expect(all).not.toMatch(/casa|exemplo|example|menu|https?:|do not log/i);
  });
});

describe("the timezone of the hours", () => {
  async function city(t: Backend, timezone: string, mergedInto?: Id<"cities">) {
    return await t.run(
      async (ctx) =>
        await ctx.db.insert("cities", {
          name: "Lisbon",
          countryCode: "PT",
          lat: CASA.lat,
          lng: CASA.lng,
          timezone,
          addedAt: 1,
          ...(mergedInto === undefined ? {} : { mergedInto }),
        }),
    );
  }

  it("falls back to the surviving city, and refuses hours without one", async () => {
    const t = newConvexTest();
    const lisbon = await city(t, "Europe/Lisbon");
    const old = await city(t, "Nowhere/Old", lisbon);
    const placed = await addVenue(t, { timezone: undefined, cityId: old });
    servePage();
    expect((await planned(t, placed)).outcomes).toHaveProperty("hours");
    const nowhere = await addVenue(t, { timezone: undefined });
    servePage();
    const shown = await planned(t, nowhere);
    expect(shown.outcomes).toEqual({ booking: "change" });
    expect(shown.rejections).toEqual([
      { field: "hours", reason: "timezone_unknown" },
    ]);
  });
});

describe("a write", () => {
  it("stores exactly what the preview showed, as official", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage();
    const shown = await planned(t, placeId);
    vi.advanceTimersByTime(MINUTE);
    servePage();
    const started = Date.now();
    expect(await apply(t, placeId, shown.confirmation!)).toEqual({
      written: ["hours", "booking"],
    });
    const { places, details, sources, reviews, scheduled } =
      await everything(t);
    expect(details[0]).toMatchObject(
      Object.assign({}, ...shown.groups.map(({ proposed }) => proposed)),
    );
    expect(details[0].website).toBe(SITE);
    expect(places[0].status).toBe("catalog");
    for (const field of ["hours", "booking"]) {
      const row = sources.find((source) => source.field === field);
      expect(row).toMatchObject({
        source: "official",
        sourceUrl: SITE,
        observedAt: started,
      });
      expect(row).not.toHaveProperty("locked");
      expect(row).not.toHaveProperty("refreshAt");
    }
    expect(reviews).toEqual([]);
    expect(scheduled).toEqual([]);
  });

  it("writes once for one confirmation", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage();
    const confirmation = await confirmed(t, placeId);
    servePage();
    await apply(t, placeId, confirmation);
    const after = await everything(t);
    vi.advanceTimersByTime(MINUTE);
    servePage();
    expect(await apply(t, placeId, confirmation)).toEqual({
      problem: "changed_since_preview",
    });
    expect(await everything(t)).toEqual(after);
  });

  it("only confirms the date when the same facts are read again", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    for (const outcome of ["change", "confirm"]) {
      servePage();
      const shown = await planned(t, placeId);
      expect(shown.outcomes).toEqual({ hours: outcome, booking: outcome });
      vi.advanceTimersByTime(MINUTE);
      const before = await detailsOf(t);
      servePage();
      const started = Date.now();
      await apply(t, placeId, shown.confirmation!);
      const { details, sources } = await everything(t);
      if (outcome === "confirm") expect(details[0]).toEqual(before);
      expect(sources.find(({ field }) => field === "hours")?.observedAt).toBe(
        started,
      );
    }
  });

  it.each(["preview", "apply"])(
    "stops when the approved website changes while a %s reads the old one",
    async (step) => {
      const t = newConvexTest();
      const placeId = await addVenue(t);
      servePage();
      const confirmation = await confirmed(t, placeId);
      const { arrival, release } = serveLater();
      const reading =
        step === "preview"
          ? preview(t, placeId)
          : apply(t, placeId, confirmation);
      await arrival;
      expect(
        await confirmWebsite(t, placeId, "https://new.example/"),
      ).toMatchObject({ kind: "saved" });
      const before = await everything(t);
      release();
      expect(await reading).toEqual({ problem: "changed_during_read" });
      expect(await everything(t)).toEqual(before);
    },
  );

  it.each([
    { acceptsReservations: [false, "https://book.example/casa"] },
    {
      acceptsReservations: [true, false],
      potentialAction: {
        "@type": "ReserveAction",
        target: "https://book.example/casa",
      },
    },
  ])("never stores a link the page contradicts: %o", async (fields) => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    const before = await everything(t);
    servePage(fields);
    const shown = await planned(t, placeId);
    expect(shown).toMatchObject({
      groups: [],
      unreadable: ["booking", "reservations"],
    });
    expect(shown).not.toHaveProperty("confirmation");
    servePage(fields);
    expect(await apply(t, placeId, `${NOW}-${"0".repeat(64)}`)).toEqual({
      problem: "changed_since_preview",
    });
    expect(await everything(t)).toEqual(before);
  });

  it("waits for an open merge", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage();
    const confirmation = await confirmed(t, placeId);
    const mergeId = await t.run(
      async (ctx) =>
        await ctx.db.insert("placeMerges", {
          survivorId: placeId,
          loserId: placeId,
          keep: [],
          reason: "Same venue",
          confirmation: "a",
          state: "links",
          moved: [],
          replaced: [],
          redirects: [],
          linkSource: 0,
          results: {},
          startedAt: 1,
          updatedAt: 1,
        }),
    );
    const before = await everything(t);
    servePage();
    await expect(apply(t, placeId, confirmation)).rejects.toThrow(
      "has not finished",
    );
    expect(await everything(t)).toEqual(before);
    await t.run(
      async (ctx) => await ctx.db.patch(mergeId, { state: "completed" }),
    );
    servePage();
    expect(await apply(t, placeId, confirmation)).toHaveProperty("written");
  });

  it("refuses a page that changed after the preview", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage();
    const confirmation = await confirmed(t, placeId);
    const before = await everything(t);
    servePage({ ...DETAILS, menu: "/new-menu" });
    expect(await apply(t, placeId, confirmation)).toEqual({
      problem: "changed_since_preview",
    });
    expect(await everything(t)).toEqual(before);
  });

  it("refuses a preview that is old, future or invented, before any request", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage();
    const confirmation = await confirmed(t, placeId);
    requests = [];
    const digest = confirmation.split("-")[1];
    for (const [token, problem] of [
      ["yes", "invalid_confirmation"],
      [`${Date.now() + MINUTE}-${digest}`, "stale_preview"],
    ])
      expect(await apply(t, placeId, token)).toEqual({ problem });
    vi.advanceTimersByTime(31 * MINUTE);
    expect(await apply(t, placeId, confirmation)).toEqual({
      problem: "stale_preview",
    });
    expect(requests).toEqual([]);
    servePage();
    expect(await apply(t, placeId, `${Date.now() - 1}-${digest}`)).toEqual({
      problem: "changed_since_preview",
    });
  });

  it("refuses a confirmation for another venue", async () => {
    const t = newConvexTest();
    const first = await addVenue(t);
    const second = await addVenue(t);
    servePage();
    const confirmation = await confirmed(t, first);
    servePage();
    expect(await apply(t, second, confirmation)).toEqual({
      problem: "changed_since_preview",
    });
  });

  it("checks the reading time and the facts again in the transaction", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    servePage({ acceptsReservations: true });
    const confirmation = await confirmed(t, placeId);
    const write = async (observedAt: number, facts: unknown) =>
      await t.mutation(internal.placeEnrichment.write, {
        placeId,
        confirmation,
        observedAt,
        facts,
      });
    const facts = { reservations: "accepted" };
    vi.advanceTimersByTime(10 * MINUTE);
    for (const observedAt of [
      Date.now() + 1,
      Date.now() - 6 * MINUTE,
      NaN,
      NOW,
    ])
      expect(await write(observedAt, facts)).toEqual({
        problem: "stale_reading",
      });
    for (const other of [
      { reservations: "not_taken" },
      { ...facts, walkIns: true },
      { reservations: "often" },
      null,
    ])
      expect(await write(Date.now(), other)).toEqual({
        problem: "changed_since_preview",
      });
    expect(await write(Date.now(), facts)).toEqual({ written: ["booking"] });
  });

  it.each<
    [
      string,
      (t: Backend, placeId: Id<"places">) => Promise<unknown>,
      string | string[],
    ]
  >([
    ["nothing changes", async () => {}, ["hours", "booking"]],
    [
      "the venue is hidden",
      (t, id) => t.run((ctx) => ctx.db.patch(id, { status: "hidden" })),
      "hidden",
    ],
    [
      "the venue closes",
      (t, id) =>
        t.run((ctx) => ctx.db.patch(id, { operatingStatus: "closed" })),
      "not_operating",
    ],
    [
      "the venue is renamed",
      (t, id) => t.run((ctx) => ctx.db.patch(id, { aliases: ["Casa"] })),
      "changed_since_preview",
    ],
    [
      "the timezone changes",
      (t, id) =>
        t.run((ctx) => ctx.db.patch(id, { timezone: "Atlantic/Azores" })),
      "changed_since_preview",
    ],
    [
      "the editor changes the website",
      (t, id) =>
        propose(
          t,
          id,
          "editor",
          { field: "contact", website: "https://new.example/" },
          20,
          "https://new.example/",
        ),
      "changed_since_preview",
    ],
    [
      "the editor withdraws the approval",
      (t, id) =>
        propose(
          t,
          id,
          "editor",
          { field: "contact", website: SITE },
          20,
          "https://notes.example/",
        ),
      "website_not_approved",
    ],
    [
      "an editor locks the hours",
      (t, id) =>
        propose(t, id, "editor", {
          field: "hours",
          hours: { weekly: [{ day: 1, ranges: [{ opens: 60, closes: 120 }] }] },
        }),
      "changed_since_preview",
    ],
  ])(
    "checks again when %s after the page was read",
    async (_name, change, result) => {
      const t = newConvexTest();
      const placeId = await addVenue(t);
      const expected =
        typeof result === "string" ? { problem: result } : { written: result };
      servePage();
      const confirmation = await confirmed(t, placeId);
      await change(t, placeId);
      const before = await everything(t);
      const { facts } = readOfficialFacts(
        [JSON.stringify(restaurant(DETAILS))],
        CASA,
        { pageUrl: SITE, today: "2026-12-20" },
      ) as OfficialFacts;
      expect(
        await t.mutation(internal.placeEnrichment.write, {
          placeId,
          confirmation,
          observedAt: Date.now(),
          facts,
        }),
      ).toEqual(expected);
      if ("problem" in expected) expect(await everything(t)).toEqual(before);
    },
  );
});

describe("what is already stored", () => {
  it("leaves a locked group alone and writes the others", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    await propose(t, placeId, "editor", { field: "booking", walkIns: false });
    servePage({
      ...DETAILS,
      amenityFeature: { name: "Walk-ins", value: true },
    });
    const shown = await planned(t, placeId);
    expect(shown.outcomes).toEqual({
      hours: "change",
      booking: "refuse_locked",
    });
    vi.advanceTimersByTime(MINUTE);
    servePage({
      ...DETAILS,
      amenityFeature: { name: "Walk-ins", value: true },
    });
    expect(await apply(t, placeId, shown.confirmation!)).toEqual({
      written: ["hours"],
    });
    const stored = await detailsOf(t);
    expect(stored.walkIns).toBe(false);
    expect(stored).not.toHaveProperty("menuUrl");
  });

  const wheelchair = { name: "Wheelchair accessible entrance", value: true };
  const restroom = { name: "Accessible restroom", value: true };

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "an accessibility flag",
      {
        field: "attributes",
        accessibility: { stepFreeEntrance: true, accessibleRestroom: false },
      },
      { amenityFeature: wheelchair },
    ],
    [
      "a diet",
      { field: "attributes", dietary: ["halal", "vegan"] },
      { suitableForDiet: "VeganDiet" },
    ],
    [
      "another value of the group",
      { field: "attributes", visitMinutes: { min: 30, max: 60 } },
      { amenityFeature: wheelchair },
    ],
    [
      "the name of the booking service",
      {
        field: "booking",
        booking: { url: "https://book.example/", provider: "Book" },
      },
      { acceptsReservations: "https://book.example/" },
    ],
    [
      "a coming exception",
      {
        field: "hours",
        hours: {
          weekly: [{ day: 2, ranges: [{ opens: 720, closes: 900 }] }],
          exceptions: [{ date: "2026-12-25", ranges: [] }],
        },
      },
      { openingHoursSpecification: WEEK },
    ],
  ])(
    "does not lose %s to a page that leaves it out",
    async (_name, group, page) => {
      const t = newConvexTest();
      const placeId = await addVenue(t);
      await propose(
        t,
        placeId,
        "official",
        group as { field: string },
        11,
        SITE,
      );
      servePage(page);
      const shown = await planned(t, placeId);
      expect(shown.outcomes).toEqual({
        [group.field as string]: "refuse_partial_group",
      });
      expect(shown).not.toHaveProperty("confirmation");
    },
  );

  it("adds to and corrects a group the page covers", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    await propose(t, placeId, "official", {
      field: "attributes",
      accessibility: { stepFreeEntrance: false },
    });
    await propose(t, placeId, "official", {
      field: "hours",
      hours: {
        weekly: [{ day: 2, ranges: [{ opens: 720, closes: 900 }] }],
        exceptions: [{ date: "2026-12-01", ranges: [] }],
      },
    });
    const page = {
      openingHoursSpecification: WEEK,
      amenityFeature: [wheelchair, restroom],
    };
    servePage(page);
    const confirmation = await confirmed(t, placeId);
    servePage(page);
    await apply(t, placeId, confirmation);
    const stored = await detailsOf(t);
    expect(stored.accessibility).toEqual({
      stepFreeEntrance: true,
      accessibleRestroom: true,
    });
    expect(stored.hours?.weekly).toHaveLength(6);
    expect(stored.hours).not.toHaveProperty("exceptions");
  });

  it("does not take over open data it does not fully cover", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(placeId, { features: ["scenic_view"] });
      await ctx.db.insert("placeFieldSources", {
        placeId,
        field: "attributes",
        source: "overture",
        observedAt: 5,
      });
    });
    servePage({ amenityFeature: wheelchair });
    expect((await planned(t, placeId)).outcomes).toEqual({
      attributes: "refuse_partial_group",
    });
  });

  it("does not settle an open conflict", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("placeMatchReviews", {
        reason: "value_conflict",
        placeIds: [placeId],
        placeId,
        field: "booking",
        proposedSource: "foursquare",
        proposedObservedAt: 5,
        status: "open",
        createdAt: 1,
      });
    });
    servePage({ acceptsReservations: true });
    expect((await planned(t, placeId)).outcomes).toEqual({
      booking: "refuse_open_conflict",
    });
  });

  it("does not replace a newer reading or bring back an expired one", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    await propose(
      t,
      placeId,
      "official",
      { field: "booking", reservations: "not_taken" },
      NOW + MINUTE,
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("placeFieldExpirations", {
        placeId,
        field: "hours",
        source: "official",
        observedAt: NOW + MINUTE,
      });
    });
    servePage();
    const shown = await planned(t, placeId);
    expect(shown.outcomes).toEqual({
      hours: "refuse_stale_observation",
      booking: "refuse_stale_observation",
    });
  });
});

describe("the category a page names", () => {
  const museum = { ...DETAILS, "@type": "Museum" };

  it("is shown for review and never written", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t, { kind: "food" });
    servePage(museum);
    const { category, confirmation } = await planned(t, placeId);
    expect(category).toEqual({
      stated: ["Museum"],
      current: "food",
      suggested: "activities",
    });
    vi.advanceTimersByTime(MINUTE);
    servePage(museum);
    expect(await apply(t, placeId, confirmation!)).toEqual({
      written: ["hours", "booking"],
    });
    const { places, sources } = await everything(t);
    expect(places[0]).toMatchObject({ kind: "food", status: "catalog" });
    expect(sources.map(({ field }) => field).sort()).toEqual([
      "booking",
      "contact",
      "hours",
    ]);
  });

  it("is not questioned after an editor chose it", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    await propose(t, placeId, "editor", { field: "type", kind: "food" });
    servePage(museum);
    expect(await planned(t, placeId)).not.toHaveProperty("category");
  });
});

describe("the read limit", () => {
  const throttled = {
    problem: "throttled",
    retryAfterMs: expect.any(Number),
  };

  it("holds back a fourth quick read of one site, and recovers", async () => {
    const t = newConvexTest();
    const placeId = await addVenue(t);
    for (let i = 0; i < 3; i++) {
      servePage();
      expect(await preview(t, placeId)).toHaveProperty("groups");
    }
    const confirmation = `${Date.now()}-${"0".repeat(64)}`;
    vi.advanceTimersByTime(1);
    expect(await preview(t, placeId)).toEqual(throttled);
    expect(await apply(t, placeId, confirmation)).toEqual(throttled);
    expect(requests).toHaveLength(3);
    vi.advanceTimersByTime(MINUTE);
    servePage();
    expect(await preview(t, placeId)).toHaveProperty("groups");
  });

  it("counts www and a trailing dot as the same site, and limits all sites together", async () => {
    const t = newConvexTest();
    const reserve = (url: string) =>
      t.mutation(internal.placeEnrichment.reserveRead, { url });
    for (const url of [
      "https://a.example/lisbon",
      "https://www.a.example/porto",
      "https://A.example./",
    ])
      expect(await reserve(url)).toBeNull();
    expect(await reserve("https://a.example/")).toBeGreaterThan(0);
    for (let i = 0; i < 7; i++)
      expect(await reserve(`https://site-${i}.example/`)).toBeNull();
    expect(await reserve("https://another.example/")).toBeGreaterThan(0);
  });
});
