import { writeFileSync } from "node:fs";
import { isMainModule } from "./main-module.mjs";

export const SYNTHETIC_COVERAGE = {
  west: -9.2,
  south: 38.7,
  east: -9.1,
  north: 38.8,
};
export const SYNTHETIC_CITY = {
  name: "Synthetic City",
  countryCode: "PT",
  lat: 38.75,
  lng: -9.15,
  timezone: "Europe/Lisbon",
  wikidataId: "Q900100",
  names: [{ name: "Synthetic City" }],
};

const KINDS = [
  ["Cafe", ["food_and_drink", "casual_eatery", "cafe"]],
  ["Café", ["food_and_drink", "casual_eatery", "cafe"]],
  ["Restaurante", ["food_and_drink", "restaurant"]],
  ["Padaria", ["food_and_drink", "casual_eatery", "bakery"]],
];
const FIRST = ["Azul", "Novo", "Velho", "Grande", "Pequeno", "Dourado"];
const SECOND = ["Rio", "Mar", "Sol", "Monte", "Jardim", "Porto", "Farol"];
const CHAIN_EVERY = 10;
const CHAIN_BRANCHES = 5;
const REPEAT_EVERY = 50;
const UNLISTED_EVERY = 100;
const METRES = 1 / 111_195;

function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function syntheticPlaces({ venues, crowd = 0, seed = 1 }) {
  const random = randomFrom(seed);
  const pick = (values) => values[Math.floor(random() * values.length)];
  const between = (from, to) => from + random() * (to - from);
  const { west, south, east, north } = SYNTHETIC_COVERAGE;
  const features = [];
  const add = (name, hierarchy, lat, lng) => {
    const index = features.length;
    const id = `synthetic-${String(index).padStart(6, "0")}`;
    features.push({
      type: "Feature",
      id,
      geometry: {
        type: "Point",
        coordinates: [Number(lng.toFixed(7)), Number(lat.toFixed(7))],
      },
      properties: {
        names: { primary: name },
        taxonomy: { hierarchy },
        confidence: 0.95,
        operating_status: "open",
        addresses: [
          {
            freeform: `Rua ${index}`,
            locality:
              index % UNLISTED_EVERY === UNLISTED_EVERY - 1
                ? "Unlisted Village"
                : SYNTHETIC_CITY.name,
            country: "PT",
          },
        ],
        sources: [
          {
            property: "",
            dataset: "meta",
            license: "CDLA-Permissive-2.0",
            record_id: id,
          },
        ],
      },
    });
  };
  const anywhere = () => [
    between(south + 0.001, north - 0.001),
    between(west + 0.001, east - 0.001),
  ];
  let named = 0;
  while (features.length < venues) {
    const [type, hierarchy] = pick(KINDS);
    const name = `${type} ${pick(FIRST)} ${pick(SECOND)} ${named}`;
    const [lat, lng] = anywhere();
    add(name, hierarchy, lat, lng);
    if (named % REPEAT_EVERY === 0)
      add(name, hierarchy, lat + 20 * METRES, lng);
    if (named % CHAIN_EVERY === 0)
      for (let i = 1; i < CHAIN_BRANCHES; i++)
        add(name, hierarchy, ...anywhere());
    named++;
  }
  features.length = venues;
  for (let i = 0; i < crowd; i++)
    add("Cafe Central", KINDS[0][1], ...anywhere());
  return features;
}

export function writeSyntheticPlaces(output, options) {
  const features = syntheticPlaces(options);
  writeFileSync(
    output,
    `${features.map((feature) => JSON.stringify(feature)).join("\n")}\n`,
  );
  return features.length;
}

if (isMainModule(import.meta.url)) {
  const [output, venues = "3000", crowd = "0"] = process.argv.slice(2);
  if (output === undefined) {
    process.stderr.write(
      "Usage: node tools/synthetic-places.mjs <output.geojsonl> [venues] [crowd]\n",
    );
    process.exitCode = 2;
  } else {
    const written = writeSyntheticPlaces(output, {
      venues: Number(venues),
      crowd: Number(crowd),
    });
    process.stdout.write(`${written} synthetic places\n`);
  }
}
