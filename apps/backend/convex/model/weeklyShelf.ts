import type { Doc } from "../_generated/dataModel";

type PushDevice = Pick<
  Doc<"notificationDevices">,
  "platform" | "nativeKind" | "registrationId"
>;

function isSwiftIosApp(device: PushDevice): boolean {
  return (
    device.platform === "ios" &&
    (device.nativeKind !== undefined || device.registrationId !== undefined)
  );
}

export function showsWeeklyShelf(device: PushDevice): boolean {
  return !isSwiftIosApp(device);
}
