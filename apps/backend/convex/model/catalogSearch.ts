import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

const MAX_CANDIDATES = 80;

export async function catalogCandidates(
  ctx: Pick<QueryCtx, "db">,
  rawSearch: string,
  foldedSearch: string,
): Promise<Doc<"places">[]> {
  const [live, catalog, unfolded] = await Promise.all([
    ctx.db
      .query("places")
      .withSearchIndex("search_folded_name", (q) =>
        q.search("searchName", foldedSearch).eq("status", "live"),
      )
      .take(MAX_CANDIDATES),
    ctx.db
      .query("places")
      .withSearchIndex("search_folded_name_by_city", (q) =>
        q.search("searchName", foldedSearch).eq("status", "catalog"),
      )
      .take(MAX_CANDIDATES),
    ctx.db
      .query("places")
      .withSearchIndex("search_name", (q) =>
        q.search("name", rawSearch).eq("searchName", undefined),
      )
      .take(2 * MAX_CANDIDATES),
  ]);
  const unfoldedOf = (status: "live" | "catalog") =>
    unfolded.filter((row) => row.status === status);
  return [...live, ...unfoldedOf("live"), ...catalog, ...unfoldedOf("catalog")];
}
