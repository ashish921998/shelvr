// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import {
  dismissPlaceBanner,
  PLACE_BANNER_DISMISSED_KEY,
  PLACE_BANNER_SCRIPT,
} from "./placeBanner";

function runScript() {
  new Function(PLACE_BANNER_SCRIPT)();
}

function stubStorage(storage: Partial<Storage>) {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
}

beforeEach(() => {
  document.documentElement.removeAttribute("data-place-banner");
});

describe("the place banner script", () => {
  it("hides the banner before paint for a visitor who dismissed it", () => {
    stubStorage({
      getItem: (key) => (key === PLACE_BANNER_DISMISSED_KEY ? "1" : null),
    });

    runScript();

    expect(document.documentElement.getAttribute("data-place-banner")).toBe(
      "dismissed",
    );
  });

  it("reads the same key the banner stores when it is closed", () => {
    const keys: string[] = [];
    stubStorage({
      getItem: (key) => {
        keys.push(key);
        return null;
      },
    });

    runScript();

    expect(keys).toEqual([PLACE_BANNER_DISMISSED_KEY]);
  });

  it("leaves the banner showing for a first visit", () => {
    stubStorage({ getItem: () => null });

    runScript();

    expect(document.documentElement.hasAttribute("data-place-banner")).toBe(
      false,
    );
  });

  it("leaves the banner showing when storage is blocked", () => {
    stubStorage({
      getItem: () => {
        throw new Error("storage is blocked");
      },
    });

    expect(runScript).not.toThrow();
    expect(document.documentElement.hasAttribute("data-place-banner")).toBe(
      false,
    );
  });

  it("shows the banner again when another tab clears the dismissal", () => {
    let stored: string | null = "1";
    stubStorage({ getItem: () => stored });
    runScript();
    expect(document.documentElement.getAttribute("data-place-banner")).toBe(
      "dismissed",
    );

    stored = null;
    window.dispatchEvent(
      new StorageEvent("storage", { key: PLACE_BANNER_DISMISSED_KEY }),
    );

    expect(document.documentElement.hasAttribute("data-place-banner")).toBe(
      false,
    );
  });

  it("hides the banner when another tab dismisses it or clears all storage", () => {
    let stored: string | null = null;
    stubStorage({ getItem: () => stored });
    runScript();

    stored = "1";
    window.dispatchEvent(new StorageEvent("storage", { key: null }));

    expect(document.documentElement.getAttribute("data-place-banner")).toBe(
      "dismissed",
    );
  });
});

describe("dismissing the place banner", () => {
  it("hides it now and remembers it for the next page", () => {
    const stored = new Map<string, string>();
    stubStorage({
      setItem: (key, value) => void stored.set(key, value),
    });

    dismissPlaceBanner();

    expect(document.documentElement.getAttribute("data-place-banner")).toBe(
      "dismissed",
    );
    expect(stored.get(PLACE_BANNER_DISMISSED_KEY)).toBe("1");
  });

  it("still hides it when storage is blocked", () => {
    stubStorage({
      setItem: () => {
        throw new Error("storage is blocked");
      },
    });

    expect(dismissPlaceBanner).not.toThrow();
    expect(document.documentElement.getAttribute("data-place-banner")).toBe(
      "dismissed",
    );
  });
});
