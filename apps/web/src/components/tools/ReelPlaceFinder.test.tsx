// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const analytics = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/lib/analytics", () => ({
  captureWebAnalyticsEvent: analytics.capture,
}));

import ReelPlaceFinderPage from "@/app/(en)/reel-place-finder/page";
import ReelPlaceFinder from "./ReelPlaceFinder";

const CAPTION =
  "This sketch follows the list’s order. Shelvr looks each place up and pins it on a real map.";

const fetchMock = vi.fn();
const roots: Root[] = [];

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(<ReelPlaceFinder />));
  return container;
}

function reply(status: number, body?: unknown) {
  fetchMock.mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function editLink(container: HTMLElement, id: string) {
  const input = container.querySelector<HTMLInputElement>("#reel-link")!;
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setValue.call(input, `https://www.instagram.com/reel/${id}/`);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submitLink(container: HTMLElement, id = "abc123") {
  editLink(container, id);
  await act(async () => container.querySelector("form")!.requestSubmit());
}

function trySample(container: HTMLElement) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent === "Try a sample",
  ) as HTMLButtonElement;
  act(() => button.click());
}

function results(container: HTMLElement) {
  return container.querySelector("[aria-live]") as HTMLElement;
}

function paragraph(container: HTMLElement, start: string) {
  return Array.from(results(container).querySelectorAll("p")).find(
    (candidate) => candidate.textContent?.startsWith(start),
  );
}

function sketchNumbers(figure: Element) {
  return Array.from(figure.querySelectorAll("svg g")).map(
    (pin) => pin.querySelector("text")?.textContent,
  );
}

describe("Reel Place Finder page", () => {
  it("shows the caption limit and maps both example places in the initial HTML", () => {
    const page = document.createElement("div");
    page.innerHTML = renderToStaticMarkup(<ReelPlaceFinderPage />);

    expect(page.querySelector("h1")?.textContent).toBe(
      "Find the restaurants named in a TikTok or Reel caption",
    );
    const sample = page.querySelector('[aria-labelledby="sample-caption"]');
    expect(sample?.querySelector("blockquote")?.textContent).toBe(
      "“Start at Manteigaria, then head to LX Factory.”",
    );
    const links = [...(sample?.querySelectorAll("a") ?? [])];
    expect(links.map((link) => link.textContent)).toEqual([
      "Manteigaria",
      "LX Factory",
    ]);
    expect(
      links.map((link) => new URL(link.href).searchParams.get("query")),
    ).toEqual(["Manteigaria, Lisbon", "LX Factory, Lisbon"]);
  });
});

