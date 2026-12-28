import { type ObjectType, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { aiAllowed } from "../aiConsent";
import { ID_CALLS, type IdAnswer, type IdFailure } from "./appleMaps";
import { type CountsOf, family, type Severity } from "./countScan";
import { fullPlaceKey } from "./itemFields";
import {
  couldBeProven,
  failedProof,
  type EvidenceSave,
  provenPlaces,
  withSpaceLabels,
} from "./placeEvidence";
import { squash } from "./plan";
import { isPublicCategory, venueEvidence } from "./restrictedVenues";
import { type LinkFields, planLinks } from "./savePlaceLinks";

const CHECKS = {
  eligible: "info",
  already_confirmed: "info",
  not_waiting: "info",
  repeated_id: "info",
  category_missing: "info",
  category_not_eligible: "info",
  category_conflict: "info",
  unclear_label: "info",
} as const satisfies Record<string, Severity>;

type Check = keyof typeof CHECKS;

const SKIPS = {
  not_ready: "info",
  not_permitted: "info",
  corrected: "info",
} as const satisfies Record<string, Severity>;

export const REVERIFY_COUNTERS = {
  saves: "info",
  eligibleSaves: "info",
  mostCalls: "info",
  ...family("saves_", SKIPS),
  ...family("places_", CHECKS),
} as const satisfies Record<string, Severity>;

export type ReverifyCounts = CountsOf<typeof REVERIFY_COUNTERS>;

export type Outcome = IdFailure | "confirmed" | ReturnType<typeof failedProof>;

export const callsFor = (places: number) => places * ID_CALLS + 1;

export const reverifyEnabled = () => env.SAVE_PLACE_REVERIFY_ENABLED === "true";

export async function openReverify(
  ctx: QueryCtx,
): Promise<Doc<"savePlaceReverifyRuns"> | null> {
  for (const state of ["running", "paused"] as const) {
    const run = await ctx.db
      .query("savePlaceReverifyRuns")
      .withIndex("by_state", (q) => q.eq("state", state))
      .first();
    if (run !== null) return run;
  }
  return null;
}

type LabelledSave = Doc<"items"> & Pick<EvidenceSave, "spaceLabels">;
type Target = {
  position: number;
  appleId: string;
  nameKey: string;
  link: LinkFields;
};
type CheckedSave = {
  save: LabelledSave;
  skipped: keyof typeof SKIPS | null;
  checks: Check[];
  targets: Target[];
};

const pinsOf = ({ placePins = [] }: Doc<"items">, appleId: string) =>
  placePins.filter((pin) => pin.appleId === appleId);

function checkPlace(
  save: LabelledSave,
  link: LinkFields,
  seen: ReadonlySet<string>,
): Check {
  const { appleId, category } = link;
  if (link.resolution !== "candidate" || appleId === undefined)
    return "not_waiting";
  const evidence = venueEvidence(save, link);
  if (evidence === "confirmed") return "already_confirmed";
  if (evidence !== "category_untrusted") return evidence;
  if (category === undefined || !isPublicCategory(category))
    return "category_not_eligible";
  if (pinsOf(save, appleId).some((pin) => pin.category !== category))
    return "category_conflict";
  if (!couldBeProven(save, link)) return "unclear_label";
  return seen.has(appleId) ? "repeated_id" : "eligible";
}

export async function checkSave(
  ctx: QueryCtx,
  item: Doc<"items">,
): Promise<CheckedSave> {
  const skipped =
    item.status !== "ready"
      ? "not_ready"
      : !(await aiAllowed(ctx, item.userId))
        ? "not_permitted"
        : item.placesEdited
          ? "corrected"
          : null;
  if (skipped !== null) return { save: item, skipped, checks: [], targets: [] };
  const { wanted } = await planLinks(ctx, item._id, item, false);
  const save = await withSpaceLabels(ctx, item);
  const targets: Target[] = [];
  const seen = new Set<string>();
  const checks = wanted.map((link, position) => {
    const check = checkPlace(save, link, seen);
    const { appleId, pinName = link.name } = link;
    if (check === "eligible" && appleId !== undefined) {
      seen.add(appleId);
      const nameKey = fullPlaceKey(pinName, item.cities);
      targets.push({ position, appleId, nameKey, link });
    }
    return check;
  });
  return { save, skipped, checks, targets };
}

export function countCheckedSave(
  { skipped, checks, targets }: CheckedSave,
  counts: ReverifyCounts,
): void {
  counts.saves++;
  if (skipped !== null) counts[`saves_${skipped}`]++;
  if (targets.length > 0) {
    counts.eligibleSaves++;
    counts.mostCalls += callsFor(1) * targets.length;
  }
  for (const check of checks) counts[`places_${check}`]++;
}

export function saveVersion(item: Doc<"items">): string {
  return JSON.stringify([
    item.userId,
    item.processingRunId ?? null,
    item.cities ?? [],
    item.places ?? [],
    item.placePins ?? [],
    item.intents ?? [],
    item.placeLocations ?? [],
  ]);
}

export const claimedArgs = {
  itemId: v.id("items"),
  version: v.string(),
  appleId: v.string(),
};

export type Claimed = ObjectType<typeof claimedArgs>;

export async function claimedTarget(
  ctx: QueryCtx,
  { itemId, version, appleId }: Claimed,
): Promise<{ save: LabelledSave; target: Target } | null> {
  const item = await ctx.db.get(itemId);
  if (item === null || saveVersion(item) !== version) return null;
  const { save, targets } = await checkSave(ctx, item);
  const target = targets.find((each) => each.appleId === appleId);
  return target === undefined ? null : { save, target };
}

export async function storeAnswer(
  ctx: MutationCtx,
  claimed: Claimed,
  { name, venue }: IdAnswer,
): Promise<Outcome> {
  const current = await claimedTarget(ctx, claimed);
  if (current === null) return "changed";
  const { save, target } = current;
  if (venue.appleId !== target.appleId) return "id_changed";
  if (squash(name) !== target.nameKey) return "name_differs";
  const known = save.confirmedPlaces ?? [];
  const found = pinsOf(save, target.appleId).filter(
    (pin) => fullPlaceKey(pin.name, save.cities) === target.nameKey,
  );
  const proven = provenPlaces(
    save,
    found,
    found.map((pin) => ({ name: pin.name, venue })),
  );
  const added = proven.filter((evidence) => !known.includes(evidence));
  const confirmedPlaces = [...known, ...added];
  if (
    added.length === 0 ||
    venueEvidence({ ...save, confirmedPlaces }, target.link) !== "confirmed"
  )
    return failedProof(save, target.link, venue);
  await ctx.db.patch(claimed.itemId, { confirmedPlaces });
  return "confirmed";
}
