// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LookStep } from "./look-step";

type Children = { children?: ReactNode };

const mock = vi.hoisted(() => ({
  mode: "system" as string,
  setMode: vi.fn(),
  capture: vi.fn(),
  selection: vi.fn(),
  view: ({ children }: Children) => <div>{children}</div>,
  text: ({ children }: Children) => <span>{children}</span>,
}));

vi.mock("react-native", () => ({
  ScrollView: mock.view,
  Text: mock.text,
  View: mock.view,
}));
vi.mock("react-native-unistyles", () => ({
  StyleSheet: { create: () => ({}) },
  useUnistyles: () => ({ theme: { colors: { onTint: "#000" } } }),
}));
vi.mock("@/unistyles", () => {
  const colors = {
    surfaceMuted: "#1",
    border: "#2",
    primary: "#3",
    surface: "#4",
    foreground: "#5",
    muted: "#6",
  };
  return {
    appThemes: {
      light: { colors },
      dark: { colors },
      darkNeutral: { colors },
    },
  };
});
vi.mock("@/lib/i18n", () => ({
  t: (key: string) => key,
  useAppLocale: () => "en",
}));
vi.mock("@/lib/analytics", () => ({ analytics: { capture: mock.capture } }));
vi.mock("@/lib/haptics", () => ({
  haptics: { selection: mock.selection },
}));
vi.mock("react-native-mmkv", () => ({
  createMMKV: () => ({ getString: () => undefined, set: () => undefined }),
}));
vi.mock("@/lib/appearance-runtime", () => ({
  useAppearanceMode: () => ({ mode: mock.mode, setMode: mock.setMode }),
}));
vi.mock("@/components/symbol", () => ({ AppSymbolIcon: () => null }));
vi.mock("@/components/onboarding/parts", () => ({
  QuestionTitle: ({ title, body }: { title: string; body: string }) => (
    <div>
      <h1>{title}</h1>
      <p>{body}</p>
    </div>
  ),
  PillButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
  ScalePressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
  }: Children & {
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityState: { checked: boolean };
  }) => (
    <button
      type="button"
      role="radio"
      aria-checked={accessibilityState.checked}
      aria-label={accessibilityLabel}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mock.mode = "system";
});
afterEach(cleanup);

it("offers the four looks with the current one picked", () => {
  render(<LookStep onContinue={vi.fn()} />);
  expect(screen.getByText("onboardingLook.title")).toBeTruthy();
  const radios = screen.getAllByRole("radio");
  expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
    "appearance.light",
    "appearance.warmDark",
    "appearance.neutralDark",
    "appearance.system",
  ]);
  expect(
    screen
      .getByRole("radio", { name: "appearance.system" })
      .getAttribute("aria-checked"),
  ).toBe("true");
});

it("applies a look as soon as it is tapped", () => {
  render(<LookStep onContinue={vi.fn()} />);
  fireEvent.click(screen.getByRole("radio", { name: "appearance.warmDark" }));
  expect(mock.setMode).toHaveBeenCalledWith("darkWarm");
  expect(mock.selection).toHaveBeenCalledTimes(1);
});

it("reports the look and whether it changed, then continues", () => {
  const onContinue = vi.fn();
  const { rerender } = render(<LookStep onContinue={onContinue} />);
  mock.mode = "darkNeutral";
  rerender(<LookStep onContinue={onContinue} />);
  fireEvent.click(screen.getByRole("button", { name: "common.continue" }));
  expect(mock.capture).toHaveBeenCalledWith("onboarding_look_picked", {
    mode: "darkNeutral",
    changed: true,
  });
  expect(onContinue).toHaveBeenCalledTimes(1);
});