describe("ReelPlaceFinder results", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "";
    window.sessionStorage.clear();
    analytics.capture.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    vi.unstubAllGlobals();
  });

  it("ignores a late result even after editing back to the original link", async () => {
    const request = Promise.withResolvers<Response>();
    fetchMock.mockReturnValueOnce(request.promise);
    const container = mount();
    await submitLink(container);
    editLink(container, "replacement");
    editLink(container, "abc123");
    await act(async () =>
      request.resolve(Response.json({ places: [{ name: "Old" }] })),
    );
    expect(results(container).textContent).toBe("");
    expect(analytics.capture).not.toHaveBeenCalled();
  });

  it.each(["body", "network", "rate limit"])(
    "keeps the replacement search busy after a stale %s response",
    async (outcome) => {
      const first = Promise.withResolvers<Response>();
      const body = Promise.withResolvers<unknown>();
      const second = Promise.withResolvers<Response>();
      fetchMock
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise);
      const container = mount();
      await submitLink(container);
      if (outcome === "body") {
        const response = Response.json({});
        vi.spyOn(response, "json").mockReturnValue(body.promise);
        await act(async () => first.resolve(response));
      }
      await submitLink(container, "replacement");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await act(async () => {
        if (outcome === "body") body.resolve({ places: [{ name: "Old" }] });
        else if (outcome === "network") first.reject(new Error("offline"));
        else first.resolve(new Response(null, { status: 429 }));
      });
      expect(container.querySelector("button")!.disabled).toBe(true);
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(results(container).textContent).toBe("");
      expect(analytics.capture).not.toHaveBeenCalled();
      await act(async () =>
        second.resolve(Response.json({ places: [{ name: "Current" }] })),
      );
      expect(results(container).textContent).toContain("Current");
      expect(container.querySelector("button")!.disabled).toBe(false);
      expect(analytics.capture).toHaveBeenCalledExactlyOnceWith(
        "place_tool_result",
        { count: 1 },
      );
    },
  );

  it("clears previous places and errors as soon as the link changes", async () => {
    const container = mount();
    reply(200, { places: [{ name: "Old" }] });
    await submitLink(container);
    expect(results(container).textContent).toContain("Old");
    editLink(container, "next");
    expect(results(container).textContent).toBe("");
    reply(422);
    await submitLink(container, "next");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(analytics.capture).toHaveBeenLastCalledWith("place_tool_failed", {
      reason: "unreadable",
    });
    editLink(container, "replacement");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("puts the sketch under the sample's list, then the save card", () => {
    const container = mount();
    trySample(container);

    const section = results(container);
    const heading = section.querySelector("h2") as HTMLHeadingElement;
    const list = section.querySelector("ol") as HTMLOListElement;
    const figure = section.querySelector("figure") as HTMLElement;
    expect(heading.textContent).toBe("5 places in Lisbon");
    expect(heading.nextElementSibling).toBe(list);
    expect(list.nextElementSibling).toBe(figure);

    expect(figure.getAttribute("aria-hidden")).toBe("true");
    expect(sketchNumbers(figure)).toEqual(["1", "2", "3", "4", "5"]);
    expect(figure.querySelector("figcaption")?.textContent).toBe(CAPTION);

    expect(paragraph(container, "Put these")?.textContent).toBe(
      "Put these on your Lisbon map.",
    );
    const body = paragraph(container, "Get Shelvr")?.textContent ?? "";
    expect(body).toContain("share a reel to it");
    expect(body).not.toContain("this reel");
    expect(
      section.querySelector("a[aria-label]")?.getAttribute("aria-label"),
    ).toBe("Save these to Shelvr, on the App Store");
  });

  it("sketches ten of thirteen places and counts the rest", async () => {
    reply(200, {
      places: Array.from({ length: 13 }, (_, i) => ({
        name: `Place ${i + 1}`,
      })),
    });
    const container = mount();
    await submitLink(container);

    const section = results(container);
    const figure = section.querySelector("figure") as HTMLElement;
    expect(sketchNumbers(figure)).toEqual(
      Array.from({ length: 10 }, (_, i) => String(i + 1)),
    );
    expect(figure.querySelector("svg")?.textContent).toContain(
      "+3 more in the list",
    );
    expect(paragraph(container, "Put these")?.textContent).toBe(
      "Put these on your map.",
    );
    expect(paragraph(container, "Get Shelvr")?.textContent).toContain(
      "share this reel to it",
    );
    expect(section.querySelectorAll("ol > li")).toHaveLength(13);
  });

  it("shows no sketch and no card when the reel names no place", async () => {
    reply(200, { places: [] });
    const container = mount();
    await submitLink(container);

    const section = results(container);
    expect(section.textContent).toContain("No places found");
    expect(section.querySelector("figure")).toBeNull();
    expect(section.textContent).not.toContain("Save these to Shelvr");
  });

  it("shows no sketch when the finder is busy", async () => {
    reply(429);
    const container = mount();
    await submitLink(container);

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Lots of people are using this right now. Try again soon.",
    );
    expect(container.querySelector("figure")).toBeNull();
    expect(analytics.capture).toHaveBeenCalledExactlyOnceWith(
      "place_tool_failed",
      { reason: "busy" },
    );
  });

  it("reports a click on the save button as a place tool click", () => {
    const container = mount();
    trySample(container);
    const link = results(container).querySelector(
      "a[aria-label]",
    ) as HTMLAnchorElement;
    link.addEventListener("click", (event) => event.preventDefault());

    act(() => link.click());

    expect(analytics.capture).toHaveBeenCalledWith(
      "app_store_clicked",
      expect.objectContaining({ source: "place_tool" }),
    );
  });
});
