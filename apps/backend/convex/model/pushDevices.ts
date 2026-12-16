import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

const MAX_DEVICES_PER_NOTIFICATION = 20;
const DEVICE_SCAN_LIMIT = 100;

type Device = Doc<"notificationDevices">;

export async function enabledDevices(
  ctx: QueryCtx,
  userId: string,
  include: (device: Device) => boolean = () => true,
): Promise<{ enabled: Device[]; selected: Device[] }> {
  const enabled = await ctx.db
    .query("notificationDevices")
    .withIndex("by_user_and_enabled", (q) =>
      q.eq("userId", userId).eq("enabled", true),
    )
    .take(DEVICE_SCAN_LIMIT);
  return {
    enabled,
    selected: enabled.filter(include).slice(0, MAX_DEVICES_PER_NOTIFICATION),
  };
}
