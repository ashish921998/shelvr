import type { WithoutSystemFields } from "convex/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import { removalsForSave } from "./placeRemovals";
import { placeKey } from "./plan";
import { canonicalPlace, type Ownership, ownership } from "./providerRefs";
import { type EvidenceSave, withSpaceLabels } from "./placeEvidence";
import {
  ensureRestrictedVenue,
  restrictedVenueOf,
  venueEvidence,
  venuesEnabled,
} from "./restrictedVenues";
import { sameValue } from "./sameValue";
import {
  baseKey,
  conflictingAppleIds,
  type Occurrence,
  type Resolution,
  resolveOccurrence,
  saveCities,
  saveOccurrences,
} from "./saveVenues";

type Link = Doc<"savePlaceLinks">;
export type LinkFields = Omit<WithoutSystemFields<Link>, "resolvedAt">;
type Outcome = Pick<
  LinkFields,
  "resolution" | "reason" | "placeId" | "matchedRef" | "restrictedVenueId"
>;

export const MAPPING_VERSION = 1;
export const MAX_LINK_ATTEMPTS = 5;
export const LINK_RETRY_MS = 10 * 60 * 1000;

export function linksEnabled(): boolean {
  return env.SAVE_PLACE_LINKS_ENABLED === "true";
}

export async function linksOf(
  ctx: QueryCtx,
  itemId: Id<"items">,
): Promise<Link[]> {
  return await ctx.db
    .query("savePlaceLinks")
    .withIndex("by_item_and_key", (q) => q.eq("itemId", itemId))
    .collect();
}

export async function linkJobOf(
  ctx: QueryCtx,
  itemId: Id<"items">,
): Promise<Doc<"savePlaceLinkJobs"> | null> {
  return await ctx.db
    .query("savePlaceLinkJobs")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .unique();
}

export async function queueLinks(
  ctx: MutationCtx,
  item: Doc<"items">,
): Promise<void> {
  if (!linksEnabled() || (await liveOwner(ctx, item.userId)) === null) return;
  const job = await linkJobOf(ctx, item._id);
  const fields = { attempts: 1, nextAttemptAt: Date.now() + LINK_RETRY_MS };
  if (job === null)
    await ctx.db.insert("savePlaceLinkJobs", { itemId: item._id, ...fields });
  else await ctx.db.patch(job._id, fields);
  await ctx.scheduler.runAfter(0, internal.savePlaceLinks.reconcile, {
    itemId: item._id,
  });
}

