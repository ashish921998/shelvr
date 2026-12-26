import { describe, expect, it } from "vitest";

import { reviewCategory, statedTypes } from "./venueCategory";

describe("a page's own category", () => {
  it("suggests a kind when the page names another one", () => {
    expect(reviewCategory(["Museum"], "food")).toEqual({
      stated: ["Museum"],
      current: "food",
      suggested: "activities",
    });
    expect(reviewCategory(["Hotel"], undefined)).toEqual({
      stated: ["Hotel"],
      suggested: "stay",
    });
  });

  it("is silent when the kinds can go together or the page is vague", () => {
    expect(reviewCategory(["CafeOrCoffeeShop"], "food")).toBeUndefined();
    expect(reviewCategory(["Hotel", "Restaurant"], "food")).toBeUndefined();
    expect(reviewCategory(["LocalBusiness"], "food")).toBeUndefined();
    expect(reviewCategory([], undefined)).toBeUndefined();
  });

  it("suggests nothing when the page names two kinds", () => {
    expect(reviewCategory(["Hotel", "Museum"], "food")).toEqual({
      stated: ["Hotel", "Museum"],
      current: "food",
    });
  });

  it("repeats only the types it knows", () => {
    expect(
      statedTypes({
        "@type": ["schema:Bakery", "Bakery", "Injected text", "constructor", 7],
      }),
    ).toEqual(["Bakery"]);
  });
});
