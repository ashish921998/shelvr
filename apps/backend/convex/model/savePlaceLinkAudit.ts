import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx, QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import {
  addInto,
  type CountsOf,
  family,
  type Scan,
  scan,
  scanCounts,
  type Severity,
  zeroOf,
} from "./countScan";
import { canonicalPlace, ownership } from "./providerRefs";
import { VENUE_COUNTERS } from "./restrictedVenues";
import { sameValue } from "./sameValue";
import {
  type LinkChanges,
  type LinkFields,
  linkFieldsOf,
  type LinkPlan,
  MAPPING_VERSION,
  planLinks,
} from "./savePlaceLinks";

export const RESOLUTIONS = {
  matched: "info",
  candidate: "info",
  ambiguous: "info",
  missing_id: "info",
  name_only: "info",
  excluded: "info",
} as const satisfies Record<Doc<"savePlaceLinks">["resolution"], Severity>;

export const LINK_COUNTERS = {
  saves: {
    readySaves: "info",
    linkedSaves: "info",
    unlinkedSaves: "investigate",
    pendingSaves: "info",
    catalogChangedSaves: "info",
    olderMappingSaves: "info",
    staleSaves: "blocks",
    matchedWithoutRef: "investigate",
    ...family("links_", RESOLUTIONS),
  },
  links: {
    links: "info",
    linksOfDeletingAccounts: "info",
    orphanLinks: "blocks",
    wrongOwnerLinks: "blocks",
    duplicateLinks: "blocks",
    inconsistentLinks: "blocks",
    danglingVenueLinks: "blocks",
    mergedVenueLinks: "info",
    restrictedVenueLinks: "info",
  },
  venues: VENUE_COUNTERS,
  jobs: { waitingJobs: "info", failedJobs: "blocks" },
  repairs: {
    repairedSaves: "info",
    unrepairedSaves: "investigate",
    failedRepairs: "blocks",
  },
} as const satisfies Record<string, Record<string, Severity>>;

type SaveCounts = CountsOf<typeof LINK_COUNTERS.saves>;

function saveOnly(fields: LinkFields) {
  const {
    resolution: _resolution,
    reason: _reason,
    placeId: _placeId,
    matchedRef: _matchedRef,
    restrictedVenueId: _restrictedVenueId,
    ...rest
  } = fields;
  return rest;
}

function differenceOf(
  { inserts, updates, removes }: LinkChanges,
  stored: readonly Doc<"savePlaceLinks">[],
): "catalogChangedSaves" | "olderMappingSaves" | "staleSaves" {
  if (stored.some((link) => link.mappingVersion < MAPPING_VERSION))
    return "olderMappingSaves";
  const catalogOnly = updates.every(
    ({ link, wanted }) =>
      link.resolution !== "excluded" &&
      wanted.resolution !== "excluded" &&
      sameValue(saveOnly(linkFieldsOf(link)), saveOnly(wanted)),
  );
  return inserts.length === 0 && removes.length === 0 && catalogOnly
    ? "catalogChangedSaves"
    : "staleSaves";
}

export type LinkDifference =
  | "pendingSaves"
  | "unlinkedSaves"
  | ReturnType<typeof differenceOf>;

export function linkDifference({
  stored,
  changes,
  job,
}: LinkPlan): LinkDifference | null {
  if (job?.nextAttemptAt !== undefined) return "pendingSaves";
  const { inserts, updates, removes } = changes;
  if (inserts.length + updates.length + removes.length === 0) return null;
  if (stored.length === 0 && job === null) return "unlinkedSaves";
  return differenceOf(changes, stored);
}

async function countLinks(
  ctx: QueryCtx,
  links: readonly Doc<"savePlaceLinks">[],
  counts: SaveCounts,
): Promise<void> {
  for (const { resolution, matchedRef } of links) {
    counts[`links_${resolution}`]++;
    if (
      matchedRef !== undefined &&
      (await ownership(ctx, matchedRef.provider, matchedRef.ref)).kind ===
        "free"
    )
      counts.matchedWithoutRef++;
  }
}

export async function auditSave(
  ctx: QueryCtx,
  item: Doc<"items">,
  counts: SaveCounts,
  createVenues: boolean,
): Promise<boolean> {
  if ((await liveOwner(ctx, item.userId)) === null) return false;
  if (item.status === "ready") counts.readySaves++;
  const plan = await planLinks(ctx, item._id, item, createVenues);
  if (plan.stored.length > 0) counts.linkedSaves++;
  await countLinks(ctx, plan.stored, counts);
  const difference = linkDifference(plan);
  if (difference === null) return plan.job !== null;
  counts[difference]++;
  return difference !== "pendingSaves" && difference !== "unlinkedSaves";
}

