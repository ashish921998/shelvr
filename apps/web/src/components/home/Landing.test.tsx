import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { APP_SCREENS, DECK_SCREENS } from "@/lib/appScreens";
import ClosingPanel from "./ClosingPanel";
import Hero from "./Hero";
import Plans from "./Plans";
import Story from "./Story";

const UNSHIPPED_VISITS = [/visited/i, /\bbeen\b/i, /want to go/i];

function expectInOrder(markup: string, parts: string[]) {
  const positions = parts.map((part) => markup.indexOf(part));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

function images(markup: string) {
  return [...markup.matchAll(/<img [^>]*>/g)].map(([tag]) => tag);
}

function screens(markup: string) {
  return images(markup).filter((tag) => tag.includes("deck-"));
}

describe("landing hero", () => {
  const markup = renderToStaticMarkup(<Hero />);

  it("leads with the lockup, then the one-line promise", () => {
    expect(markup).toMatch(/<h1[^>]*>saved it\. now go there\.<\/h1>/);
    expectInOrder(markup, [
      ">shelvr</span>",
      "saved it. now go there.",
      "Share a reel or TikTok to Shelvr.",
    ]);
  });

  it("offers the App Store, then Android soon, then the free finder", () => {
    expect(markup).toMatch(
      /<a[^>]+href="https:\/\/apps\.apple\.com\/[^"]+"[^>]+aria-label="Map my saves, on the App Store"/,
    );
    expect(markup).toMatch(/<a[^>]+href="#android"[^>]*>Android soon<\/a>/);
    expect(markup).toMatch(
      /<a[^>]+href="\/reel-place-finder"[^>]*>Find places in a reel for free<\/a>/,
    );
    expectInOrder(markup, [
      "Map my saves",
      "Android soon",
      "Find places in a reel for free",
    ]);
  });

  it("stacks every app screen in the deck, all loaded up front, the first one first", () => {
    const deck = screens(markup);
    expect(deck).toHaveLength(DECK_SCREENS.length);
    DECK_SCREENS.forEach(({ screen }, i) => {
      expect(deck[i]).toContain(`alt="${APP_SCREENS[screen].alt}"`);
      expect(deck[i]).toContain('loading="eager"');
    });
    expect(deck[0]).toContain('fetchPriority="high"');
    for (const later of deck.slice(1)) {
      expect(later).toContain('fetchPriority="auto"');
    }
  });

  it("hides the phones behind the front one from screen readers", () => {
    const cards = [
      ...markup.matchAll(
        /aria-hidden="(true|false)" ?[^>]*><div class="[^"]*phone/g,
      ),
    ];
    expect(cards.map(([, hidden]) => hidden)).toEqual([
      "false",
      "true",
      "true",
      "true",
    ]);
  });

  it("names the front screen and lets the deck be stepped through", () => {
    expect(markup).toContain(DECK_SCREENS[0].caption);
    expect(markup).toMatch(/aria-roledescription="carousel"/);
    expect(markup).toContain('aria-label="Previous screen"');
    expect(markup).toContain('aria-label="Next screen"');
  });

  it("claims no visits or plan counts the app does not show", () => {
    for (const pattern of [...UNSHIPPED_VISITS, /\d+ plans/]) {
      expect(markup).not.toMatch(pattern);
    }
  });
});

describe("story", () => {
  const markup = renderToStaticMarkup(<Story />);

  it("walks from forgotten saves to places on a map", () => {
    expectInOrder(markup, [
      "you’ve saved forty reels about prague.",
      "shelvr finds the places in them.",
      "and pins them on your map.",
    ]);
    expect(markup.match(/<h2/g)).toHaveLength(3);
  });

  it("is where How it works lands", () => {
    expect(markup).toMatch(/<section id="how"/);
  });

  it("links to the iPhone workflow from the homepage", () => {
    expect(markup).toMatch(
      /<a[^>]+href="\/save-places-from-reels"[^>]*>How to save places from Reels on iPhone<\/a>/,
    );
  });

  it("shows the cities and the map as decoration beside the words", () => {
    const shown = images(markup);
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("deck-cities.webp");
    expect(shown[1]).toContain("deck-map.webp");
    for (const tag of shown) expect(tag).toContain('alt=""');
  });

  it("claims no visits the app does not show", () => {
    for (const pattern of UNSHIPPED_VISITS) {
      expect(markup).not.toMatch(pattern);
    }
  });
});

describe("closing panel", () => {
  it("asks to map the saves, on the App Store", () => {
    const markup = renderToStaticMarkup(<ClosingPanel />);
    expect(markup).toContain("Map my saves");
    expect(markup).toContain("On the App Store, for iPhone.");
    expect(markup).toContain('id="android"');
  });
});

describe("plans", () => {
  it("describes the plans the app makes today", () => {
    const markup = renderToStaticMarkup(<Plans />);
    expect(markup).toContain(
      "Open a city and Shelvr plans it around what you saved.",
    );
    expect(markup).toContain("Send it to your date.");
    expect(markup).toContain("your saves, plus suggested spots nearby");
    for (const claim of [
      "It never adds a place",
      "let them vote",
      "every stop from your saves",
    ]) {
      expect(markup).not.toContain(claim);
    }
  });

  it("links both planning features to their public pages", () => {
    const markup = renderToStaticMarkup(<Plans />);
    expect(markup).toMatch(
      /<a[^>]+href="\/date-night-planner"[^>]*>Plan a date<\/a>/,
    );
    expect(markup).toMatch(
      /<a[^>]+href="\/trip-planner"[^>]*>Plan a trip<\/a>/,
    );
  });

  it("shows each plan on its own phone", () => {
    const shown = images(renderToStaticMarkup(<Plans />));
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("deck-date.webp");
    expect(shown[1]).toContain("deck-trip.webp");
  });
});
