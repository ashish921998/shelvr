import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SaveInstagramCollectionToMapPage, { metadata } from "./page";

describe("the Instagram saved collection guide", () => {
  it("renders the sharing workflow, example, and related links as page text", () => {
    const html = renderToStaticMarkup(<SaveInstagramCollectionToMapPage />);

    expect(html).toMatch(
      /Open the collection.*Share a reel to Shelvr.*Go on to the next reel.*Find the places on your map/,
    );
    expect(html).toContain(
      "has no link for a whole one, so you save its reels one at a time.",
    );
    expect(html).toContain("You’re still in Instagram");
    expect(html).toContain("Every reel you saved, on one map");
    for (const path of [
      "/save-places-from-reels",
      "/save-tiktok-places-to-map",
      "/save-youtube-shorts-places",
      "/import-google-maps-list",
      "/date-night-planner",
      "/trip-planner",
    ]) {
      expect(html).toContain(`href="${path}"`);
    }
    expect(metadata.alternates?.canonical).toBe(
      "/save-instagram-collection-to-map",
    );
  });

  it("makes no price claim", () => {
    const html = renderToStaticMarkup(<SaveInstagramCollectionToMapPage />);

    expect(html).not.toMatch(
      /\$\d|€|£|\bprice|\bfree\b|\btrial\b|subscription|per month|per year/i,
    );
  });
});
