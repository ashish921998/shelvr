import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { liveOwner } from "./auth";
import { MAX_ITEM_TITLE_CHARS } from "./itemFields";
import { clipText } from "./clipText";

type SavePlace = WithoutSystemFields<Doc<"savePlaces">>;

export type PlaceSave = Pick<
  Doc<"items">,
  | "_id"
  | "_creationTime"
  | "userId"
  | "tags"
  | "cities"
  | "places"
  | "intents"
  | "placePins"
  | "storageId"
  | "heroImageUrl"
>;

export function placeSaveOf(row: Doc<"savePlaces">): PlaceSave {
  const {
    _id: _id,
    _creationTime: _creationTime,
    itemId,
    savedAt,
    type: _type,
    title: _title,
    url: _url,
    siteName: _siteName,
    author: _author,
    ...fields
  } = row;
  return { ...fields, _id: itemId, _creationTime: savedAt };
}

function clipped(text: string): string {
  if (text.length <= MAX_ITEM_TITLE_CHARS) return text;
  return clipText(text, MAX_ITEM_TITLE_CHARS);
}

function savePlaceOf(item: Doc<"items">): SavePlace {
  return {
    userId: item.userId,
    itemId: item._id,
    savedAt: item._creationTime,
    tags: item.tags,
    ...(item.cities === undefined ? {} : { cities: item.cities }),
    ...(item.places === undefined ? {} : { places: item.places }),
    ...(item.intents === undefined ? {} : { intents: item.intents }),
    ...(item.placePins === undefined ? {} : { placePins: item.placePins }),
    ...(item.storageId === undefined ? {} : { storageId: item.storageId }),
    ...(item.heroImageUrl === undefined
      ? {}
      : { heroImageUrl: item.heroImageUrl }),
    type: item.type,
    ...(item.title === undefined ? {} : { title: clipped(item.title) }),
    ...(item.url === undefined ? {} : { url: item.url }),
    ...(item.siteName === undefined
      ? {}
      : { siteName: clipped(item.siteName) }),
    ...(item.author === undefined ? {} : { author: clipped(item.author) }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length && a.every((value, i) => sameValue(value, b[i]))
    );
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => sameValue(a[key], b[key]));
}

function matches(row: Doc<"savePlaces">, wanted: SavePlace): boolean {
  const { _id: _id, _creationTime: _creationTime, ...stored } = row;
  return sameValue(stored, wanted);
}

export function savePlaceMatches(
  row: Doc<"savePlaces">,
  item: Doc<"items">,
): boolean {
  return matches(row, savePlaceOf(item));
}

export async function syncSavePlace(
  ctx: MutationCtx,
  itemId: Id<"items">,
): Promise<void> {
  await writeSavePlace(ctx, itemId, await ctx.db.get(itemId));
}

export async function syncSavePlaceOf(
  ctx: MutationCtx,
  item: Doc<"items">,
): Promise<void> {
  await writeSavePlace(ctx, item._id, item);
}

async function writeSavePlace(
  ctx: MutationCtx,
  itemId: Id<"items">,
  item: Doc<"items"> | null,
): Promise<void> {
  const row = await ctx.db
    .query("savePlaces")
    .withIndex("by_item", (q) => q.eq("itemId", itemId))
    .unique();
  if (
    item === null ||
    item.status !== "ready" ||
    (await liveOwner(ctx, item.userId)) === null
  ) {
    if (row !== null) await ctx.db.delete(row._id);
    return;
  }
  const wanted = savePlaceOf(item);
  if (row === null) {
    await ctx.db.insert("savePlaces", wanted);
    return;
  }
  if (!matches(row, wanted)) await ctx.db.replace(row._id, wanted);
}
