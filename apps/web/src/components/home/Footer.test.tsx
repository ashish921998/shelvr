import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import Footer from "./Footer";

it("links the guide and both planners from every page that shows the footer", () => {
  const markup = renderToStaticMarkup(<Footer />);
  for (const path of [
    "/reel-place-finder",
    "/save-places-from-reels",
    "/save-tiktok-places-to-map",
    "/import-google-maps-list",
    "/save-youtube-shorts-places",
    "/save-instagram-collection-to-map",
    "/date-night-planner",
    "/trip-planner",
    "/alternatives",
  ]) {
    expect(markup).toContain(`href="${path}"`);
  }
});
