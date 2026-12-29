import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { newConvexTest, signedInUser } from "./test.setup";

type Venue = {
  name: string;
  at: [number, number];
  town: string;
  region?: string;
  code?: string;
  district?: string;
  country: string;
  isTown?: boolean;
};

const venue = (
  name: string,
  at: [number, number],
  town: string,
  country: string,
  region?: string,
): Venue => ({ name, at, town, country, region });

const LISBON = [
  venue("Rocco", [38.711, -9.141], "Lisbon", "PT"),
  venue("Picapau", [38.713, -9.146], "Lisbon", "PT"),
  venue("Alba", [38.716, -9.139], "Lisbon", "PT"),
];
const CAPELA = venue("Capela dos Ossos", [38.5687, -7.9087], "Évora", "PT");

function apple(venues: Venue[], home = "PT") {
  const requests: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/v1/token")
        return Response.json({ accessToken: "maps", expiresInSeconds: 1800 });
      if (url.pathname === "/v1/reverseGeocode")
        return Response.json({ results: [{ countryCode: home }] });
      requests.push(url);
      const asked = (url.searchParams.get("q") ?? "").toLowerCase();
      const only = url.searchParams.get("limitToCountries");
      return Response.json({
        results: venues
          .filter(({ name }) =>
            asked.startsWith(name.toLowerCase().split(" ")[0]),
          )
          .filter(({ country }) => only === null || country === only)
          .map(({ name, at: [latitude, longitude], ...place }) => ({
            name,
            id: `${name} ${place.town}`,
            ...(place.isTown ? {} : { poiCategory: "Restaurant" }),
            countryCode: place.country,
            structuredAddress: {
              locality: place.town,
              subLocality: place.district,
              administrativeArea: place.region,
              administrativeAreaCode: place.code,
              ...(place.isTown ? {} : { thoroughfare: "Main Street" }),
            },
            coordinate: { latitude, longitude },
          })),
      });
    }),
  );
  return requests;
}

async function save(fields: Partial<Doc<"items">>) {
  const t = newConvexTest();
  const { userId, t: owner } = await signedInUser(t, { pro: true });
  const itemId = await t.run((ctx) =>
    ctx.db.insert("items", {
      userId,
      type: "link",
      url: "https://www.tiktok.com/@someone/video/1",
      status: "ready",
      tags: [],
      searchText: "",
      processingRunId: "run-1",
      ...fields,
    }),
  );
  const look = async () => {
    await t.action(internal.placePins.locateItem, { itemId });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    const editor = await owner.query(api.placeCorrections.getPlaces, {
      itemId,
    });
    return {
      pins: Object.fromEntries(
        (item?.placePins ?? []).map((pin) => [pin.name, pin.appleId]),
      ),
      cities: Object.fromEntries(
        (item?.placePins ?? []).map((pin) => [pin.name, pin.city]),
      ),
      listed: editor?.places.map(({ name }) => name),
    };
  };
  return { t, itemId, look };
}

const clue = (name: string, location: string) => ({
  placeLocations: [{ name, location }],
});

