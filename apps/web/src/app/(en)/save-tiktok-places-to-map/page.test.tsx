import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SaveTikTokPlacesPage, { metadata } from "./page";

describe("the save TikTok places guide", () => {
  it("renders the sharing workflow, example, and related links as page text", () => {
    const html = renderToStaticMarkup(<SaveTikTokPlacesPage />);

    expect(html).toMatch(
      /Open the iPhone share sheet.*Choose Shelvr.*Find the places on your map/,
    );
    expect(html).toContain(
      "You can also tap Copy link in TikTok, open Shelvr, tap +, and paste the link.",
    );
    expect(html).toContain("One map for every app");
    expect(html).toContain('href="/reel-place-finder"');
    expect(html).toContain('href="/save-places-from-reels"');
    expect(html).toContain('href="/date-night-planner"');
    expect(html).toContain('href="/trip-planner"');
    expect(metadata.alternates?.canonical).toBe("/save-tiktok-places-to-map");
  });

  it("makes no price claim", () => {
    const html = renderToStaticMarkup(<SaveTikTokPlacesPage />);

    expect(html).not.toMatch(
      /\$\d|€|£|\bprice|\btrial\b|subscription|per month|per year/i,
    );
  });
});
