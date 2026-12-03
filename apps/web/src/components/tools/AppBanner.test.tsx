// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";

import { PLACE_BANNER_DISMISSED_KEY } from "@/lib/placeBanner";

import AppBanner from "./AppBanner";

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-place-banner");
  document.body.innerHTML = "";
});

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<AppBanner />));
  return container;
}

it("shows an App Store link, and closing it hides it through the page attribute", () => {
  const banner = mount();
  const link = banner.querySelector("a") as HTMLAnchorElement;
  expect(link.textContent).toBe("Get");
  expect(link.href).toContain("apps.apple.com");

  act(() => (banner.querySelector("button") as HTMLButtonElement).click());

  expect(document.documentElement.getAttribute("data-place-banner")).toBe(
    "dismissed",
  );
  expect(window.localStorage.getItem(PLACE_BANNER_DISMISSED_KEY)).toBe("1");
});

it("leaves visibility to the page attribute, so a cleared dismissal shows it again", () => {
  window.localStorage.setItem(PLACE_BANNER_DISMISSED_KEY, "1");

  const banner = mount();

  expect(banner.querySelector(".place-banner")).not.toBeNull();
});

it("is in the server HTML, so it paints with the page instead of pushing it down", () => {
  const html = renderToString(<AppBanner />);
  expect(html).toContain("place-banner");
  expect(html).toContain("apps.apple.com");
});
