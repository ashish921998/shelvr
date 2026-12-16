import type { Doc } from "../_generated/dataModel";

export const SPACE_QUERY_RESERVE = 64;
export const SPACE_READ_RESERVE = 1024 * 1024;

function savedAtOf(join: Doc<"spaceItems">): number {
  return join.savedAt ?? join._creationTime;
}

export function newestSavesFirst(
  joins: readonly Doc<"spaceItems">[],
): Doc<"spaceItems">[] {
  return [...joins].sort((a, b) => savedAtOf(b) - savedAtOf(a));
}
