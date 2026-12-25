import type { QueryCtx } from "../_generated/server";
import { importContext, importPlaces } from "./catalogImport";
import type { Release } from "./catalogRelease";
import { isSkipped, type SentPlace } from "./openPlaces";
import { type PreviewCounts, tallyRecord, zeroPreview } from "./previewCounts";
import { type ShadowRow, shadowWrites } from "./shadowWrites";

export async function previewPlaces(
  ctx: QueryCtx,
  release: Release,
  places: readonly SentPlace[],
  { now, carried }: { now: number; carried: ShadowRow[] },
): Promise<{ counts: PreviewCounts; next: number; changed: ShadowRow[] }> {
  const counts = zeroPreview();
  const shadow = shadowWrites(ctx, {
    label: places.find((place) => !isSkipped(place))?.ref ?? "",
    now,
    carried,
  });
  const next = await importPlaces(
    shadow.ctx,
    await importContext(ctx, release),
    places,
    0,
    (result) => tallyRecord(counts, result),
  );
  const { documentsRead, bytesRead } = await ctx.meta.getTransactionMetrics();
  const cost = {
    documentsRead: documentsRead.used,
    bytesRead: bytesRead.used,
    projectedWrites: shadow.cost.writes,
    insertedBytes: shadow.cost.insertedBytes,
  };
  return { counts: { ...counts, cost }, next, changed: await shadow.changed() };
}
