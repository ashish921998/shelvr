import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { APP_SCREENS, DECK_SCREENS } from "@/lib/appScreens";
import Footer from "./Footer";
import Hero from "./Hero";

function expectInOrder(markup: string, parts: string[]) {
  const positions = parts.map((part) => markup.indexOf(part));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);
}

function screens(markup: string) {
  return [...markup.matchAll(/<img [^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => tag.includes("deck-"));
}

describe("landing hero", () => {
  const markup = renderToStaticMarkup(<Hero />);

  it("is the lockup, the one-line promise, then two pills", () => {
    expect(markup).toMatch(/<h1[^>]*>saved it\. now go there\.<\/h1>/);
    expectInOrder(markup, [
      ">shelvr</span>",
      "saved it. now go there.",
      "Map my saves",
      "Android soon",
    ]);
  });

  it("offers the App Store, and Android soon opens the waitlist in place", () => {
    expect(markup).toMatch(
      /<a[^>]+href="https:\/\/apps\.apple\.com\/[^"]+"[^>]+aria-label="Map my saves, on the App Store"/,
    );
    expect(markup).toMatch(
      /<button type="button"[^>]+aria-expanded="false"[^>]*>Android soon<\/button>/,
    );
    expect(markup).not.toContain('id="android"');
  });

  it("says nothing else, like a one-screen page", () => {
    expect(markup).not.toMatch(/<h2/);
    expect(markup).not.toContain("Share a reel or TikTok");
    expect(markup).not.toContain('href="#');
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

  it("names the front screen and its buttons for screen readers only", () => {
    expect(markup).toMatch(/aria-roledescription="carousel"/);
    expect(markup).toContain(
      `<p class="sr-only" aria-live="off">${DECK_SCREENS[0].caption}</p>`,
    );
    for (const label of ["Previous screen", "Next screen"]) {
      expect(markup).toContain(
        `<button type="button" class="sr-only focus-visible:not-sr-only">${label}</button>`,
      );
    }
  });
});

describe("landing footer", () => {
  it("keeps every guide one line under the hero", () => {
    const markup = renderToStaticMarkup(<Footer look="line" />);
    expectInOrder(markup, [
      'href="/reel-place-finder"',
      'href="/save-places-from-reels"',
      'href="/date-night-planner"',
      'href="/trip-planner"',
      'href="/alternatives"',
      'href="/support"',
      'href="/terms"',
      'href="/privacy"',
      'hrefLang="de"',
      'hrefLang="fr"',
      "Shelvr ©",
    ]);
    expect(markup).toContain("text-xs");
  });
});
