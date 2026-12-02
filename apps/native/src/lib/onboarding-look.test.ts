import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  available: true,
  anonymous: false,
  launchArgument: undefined as string | undefined,
  getFeatureFlag: vi.fn<(key: string) => unknown>(),
  client: true,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Settings: { get: () => mocks.launchArgument },
}));
vi.mock("@/lib/anonymous-auth", () => ({
  isAnonymousAuthEnabled: () => mocks.anonymous,
}));
vi.mock("@/lib/posthog", () => ({
  get posthog() {
    return mocks.client ? { getFeatureFlag: mocks.getFeatureFlag } : undefined;
  },
  isAnalyticsAvailable: () => mocks.available,
}));

import {
  isLookVariant,
  ONBOARDING_LOOK_FLAG,
  showsLookStep,
} from "./onboarding-look";

beforeEach(() => {
  mocks.available = true;
  mocks.anonymous = false;
  mocks.launchArgument = undefined;
  mocks.client = true;
  mocks.getFeatureFlag.mockReset();
});

describe("isLookVariant", () => {
  it.each([
    ["test", true],
    ["control", false],
    [true, false],
    [undefined, false],
    [null, false],
  ])("reads %s as %s", (value, expected) => {
    expect(isLookVariant(value)).toBe(expected);
  });
});

describe("showsLookStep", () => {
  it("follows the flag's test arm", () => {
    mocks.getFeatureFlag.mockReturnValue("test");
    expect(showsLookStep()).toBe(true);
    expect(mocks.getFeatureFlag).toHaveBeenCalledWith(ONBOARDING_LOOK_FLAG);
    mocks.getFeatureFlag.mockReturnValue("control");
    expect(showsLookStep()).toBe(false);
  });

  it("is the control without PostHog or once analytics are off", () => {
    mocks.getFeatureFlag.mockReturnValue("test");
    mocks.available = false;
    expect(showsLookStep()).toBe(false);
    mocks.available = true;
    mocks.client = false;
    expect(showsLookStep()).toBe(false);
  });

  it("is forced on by the QA launch argument only on dev sign-in builds", () => {
    mocks.client = false;
    mocks.launchArgument = "YES";
    expect(showsLookStep()).toBe(false);
    mocks.anonymous = true;
    expect(showsLookStep()).toBe(true);
  });
});
