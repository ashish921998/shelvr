import { Platform, Settings } from "react-native";

import { isAnonymousAuthEnabled } from "@/lib/anonymous-auth";
import { isAnalyticsAvailable, posthog } from "@/lib/posthog";

export const ONBOARDING_LOOK_FLAG = "onboarding-look-step";

const LAUNCH_ARGUMENT = "OnboardingLookStep";

export function isLookVariant(value: unknown): boolean {
  return value === "test";
}

function forcedForQa(): boolean {
  return (
    isAnonymousAuthEnabled() &&
    Platform.OS === "ios" &&
    Settings.get(LAUNCH_ARGUMENT) === "YES"
  );
}

export function showsLookStep(): boolean {
  if (forcedForQa()) return true;
  if (!posthog || !isAnalyticsAvailable()) return false;
  return isLookVariant(posthog.getFeatureFlag(ONBOARDING_LOOK_FLAG));
}
