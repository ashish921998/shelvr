// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  dismissPlaceBanner,
  PLACE_BANNER_DISMISSED_KEY,
  PLACE_BANNER_SCRIPT,
} from "./placeBanner";

function runScript() {
  new Function(PLACE_BANNER_SCRIPT)();
}

function blockStorage(method: "getItem" | "setItem") {
  vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new Error("storage is blocked");
  });
}

function shown() {
  return document.documentElement.getAttribute("data-place-banner");
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-place-banner");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the place banner script", () => {
  it("hides the banner before paint for a visitor who dismissed it", () => {
    window.localStorage.setItem(PLACE_BANNER_DISMISSED_KEY, "1");

    runScript();

    expect(shown()).toBe("dismissed");
  });

  it("leaves the banner showing for a first visit", () => {
    runScript();

    expect(shown()).toBeNull();
  });

  it("leaves the banner showing when storage is blocked", () => {
    blockStorage("getItem");

    expect(runScript).not.toThrow();
    expect(shown()).toBeNull();
  });

  it("shows the banner again when another tab clears the dismissal", () => {
    window.localStorage.setItem(PLACE_BANNER_DISMISSED_KEY, "1");
    runScript();
    expect(shown()).toBe("dismissed");

    window.localStorage.clear();
    window.dispatchEvent(
      new StorageEvent("storage", { key: PLACE_BANNER_DISMISSED_KEY }),
    );

    expect(shown()).toBeNull();
  });

  it("hides the banner when another tab dismisses it or clears all storage", () => {
    runScript();

    window.localStorage.setItem(PLACE_BANNER_DISMISSED_KEY, "1");
    window.dispatchEvent(new StorageEvent("storage", { key: null }));

    expect(shown()).toBe("dismissed");
  });
});

describe("dismissing the place banner", () => {
  it("hides it now and remembers it for the next page", () => {
    dismissPlaceBanner();

    expect(shown()).toBe("dismissed");
    expect(window.localStorage.getItem(PLACE_BANNER_DISMISSED_KEY)).toBe("1");
  });

  it("still hides it when storage is blocked", () => {
    blockStorage("setItem");

    expect(dismissPlaceBanner).not.toThrow();
    expect(shown()).toBe("dismissed");
  });
});
