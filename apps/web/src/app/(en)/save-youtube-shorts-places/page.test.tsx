import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SaveYouTubeShortsPlacesPage, { metadata } from "./page";

describe("the save YouTube Shorts places guide", () => {
  it("renders the sharing workflow, example, and related links as page text", () => {
    const html = renderToStaticMarkup(<SaveYouTubeShortsPlacesPage />);

    expect(html).toMatch(
      /Open the iPhone share sheet.*Choose Shelvr.*Find the places on your map/,
    );
    expect(html).toContain("Tap Save, then open Shelvr to finish.");
    expect(html).toContain(
      "tap Copy link in YouTube, open Shelvr, tap +, choose Paste a link, and paste it.",
    );
    expect(html).toContain("Shorts, reels and TikToks on one map");
    for (const path of [
      "/save-places-from-reels",
      "/save-tiktok-places-to-map",
      "/import-google-maps-list",
      "/date-night-planner",
      "/trip-planner",
    ]) {
      expect(html).toContain(`href="${path}"`);
    }
    expect(metadata.alternates?.canonical).toBe("/save-youtube-shorts-places");
  });

  it("makes no price claim", () => {
    const html = renderToStaticMarkup(<SaveYouTubeShortsPlacesPage />);

    expect(html).not.toMatch(
      /\$\d|€|£|\bprice|\bfree\b|\btrial\b|subscription|per month|per year/i,
    );
  });
});
