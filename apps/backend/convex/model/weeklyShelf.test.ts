import { describe, expect, it } from "vitest";

import { showsWeeklyShelf } from "./weeklyShelf";

describe("showsWeeklyShelf", () => {
  it("is false only for the Swift iOS app, the iOS client that sends a raw APNs token or a registration id", () => {
    const expoIos = { platform: "ios" as const };
    expect(showsWeeklyShelf(expoIos)).toBe(true);
    expect(showsWeeklyShelf({ ...expoIos, nativeKind: "apns" })).toBe(false);
    expect(showsWeeklyShelf({ ...expoIos, nativeKind: "apns-sandbox" })).toBe(
      false,
    );
    expect(
      showsWeeklyShelf({
        ...expoIos,
        registrationId: "swift-registration",
      }),
    ).toBe(false);
    expect(showsWeeklyShelf({ platform: "android" })).toBe(true);
    expect(
      showsWeeklyShelf({
        platform: "android",
        nativeKind: "fcm",
        registrationId: "swift-registration",
      }),
    ).toBe(true);
  });
});
