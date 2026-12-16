import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import ImportGoogleMapsListPage, { metadata } from "./page";

describe("the import Google Maps list guide", () => {
  it("renders the sharing workflow, example, and related links as page text", () => {
    const html = renderToStaticMarkup(<ImportGoogleMapsListPage />);

    expect(html).toMatch(
      /Share the list from Google Maps.*Choose Shelvr.*Find the places under each city/,
    );
    expect(html).toContain("Shelvr can only read a list that has a link.");
    expect(html).toContain("Tap Save, then open Shelvr to finish.");
    expect(html).toContain(
      "tap +, choose Google Maps list, and paste the link.",
    );
    expect(html).toContain("Your lists and your reels, one map");
    expect(html).toContain('href="/alternatives/google-maps-lists"');
    expect(html).toContain('href="/save-places-from-reels"');
    expect(html).toContain('href="/save-tiktok-places-to-map"');
    expect(html).toContain('href="/trip-planner"');
    expect(metadata.alternates?.canonical).toBe("/import-google-maps-list");
  });

  it("makes no price claim", () => {
    const html = renderToStaticMarkup(<ImportGoogleMapsListPage />);

    expect(html).not.toMatch(
      /\$\d|€|£|\bprice|\bfree\b|\btrial\b|subscription|per month|per year/i,
    );
  });
});