beforeEach(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  vi.stubEnv("APPLE_MAPS_PRIVATE_KEY", btoa(String.fromCharCode(...der)));
  vi.stubEnv("APPLE_MAPS_KEY_ID", "KEY1");
  vi.stubEnv("APPLE_MAPS_TEAM_ID", "TEAM1");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a one-city video that also names a distant place", () => {
  const names = ["Rocco", "Picapau", "Alba", "Capela dos Ossos"];
  const day = { cities: ["Lisbon"], places: names };

  it.each([
    ["a town", clue("Capela dos Ossos", "Évora")],
    ["a street and town", clue("Capela dos Ossos", "Praça 1º de Maio, Évora")],
    ["a town and country", clue("Capela dos Ossos", "Évora, Portugal")],
    [
      "a town after its name",
      { places: [...names.slice(0, 3), "Capela dos Ossos, Évora"] },
    ],
  ])(
    "pins a day trip the video places in %s, and keeps it",
    async (_case, stated) => {
      apple([...LISBON, CAPELA]);
      const { look } = await save({ ...day, ...stated });
      const first = await look();
      const trip = Object.keys(first.pins).find((name) =>
        name.startsWith("Capela"),
      );
      expect(first.pins[trip ?? ""]).toBe("Capela dos Ossos Évora");
      expect(first.cities).toMatchObject({ Rocco: "Lisbon", [trip!]: "Évora" });
      expect((await look()).pins).toEqual(first.pins);
    },
  );

  it("pins a place the video puts in another country beside pins already there", async () => {
    apple([
      ...LISBON,
      venue("Jemaa el-Fnaa", [31.6258, -7.9891], "Marrakesh", "MA"),
    ]);
    const { look } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Picapau", "Alba", "Jemaa el-Fnaa"],
      ...clue("Jemaa el-Fnaa", "Morocco"),
    });
    expect((await look()).cities).toMatchObject({
      "Jemaa el-Fnaa": "Marrakesh",
    });
  });

  it.each([
    ["nothing", {}],
    ["only a street", clue("Capela dos Ossos", "Praça 1º de Maio")],
    ["the city itself", clue("Capela dos Ossos", "Alfama, Lisbon, Portugal")],
    ["only the country it is already in", clue("Capela dos Ossos", "Portugal")],
    ["a different town", clue("Capela dos Ossos", "Faro")],
  ])(
    "leaves a distant same-name match off the map when the video states %s",
    async (_case, stated) => {
      apple([...LISBON, CAPELA]);
      const { look } = await save({ ...day, ...stated });
      const result = await look();
      expect(Object.keys(result.pins)).toEqual(["Rocco", "Picapau", "Alba"]);
      expect(result.pins).not.toHaveProperty("Capela dos Ossos");
      expect(result.listed).toContain("Capela dos Ossos");
    },
  );

  it.each([
    "Lisbon, then Évora. Capela dos Ossos and Rocco were great",
    "Do not confuse it with Capela dos Ossos in Évora",
  ])(
    "does not take a town from the caption's text alone: %s",
    async (content) => {
      apple([...LISBON, CAPELA]);
      const { look } = await save({ ...day, content });
      expect((await look()).pins).not.toHaveProperty("Capela dos Ossos");
    },
  );

  it("does not guess between two towns of the stated name", async () => {
    apple([
      ...LISBON,
      venue("Micho", [41.5, -8.4], "Vila Nova", "PT"),
      venue("Micho", [37.1, -8.2], "Vila Nova", "PT"),
    ]);
    const { look } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Picapau", "Alba", "Micho"],
      ...clue("Micho", "Vila Nova"),
    });
    expect((await look()).pins).not.toHaveProperty("Micho");
  });

  it.each([
    ["Faro, Algarve", "Lagos", "Algarve"],
    ["Springfield, Illinois", "Chicago", "Illinois"],
  ])(
    "does not take a match elsewhere in the region for %s",
    async (location, town, region) => {
      apple([...LISBON, venue("Micho", [37.09, -8.67], town, "PT", region)]);
      const { look } = await save({
        cities: ["Lisbon"],
        places: ["Rocco", "Picapau", "Alba", "Micho"],
        ...clue("Micho", location),
      });
      expect((await look()).pins).not.toHaveProperty("Micho");
    },
  );

  describe("when Apple's two searches disagree", () => {
    const lookBoth = async (mixed: Venue[], poi: Venue[], clueFor: string) => {
      apple([...LISBON, ...mixed, ...poi]);
      const answer = globalThis.fetch;
      vi.stubGlobal("fetch", async (input: string) => {
        const url = new URL(input);
        if (!url.searchParams.has("resultTypeFilter")) return answer(input);
        const both = url.searchParams.get("resultTypeFilter") === "Poi,Address";
        const keep = [...LISBON, ...(both ? mixed : poi)].map(
          ({ name, town }) => `${name} ${town}`,
        );
        const { results } = await (await answer(input)).json();
        return Response.json({
          results: results.filter(({ id }: { id: string }) =>
            keep.includes(id),
          ),
        });
      });
      const { look } = await save({
        cities: ["Lisbon"],
        places: ["Rocco", "Picapau", "Alba", "Mak"],
        placePins: LISBON.map(({ name, at: [lat, lng] }) => ({
          name,
          lat,
          lng,
        })),
        ...clue("Mak", clueFor),
      });
      return (await look()).pins.Mak;
    };
    const near = venue("Mak", [38.712, -9.14], "Lisbon", "PT");
    const far = venue("Mak", [38.57, -7.91], "Évora", "PT");

    it("keeps a nearby match that only the second search finds", async () => {
      expect(await lookBoth([far], [near], "Belém")).toBe("Mak Lisbon");
      const belem = venue("Mak", [41.5, -8.4], "Belém", "PT");
      expect(await lookBoth([belem], [near], "Belém")).toBe("Mak Lisbon");
    });

    it("keeps a nearby address that only the first search finds", async () => {
      const belem = venue("Mak", [41.5, -8.4], "Belém", "PT");
      expect(
        await lookBoth([{ ...near, isTown: true }], [belem], "Belém"),
      ).toBe("Mak Lisbon");
    });

    it("prefers the exact name in the stated town over a longer name nearby", async () => {
      const cafe = venue("Mak Cafe", [38.712, -9.14], "Lisbon", "PT");
      expect(await lookBoth([far], [cafe], "Évora")).toBe("Mak Évora");
    });
  });

  it.each([
    ["Springfield, Illinois", {}],
    ["Springfield, IL", {}],
    ["Springfield, Illinois, USA", {}],
    ["Springfield, MA", { "Obed's": "Obed's Springfield" }],
    ["Springfield, Massachusetts", { "Obed's": "Obed's Springfield" }],
    ["State Street, Springfield", { "Obed's": "Obed's Springfield" }],
  ])(
    "takes the only same-named town for %s unless its state differs",
    async (location, pins) => {
      const inNewYork = ["Marcel", "Kidilum", "Odo"].map((name) =>
        venue(name, [40.73, -73.99], "New York", "US", "New York"),
      );
      apple(
        [
          ...inNewYork,
          {
            ...venue("Obed's", [42.1, -72.59], "Springfield", "US"),
            region: "Massachusetts",
            code: "MA",
          },
        ],
        "US",
      );
      const { look } = await save({
        cities: ["New York"],
        places: ["Marcel", "Kidilum", "Odo", "Obed's"],
        ...clue("Obed's", location),
      });
      const { Marcel, Kidilum, Odo, ...rest } = (await look()).pins;
      expect([Marcel, Kidilum, Odo]).not.toContain(undefined);
      expect(rest).toEqual(pins);
    },
  );

  it("does not hold a traditional region against a town Apple files elsewhere", async () => {
    apple([
      ...LISBON,
      venue("Capela dos Ossos", [38.5687, -7.9087], "Évora", "PT", "Évora"),
    ]);
    const { look } = await save({
      ...day,
      ...clue("Capela dos Ossos", "Évora, Alentejo"),
    });
    expect((await look()).cities).toMatchObject({
      "Capela dos Ossos": "Évora",
    });
  });

  it.each(["TX", "Texas", "Austin, TX"])(
    "keeps a stop found by its state when the video states %s",
    async (location) => {
      apple(
        [
          ...["Marcel", "Kidilum", "Odo"].map((name) =>
            venue(name, [40.73, -73.99], "New York", "US", "New York"),
          ),
          {
            ...venue("Mak", [30.27, -97.74], "Austin", "US", "Texas"),
            code: "TX",
          },
        ],
        "US",
      );
      const { look } = await save({
        cities: ["New York"],
        places: ["Marcel", "Kidilum", "Odo", "Mak"],
        ...clue("Mak", location),
      });
      expect((await look()).pins).toMatchObject({ Mak: "Mak Austin" });
    },
  );

  it("keeps a place found by its stated region as the save grows", async () => {
    apple([
      ...LISBON,
      venue("Praia Dona Ana", [37.09, -8.67], "Lagos", "PT", "Algarve"),
    ]);
    const { look } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Picapau", "Alba", "Praia Dona Ana"],
      ...clue("Praia Dona Ana", "Algarve"),
    });
    const first = await look();
    expect(first.cities).toMatchObject({ "Praia Dona Ana": "Algarve" });
    expect(await look()).toEqual(first);
  });

  it.each(["Soho", "Soho, London", "12 Dean Street"])(
    "does not keep a stored pin in another city because of the clue %s",
    async (location) => {
      apple(
        ["Padella", "Brat", "Kiln", "Mak"].map((name) =>
          venue(name, [51.51, -0.12], "London", "GB"),
        ),
        "GB",
      );
      const { look } = await save({
        cities: ["London"],
        places: ["Padella", "Brat", "Kiln", "Mak"],
        placePins: [{ name: "Mak", lat: 48.86, lng: 2.35, city: "Paris" }],
        ...clue("Mak", location),
      });
      await look();
      expect((await look()).pins).toMatchObject({ Mak: "Mak London" });
    },
  );

  it("does not take a town of the same name in another country", async () => {
    apple(
      [
        venue("Dishoom", [37.54, -77.43], "Richmond", "US", "Virginia"),
        ...["Padella", "Brat", "Kiln"].map((name) =>
          venue(name, [51.51, -0.12], "London", "GB"),
        ),
      ],
      "GB",
    );
    const { look } = await save({
      cities: ["London"],
      places: ["Padella", "Brat", "Kiln", "Dishoom"],
      ...clue("Dishoom", "Richmond"),
    });
    expect((await look()).pins).not.toHaveProperty("Dishoom");
  });

  it("picks the stated state over another town of the same name, and guesses neither without it", async () => {
    const inNewYork = ["Marcel", "Kidilum", "Odo"].map((name) =>
      venue(name, [40.73, -73.99], "New York", "US", "New York"),
    );
    const springfield = [
      venue("Obed's", [42.1, -72.59], "Springfield", "US", "Massachusetts"),
      venue("Obed's", [39.78, -89.65], "Springfield", "US", "Illinois"),
    ];
    const fields = {
      cities: ["New York"],
      places: ["Marcel", "Kidilum", "Odo", "Obed's"],
    };
    apple([...inNewYork, ...springfield], "US");
    const stated = await save({
      ...fields,
      ...clue("Obed's", "Springfield, Illinois"),
    });
    await stated.look();
    const item = await stated.t.run((ctx) => ctx.db.get(stated.itemId));
    expect(item?.placePins?.at(-1)).toMatchObject({ lat: 39.78 });
    const vague = await save({ ...fields, ...clue("Obed's", "Springfield") });
    expect((await vague.look()).pins).not.toHaveProperty("Obed's");
  });

  it("prefers the place in the stated country over a nearby namesake", async () => {
    apple([
      ...LISBON,
      venue("Nomad", [38.712, -9.14], "Lisbon", "PT"),
      venue("Nomad", [31.63, -7.99], "Marrakesh", "MA"),
    ]);
    const { look } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Picapau", "Alba", "Nomad"],
      ...clue("Nomad", "Marrakesh, Morocco"),
    });
    expect((await look()).pins).toMatchObject({ Nomad: "Nomad Marrakesh" });
  });

  it.each([
    ["Hong Kong", "HK", "47 Parkes Street, Jordan"],
    ["Belfast", "GB", "Cathedral Quarter, Ireland"],
  ])(
    "keeps a nearby match in %s when Apple has nothing in the country a clue seems to name",
    async (city, home, location) => {
      const local = ["Aa", "Bb", "Cc", "Mak"];
      apple(
        local.map((name) => venue(name, [22.3, 114.17], city, home)),
        home,
      );
      const { look } = await save({
        cities: [city],
        places: local,
        ...clue("Mak", location),
      });
      expect((await look()).pins).toMatchObject({ Mak: `Mak ${city}` });
    },
  );

  it("does not swap a nearby match for a namesake in a town called like its neighbourhood", async () => {
    apple(
      [
        ...["Aa", "Bb", "Cc", "Mak"].map((name) =>
          venue(name, [38.9, -77.04], "Washington", "US"),
        ),
        venue("Mak", [30.63, -97.68], "Georgetown", "US"),
      ],
      "US",
    );
    const { look } = await save({
      cities: ["Washington"],
      places: ["Aa", "Bb", "Cc", "Mak"],
      ...clue("Mak", "Georgetown, USA"),
    });
    expect((await look()).pins).toMatchObject({ Mak: "Mak Washington" });
  });

  it("does not fall back to a nearby namesake when the search abroad fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    apple([...LISBON, venue("Nomad", [38.712, -9.14], "Lisbon", "PT")]);
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string) =>
      input.includes("limitToCountries")
        ? new Response("", { status: 503 })
        : answer(input),
    );
    const { look } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Picapau", "Alba", "Nomad"],
      ...clue("Nomad", "Marrakesh, Morocco"),
    });
    expect(Object.keys((await look()).pins)).toEqual([
      "Rocco",
      "Picapau",
      "Alba",
    ]);
  });

  it.each([
    ["two other places", ["Rocco", "Picapau", "Capela dos Ossos"]],
    ["one other place", ["Rocco", "Capela dos Ossos"]],
  ])(
    "pins and labels a day trip on the first lookup beside %s, and keeps it as the save grows",
    async (_case, places) => {
      apple([...LISBON, CAPELA]);
      const { t, itemId, look } = await save({
        cities: ["Lisbon"],
        places,
        ...clue("Capela dos Ossos", "Évora"),
      });
      expect((await look()).cities).toMatchObject({
        Rocco: "Lisbon",
        "Capela dos Ossos": "Évora",
      });
      await t.run((ctx) => ctx.db.patch(itemId, { places: names }));
      const grown = await look();
      expect(Object.keys(grown.pins).sort()).toEqual([...names].sort());
      expect(grown.cities).toMatchObject({ "Capela dos Ossos": "Évora" });
    },
  );

  it("pins a day trip added beside a single stored pin", async () => {
    apple([...LISBON, CAPELA]);
    const { look } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Capela dos Ossos"],
      placePins: [{ name: "Rocco", lat: 38.711, lng: -9.141, city: "Lisbon" }],
      ...clue("Capela dos Ossos", "Évora"),
    });
    expect((await look()).cities).toEqual({
      Rocco: "Lisbon",
      "Capela dos Ossos": "Évora",
    });
  });

  it.each([
    ["Hong Kong", "HK", "Jordan", "JO"],
    ["Paris", "FR", "Luxembourg", "LU"],
  ])(
    "keeps a nearby match in %s when its neighbourhood shares a country's name",
    async (city, home, area, other) => {
      const local = ["Aa", "Bb", "Cc", "Paul"];
      apple(
        [
          ...local.map((name) => venue(name, [48.85, 2.34], city, home)),
          venue("Paul", [49.61, 6.13], area, other),
        ],
        home,
      );
      const { look } = await save({
        cities: [city],
        places: local,
        ...clue("Paul", area),
      });
      expect((await look()).pins).toMatchObject({ Paul: `Paul ${city}` });
    },
  );

  it.each(
    ["reverseGeocode", "limitToCountries"].flatMap((step) =>
      [names, names.slice(1), names.slice(2)].map(
        (places) => [step, places] as const,
      ),
    ),
  )("asks again when Apple's %s fails for %s", async (step, places) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    apple([...LISBON, CAPELA]);
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string) =>
      input.includes(step) ? new Response("", { status: 503 }) : answer(input),
    );
    const { look } = await save({
      ...day,
      places: [...places],
      ...clue("Capela dos Ossos", "Évora"),
    });
    const failed = await look();
    expect(failed.pins).not.toHaveProperty("Capela dos Ossos");
    vi.stubGlobal("fetch", answer);
    expect((await look()).cities).toMatchObject({
      "Capela dos Ossos": "Évora",
    });
  });
});

