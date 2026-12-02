// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Header from "./Header";

type Watch = {
  margin: string | undefined;
  report: (isIntersecting: boolean) => void;
  disconnected: boolean;
};

let root: Root | null = null;
let watches: Watch[] = [];

function stubObserver() {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      watch: Watch;
      constructor(
        callback: (entries: { isIntersecting: boolean }[]) => void,
        options?: IntersectionObserverInit,
      ) {
        this.watch = {
          margin: options?.rootMargin,
          report: (isIntersecting) => act(() => callback([{ isIntersecting }])),
          disconnected: false,
        };
        watches.push(this.watch);
      }
      observe() {}
      disconnect() {
        this.watch.disconnected = true;
      }
    },
  );
}

function mount() {
  const hero = document.createElement("section");
  hero.id = "top";
  document.body.append(hero);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<Header heroId="top" />));
  return container.querySelector("header") as HTMLElement;
}

describe("Header over the hero", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = "";
    watches = [];
    stubObserver();
    vi.stubGlobal("innerHeight", 900);
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    vi.unstubAllGlobals();
  });

  it("stays hidden until the hero leaves the lower part of the screen", () => {
    const header = mount();
    expect(header.className).toContain("invisible");

    watches[0].report(true);
    expect(header.className).toContain("invisible");

    watches[0].report(false);
    expect(header.className).not.toContain("invisible");
  });

  it("measures that band from the screen height, and again on resize", () => {
    mount();
    expect(watches[0].margin).toBe("-495px 0px 0px 0px");

    vi.stubGlobal("innerHeight", 600);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(watches[0].disconnected).toBe(true);
    expect(watches.at(-1)?.margin).toBe("-330px 0px 0px 0px");
  });
});
