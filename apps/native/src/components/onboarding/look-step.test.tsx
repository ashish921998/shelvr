// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LookStep } from "./look-step";

type Children = { children?: ReactNode };

const mock = vi.hoisted(() => ({
  accent: "classic" as string,
  setAccent: vi.fn(),
  themeName: "light",
  selection: vi.fn(),
  view: ({ children }: Children) => <div>{children}</div>,
  text: ({ children }: Children) => <span>{children}</span>,
  symbol: () => null,
  title: ({ title, body }: { title: string; body: string }) => (
    <div>
      <h1>{title}</h1>
      <p>{body}</p>
    </div>
  ),
  pill: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
  radio: ({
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

vi.mock("react-native", () => ({
  ScrollView: mock.view,
  Text: mock.text,
  View: mock.view,
}));
vi.mock("react-native-unistyles", () => ({
  StyleSheet: { create: () => ({}) },
  useUnistyles: () => ({
    theme: { colors: { onTint: "#000" } },
    rt: { themeName: mock.themeName },
  }),
}));
vi.mock("@/unistyles", () => {
  const colors = {
    surfaceMuted: "#1",
    primarySoft: "#7",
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
vi.mock("@/lib/haptics", () => ({
  haptics: { selection: mock.selection },
}));
vi.mock("react-native-mmkv", () => ({
  createMMKV: () => ({ getString: () => undefined, set: () => undefined }),
}));
vi.mock("@/lib/appearance-runtime", () => ({
  useAccent: () => ({ accent: mock.accent, setAccent: mock.setAccent }),
}));
vi.mock("@/components/symbol", () => ({ AppSymbolIcon: mock.symbol }));
vi.mock("@/components/onboarding/parts", () => ({
  QuestionTitle: mock.title,
  PillButton: mock.pill,
  ScalePressable: mock.radio,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mock.accent = "classic";
});
afterEach(cleanup);

it("offers the six accents with the current one picked", () => {
  mock.accent = "pink";
  render(<LookStep onContinue={vi.fn()} />);
  expect(screen.getByText("onboardingLook.title")).toBeTruthy();
  const radios = screen.getAllByRole("radio");
  expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([
    "accent.classic",
    "accent.coral",
    "accent.pink",
    "accent.blue",
    "accent.green",
    "accent.purple",
  ]);
  expect(
    screen
      .getByRole("radio", { name: "accent.pink" })
      .getAttribute("aria-checked"),
  ).toBe("true");
});

it("applies an accent as soon as it is tapped", () => {
  render(<LookStep onContinue={vi.fn()} />);
  fireEvent.click(screen.getByRole("radio", { name: "accent.blue" }));
  expect(mock.setAccent).toHaveBeenCalledWith("blue");
  expect(mock.selection).toHaveBeenCalledTimes(1);
});

it("continues on Continue", () => {
  const onContinue = vi.fn();
  render(<LookStep onContinue={onContinue} />);
  fireEvent.click(screen.getByRole("button", { name: "common.continue" }));
  expect(onContinue).toHaveBeenCalledTimes(1);
});