describe("a video of a country, several cities or the world", () => {
  const ICHIRAN = [
    venue("Ichiran", [40.75, -73.98], "New York", "US"),
    venue("Ichiran", [33.59, 130.4], "Fukuoka", "JP"),
  ];

  it("matches a place inside the country the video is about", async () => {
    const requests = apple(ICHIRAN);
    const { look } = await save({
      places: ["Ichiran"],
      ...clue("Ichiran", "Japan"),
    });
    expect((await look()).pins).toEqual({ Ichiran: "Ichiran Fukuoka" });
    expect(requests[0].searchParams.get("limitToCountries")).toBe("JP");
  });

  it("does not guess between branches when only the country is known", async () => {
    apple([...ICHIRAN, venue("Ichiran", [35.66, 139.7], "Tokyo", "JP")]);
    const { look } = await save({
      places: ["Ichiran"],
      ...clue("Ichiran", "Japan"),
    });
    const result = await look();
    expect(result.pins).toEqual({});
    expect(result.listed).toEqual(["Ichiran"]);
  });

  it("finds nothing rather than a namesake outside the stated country", async () => {
    apple([ICHIRAN[0]]);
    const { look } = await save({
      places: ["Ichiran"],
      ...clue("Ichiran", "Japan"),
    });
    const result = await look();
    expect(result.pins).toEqual({});
  });

  it("pins stops across continents, each in the city it is named with", async () => {
    apple([
      venue("Carette", [40.77, -73.96], "New York", "US"),
      venue("Carette", [48.86, 2.29], "Paris", "FR"),
      venue("Afuri", [45.52, -122.66], "Portland", "US"),
      venue("Afuri", [35.65, 139.71], "Tokyo", "JP"),
      venue("Surry Hills Diner", [-33.88, 151.21], "Sydney", "AU"),
    ]);
    const { look } = await save({
      cities: ["Paris", "Tokyo", "Sydney"],
      places: ["Carette, Paris", "Afuri", "Surry Hills Diner"],
      ...clue("Afuri", "Tokyo"),
    });
    expect(await look()).toMatchObject({
      pins: {
        "Carette, Paris": "Carette Paris",
        Afuri: "Afuri Tokyo",
        "Surry Hills Diner": "Surry Hills Diner Sydney",
      },
    });
  });

  it.each([
    ["New York", "Buffalo", "New York", {}],
    ["New York", "Buffalo", "New York", clue("Mak", "New York")],
    ["Washington", "Seattle", "Washington", clue("Mak", "Washington")],
  ])(
    "prefers the city %s over %s in the state of the same name",
    async (city, other, region, stated) => {
      apple([
        venue("Mak", [40.73, -73.99], city, "US", region),
        venue("Mak", [47.6, -122.33], other, "US", region),
      ]);
      const { look } = await save({
        cities: [city, "Boston"],
        places: ["Mak"],
        ...stated,
      });
      expect((await look()).pins).toEqual({ Mak: `Mak ${city}` });
    },
  );

  it("does not favour a listed city for sharing its state's name", async () => {
    apple([
      venue("Mak", [40.73, -73.99], "New York", "US", "New York"),
      venue("Mak", [38.9, -77.04], "Washington", "US", "District of Columbia"),
    ]);
    const { look } = await save({
      cities: ["New York", "Washington"],
      places: ["Mak"],
    });
    expect((await look()).pins).toEqual({});
  });

  it.each([
    ["nothing", {}, {}],
    ["a neighbourhood", clue("Mak", "Williamsburg"), { Mak: "Mak Brooklyn" }],
  ])(
    "does not let one listed city hide a borough of another when the video states %s",
    async (_case, stated, pins) => {
      apple([
        venue("Mak", [40.71, -73.96], "Brooklyn", "US", "New York"),
        venue("Mak", [42.36, -71.06], "Boston", "US", "Massachusetts"),
      ]);
      const { look } = await save({
        cities: ["Boston", "New York"],
        places: ["Mak"],
        ...stated,
      });
      expect((await look()).pins).toEqual(pins);
    },
  );

  it("finds a place in a borough of the listed city stated for it", async () => {
    apple([venue("Mak", [40.71, -73.96], "Brooklyn", "US", "New York")]);
    const { look } = await save({
      cities: ["New York", "Boston"],
      places: ["Mak"],
      ...clue("Mak", "Williamsburg, New York"),
    });
    expect((await look()).pins).toEqual({ Mak: "Mak Brooklyn" });
  });

  it("gives each place the listed city stated for it", async () => {
    apple([
      venue("Joe's", [48.86, 2.35], "Paris", "FR"),
      venue("Joe's", [51.51, -0.13], "London", "GB"),
      venue("Blend", [51.52, -0.12], "London", "GB"),
      venue("Blend", [48.87, 2.34], "Paris", "FR"),
    ]);
    const { look } = await save({
      cities: ["Paris", "London"],
      places: ["Joe's", "Blend"],
      placeLocations: [
        { name: "Joe's", location: "London" },
        { name: "Blend", location: "Paris" },
      ],
    });
    expect((await look()).pins).toEqual({
      "Joe's": "Joe's London",
      Blend: "Blend Paris",
    });
  });

  it("does not pin a place in another listed city than the one stated", async () => {
    apple([
      venue("Joe's", [48.86, 2.35], "Paris", "FR"),
      venue("Joe's", [35.65, 139.71], "Tokyo", "JP"),
    ]);
    const { look } = await save({
      cities: ["Paris", "London"],
      places: ["Joe's"],
      ...clue("Joe's", "London"),
    });
    expect((await look()).pins).toEqual({});
  });

  it("recognises a listed city written with its state", async () => {
    apple([
      venue("Afuri", [35.65, 139.71], "Tokyo", "JP"),
      venue("Afuri", [45.52, -122.66], "Portland", "US", "Oregon"),
    ]);
    const { look } = await save({
      cities: ["Portland, Oregon"],
      places: ["Afuri"],
    });
    expect((await look()).pins).toEqual({ Afuri: "Afuri Portland" });
  });

  it.each<[string, string[], string[], string, Venue[], string]>([
    [
      "a distant town",
      ["Washington"],
      ["Mak"],
      "Georgetown",
      [
        venue("Mak", [38.9, -77.04], "Washington", "US"),
        venue("Mak", [30.63, -97.68], "Georgetown", "US", "Texas"),
      ],
      "Mak Washington",
    ],
    [
      "a distant town, beside another place",
      ["Washington"],
      ["Aa", "Mak"],
      "Georgetown, USA",
      [
        venue("Aa", [38.91, -77.03], "Washington", "US"),
        venue("Mak", [38.9, -77.04], "Washington", "US"),
        venue("Mak", [30.63, -97.68], "Georgetown", "US", "Texas"),
      ],
      "Mak Washington",
    ],
    [
      "a distant town, in a video of two cities",
      ["Washington", "Baltimore"],
      ["Mak"],
      "Georgetown",
      [
        venue("Mak", [38.9, -77.04], "Washington", "US"),
        venue("Mak", [30.63, -97.68], "Georgetown", "US", "Texas"),
      ],
      "Mak Washington",
    ],
    [
      "a country",
      ["Hong Kong"],
      ["Mak"],
      "Jordan",
      [
        venue("Mak", [22.3, 114.17], "Hong Kong", "HK"),
        venue("Mak", [31.95, 35.93], "Amman", "JO"),
      ],
      "Mak Hong Kong",
    ],
    [
      "a country, after its street",
      ["Hong Kong"],
      ["Aa", "Mak"],
      "47 Parkes Street, Jordan",
      [
        venue("Aa", [22.31, 114.17], "Hong Kong", "HK"),
        venue("Mak", [22.3, 114.17], "Hong Kong", "HK"),
        venue("Mak", [31.95, 35.93], "Amman", "JO"),
      ],
      "Mak Hong Kong",
    ],
  ])(
    "keeps Apple's first match in the video's city when its neighbourhood is named like %s",
    async (_case, cities, places, location, venues, found) => {
      apple(venues, venues[0].country);
      const { look } = await save({ cities, places, ...clue("Mak", location) });
      expect((await look()).pins).toMatchObject({ Mak: found });
      expect((await look()).pins).toMatchObject({ Mak: found });
    },
  );

  it.each([
    [["New York", "Los Angeles"], "Los Angeles", "West Hollywood", "New York"],
    [["Paris", "London"], "London", "Croydon", "Paris"],
    [["Paris", "London"], "Croydon", "Croydon", "Paris"],
    [["Paris", "London"], "Croydon, London", "Croydon", "Paris"],
  ])(
    "keeps a match in a suburb when a video of %s states %s",
    async (cities, location, suburb, other) => {
      apple([
        venue("Mak", [34.09, -118.36], suburb, "US"),
        venue("Mak", [40.73, -73.99], other, "US"),
      ]);
      const { look } = await save({
        cities,
        places: ["Mak"],
        ...clue("Mak", location),
      });
      expect((await look()).pins).toEqual({ Mak: `Mak ${suburb}` });
    },
  );

  it.each<[string[], string | null, string, string]>([
    [["New York"], "Williamsburg", "Mak Brooklyn", "Mak New York"],
    [["New York"], "200 Bedford Avenue", "Mak Brooklyn", "Mak New York"],
    [["New York"], null, "Mak Brooklyn", "Mak New York"],
    [["New York", "Boston"], "Williamsburg", "Mak Brooklyn", "Mak New York"],
    [
      ["New York", "Boston"],
      "Brooklyn, New York",
      "Mak Brooklyn",
      "Mak New York",
    ],
    [["New York", "Brooklyn"], "New York", "Mak Brooklyn", "Mak New York"],
    [[], "Williamsburg, New York", "Mak Brooklyn", "Mak New York"],
    [["New York"], "Newport", "Mak Brooklyn", "Mak Cafe New York"],
    [
      ["New York", "Boston"],
      "Williamsburg",
      "Mak Brooklyn",
      "Mak Cafe New York",
    ],
    [["New York", "Boston"], "Soho", "Mak Austin", "Mak Cafe New York"],
    [[], "New York", "Mak Austin", "Mak Cafe New York"],
    [["New York", "Boston"], "New York", "Mak Brooklyn", "Mak Buffalo"],
    [["New York", "Boston"], null, "Mak Brooklyn", "Mak Buffalo"],
    [["New York", "Boston"], "USA", "Mak Brooklyn", "Mak Buffalo"],
    [[], "New York", "Mak Brooklyn", "Mak Buffalo"],
  ])(
    "keeps Apple's first match for cities %s and clue %s: %s before %s",
    async (cities, location, first, second) => {
      const at: Record<string, Venue> = {
        "Mak Brooklyn": venue(
          "Mak",
          [40.71, -73.96],
          "Brooklyn",
          "US",
          "New York",
        ),
        "Mak New York": venue(
          "Mak",
          [40.76, -73.98],
          "New York",
          "US",
          "New York",
        ),
        "Mak Cafe New York": venue(
          "Mak Cafe",
          [40.76, -73.98],
          "New York",
          "US",
          "New York",
        ),
        "Mak Austin": venue("Mak", [30.27, -97.74], "Austin", "US", "Texas"),
        "Mak Buffalo": venue(
          "Mak",
          [42.89, -78.88],
          "Buffalo",
          "US",
          "New York",
        ),
      };
      apple([at[first], at[second]], "US");
      const { look } = await save({
        cities,
        places: ["Mak"],
        ...(location === null ? {} : clue("Mak", location)),
      });
      expect((await look()).pins).toEqual({ Mak: first });
    },
  );

  it("takes the stated town and country over a namesake in a listed city", async () => {
    apple([
      venue("Nomad", [38.712, -9.14], "Lisbon", "PT"),
      venue("Nomad", [31.63, -7.99], "Marrakesh", "MA"),
    ]);
    const { look } = await save({
      cities: ["Lisbon", "Porto"],
      places: ["Nomad"],
      ...clue("Nomad", "Marrakesh, Morocco"),
    });
    expect((await look()).pins).toEqual({ Nomad: "Nomad Marrakesh" });
  });

  it.each([
    ["Soho", "Joe's London"],
    [undefined, "Joe's Austin"],
  ])(
    "goes by a neighbourhood only when Apple gives it: %s",
    async (district, found) => {
      apple([
        venue("Joe's", [30.27, -97.74], "Austin", "US"),
        { ...venue("Joe's", [51.51, -0.13], "London", "GB"), district },
      ]);
      const { look } = await save({
        cities: ["Paris", "London"],
        places: ["Joe's"],
        ...clue("Joe's", "Soho"),
      });
      expect((await look()).pins).toEqual({ "Joe's": found });
    },
  );

  it.each<[string[], string | null, string, string | null]>([
    [["New York", "Boston"], "Harvard Square", "Cambridge", "Cambridge"],
    [["New York", "Boston"], "Harvard Square, USA", "Cambridge", "Cambridge"],
    [["New York"], "Harvard Square", "Cambridge", "Cambridge"],
    [
      ["New York", "Los Angeles"],
      "Rodeo Drive",
      "Beverly Hills",
      "Beverly Hills",
    ],
    [["New York", "Miami"], "South Beach", "Miami Beach", "Miami Beach"],
    [["New York", "Boston"], "Boston", "Cambridge", "Cambridge"],
    [["New York", "Boston"], null, "Cambridge", null],
    [["New York", "Boston"], "USA", "Cambridge", null],
    [["New York"], null, "Cambridge", "New York"],
  ])(
    "does not let New York replace a suburb of another city: %s, clue %s",
    async (cities, location, suburb, found) => {
      apple(
        [
          venue("Mak", [42.37, -71.12], suburb, "US", "Massachusetts"),
          venue("Mak", [40.76, -73.98], "New York", "US", "New York"),
        ],
        "US",
      );
      const { look } = await save({
        cities,
        places: ["Mak"],
        ...(location === null ? {} : clue("Mak", location)),
      });
      expect((await look()).pins).toEqual(
        found === null ? {} : { Mak: `Mak ${found}` },
      );
    },
  );

  it("does not let a country's name rule out a match in one of the video's cities", async () => {
    apple([venue("Mak's", [22.3, 114.17], "Hong Kong", "HK")]);
    const { look } = await save({
      cities: ["Hong Kong", "Macau"],
      places: ["Mak's"],
      ...clue("Mak's", "Jordan"),
    });
    expect((await look()).pins).toEqual({ "Mak's": "Mak's Hong Kong" });
  });

  it.each([
    [["Paris", "London"], "Paris"],
    [undefined, "Naples"],
  ])("still pins a town named as a place (cities %s)", async (cities, name) => {
    const town = (at: [number, number], country: string) => ({
      ...venue(name, at, name, country),
      isTown: true,
    });
    apple([town([48.86, 2.35], "FR"), town([33.66, -95.55], "US")]);
    const { t, itemId, look } = await save({ cities, places: [name] });
    await look();
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toMatchObject([{ name, lat: 48.86 }]);
  });

  it("does not take a country for a branch name", async () => {
    apple([
      venue("Nobu Hotel", [35.66, 139.7], "Tokyo", "JP"),
      venue("Nobu", [35.67, 139.74], "Tokyo", "JP"),
    ]);
    const { look } = await save({ places: ["Nobu"], ...clue("Nobu", "Japan") });
    expect((await look()).pins).toEqual({ Nobu: "Nobu Tokyo" });
  });

  it("does not guess between two of the video's own cities", async () => {
    apple([
      venue("Carette", [40.77, -73.96], "New York", "US"),
      venue("Carette", [48.86, 2.29], "Paris", "FR"),
    ]);
    const { look } = await save({
      cities: ["Paris", "New York"],
      places: ["Carette"],
    });
    expect((await look()).pins).toEqual({});
  });
});