type LinkCounts = CountsOf<typeof LINK_COUNTERS.links>;

const isConsistent = ({
  resolution,
  placeId,
  matchedRef,
  restrictedVenueId,
  reason,
}: Doc<"savePlaceLinks">) =>
  (placeId !== undefined) === (resolution === "matched") &&
  (matchedRef !== undefined) === (resolution === "matched") &&
  (restrictedVenueId === undefined || resolution === "candidate") &&
  (reason !== undefined) ===
    (resolution === "ambiguous" || resolution === "excluded");

async function venueProblem(
  ctx: QueryCtx,
  { placeId, restrictedVenueId, appleId }: Doc<"savePlaceLinks">,
): Promise<keyof LinkCounts | null> {
  if (restrictedVenueId !== undefined) {
    const venue = await ctx.db.get(restrictedVenueId);
    if (venue === null) return "danglingVenueLinks";
    return venue.ref === appleId ? null : "inconsistentLinks";
  }
  if (placeId === undefined) return null;
  const venue = await canonicalPlace(ctx, placeId);
  if (venue.kind !== "place") return "danglingVenueLinks";
  return venue.place._id === placeId ? null : "mergedVenueLinks";
}

async function linkProblems(
  ctx: QueryCtx,
  link: Doc<"savePlaceLinks">,
  item: Doc<"items">,
  owner: Doc<"users"> | null,
): Promise<(keyof LinkCounts)[]> {
  const problems: (keyof LinkCounts)[] = [];
  if (owner === null || item.userId !== link.userId)
    problems.push("wrongOwnerLinks");
  const first = await ctx.db
    .query("savePlaceLinks")
    .withIndex("by_item_and_key", (q) =>
      q.eq("itemId", link.itemId).eq("key", link.key),
    )
    .first();
  if (first?._id !== link._id) problems.push("duplicateLinks");
  if (!isConsistent(link)) return [...problems, "inconsistentLinks"];
  const problem = await venueProblem(ctx, link);
  return problem === null ? problems : [...problems, problem];
}

export async function auditLink(
  ctx: QueryCtx,
  link: Doc<"savePlaceLinks">,
  counts: LinkCounts,
): Promise<Id<"items"> | null> {
  counts.links++;
  if (link.restrictedVenueId !== undefined) counts.restrictedVenueLinks++;
  const owner = await ctx.db.get(link.userId);
  if (owner?.deleting === true) {
    counts.linksOfDeletingAccounts++;
    return null;
  }
  const item = await ctx.db.get(link.itemId);
  const problems: (keyof LinkCounts)[] =
    item === null
      ? ["orphanLinks"]
      : await linkProblems(ctx, link, item, owner);
  for (const problem of problems) counts[problem]++;
  return problems.length === 0 ? null : link.itemId;
}

export type LinkScan = {
  saves: SaveCounts;
  links: LinkCounts;
  venues: CountsOf<typeof VENUE_COUNTERS>;
  jobs: CountsOf<typeof LINK_COUNTERS.jobs>;
  found: Set<Id<"items">>;
};

export async function scanLinks(
  ctx: ActionCtx,
  state: Scan,
  pageSize: number,
  createVenues: boolean,
): Promise<LinkScan> {
  const { savePlaceLinks } = internal;
  const found = new Set<Id<"items">>();
  const saves = zeroOf(LINK_COUNTERS.saves);
  await scan(
    state,
    pageSize,
    (cursor, size) =>
      ctx.runQuery(savePlaceLinks.auditSavesPage, {
        cursor,
        pageSize: size,
        createVenues,
      }),
    (page) => {
      addInto(saves, page.counts);
      for (const id of page.repairs) found.add(id);
    },
  );
  const links = zeroOf(LINK_COUNTERS.links);
  await scan(
    state,
    pageSize,
    (cursor, size) =>
      ctx.runQuery(savePlaceLinks.auditLinksPage, { cursor, pageSize: size }),
    (page) => {
      addInto(links, page.counts);
      for (const id of page.repairs) found.add(id);
    },
  );
  const venues = await scanCounts(
    state,
    pageSize,
    VENUE_COUNTERS,
    (cursor, size) =>
      ctx.runQuery(savePlaceLinks.auditVenuesPage, { cursor, pageSize: size }),
  );
  const jobs = await scanCounts(
    state,
    pageSize,
    LINK_COUNTERS.jobs,
    (cursor, size) =>
      ctx.runQuery(savePlaceLinks.auditJobsPage, { cursor, pageSize: size }),
  );
  return { saves, links, venues, jobs, found };
}
