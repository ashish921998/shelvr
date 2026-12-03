// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import AndroidSoon from "./AndroidSoon";

let root: Root | null = null;

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<AndroidSoon appStore={<span>App</span>} />));
  return {
    toggle: container.querySelector("button") as HTMLButtonElement,
    form: () => container.querySelector("#android"),
  };
}

describe("AndroidSoon", () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
  });

  it("opens the waitlist under the pills and puts the cursor in it", () => {
    const soon = mount();
    expect(soon.form()).toBeNull();
    expect(soon.toggle.getAttribute("aria-expanded")).toBe("false");

    act(() => soon.toggle.click());

    expect(soon.form()).not.toBeNull();
    expect(soon.toggle.getAttribute("aria-expanded")).toBe("true");
    expect(soon.toggle.getAttribute("aria-controls")).toBe("android");
    expect(document.activeElement?.id).toBe("android-waitlist-email");

    act(() => soon.toggle.click());
    expect(soon.form()).toBeNull();
  });

  it("is already open when a link lands on the waitlist", () => {
    window.history.replaceState(null, "", "/#android-waitlist-email");
    const soon = mount();
    expect(soon.form()).not.toBeNull();
  });

  it("opens when the page is told to go to the waitlist", () => {
    const soon = mount();
    act(() => {
      window.location.hash = "#android";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(soon.form()).not.toBeNull();
  });
});
