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

function apple(venues: Venue[], home = "PT", isLoose = false) {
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
          .filter(
            ({ name }) =>
              isLoose || asked.startsWith(name.toLowerCase().split(" ")[0]),
          )
          .filter(({ country }) => only === null || country === only)
          .map(({ name, at: [latitude, longitude], ...place }) => ({
            name,
            id: `${name} ${place.town}`,
            ...(place.isTown ? {} : { poiCategory: "Restaurant" }),
            countryCode: place.country,
            structuredAddress: {
              locality: place.town,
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

    it("keeps a longer name nearby over the exact name in a far town of the same name", async () => {
      const cafe = venue("Mak Cafe", [38.712, -9.14], "Lisbon", "PT");
      expect(await lookBoth([far], [cafe], "Évora")).toBe("Mak Cafe Lisbon");
    });

    it("prefers the exact name in the stated town over other venues nearby", async () => {
      const other = venue("Igreja", [38.712, -9.14], "Lisbon", "PT");
      expect(await lookBoth([far], [other], "Évora")).toBe("Mak Évora");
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
    expect(
      requests.map(({ searchParams }) => searchParams.get("limitToCountries")),
    ).toEqual([null, "JP"]);
  });

  it("takes Apple's first branch when only the country is known", async () => {
    apple([...ICHIRAN, venue("Ichiran", [35.66, 139.7], "Tokyo", "JP")]);
    const { look } = await save({
      places: ["Ichiran"],
      ...clue("Ichiran", "Japan"),
    });
    const result = await look();
    expect(result.pins).toEqual({ Ichiran: "Ichiran Fukuoka" });
    expect(result.listed).toEqual(["Ichiran"]);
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
      cities: ["New York", "Paris", "Portland", "Tokyo", "Sydney"],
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

  it.each<[string[], string | null, string, string]>([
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
    [["New York", "Boston"], null, "Cambridge", "Cambridge"],
    [["New York", "Boston"], "USA", "Cambridge", "Cambridge"],
    [["New York"], null, "Cambridge", "Cambridge"],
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
      expect((await look()).pins).toEqual({ Mak: `Mak ${found}` });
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
});

describe("a video that states no area", () => {
  it.each<[string[], [string, Venue][]]>([
    [
      ["New York"],
      [
        [
          "MoMA",
          venue("The Museum of Modern Art", [40.76, -73.98], "New York", "US"),
        ],
        ["MoMA", venue("MoMA Design Store", [40.72, -74.0], "New York", "US")],
      ],
    ],
    [
      ["Washington"],
      [
        ["Mak", venue("Mak", [38.88, -77.1], "Arlington", "US", "Virginia")],
        ["Mak", venue("Mak", [47.6, -122.33], "Seattle", "US", "Washington")],
      ],
    ],
    [
      ["Paris", "New York"],
      [
        ["Carette", venue("Carette", [40.77, -73.96], "New York", "US")],
        ["Carette", venue("Carette", [48.86, 2.29], "Paris", "FR")],
      ],
    ],
    [
      [],
      [
        ["Micho", venue("Micho", [48.867, 2.337], "Paris", "FR")],
        ["Micho", venue("Micho", [43.786, -85.503], "Evart", "US")],
      ],
    ],
  ])("keeps Apple's first match for cities %s", async (cities, replies) => {
    const [[place, first]] = replies;
    apple([]);
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string) => {
      if (!input.includes("/v1/search")) return answer(input);
      return Response.json({
        results: replies.map(([, { name, at, ...found }]) => ({
          name,
          id: `${name} ${found.town}`,
          poiCategory: "Restaurant",
          countryCode: found.country,
          structuredAddress: {
            locality: found.town,
            administrativeArea: found.region,
          },
          coordinate: { latitude: at[0], longitude: at[1] },
        })),
      });
    });
    const { look } = await save({ cities, places: [place] });
    expect((await look()).pins).toEqual({
      [place]: `${first.name} ${first.town}`,
    });
  });

  it("still pins a place only one venue answers to, and several branches in one city", async () => {
    apple([
      venue("Septime", [48.853, 2.381], "Paris", "FR"),
      venue("Holybelly", [48.871, 2.361], "Paris", "FR"),
      venue("Holybelly", [48.872, 2.363], "Paris", "FR"),
    ]);
    const { look } = await save({ places: ["Septime", "Holybelly"] });
    expect(Object.keys((await look()).pins)).toEqual(["Septime", "Holybelly"]);
  });

  it("keeps an exact match just outside the city over a longer name inside it", async () => {
    apple([
      venue("Joe's Pizza", [40.73, -74.0], "New York", "US", "New York"),
      venue("Joe's", [40.72, -74.04], "Jersey City", "US", "New Jersey"),
    ]);
    const { look } = await save({ cities: ["New York"], places: ["Joe's"] });
    expect((await look()).pins).toEqual({ "Joe's": "Joe's Jersey City" });
  });
});

describe("a clue that must not move a correct pin", () => {
  const moma = [
    venue("The Museum of Modern Art", [40.76, -73.98], "New York", "US"),
    venue("MoMA Design Store", [40.72, -74.0], "New York", "US"),
  ];
  const laduree = [
    venue("Ladurée Covent Garden", [51.51, -0.12], "London", "GB"),
    venue("Ladurée", [48.87, 2.3], "Paris", "FR"),
    venue("Ladurée", [51.5, -0.16], "London", "GB"),
  ];

  it.each<[string, string[], string, string | null, Venue[], string]>([
    [
      "no clue",
      ["New York", "Boston"],
      "MoMA",
      null,
      moma,
      "The Museum of Modern Art New York",
    ],
    [
      "only its city",
      ["New York", "Boston"],
      "MoMA",
      "New York",
      moma,
      "The Museum of Modern Art New York",
    ],
    [
      "its city and country",
      ["New York", "Boston"],
      "MoMA",
      "New York, USA",
      moma,
      "The Museum of Modern Art New York",
    ],
    [
      "only a country",
      [],
      "MoMA",
      "USA",
      moma,
      "The Museum of Modern Art New York",
    ],
    [
      "a neighbourhood called like a country",
      ["Hong Kong"],
      "Mak",
      "Jordan",
      [
        venue("Mak Man Kee", [22.281, 114.155], "Hong Kong", "HK"),
        venue("Mak", [22.3, 114.17], "Hong Kong", "HK"),
      ],
      "Mak Man Kee Hong Kong",
    ],
    [
      "an island two countries share",
      [],
      "Giant's Causeway",
      "Ireland",
      [
        venue("Giant's Causeway", [55.24, -6.51], "Bushmills", "GB"),
        venue("Giant's Causeway", [53.35, -6.26], "Dublin", "IE"),
      ],
      "Giant's Causeway Bushmills",
    ],
    [
      "a short name for a state",
      [],
      "Tops Diner",
      "Jersey",
      [
        venue("Tops Diner", [40.75, -74.16], "East Newark", "US"),
        venue("Tops Diner", [49.19, -2.11], "Saint Helier", "JE"),
      ],
      "Tops Diner East Newark",
    ],
    [
      "the country around an enclave",
      [],
      "St. Peter's Basilica",
      "Italy",
      [
        venue("St. Peter's Basilica", [41.9, 12.45], "Vatican City", "VA"),
        venue("St. Peter's Basilica", [45.46, 9.19], "Milan", "IT"),
      ],
      "St. Peter's Basilica Vatican City",
    ],
    [
      "a country Apple has nothing in",
      [],
      "Ichiran",
      "Japan",
      [venue("Ichiran", [40.75, -73.99], "New York", "US")],
      "Ichiran New York",
    ],
    [
      "a city where Apple adds to the name",
      ["Paris", "Seattle"],
      "Mak",
      "Paris",
      [
        venue("Mak Luxembourg", [48.85, 2.34], "Paris", "FR"),
        venue("Mak", [47.61, -122.33], "Seattle", "US"),
      ],
      "Mak Luxembourg Paris",
    ],
    [
      "the branch in Apple's title",
      ["Paris", "London"],
      "Ladurée",
      "Covent Garden, London",
      laduree,
      "Ladurée Covent Garden London",
    ],
    [
      "a state that shares a listed city's name",
      ["Washington", "Seattle"],
      "Mak",
      "Capitol Hill, Washington",
      [
        venue("Mak", [47.62, -122.32], "Seattle", "US", "Washington"),
        venue(
          "Mak",
          [38.89, -77.0],
          "Washington",
          "US",
          "District of Columbia",
        ),
      ],
      "Mak Seattle",
    ],
  ])(
    "keeps Apple's pick when the video states %s",
    async (_case, cities, place, location, venues, found) => {
      apple(venues, venues[0].country, true);
      const { look } = await save({
        cities,
        places: [place],
        ...(location === null ? {} : clue(place, location)),
      });
      expect((await look()).pins).toEqual({ [place]: found });
    },
  );

  it.each(["Évora, Portugal", "Marrakesh, Morocco", "Morocco"])(
    "keeps a day trip stated in %s when a refresh finds its name nearby",
    async (location) => {
      const far = location.includes("Portugal")
        ? venue("Mak", [38.57, -7.91], "Évora", "PT")
        : venue("Mak", [31.63, -7.99], "Marrakesh", "MA");
      apple([...LISBON, far]);
      const { t, itemId, look } = await save({
        cities: ["Lisbon"],
        places: ["Rocco", "Picapau", "Alba", "Mak"],
        ...clue("Mak", location),
      });
      const first = await look();
      expect(first.pins.Mak).toBe(`Mak ${far.town}`);
      apple([...LISBON, venue("Mak", [38.712, -9.14], "Lisbon", "PT"), far]);
      await t.action(internal.placePins.locateItem, { itemId, refresh: true });
      expect(await look()).toEqual(first);
    },
  );

  it("does not take a wrong match for the middle of the video's city", async () => {
    apple(
      [
        venue("Aa", [30.27, -97.74], "Austin", "US", "Texas"),
        venue("Mak", [40.71, -73.96], "Brooklyn", "US", "New York"),
      ],
      "US",
    );
    const { t, itemId, look } = await save({
      cities: ["New York"],
      places: ["Aa", "Mak"],
      ...clue("Mak", "Williamsburg, Brooklyn"),
    });
    expect((await look()).cities).toMatchObject({ Mak: "New York" });
    await t.action(internal.placePins.locateItem, { itemId, refresh: true });
    expect((await look()).cities).toMatchObject({ Mak: "New York" });
  });

  it.each([
    ["1412 S Congress Ave, Austin, TX 78704", "Güero's Austin"],
    ["1412 S Congress Ave, Austin, TX 78704, USA", "Güero's Austin"],
  ])("reads the town from a postal address: %s", async (location, found) => {
    apple(
      [
        ...["Aa", "Bb", "Cc"].map((name, i) =>
          venue(name, [40.71 + i / 100, -74.0], "New York", "US", "New York"),
        ),
        {
          ...venue("Güero's", [30.25, -97.75], "Austin", "US", "Texas"),
          code: "TX",
        },
      ],
      "US",
    );
    const { look } = await save({
      cities: ["New York"],
      places: ["Aa", "Bb", "Cc", "Güero's"],
      ...clue("Güero's", location),
    });
    expect((await look()).pins).toMatchObject({ "Güero's": found });
  });

  it("reads a listed city beside its postcode, and China as a country", async () => {
    apple([laduree[1], laduree[2]]);
    const london = await save({
      cities: ["Paris", "London"],
      places: ["Ladurée"],
      ...clue("Ladurée", "Burlington Arcade, London W1J 0QJ"),
    });
    expect((await london.look()).pins).toEqual({ Ladurée: "Ladurée London" });
    apple([
      venue("Din Tai Fung", [40.76, -73.98], "New York", "US"),
      venue("Din Tai Fung", [31.23, 121.47], "Shanghai", "CN"),
    ]);
    const china = await save({
      places: ["Din Tai Fung"],
      ...clue("Din Tai Fung", "China"),
    });
    expect((await china.look()).pins).toEqual({
      "Din Tai Fung": "Din Tai Fung Shanghai",
    });
  });

  const sfmoma = [
    venue(
      "San Francisco Museum of Modern Art",
      [37.786, -122.401],
      "San Francisco",
      "US",
      "California",
    ),
    venue(
      "SFMOMA Museum Store",
      [37.785, -122.4],
      "San Francisco",
      "US",
      "California",
    ),
  ].map((place) => ({ ...place, code: "CA" }));
  const terry = [
    venue(
      "Terry Black's Barbecue Dallas",
      [32.78, -96.78],
      "Dallas",
      "US",
      "Texas",
    ),
    venue("Terry Black's", [30.26, -97.75], "Austin", "US", "Texas"),
  ].map((place) => ({ ...place, code: "TX" }));
  const lindustrie = [
    venue(
      "L'Industrie West Village",
      [40.73, -74.0],
      "New York",
      "US",
      "New York",
    ),
    venue("L'Industrie", [40.71, -73.96], "Brooklyn", "US", "New York"),
  ];
  const alba = [
    venue("Alba Capitol Hill", [47.62, -122.32], "Seattle", "US", "Washington"),
    venue("Alba", [34.02, -118.49], "Santa Monica", "US", "California"),
  ];

  it.each<[string, string[], string, Venue[], string]>([
    [
      "San Francisco, CA",
      [],
      "SFMOMA",
      sfmoma,
      "San Francisco Museum of Modern Art San Francisco",
    ],
    [
      "California",
      [],
      "SFMOMA",
      sfmoma,
      "San Francisco Museum of Modern Art San Francisco",
    ],
    ["Austin, Texas", [], "Terry Black's", terry, "Terry Black's Austin"],
    ["Texas", [], "Terry Black's", terry, "Terry Black's Austin"],
    [
      "New York",
      ["New York", "Boston"],
      "L'Industrie",
      lindustrie,
      "L'Industrie Brooklyn",
    ],
    [
      "New York City",
      ["New York", "Boston"],
      "L'Industrie",
      lindustrie,
      "L'Industrie Brooklyn",
    ],
    [
      "New York",
      ["New York City", "Boston"],
      "L'Industrie",
      lindustrie,
      "L'Industrie Brooklyn",
    ],
    [
      "Los Angeles",
      ["Seattle", "Los Angeles"],
      "Alba",
      alba,
      "Alba Santa Monica",
    ],
  ])(
    "does not move a pin to a longer name for the clue %s in a video of %s",
    async (location, cities, place, venues, found) => {
      apple(venues, "US", true);
      const { look } = await save({
        cities,
        places: [place],
        ...clue(place, location),
      });
      expect((await look()).pins).toEqual({ [place]: found });
    },
  );

  it.each<[string, string[], string, Venue[], string]>([
    [
      "Cotswolds, England",
      [],
      "Wild Rabbit",
      [
        venue("The Wild Rabbit", [51.91, -1.62], "Kingham", "GB", "England"),
        venue(
          "Wild Rabbit Cafe",
          [43.04, -87.91],
          "Milwaukee",
          "US",
          "Wisconsin",
        ),
      ],
      "The Wild Rabbit Kingham",
    ],
    [
      "Napa Valley, California",
      [],
      "French Laundry",
      [
        venue(
          "The French Laundry",
          [38.4, -122.36],
          "Yountville",
          "US",
          "California",
        ),
        venue(
          "French Laundry Cafe",
          [43.04, -87.91],
          "Milwaukee",
          "US",
          "Wisconsin",
        ),
      ],
      "The French Laundry Yountville",
    ],
    [
      "Boston, Massachusetts",
      ["New York", "Boston"],
      "Tatte",
      [
        venue("Tatte New York", [40.75, -73.98], "New York", "US", "New York"),
        venue("Tatte", [42.37, -71.11], "Cambridge", "US", "Massachusetts"),
      ],
      "Tatte Cambridge",
    ],
    [
      "Algarve, Portugal",
      ["Lisbon"],
      "Wild Rabbit",
      [
        venue("The Wild Rabbit", [37.1, -8.67], "Lagos", "PT", "Faro"),
        venue(
          "Wild Rabbit Cafe",
          [43.04, -87.91],
          "Milwaukee",
          "US",
          "Wisconsin",
        ),
      ],
      "The Wild Rabbit Lagos",
    ],
    [
      "China",
      [],
      "Mak",
      [
        venue("Mak", [22.3, 114.17], "Hong Kong", "HK"),
        venue("Mak", [31.23, 121.47], "Shanghai", "CN"),
      ],
      "Mak Hong Kong",
    ],
    [
      "USA",
      [],
      "Mak",
      [
        venue("Mak", [18.47, -66.11], "San Juan", "PR"),
        venue("Mak", [40.76, -73.98], "New York", "US", "New York"),
      ],
      "Mak San Juan",
    ],
    [
      "China",
      [],
      "Mak",
      [
        venue("Mak", [22.19, 113.54], "Macau", "MO"),
        venue("Mak", [31.23, 121.47], "Shanghai", "CN"),
      ],
      "Mak Macau",
    ],
    [
      "Washington",
      ["Washington", "Boston"],
      "Alba",
      [
        venue(
          "Alba Capitol Hill",
          [47.62, -122.32],
          "Seattle",
          "US",
          "Washington",
        ),
        venue("Alba", [38.88, -77.09], "Arlington", "US", "Virginia"),
      ],
      "Alba Arlington",
    ],
    [
      "London",
      ["London", "Paris"],
      "Alba",
      [
        venue("Alba Alfama", [38.71, -9.14], "Sintra", "PT"),
        venue("Alba", [51.37, -0.1], "Croydon", "GB", "England"),
      ],
      "Alba Croydon",
    ],
    [
      "London, Canada",
      ["London", "Paris"],
      "Alba",
      [
        venue("Alba", [48.86, 2.35], "Paris", "FR"),
        venue("Alba", [51.51, -0.12], "London", "GB"),
      ],
      "Alba Paris",
    ],
    [
      "New York",
      [],
      "Alba",
      [
        venue("Alba SoHo", [40.72, -74.0], "New York", "US", "New York"),
        venue("Alba", [42.89, -78.88], "Buffalo", "US", "New York"),
      ],
      "Alba SoHo New York",
    ],
  ])(
    "pins the place that fits the area %s in a video of %s",
    async (location, cities, place, venues, found) => {
      apple(venues, "US", true);
      const { look } = await save({
        cities,
        places: [place],
        ...clue(place, location),
      });
      expect((await look()).pins).toEqual({ [place]: found });
    },
  );

  it.each([
    ["a save the person edited", { placesEdited: true }, {}],
    ["a save that is filled in later", {}, { preserveCoordinates: true }],
  ])("keeps a day trip added to %s", async (_label, fields, options) => {
    apple([...LISBON, CAPELA]);
    const { t, itemId } = await save({
      cities: ["Lisbon"],
      places: ["Rocco", "Capela dos Ossos"],
      placePins: [{ name: "Rocco", lat: 38.7, lng: -9.1, city: "Lisbon" }],
      ...fields,
      ...clue("Capela dos Ossos", "Évora"),
    });
    await t.action(internal.placePins.locateItem, { itemId, ...options });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins).toMatchObject([
      { name: "Rocco", lat: 38.7, lng: -9.1 },
      { name: "Capela dos Ossos", city: "Évora" },
    ]);
  });

  it.each(["Évora", "Évora, Portugal"])(
    "keeps every stop when half the save is a day trip stated as %s",
    async (location) => {
      apple([
        ...LISBON.slice(0, 2),
        CAPELA,
        venue("Fialho Restaurante", [38.572, -7.912], "Évora", "PT"),
      ]);
      const { t, itemId, look } = await save({
        cities: ["Lisbon"],
        places: ["Rocco", "Picapau", "Capela dos Ossos", "Fialho"],
        placeLocations: [
          { name: "Capela dos Ossos", location },
          { name: "Fialho", location },
        ],
      });
      const first = await look();
      expect(first.pins).toEqual({
        Rocco: "Rocco Lisbon",
        Picapau: "Picapau Lisbon",
        "Capela dos Ossos": "Capela dos Ossos Évora",
        Fialho: "Fialho Restaurante Évora",
      });
      await t.action(internal.placePins.locateItem, { itemId, refresh: true });
      expect((await look()).pins).toEqual(first.pins);
    },
  );

  it("lets a refresh correct a far town named like a neighbourhood", async () => {
    const local = ["Aa", "Bb"].map((name) =>
      venue(name, [38.9, -77.04], "Washington", "US"),
    );
    const far = venue("Mak", [30.63, -97.68], "Georgetown", "US", "Texas");
    apple([...local, far], "US");
    const { t, itemId, look } = await save({
      cities: ["Washington"],
      places: ["Aa", "Bb", "Mak"],
      ...clue("Mak", "Georgetown"),
    });
    expect((await look()).pins).toMatchObject({ Mak: "Mak Georgetown" });
    apple(
      [...local, far, venue("Mak", [38.91, -77.06], "Washington", "US")],
      "US",
    );
    await t.action(internal.placePins.locateItem, { itemId, refresh: true });
    expect((await look()).pins).toMatchObject({ Mak: "Mak Washington" });
  });

  const levain = [
    venue(
      "Levain Bakery Williamsburg",
      [40.72, -73.96],
      "Brooklyn",
      "US",
      "New York",
    ),
    venue("Levain Bakery", [40.78, -73.98], "New York", "US", "New York"),
  ];
  const tatte = [
    venue("Tatte Bakery", [42.37, -71.12], "Cambridge", "US", "Massachusetts"),
    venue("Tatte", [42.36, -71.06], "Boston", "US", "Massachusetts"),
  ];

  it.each<[string, string, string[], Venue[], string]>([
    [
      "Levain Bakery, New York",
      "Williamsburg",
      ["New York", "Boston"],
      levain,
      "Levain Bakery Williamsburg Brooklyn",
    ],
    [
      "Levain Bakery, New York",
      "164 N 4th St",
      ["New York", "Boston"],
      levain,
      "Levain Bakery Williamsburg Brooklyn",
    ],
    [
      "Levain Bakery",
      "Williamsburg, New York",
      ["New York", "Boston"],
      levain,
      "Levain Bakery Williamsburg Brooklyn",
    ],
    [
      "Levain Bakery",
      "Williamsburg, New York",
      [],
      levain,
      "Levain Bakery Williamsburg Brooklyn",
    ],
    [
      "Tatte, Boston",
      "Harvard Square",
      ["Boston", "New York"],
      tatte,
      "Tatte Bakery Cambridge",
    ],
    [
      "Levain Bakery",
      "Newport, Jersey City",
      ["New York", "Jersey City"],
      [
        venue(
          "The Levain Bakery",
          [40.73, -74.03],
          "Jersey City",
          "US",
          "New Jersey",
        ),
        venue(
          "Levain Bakery SoHo",
          [40.72, -74.0],
          "New York",
          "US",
          "New York",
        ),
      ],
      "The Levain Bakery Jersey City",
    ],
  ])(
    "pins the named branch of %s at %s in a video of %s",
    async (place, location, cities, venues, found) => {
      apple(venues, "US", true);
      const { look } = await save({
        cities,
        places: [place],
        ...clue(place, location),
      });
      expect((await look()).pins).toEqual({ [place]: found });
    },
  );

  it.each([
    ["Los Angeles, CA", {}],
    ["Los Angeles, CA 90028", {}],
    ["Los Angeles, California, USA", {}],
    ["", { places: ["Aaa", "Bbb", "Ccc, Los Angeles, CA"] }],
  ])(
    "does not pin a place of the save's own city elsewhere in the state (%s)",
    async (location, fields) => {
      apple(
        [
          venue("Aaa", [34.05, -118.24], "Los Angeles", "US", "California"),
          venue("Bbb", [34.06, -118.25], "Los Angeles", "US", "California"),
          venue("Ccc", [37.77, -122.42], "San Francisco", "US", "California"),
        ].map((each) => ({ ...each, code: "CA" })),
        "US",
      );
      const { look } = await save({
        cities: ["Los Angeles"],
        places: ["Aaa", "Bbb", "Ccc"],
        ...(location === "" ? {} : clue("Ccc", location)),
        ...fields,
      });
      expect(Object.keys((await look()).pins)).toEqual(["Aaa", "Bbb"]);
    },
  );

  it.each([
    [
      "Tokyo",
      ["Tokyo", "Kyoto"],
      [
        venue("Ichiran", [35.0, 135.77], "Kyoto", "JP", "Kyoto"),
        venue("Ichiran", [35.66, 139.7], "Shibuya", "JP", "Tokyo"),
      ],
      "Ichiran Shibuya",
    ],
    [
      "Jersey",
      [],
      [
        venue(
          "Ichiran Times Square",
          [40.76, -73.98],
          "New York",
          "US",
          "New York",
        ),
        venue("Ichiran", [39.36, -74.42], "Atlantic City", "US", "New Jersey"),
      ],
      "Ichiran Atlantic City",
    ],
    [
      "Kansai, Japan",
      [],
      [
        venue(
          "Ichiran Times Square",
          [40.76, -73.98],
          "New York",
          "US",
          "New York",
        ),
        venue("Ichiran", [34.69, 135.5], "Osaka", "JP", "Osaka"),
      ],
      "Ichiran Osaka",
    ],
  ])(
    "uses the region Apple files a place under for %s",
    async (location, cities, venues, found) => {
      apple(venues, "JP", true);
      const { look } = await save({
        cities,
        places: ["Ichiran"],
        ...clue("Ichiran", location),
      });
      expect((await look()).pins).toEqual({ Ichiran: found });
    },
  );

  it("prefers the exact name in the stated country", async () => {
    apple([
      venue("Mak", [40.76, -73.98], "New York", "US"),
      venue("Mak Cafe", [35.66, 139.7], "Shibuya", "JP"),
      venue("Mak", [33.59, 130.4], "Fukuoka", "JP"),
    ]);
    const { look } = await save({ places: ["Mak"], ...clue("Mak", "Japan") });
    expect((await look()).pins).toEqual({ Mak: "Mak Fukuoka" });
  });

  it("tells towns with one name apart by the stated region", async () => {
    apple(
      [
        venue("Aa", [19.43, -99.13], "Mexico City", "MX", "CDMX"),
        venue("Bb", [19.42, -99.16], "Mexico City", "MX", "CDMX"),
        venue("Mak", [20.94, -105.21], "Santiago", "MX", "Nayarit"),
        venue("Mak", [25.42, -100.15], "Santiago", "MX", "Nuevo León"),
      ],
      "MX",
    );
    const { t, itemId } = await save({
      cities: ["Mexico City"],
      places: ["Aa", "Bb", "Mak"],
      ...clue("Mak", "Santiago, Nuevo León, Mexico"),
    });
    await t.action(internal.placePins.locateItem, { itemId });
    const item = await t.run((ctx) => ctx.db.get(itemId));
    expect(item?.placePins?.at(2)).toMatchObject({ lat: 25.42 });
  });
});