describe("a video that states no area", () => {
  it("still pins a place only one venue answers to, and several branches in one city", async () => {
    apple([
      venue("Septime", [48.853, 2.381], "Paris", "FR"),
      venue("Holybelly", [48.871, 2.361], "Paris", "FR"),
      venue("Holybelly", [48.872, 2.363], "Paris", "FR"),
    ]);
    const { look } = await save({ places: ["Septime", "Holybelly"] });
    expect(Object.keys((await look()).pins)).toEqual(["Septime", "Holybelly"]);
  });

  it("does not guess between same-named places far apart, and leaves it to be corrected", async () => {
    apple([
      venue("Micho", [48.867, 2.337], "Paris", "FR"),
      venue("Micho", [43.786, -85.503], "Evart", "US"),
    ]);
    const { look } = await save({ places: ["Micho"] });
    const result = await look();
    expect(result.pins).toEqual({});
    expect(result.listed).toEqual(["Micho"]);
  });

  it("keeps a pin already on the map when a later search is unsure", async () => {
    apple([
      venue("Micho", [48.867, 2.337], "Paris", "FR"),
      venue("Micho", [43.786, -85.503], "Evart", "US"),
    ]);
    const { look } = await save({
      places: ["Micho"],
      placePins: [{ name: "Micho", lat: 48.867, lng: 2.337, appleId: "kept" }],
    });
    expect((await look()).pins).toEqual({ Micho: "kept" });
  });

  it("keeps an exact match just outside the city over a longer name inside it", async () => {
    apple([
      venue("Joe's Pizza", [40.73, -74.0], "New York", "US", "New York"),
      venue("Joe's", [40.72, -74.04], "Jersey City", "US", "New Jersey"),
    ]);
    const { look } = await save({ cities: ["New York"], places: ["Joe's"] });
    expect((await look()).pins).toEqual({ "Joe's": "Joe's Jersey City" });
  });

  it("matches a one-city video's place in that city", async () => {
    apple([
      venue("Joe's", [51.51, -0.12], "London", "GB"),
      venue("Joe's", [40.73, -74.0], "New York", "US", "New York"),
    ]);
    const { look } = await save({ cities: ["New York"], places: ["Joe's"] });
    expect((await look()).pins).toEqual({ "Joe's": "Joe's New York" });
  });
});
