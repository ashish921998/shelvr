// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import { PLACE_BANNER_DISMISSED_KEY, PLACE_BANNER_SCRIPT } from "./placeBanner";

function runScript() {
  new Function(PLACE_BANNER_SCRIPT)();
}

function stubStorage(storage: Pick<Storage, "getItem">) {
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
});
