// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DECK_SCREENS } from "@/lib/appScreens";
import { DECK_CYCLE_MS, slotLayer, slotTransform } from "@/lib/phoneDeck";
import PhoneDeck from "./PhoneDeck";

let root: Root | null = null;
let onScreen: (isIntersecting: boolean) => void = () => undefined;

type Pointer = {
  x?: number;
  y?: number;
  id?: number;
  kind?: "mouse" | "touch";
  buttons?: number;
};

function stubBrowser({ reduceMotion = false, settles = true } = {}) {
  const motion = Object.assign(new EventTarget(), { matches: reduceMotion });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => motion),
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        onScreen = (isIntersecting) =>
          act(() => callback([{ isIntersecting }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  Element.prototype.animate = vi.fn(() => ({
    finished: settles ? Promise.resolve() : new Promise(() => undefined),
    cancel: () => undefined,
  })) as unknown as Element["animate"];
  return {
    reduceMotion: () =>
      act(() => {
        motion.matches = true;
        motion.dispatchEvent(new Event("change"));
      }),
  };
}

function pointer(target: Element, type: string, init: Pointer = {}) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
    buttons: init.buttons ?? 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: init.id ?? 1 },
    pointerType: { value: init.kind ?? "mouse" },
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<PhoneDeck />));
  const deck = container.querySelector('[aria-roledescription="carousel"]');
  const caption = container.querySelector("[aria-live]");
  const press = (key: string) =>
    act(() => {
      deck?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
  return {
    deck: deck as HTMLElement,
    wrap: container.firstElementChild as HTMLElement,
    top: () =>
      [...(deck?.children ?? [])].find(
        (card) => card.getAttribute("aria-hidden") === "false",
      ) as HTMLElement,
    caption: () => caption?.textContent,
    live: () => caption?.getAttribute("aria-live"),
    shown: () =>
      [...(deck?.children ?? [])].map((card) =>
        card.getAttribute("aria-hidden"),
      ),
    next: () => press("ArrowRight"),
    previous: () => press("ArrowLeft"),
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

  it("steps forward and back on the arrow keys, then stays where it was put", async () => {
    stubBrowser();
    const deck = mount();

    deck.next();
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("polite");

    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 3));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);

    deck.next();
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[2].caption);

    deck.previous();
    await settle();
    deck.previous();
    await settle();
    deck.previous();
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS.at(-1)?.caption);
  });

  it("leaves arrow keys with a modifier to the browser", async () => {
    stubBrowser();
    const deck = mount();

    for (const modifier of ["altKey", "ctrlKey", "metaKey"]) {
      const shortcut = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        deck.deck.dispatchEvent(shortcut);
      });
      await settle();
      expect(shortcut.defaultPrevented).toBe(false);
    }
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
    expect(deck.live()).toBe("off");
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

    deck.next();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  it("shows no buttons, caption or dots until a key reaches them", () => {
    stubBrowser();
    mount();

    const buttons = [...document.querySelectorAll("button")];
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Previous screen",
      "Next screen",
    ]);
    for (const button of buttons) {
      expect(button.className).toBe("sr-only focus-visible:not-sr-only");
    }
    expect(document.querySelector("[aria-live]")?.className).toBe("sr-only");
  });

  it("steps on its hidden buttons, for switch and screen reader users", async () => {
    stubBrowser();
    const deck = mount();
    const [previous, next] = [...document.querySelectorAll("button")];

    act(() => next.click());
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("polite");

    act(() => previous.click());
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
  });

  it("waits while it is off screen and carries on when it is back", async () => {
    stubBrowser();
    const deck = mount();

    onScreen(false);
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 3));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);

    onScreen(true);
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("off");
  });

  it("stops moving on its own once reduced motion turns on", async () => {
    const browser = stubBrowser();
    const deck = mount();
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);

    browser.reduceMotion();
    vi.mocked(Element.prototype.animate).mockClear();
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 3));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("off");

    deck.next();
    expect(deck.caption()).toBe(DECK_SCREENS[2].caption);
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  it("lands a phone that is still in the air when reduced motion turns on", () => {
    const browser = stubBrowser({ settles: false });
    const deck = mount();
    const thrown = deck.deck.children[0] as HTMLElement;

    deck.next();
    expect(thrown.style.zIndex).toBe(String(slotLayer(0) + 10));

    browser.reduceMotion();
    expect(thrown.style.zIndex).toBe(String(slotLayer(3)));
    expect(thrown.style.transform).toBe(slotTransform(3));
  });

  it("puts a held phone back when reduced motion turns on mid-drag", async () => {
    const browser = stubBrowser();
    const deck = mount();
    const front = deck.top();

    pointer(deck.deck, "pointerdown", { x: 150, y: 300, buttons: 1 });
    pointer(deck.deck, "pointermove", { x: 100, y: 300, buttons: 1 });
    expect(front.style.transform).not.toBe(slotTransform(0));

    browser.reduceMotion();
    pointer(deck.deck, "pointermove", { x: 100, y: 300, buttons: 1 });
    pointer(deck.deck, "pointerup", { x: 100, y: 300 });
    await settle();
    expect(front.style.transform).toBe(slotTransform(0));
    expect(front.style.zIndex).toBe(String(slotLayer(0)));
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
  });

  it("keeps moving after a scroll that starts on it", async () => {
    stubBrowser();
    const deck = mount();

    pointer(deck.deck, "pointerdown", { kind: "touch", x: 150, y: 400 });
    pointer(deck.deck, "pointercancel", { kind: "touch" });
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();

    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("off");
  });

  it("keeps moving after a slanted scroll that starts on it", async () => {
    stubBrowser();
    const deck = mount();
    const front = deck.top();

    pointer(deck.deck, "pointerdown", { kind: "touch", x: 150, y: 400 });
    pointer(deck.deck, "pointermove", { kind: "touch", x: 158, y: 375 });
    expect(front.style.transform).toBe(slotTransform(0));
    pointer(deck.deck, "pointercancel", { kind: "touch" });
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();

    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("off");
  });

  it("lets go of the phone when the button comes up outside it", async () => {
    stubBrowser();
    const deck = mount();
    const front = deck.top();
    const capture = vi.fn();
    deck.deck.setPointerCapture = capture;

    pointer(deck.deck, "pointerdown", { x: 150, y: 300, buttons: 1 });
    expect(capture).toHaveBeenCalledWith(1);
    pointer(deck.deck, "pointermove", { x: 40, y: 300, buttons: 0 });

    expect(front.style.transform).toBe(slotTransform(0));
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
  });

  it("throws the front phone on a sideways drag, then stays put", async () => {
    stubBrowser();
    const deck = mount();

    pointer(deck.deck, "pointerdown", { x: 200, y: 300, buttons: 1 });
    pointer(deck.deck, "pointermove", { x: 160, y: 302, buttons: 1 });
    pointer(deck.deck, "pointermove", { x: 110, y: 304, buttons: 1 });
    pointer(deck.deck, "pointerup", { x: 110, y: 304 });
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
    expect(deck.live()).toBe("polite");

    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 2));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
  });

  it("steps forward on a tap but not on a vertical drag", async () => {
    stubBrowser();
    const deck = mount();

    pointer(deck.deck, "pointerdown", { x: 150, y: 300, buttons: 1 });
    pointer(deck.deck, "pointermove", { x: 151, y: 380, buttons: 1 });
    pointer(deck.deck, "pointerup", { x: 151, y: 380 });
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);

    pointer(deck.deck, "pointerdown", { x: 150, y: 300, buttons: 1 });
    pointer(deck.deck, "pointerup", { x: 150, y: 300 });
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
  });

  it("lets go when a second finger lands, so a pinch never throws", async () => {
    stubBrowser();
    const deck = mount();

    pointer(deck.deck, "pointerdown", { kind: "touch", id: 1, x: 150 });
    pointer(deck.deck, "pointerdown", { kind: "touch", id: 2, x: 220 });
    pointer(deck.deck, "pointerup", { kind: "touch", id: 1, x: 150 });
    pointer(deck.deck, "pointerup", { kind: "touch", id: 2, x: 220 });
    await settle();

    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);
    expect(deck.live()).toBe("off");
  });

  it("holds still while the mouse is over it", async () => {
    stubBrowser();
    const deck = mount();

    pointer(deck.wrap, "pointerenter");
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS * 2));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[0].caption);

    pointer(deck.wrap, "pointerleave");
    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    await settle();
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);
  });

  it("takes a key press made while a phone is still in the air", async () => {
    stubBrowser({ settles: false });
    const deck = mount();

    act(() => vi.advanceTimersByTime(DECK_CYCLE_MS));
    expect(deck.caption()).toBe(DECK_SCREENS[1].caption);

    deck.next();
    expect(deck.caption()).toBe(DECK_SCREENS[2].caption);
  });
});
