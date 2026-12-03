// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as analytics from "@/lib/analytics";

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
    visible: () => !container.querySelector("#android")?.closest("[hidden]"),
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
    vi.restoreAllMocks();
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
    expect(soon.visible()).toBe(false);
    expect(soon.toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("counts the waitlist as opened once, however often it is toggled", () => {
    const capture = vi.spyOn(analytics, "captureWebAnalyticsEvent");
    const soon = mount();

    act(() => soon.toggle.click());
    act(() => soon.toggle.click());
    act(() => soon.toggle.click());

    expect(soon.visible()).toBe(true);
    expect(
      capture.mock.calls.filter(
        ([event]) => event === "android_waitlist_opened",
      ),
    ).toHaveLength(1);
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
