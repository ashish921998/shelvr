// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PlanVoteCards, { type Choice } from "./PlanVoteCards";

const places = [
  { key: "p0", name: "Bastian", area: "Soho", why: "Seafood" },
  { key: "p1", name: "Masque", why: "Tasting menu" },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(
  choices: Record<string, Choice>,
  onChoose: (key: string, choice: Choice) => void = () => undefined,
) {
  act(() =>
    root.render(
      <PlanVoteCards places={places} choices={choices} onChoose={onChoose} />,
    ),
  );
}

function button(label: string) {
  return container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  )!;
}

describe("PlanVoteCards", () => {
  it("shows every choice in one list with distinct controls and no page turning", () => {
    const choose = vi.fn();
    render({ p0: "pick", p1: "pass" }, choose);
    expect(container.querySelectorAll("section")).toHaveLength(2);
    expect(container.textContent).toContain("Soho");
    expect(button("Yes to Bastian").ariaPressed).toBe("true");
    expect(button("Not Bastian").ariaPressed).toBe("false");
    expect(button("Not Masque").ariaPressed).toBe("true");
    act(() => button("Yes to Masque").click());
    expect(choose).toHaveBeenCalledWith("p1", "pick");
    act(() => button("Not Bastian").click());
    expect(choose).toHaveBeenLastCalledWith("p0", "pass");
  });

  it("keeps the place and controls available if an image fails", () => {
    act(() =>
      root.render(
        <PlanVoteCards
          places={[{ ...places[0], imageUrl: "https://example.com/place.jpg" }]}
          choices={{}}
          onChoose={() => undefined}
        />,
      ),
    );
    const image = container.querySelector("img")!;
    act(() => {
      image.dispatchEvent(new Event("error"));
    });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("h2")?.textContent).toBe("Bastian");
    expect(button("Yes to Bastian").disabled).toBe(false);
  });

  it("leaves out the note for a place sent without one", () => {
    act(() =>
      root.render(
        <PlanVoteCards
          places={[
            { key: "p0", name: "Jo's Coffee", why: "" },
            { key: "p1", name: "Masque", why: "Tasting menu" },
          ]}
          choices={{}}
          onChoose={() => undefined}
        />,
      ),
    );
    const paragraphs = Array.from(container.querySelectorAll("p"));
    expect(paragraphs.filter((p) => p.textContent === "")).toHaveLength(0);
    expect(paragraphs.map((p) => p.textContent)).toContain("Tasting menu");
  });

  it("draws a whole emoji, not half of it, as a place's initial", () => {
    act(() =>
      root.render(
        <PlanVoteCards
          places={[{ key: "p0", name: "🌮 Taco Stand", why: "Tacos" }]}
          choices={{}}
          onChoose={() => undefined}
        />,
      ),
    );
    const initial = container.querySelector('section span[aria-hidden="true"]');
    expect(initial?.textContent).toBe("🌮");
  });
});