export async function dropLinkJob(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<void> {
  const job = await linkJobOf(ctx, itemId);
  if (job !== null) await ctx.db.delete(job._id);
}

export async function dropLinks(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<void> {
  for (const link of await linksOf(ctx, itemId)) await ctx.db.delete(link._id);
  await dropLinkJob(ctx, itemId);
}

const matchedTo = (placeId: Id<"places">, ref: string): Outcome => ({
  resolution: "matched",
  placeId,
  matchedRef: { provider: "apple", ref },
});

function outcomeOf(resolution: Resolution, ref: string): Outcome {
  if (resolution.status === "matched")
    return matchedTo(resolution.placeId, ref);
  return {
    resolution: resolution.status,
    ...("reason" in resolution ? { reason: resolution.reason } : {}),
  };
}

function isUnchanged(link: Link, occurrence: Occurrence): boolean {
  return (
    link.point !== undefined &&
    sameValue(link.point, occurrence.point) &&
    link.mappingVersion === MAPPING_VERSION &&
    link.matchedRef?.ref === occurrence.appleId &&
    baseKey(link.key) === baseKey(occurrence.key) &&
    placeKey(link.city ?? "") === placeKey(occurrence.city ?? "") &&
    link.corrected === occurrence.corrected
  );
}

async function keptPlace(
  ctx: QueryCtx,
  occurrence: Occurrence,
  stored: readonly Link[],
  owner: Ownership,
): Promise<Id<"places"> | undefined> {
  const placeId = stored.find(
    (link) => link.placeId !== undefined && isUnchanged(link, occurrence),
  )?.placeId;
  if (placeId === undefined) return undefined;
  const current = await canonicalPlace(ctx, placeId);
  if (current.kind !== "place") return undefined;
  const owners =
    owner.kind === "free"
      ? [current.place]
      : owner.kind === "owned"
        ? [owner.place]
        : owner.places;
  return owners.some(({ _id }) => _id === current.place._id)
    ? current.place._id
    : undefined;
}

async function resolveLink(
  ctx: QueryCtx,
  occurrence: Occurrence,
  save: {
    cities: readonly string[];
    conflicts: ReadonlySet<string>;
    evidence: EvidenceSave | null;
  },
  stored: readonly Link[],
): Promise<Outcome> {
  const alone = resolveOccurrence(occurrence, { ...save, catalog: [] });
  if (alone.status !== "candidate") return outcomeOf(alone, "");
  const { appleId } = alone;
  const owner = await ownership(ctx, "apple", appleId);
  const kept = await keptPlace(ctx, occurrence, stored, owner);
  if (kept !== undefined) return matchedTo(kept, appleId);
  if (owner.kind === "shared")
    return { resolution: "ambiguous", reason: "catalog_duplicate" };
  if (owner.kind === "broken")
    return { resolution: "ambiguous", reason: "catalog_broken" };
  if (owner.kind === "owned")
    return outcomeOf(
      resolveOccurrence(occurrence, { ...save, catalog: [owner.place] }),
      appleId,
    );
  const venue =
    save.evidence !== null &&
    venueEvidence(save.evidence, occurrence) === "confirmed"
      ? await restrictedVenueOf(ctx, appleId)
      : null;
  return {
    resolution: "candidate",
    ...(venue === null ? {} : { restrictedVenueId: venue._id }),
  };
}

async function evidenceOf(
  ctx: QueryCtx,
  item: Doc<"items"> | null,
): Promise<EvidenceSave | null> {
  if (item?.status !== "ready") return null;
  return item.confirmedPlaces?.length ? await withSpaceLabels(ctx, item) : item;
}

async function wantedLinks(
  ctx: QueryCtx,
  item: Doc<"items"> | null,
  stored: readonly Link[],
  evidence: EvidenceSave | null,
  onlyAppleId?: string,
): Promise<LinkFields[]> {
  if (item === null || item.status !== "ready") return [];
  const owner = await liveOwner(ctx, item.userId);
  if (owner === null) return [];
  const occurrences = saveOccurrences(item, await removalsForSave(ctx, item));
  const save = {
    cities: saveCities(item),
    conflicts: conflictingAppleIds(occurrences),
    evidence,
  };
  const links: LinkFields[] = [];
  for (const occurrence of occurrences) {
    if (onlyAppleId !== undefined && occurrence.appleId !== onlyAppleId)
      continue;
    const { hidden: _hidden, cityConflict: _conflict, ...fields } = occurrence;
    links.push({
      ...fields,
      userId: owner._id,
      itemId: item._id,
      savedAt: item._creationTime,
      ...(await resolveLink(ctx, occurrence, save, stored)),
      mappingVersion: MAPPING_VERSION,
    });
  }
  return links;
}

export async function stillWaits(
  ctx: QueryCtx,
  itemId: Id<"items">,
  appleId: string,
): Promise<boolean> {
  const wanted = await wantedLinks(
    ctx,
    await ctx.db.get(itemId),
    await linksOf(ctx, itemId),
    null,
    appleId,
  );
  return wanted.some(({ resolution }) => resolution === "candidate");
}

export type LinkChanges = {
  inserts: LinkFields[];
  updates: { link: Link; wanted: LinkFields }[];
  removes: Link[];
};

export function linkFieldsOf(link: Link): LinkFields {
  const {
    _id: _id,
    _creationTime: _creationTime,
    resolvedAt: _resolvedAt,
    ...fields
  } = link;
  return fields;
}

const needsVenue = (evidence: EvidenceSave, link: LinkFields) =>
  link.resolution === "candidate" &&
  link.restrictedVenueId === undefined &&
  venueEvidence(evidence, link) === "confirmed";

export function linkChanges(
  stored: readonly Link[],
  wanted: readonly LinkFields[],
  sharing: ReadonlySet<LinkFields>,
): LinkChanges {
  const left = new Map(stored.map((link) => [link._id, link]));
  const changes: LinkChanges = { inserts: [], updates: [], removes: [] };
  for (const fields of wanted) {
    const link = stored.find(({ key }) => key === fields.key);
    if (link === undefined) {
      changes.inserts.push(fields);
      continue;
    }
    left.delete(link._id);
    if (sharing.has(fields) || !sameValue(linkFieldsOf(link), fields))
      changes.updates.push({ link, wanted: fields });
  }
  changes.removes.push(...left.values());
  return changes;
}

export type LinkPlan = {
  evidence: EvidenceSave | null;
  stored: Link[];
  wanted: LinkFields[];
  changes: LinkChanges;
  sharing: ReadonlySet<LinkFields>;
  newVenues: string[];
  job: Doc<"savePlaceLinkJobs"> | null;
};

export async function planLinks(
  ctx: QueryCtx,
  itemId: Id<"items">,
  item: Doc<"items"> | null,
  createVenues: boolean,
): Promise<LinkPlan> {
  const stored = await linksOf(ctx, itemId);
  const evidence = await evidenceOf(ctx, item);
  const wanted = await wantedLinks(ctx, item, stored, evidence);
  const sharing = new Set(
    createVenues && evidence !== null
      ? wanted.filter((link) => needsVenue(evidence, link))
      : [],
  );
  const refs = [...sharing].flatMap(({ appleId }) => appleId ?? []);
  return {
    evidence,
    stored,
    wanted,
    changes: linkChanges(stored, wanted, sharing),
    sharing,
    newVenues: [...new Set(refs)],
    job: await linkJobOf(ctx, itemId),
  };
}

export async function applyLinks(
  ctx: MutationCtx,
  { changes: { inserts, updates, removes }, sharing, newVenues, job }: LinkPlan,
): Promise<void> {
  const resolvedAt = Date.now();
  const venues = new Map<string, Id<"restrictedVenues">>();
  for (const ref of newVenues)
    venues.set(ref, await ensureRestrictedVenue(ctx, ref));
  const ready = (fields: LinkFields) => {
    const restrictedVenueId = sharing.has(fields)
      ? venues.get(fields.appleId ?? "")
      : undefined;
    return {
      ...fields,
      ...(restrictedVenueId === undefined ? {} : { restrictedVenueId }),
      resolvedAt,
    };
  };
  for (const link of removes) await ctx.db.delete(link._id);
  for (const { link, wanted } of updates)
    await ctx.db.replace(link._id, ready(wanted));
  for (const fields of inserts)
    await ctx.db.insert("savePlaceLinks", ready(fields));
  if (job !== null) await ctx.db.delete(job._id);
}

export async function reconcileLinks(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<boolean> {
  if (!linksEnabled()) return false;
  const item = await ctx.db.get(itemId);
  await applyLinks(ctx, await planLinks(ctx, itemId, item, venuesEnabled()));
  return true;
}
