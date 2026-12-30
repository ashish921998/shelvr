import type { QueryCtx } from "../_generated/server";
import { openRun } from "./importRun";
import { requireNoMerge } from "./openMerge";
import { openOperation } from "./placeVisibility";

const MAX_REASON = 200;

export async function requireQuietCatalog(ctx: QueryCtx): Promise<void> {
  for (const provider of ["overture", "foursquare"] as const) {
    const run = await openRun(ctx, provider);
    if (run)
      throw new Error(
        `Import ${run._id} is still ${run.state}. Finish or cancel it first`,
      );
  }
  const operation = await openOperation(ctx);
  if (operation)
    throw new Error(
      `Visibility operation ${operation._id} is still ${operation.state}. Resume or cancel it first`,
    );
  await requireNoMerge(ctx);
}

export function requireReason(reason: string): string {
  const why = reason.trim();
  if (why === "" || why.length > MAX_REASON)
    throw new Error(`Give a reason of at most ${MAX_REASON} characters`);
  return why;
}

export function requireConfirmation(given: string, planned: string): void {
  if (!/^[0-9a-f]{64}$/.test(given))
    throw new Error("Pass the confirmation that the preview returned");
  if (given !== planned)
    throw new Error("Something changed since the preview. Preview again");
}
