// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DECK_SCREENS } from "@/lib/appScreens";
import { DECK_CYCLE_MS } from "@/lib/phoneDeck";
import PhoneDeck from "./PhoneDeck";

let root: Root | null = null;

function stubBrowser({ reduceMotion = false } = {}) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: reduceMotion })),
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.animate = vi.fn(() => ({
    finished: Promise.resolve(),
    cancel: () => undefined,
  })) as unknown as Element["animate"];
}

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<PhoneDeck />));
  const deck = container.querySelector('[aria-roledescription="carousel"]');
  const caption = container.querySelector("[aria-live]");
  const button = (label: string) =>
    container.querySelector(
      `button[aria-label="${label}"]`,
    ) as HTMLButtonElement;
  return {
    deck: deck as HTMLElement,
    caption: () => caption?.textContent,
    live: () => caption?.getAttribute("aria-live"),
    shown: () =>
      [...(deck?.children ?? [])].map((card) =>
        card.getAttribute("aria-hidden"),
      ),
    next: button("Next screen"),
    previous: button("Previous screen"),
  };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("PhoneDeck", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts on the first screen, with the rest hidden from screen readers", () => {
    stubBrowser();
    const deck = mount();

    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
    expect(deck.shown()).toEqual(["false", "true", "true", "true"]);
  });

  it("moves through the screens on its own without announcing each one", async () => {
    stubBrowser();
    const deck = mount();

    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();

    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.shown()).toEqual(["true", "false", "true", "true"]);
    expect(deck.live()).toBe("off");
  });

  it("steps forward and back from the buttons, then stays where it was put", async () => {
    stubBrowser();
    const deck = mount();

    act(() => deck.next.click());
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("polite");

    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 3));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);

    act(() => deck.previous.click());
    await settle();
    act(() => deck.previous.click());
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS.at(-1)?.caption);
  });

  it("follows the arrow keys", async () => {
    stubBrowser();
    const deck = mount();
    const press = (key: string) =>
      act(() => {
        deck.deck.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true }),
        );
      });

    press("ArrowRight");
    await settle();
    press("ArrowRight");
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[2].caption);

    press("ArrowLeft");
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
  });

  it("holds still while keyboard focus is on it", async () => {
    stubBrowser();
    const deck = mount();

    act(() => deck.deck.focus());
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 2));
    await settle();

    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
  });

  it("never moves on its own when reduced motion is on", async () => {
    stubBrowser({ reduceMotion: true });
    const deck = mount();

    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 3));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
    expect(Element.prototype.animate).not.toHaveBeenCalled();

    act(() => deck.next.click());
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });
});
