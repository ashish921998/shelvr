import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import { type CountsOf, family, type Severity } from "./countScan";
import { ownership } from "./providerRefs";
import { sameValue } from "./sameValue";
import {
  type LinkChanges,
  linkChanges,
  type LinkFields,
  linkFieldsOf,
  linkJobOf,
  linksOf,
  MAPPING_VERSION,
  wantedLinks,
} from "./savePlaceLinks";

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
    ...family("links_", {
      matched: "info",
      candidate: "info",
      ambiguous: "info",
      missing_id: "info",
      name_only: "info",
      excluded: "info",
    }),
  },
  links: {
    links: "info",
    linksOfDeletingAccounts: "info",
    orphanLinks: "blocks",
  },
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
): Promise<boolean> {
  if ((await liveOwner(ctx, item.userId)) === null) return false;
  if (item.status === "ready") counts.readySaves++;
  const stored = await linksOf(ctx, item._id);
  const job = await linkJobOf(ctx, item._id);
  if (stored.length > 0) counts.linkedSaves++;
  await countLinks(ctx, stored, counts);
  if (job?.nextAttemptAt !== undefined) {
    counts.pendingSaves++;
    return false;
  }
  const changes = linkChanges(stored, await wantedLinks(ctx, item, stored));
  const { inserts, updates, removes } = changes;
  if (inserts.length + updates.length + removes.length === 0)
    return job !== null;
  if (stored.length === 0 && job === null) {
    counts.unlinkedSaves++;
    return false;
  }
  counts[differenceOf(changes, stored)]++;
  return true;
}

export async function auditLink(
  ctx: QueryCtx,
  link: Doc<"savePlaceLinks">,
  counts: CountsOf<typeof LINK_COUNTERS.links>,
): Promise<Id<"items"> | null> {
  counts.links++;
  if ((await liveOwner(ctx, link.userId)) === null) {
    counts.linksOfDeletingAccounts++;
    return null;
  }
  if ((await ctx.db.get(link.itemId)) !== null) return null;
  counts.orphanLinks++;
  return link.itemId;
}
