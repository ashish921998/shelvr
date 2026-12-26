import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { namedCities } from "./model/cityResolution";
import {
  MAX_EDITORIAL_CANDIDATES,
  readEditorialCandidates,
} from "./model/editorialCandidates";
import { logEvent } from "./model/log";
import { placeKey } from "./model/plan";
import {
  addVenue,
  checkDraft,
  type Outcome,
  outcomeValidator,
  saveAppleId,
  saveSelection,
  saveVenueFacts,
  summaryOf,
  summaryValidator,
  twinsOf,
  twinValidator,
  venueDraftValidator,
  venueOf,
  venueValidator,
  withdrawVenue,
  wordsValidator,
} from "./model/placeEditor";
import { CURATED_KINDS, CUISINES } from "./model/placeKinds";
import { foldTerm, searchTerms } from "./model/placeName";
import { RECOMMENDATION_WORDS } from "./model/placeVocab";
import { venueFactsValidator } from "./model/venueEdits";

const MAX_SEARCH_LENGTH = 160;
const MAX_SEARCH_TERMS = 16;
const MAX_CANDIDATES = 100;
const MAX_RESULTS = 40;
const MAX_LISTED = 500;

const editArgs = { placeId: v.id("places"), revision: v.string() };

function logged(action: string, outcome: Outcome): Outcome {
  logEvent("info", "place_editor_write", { action, outcome: outcome.kind });
  return outcome;
}

export const options = internalQuery({
  args: {},
  returns: v.object({
    kinds: v.array(v.string()),
    cuisines: v.array(v.string()),
    words: wordsValidator,
  }),
  handler: async () => {
    const { vibes, occasions, groups, dayparts } = RECOMMENDATION_WORDS;
    return {
      kinds: [...CURATED_KINDS],
      cuisines: [...CUISINES],
      words: {
        vibes: [...vibes],
        occasions: [...occasions],
        groups: [...groups],
        dayparts: [...dayparts],
      },
    };
  },
});

export const cities = internalQuery({
  args: { name: v.string() },
  returns: v.array(
    v.object({
      cityId: v.id("cities"),
      name: v.string(),
      region: v.optional(v.string()),
      countryCode: v.string(),
      timezone: v.string(),
    }),
  ),
  handler: async (ctx, { name }) => {
    const folded = placeKey(name.slice(0, MAX_SEARCH_LENGTH));
    const found =
      folded === "" ? [] : ((await namedCities(ctx, folded, undefined)) ?? []);
    const distinct = new Map(found.map((city) => [city._id, city]));
    return [...distinct.values()].map((city) => ({
      cityId: city._id,
      name: city.name,
      ...(city.region === undefined ? {} : { region: city.region }),
      countryCode: city.countryCode,
      timezone: city.timezone,
    }));
  },
});

export const search = internalQuery({
  args: { text: v.string(), cityId: v.optional(v.id("cities")) },
  returns: v.array(summaryValidator),
  handler: async (ctx, { text, cityId }) => {
    const terms = searchTerms(text.slice(0, MAX_SEARCH_LENGTH))
      .slice(0, MAX_SEARCH_TERMS)
      .map(foldTerm);
    if (terms.length === 0) return [];
    const phrase = terms.join(" ");
    const everywhere = await ctx.db
      .query("places")
      .withSearchIndex("search_folded_name", (q) =>
        q.search("searchName", phrase),
      )
      .take(MAX_CANDIDATES);
    const inCity =
      cityId === undefined
        ? []
        : await ctx.db
            .query("places")
            .withSearchIndex("search_folded_name_by_city", (q) =>
              q.search("searchName", phrase).eq("cityId", cityId),
            )
            .take(MAX_CANDIDATES);
    const rows = new Map(
      [...inCity, ...everywhere].map((row) => [row._id, row]),
    );
    const ranked = [...rows.values()]
      .filter(({ name }) => {
        const words = searchTerms(name).map(foldTerm);
        return terms.every((term) =>
          words.some((word) => word.startsWith(term)),
        );
      })
      .sort(
        (a, b) =>
          Number(b.searchName === phrase) - Number(a.searchName === phrase),
      )
      .slice(0, MAX_RESULTS);
    return await Promise.all(ranked.map((row) => summaryOf(ctx, row)));
  },
});

export const listed = internalQuery({
  args: { cityId: v.id("cities") },
  returns: v.object({
    venues: v.array(summaryValidator),
    complete: v.boolean(),
  }),
  handler: async (ctx, { cityId }) => {
    const rows = await ctx.db
      .query("placeSelections")
      .withIndex("by_city_id_and_approved_and_picked_at", (q) =>
        q.eq("cityId", cityId),
      )
      .order("desc")
      .take(MAX_LISTED + 1);
    const venues = [];
    for (const { placeId } of rows.slice(0, MAX_LISTED)) {
      const place = await ctx.db.get(placeId);
      if (place !== null) venues.push(await summaryOf(ctx, place));
    }
    return { venues, complete: rows.length <= MAX_LISTED };
  },
});

export const candidates = internalQuery({
  args: { cityId: v.id("cities"), limit: v.optional(v.number()) },
  returns: v.array(summaryValidator),
  handler: async (ctx, { cityId, limit = MAX_EDITORIAL_CANDIDATES }) => {
    const found = await readEditorialCandidates(ctx, cityId, limit);
    return await Promise.all(found.map(({ place }) => summaryOf(ctx, place)));
  },
});

export const venue = internalQuery({
  args: { placeId: v.string() },
  returns: v.union(venueValidator, v.null()),
  handler: async (ctx, { placeId }) => {
    const id = ctx.db.normalizeId("places", placeId);
    const place = id === null ? null : await ctx.db.get(id);
    return place === null ? null : await venueOf(ctx, place);
  },
});

export const previewVenue = internalQuery({
  args: { draft: venueDraftValidator },
  returns: v.object({
    problems: v.array(v.string()),
    twins: v.array(twinValidator),
    confirmation: v.optional(v.string()),
  }),
  handler: async (ctx, { draft }) => {
    const { problems, twins, confirmation } = await checkDraft(ctx, draft);
    return {
      problems,
      twins: await twinsOf(ctx, twins),
      ...(confirmation === undefined ? {} : { confirmation }),
    };
  },
});

export const createVenue = internalMutation({
  args: { draft: venueDraftValidator, confirmation: v.string() },
  returns: outcomeValidator,
  handler: async (ctx, { draft, confirmation }) =>
    logged("create", await addVenue(ctx, draft, confirmation)),
});

export const saveFacts = internalMutation({
  args: { ...editArgs, sourceUrl: v.string(), facts: venueFactsValidator },
  returns: outcomeValidator,
  handler: async (ctx, args) =>
    logged("facts", await saveVenueFacts(ctx, args)),
});

export const saveReference = internalMutation({
  args: { ...editArgs, appleId: v.string() },
  returns: outcomeValidator,
  handler: async (ctx, args) =>
    logged("reference", await saveAppleId(ctx, args)),
});

export const savePlanning = internalMutation({
  args: {
    ...editArgs,
    words: v.optional(wordsValidator),
    approved: v.optional(v.boolean()),
    pick: v.optional(v.boolean()),
  },
  returns: outcomeValidator,
  handler: async (ctx, args) =>
    logged("planning", await saveSelection(ctx, args)),
});

export const withdraw = internalMutation({
  args: editArgs,
  returns: outcomeValidator,
  handler: async (ctx, args) =>
    logged("withdraw", await withdrawVenue(ctx, args)),
});
