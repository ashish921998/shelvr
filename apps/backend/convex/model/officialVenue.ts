import { isElsewhere, isNear } from "./matchDistance";
import { foldedSearchName } from "./placeName";
import { hasType, isNode, list, type SchemaNode } from "./schemaOrg";
import { stableJson } from "./stableJson";
import { validPoint } from "./tripPlace";

export type KnownVenue = {
  name: string;
  aliases?: string[];
  lat: number;
  lng: number;
  city: string;
  address?: string;
  postalCode?: string;
  countryCode?: string;
};

export type AttributionProblem =
  | "no_venue"
  | "several_venues"
  | "another_venue"
  | "unplaced_venue";

const VENUE_TYPES = new Set(
  [
    "LocalBusiness FoodEstablishment Restaurant CafeOrCoffeeShop BarOrPub Bakery",
    "Brewery Distillery FastFoodRestaurant IceCreamShop Winery NightClub",
    "EntertainmentBusiness ComedyClub ArtGallery Casino AmusementPark MovieTheater",
    "Museum TouristAttraction LandmarksOrHistoricalBuildings Aquarium Zoo Park",
    "Beach PerformingArtsTheater MusicVenue EventVenue StadiumOrArena CivicStructure",
    "Library Store BookStore ClothingStore Florist GroceryStore LiquorStore MusicStore",
    "ShoppingCenter GiftShop HobbyShop JewelryStore ShoeStore ToyStore DepartmentStore",
    "LodgingBusiness Hotel Hostel BedAndBreakfast Resort Motel Campground",
    "HealthAndBeautyBusiness DaySpa HairSalon BeautySalon SportsActivityLocation",
    "BowlingAlley ExerciseGym GolfCourse HealthClub PublicSwimmingPool SkiResort TennisComplex",
  ].flatMap((line) => line.split(" ")),
);

const HOURS_KEYS = [
  "openingHours",
  "openingHoursSpecification",
  "specialOpeningHoursSpecification",
];
const LOCATED_KEYS = ["address", "geo", ...HOURS_KEYS];
const SINGLE_KEYS = ["location", "address", "geo"];
const BRANCH_KEYS = ["department", "subOrganization"];

const holds = (node: SchemaNode, keys: readonly string[]) =>
  keys.some((key) => list(node[key]).length > 0);

const folded = (value: unknown) =>
  typeof value === "string" ? foldedSearchName(value) : "";

const compact = (value: unknown) => folded(value).replaceAll(" ", "");

const degrees = (value: unknown) =>
  typeof value === "number"
    ? value
    : typeof value === "string" && /^-?\d{1,3}(?:\.\d+)?$/.test(value.trim())
      ? Number(value)
      : NaN;

export function findVenue(
  nodes: readonly SchemaNode[],
  venue: KnownVenue,
  pageUrl: string,
): { node: SchemaNode } | { problem: AttributionProblem } {
  if (
    nodes.some(
      (node) =>
        holds(node, BRANCH_KEYS) ||
        SINGLE_KEYS.some((key) => list(node[key]).length > 1),
    )
  )
    return { problem: "several_venues" };
  const isVenue = (node: SchemaNode) => hasType(node, VENUE_TYPES);
  const sites = [
    ...new Map(
      nodes
        .filter((node) => isVenue(node) || holds(node, LOCATED_KEYS))
        .map((node) => [stableJson(node), node]),
    ).values(),
  ];
  const venues = sites.filter(isVenue);
  if (venues.length === 0) return { problem: "no_venue" };
  const sameSpot = sites.every(
    (site) =>
      isVenue(site) ||
      (!holds(site, HOURS_KEYS) && whereIs(site, venue) === "here"),
  );
  if (venues.length > 1 || !sameSpot) return { problem: "several_venues" };
  const [node] = venues;
  if (!isNamed(node, venue) || !isOnSite(node, pageUrl))
    return { problem: "another_venue" };
  const where = whereIs(node, venue);
  if (where === "here") return { node };
  return {
    problem: where === "elsewhere" ? "another_venue" : "unplaced_venue",
  };
}

function isNamed(node: SchemaNode, venue: KnownVenue): boolean {
  const known = [venue.name, ...(venue.aliases ?? [])].map(folded);
  return [...list(node.name), ...list(node.alternateName)].some((name) => {
    const words = folded(name);
    return words !== "" && known.includes(words);
  });
}

function isOnSite(node: SchemaNode, pageUrl: string): boolean {
  const host = (url: string) =>
    new URL(url, pageUrl).host.replace(/^www\./, "");
  return list(node.url).every((url) => {
    try {
      return typeof url === "string" && host(url) === host(pageUrl);
    } catch {
      return false;
    }
  });
}

type Whereabouts = "here" | "elsewhere" | "unknown";

function whereIs(node: SchemaNode, venue: KnownVenue): Whereabouts {
  const clues = [
    ...list(node.geo).map((geo) => wherePoint(geo, venue)),
    ...list(node.address).map((address) => whereAddress(address, venue)),
  ];
  if (clues.includes("elsewhere")) return "elsewhere";
  return clues.includes("here") ? "here" : "unknown";
}

function wherePoint(geo: unknown, venue: KnownVenue): Whereabouts {
  if (!isNode(geo)) return "unknown";
  const point = { lat: degrees(geo.latitude), lng: degrees(geo.longitude) };
  if (!validPoint(point.lat, point.lng)) return "unknown";
  if (isElsewhere(point, venue)) return "elsewhere";
  return isNear(point, venue) ? "here" : "unknown";
}

function whereAddress(address: unknown, venue: KnownVenue): Whereabouts {
  if (!isNode(address)) return "unknown";
  const country = isNode(address.addressCountry)
    ? address.addressCountry.name
    : address.addressCountry;
  const code = compact(country);
  const differs = (stated: string, known: string) =>
    stated !== "" && known !== "" && stated !== known;
  const postal = compact(address.postalCode);
  const knownPostal = compact(venue.postalCode);
  if (
    (code.length === 2 && differs(code, compact(venue.countryCode))) ||
    differs(postal, knownPostal)
  )
    return "elsewhere";
  const street = folded(address.streetAddress);
  const sameTown =
    (postal !== "" && postal === knownPostal) ||
    folded(address.addressLocality) === folded(venue.city);
  return /\d/.test(street) && street === folded(venue.address) && sameTown
    ? "here"
    : "unknown";
}
