import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { MAX_CITY_NAME_ROWS, survivingCity } from "./cityResolution";
import { placeKey } from "./plan";
import { MAX_CITY_CHARS, tidyCity } from "./trip";

export async function resolvePlannerCity(
  ctx: QueryCtx,
  city: string,
): Promise<Id<"cities"> | null> {
  const name = tidyCity(city);
  const folded = placeKey(name);
  if (!folded || name.length > MAX_CITY_CHARS) return null;
  const rows = await ctx.db
    .query("cityNames")
    .withIndex("by_folded_and_country_code", (q) => q.eq("folded", folded))
    .take(MAX_CITY_NAME_ROWS + 1);
  if (rows.length > MAX_CITY_NAME_ROWS) return null;
  const unclipped = rows.filter(
    (row) => tidyCity(row.name).length <= MAX_CITY_CHARS,
  );
  const named = [...new Set(unclipped.map(({ cityId }) => cityId))];
  const survivors = await Promise.all(
    named.map(async (id) => (await survivingCity(ctx, id))?._id ?? null),
  );
  const [only = null, ...others] = new Set(survivors);
  return others.length === 0 ? only : null;
}
