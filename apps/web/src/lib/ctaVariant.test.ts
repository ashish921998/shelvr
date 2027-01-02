// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CTA_VARIANT_SCRIPT, ctaVariant } from "./ctaVariant";

const KEY = "shelvr_cta_variant";

function blockStorage(method: "getItem" | "setItem") {
  vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new Error("storage is blocked");
  });
}

function runScript() {
  new Function(CTA_VARIANT_SCRIPT)();
}

function shown() {
  return document.documentElement.getAttribute("data-cta");
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-cta");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the variant script", () => {
  it.each([
    [0.2, "plain"],
    [0.7, "emoji"],
  ])("assigns a first visit that draws %s to %s", (draw, variant) => {
    vi.spyOn(Math, "random").mockReturnValue(draw);

    runScript();

    expect(window.localStorage.getItem(KEY)).toBe(variant);
    expect(shown()).toBe(variant);
  });

  it("keeps a stored variant without drawing again", () => {
    window.localStorage.setItem(KEY, "emoji");
    const random = vi.spyOn(Math, "random");

    runScript();

    expect(random).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBe("emoji");
    expect(shown()).toBe("emoji");
  });

  it("replaces a stored value that is not a variant", () => {
    window.localStorage.setItem(KEY, "x");
    vi.spyOn(Math, "random").mockReturnValue(0.2);

    runScript();

    expect(window.localStorage.getItem(KEY)).toBe("plain");
    expect(shown()).toBe("plain");
  });

  it("shows no variant when storage cannot be read", () => {
    blockStorage("getItem");
    blockStorage("setItem");

    expect(runScript).not.toThrow();
    expect(shown()).toBeNull();
  });

  it("shows no variant when storage cannot be written", () => {
    blockStorage("setItem");

    expect(runScript).not.toThrow();
    expect(shown()).toBeNull();
  });
});

describe("ctaVariant", () => {
  it("reports the variant the page shows over the stored one", () => {
    window.localStorage.setItem(KEY, "plain");
    document.documentElement.setAttribute("data-cta", "emoji");

    expect(ctaVariant()).toBe("emoji");
  });

  it("falls back to storage when the page shows no variant", () => {
    window.localStorage.setItem(KEY, "emoji");

    expect(ctaVariant()).toBe("emoji");
  });

  it("reports nothing for a value that is not a variant", () => {
    document.documentElement.setAttribute("data-cta", "x");
    expect(ctaVariant()).toBeUndefined();

    document.documentElement.removeAttribute("data-cta");
    window.localStorage.setItem(KEY, "x");
    expect(ctaVariant()).toBeUndefined();
  });

  it("reports nothing when no variant was assigned", () => {
    expect(ctaVariant()).toBeUndefined();
  });

  it("reports nothing when storage throws", () => {
    blockStorage("getItem");
    blockStorage("setItem");

    expect(ctaVariant()).toBeUndefined();
  });
});
