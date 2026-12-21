import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { CITY_CONFIRM_KM } from "./cityResolution";
import { isValidTimezone } from "./notificationSchedule";
import { placeKey } from "./plan";
import { distanceKm } from "./trip";

const MAX_NAME_LENGTH = 100;
const MAX_NAMES_PER_SEED = 20;
export const MAX_NAMES_PER_CITY = 200;

const REGION_CODE = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WIKIDATA_ID = /^Q[1-9][0-9]*$/;
const LOCALE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export const COUNTRY_CODES = new Set(
  `
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ
  BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR
  CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
  LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ
  MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF
  PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI
  SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR
  TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK
`
    .trim()
    .split(/\s+/),
);

export const cityNameValidator = v.object({
  name: v.string(),
  locale: v.optional(v.string()),
});

export const seedCityValidator = v.object({
  name: v.string(),
  region: v.optional(v.string()),
  regionCode: v.optional(v.string()),
  countryCode: v.string(),
  lat: v.number(),
  lng: v.number(),
  timezone: v.string(),
  slug: v.optional(v.string()),
  wikidataId: v.string(),
  names: v.optional(v.array(cityNameValidator)),
});

export type SeedCity = Infer<typeof seedCityValidator>;
export type CityName = Infer<typeof cityNameValidator>;

const isText = (text: string | undefined) =>
  text === undefined ||
  (text.length > 0 && text.length <= MAX_NAME_LENGTH && text === text.trim());

const matches = (pattern: RegExp, text: string | undefined) =>
  text === undefined || pattern.test(text);

export function validateName({ name, locale }: CityName) {
  if (!isText(name) || !placeKey(name) || !matches(LOCALE, locale))
    throw new Error("Invalid city name");
}

export function validateSeed(seed: SeedCity) {
  const checks = [
    isText(seed.name) && placeKey(seed.name) !== "",
    isText(seed.region),
    COUNTRY_CODES.has(seed.countryCode),
    matches(REGION_CODE, seed.regionCode),
    Boolean(seed.region) === Boolean(seed.regionCode),
    !seed.regionCode || seed.regionCode.startsWith(`${seed.countryCode}-`),
    Number.isFinite(seed.lat) && Math.abs(seed.lat) <= 90,
    Number.isFinite(seed.lng) && Math.abs(seed.lng) <= 180,
    isValidTimezone(seed.timezone),
    matches(SLUG, seed.slug),
    WIKIDATA_ID.test(seed.wikidataId),
    (seed.names?.length ?? 0) <= MAX_NAMES_PER_SEED,
  ];
  if (checks.includes(false)) throw new Error("Invalid city");
  seed.names?.forEach(validateName);
}

const disagree = (a: string | undefined, b: string | undefined) =>
  Boolean(a && b && a !== b);

export function sameFacts(city: Doc<"cities">, seed: SeedCity) {
  return ![
    city.countryCode !== seed.countryCode,
    city.mergedInto !== undefined,
    distanceKm(city, seed) > CITY_CONFIRM_KM,
    city.regionCode !== seed.regionCode,
    placeKey(city.region ?? "") !== placeKey(seed.region ?? ""),
    disagree(city.slug, seed.slug),
  ].includes(true);
}
