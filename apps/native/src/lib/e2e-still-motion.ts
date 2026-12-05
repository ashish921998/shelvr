import { Platform, Settings } from "react-native";

import { isAnonymousAuthEnabled } from "@/lib/anonymous-auth";

const LAUNCH_ARGUMENT = "E2EStillMotion";

export function isMotionStilledForE2E(): boolean {
  return (
    isAnonymousAuthEnabled() &&
    Platform.OS === "ios" &&
    Settings.get(LAUNCH_ARGUMENT) === "YES"
  );
}
