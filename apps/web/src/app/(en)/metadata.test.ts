import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { metadata as apple } from "./apple/layout";
import { metadata as dateNightPlanner } from "./date-night-planner/page";
import { metadata as layout } from "./layout";
import { metadata as oracle } from "./oracle/page";
import Home, { metadata as home } from "./page";
import { metadata as privacy } from "./privacy/page";
import { metadata as support } from "./support/page";
import { metadata as terms } from "./terms/page";
import { metadata as waitlistConfirmed } from "./waitlist/confirmed/page";

describe("site metadata", () => {
  // A page without its own alternates or openGraph inherits the layout's whole object.
  it("leaves the canonical and og:url out of the root layout", () => {
    expect(layout.alternates).toBeUndefined();
    expect(layout.openGraph).not.toHaveProperty("url");
  });

  it("leads the homepage search and social title with the brand, then saving places", () => {
    const title = "Shelvr: Save Places from Reels & TikTok to a Map";

    expect(home.title).toBe(title);
    expect(home.openGraph?.title).toBe(title);
    expect(home.twitter?.title).toBe(title);
    expect(layout.title).toBe("Shelvr — saved it, now go there");
  });

  it.each([
    ["/apple", apple],
    ["/oracle", oracle],
    ["/waitlist/confirmed", waitlistConfirmed],
  ])("keeps %s out of search results", (_path, metadata) => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("publishes the site's preferred name and brand in homepage structured data", () => {
    const html = renderToStaticMarkup(createElement(Home));
    const scripts = [
      ...html.matchAll(
        /<script type="application\/ld\+json">(.*?)<\/script>/gs,
      ),
    ];

    expect(scripts).toHaveLength(1);
    expect(JSON.parse(scripts[0]?.[1] ?? "null")).toEqual({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          "@id": "https://tryshelvr.app/#website",
          name: "Shelvr",
          url: "https://tryshelvr.app/",
          publisher: { "@id": "https://tryshelvr.app/#organization" },
        },
        {
          "@type": "Organization",
          "@id": "https://tryshelvr.app/#organization",
          name: "Shelvr",
          url: "https://tryshelvr.app/",
          logo: "https://tryshelvr.app/shelvr-mark.svg",
        },
        {
          "@type": "MobileApplication",
          "@id": "https://tryshelvr.app/#app",
          name: "Shelvr",
          url: "https://tryshelvr.app/",
          description:
            "Share a reel or TikTok to Shelvr. The places in it land on a map of their city, ready for a date night or a trip.",
          operatingSystem: "iOS",
          applicationCategory: "LifestyleApplication",
          installUrl: "https://apps.apple.com/app/id6798143550",
          sameAs: ["https://apps.apple.com/app/id6798143550"],
          publisher: { "@id": "https://tryshelvr.app/#organization" },
        },
      ],
    });
  });

  it.each([
    ["/", home],
    ["/date-night-planner", dateNightPlanner],
    ["/terms", terms],
    ["/privacy", privacy],
    ["/support", support],
  ])("gives %s its own canonical and og:url", (path, metadata) => {
    expect(metadata.alternates?.canonical).toBe(path);
    expect(metadata.openGraph).toMatchObject({
      url: path,
      title: metadata.title,
      description: metadata.description,
    });
  });

  it("gives the date night planner its own social preview copy", () => {
    expect(dateNightPlanner.twitter).toMatchObject({
      title: dateNightPlanner.title,
      description: dateNightPlanner.description,
    });
  });
});
