import { describe, expect, it, vi } from "vitest";
import {
  ACCENT_LABELS,
  ACCENTS,
  accentColors,
  isAccent,
  withAccent,
  type BaseThemeName,
} from "./accent-colors";

vi.mock("react-native-unistyles", () => ({
  StyleSheet: { configure: vi.fn() },
}));
vi.mock("react-native", () => ({
  Appearance: { setColorScheme: vi.fn() },
}));
vi.mock("react-native-mmkv", () => ({
  createMMKV: () => ({ getString: () => undefined, set: () => undefined }),
}));

vi.mock("@/lib/motion", () => ({ motion: {} }));

const { appThemes } = await import("@/unistyles");

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const BASES: BaseThemeName[] = ["light", "dark", "darkNeutral"];

describe("accents", () => {
  it("labels every accent and recognises only those", () => {
    expect(Object.keys(ACCENT_LABELS)).toEqual([...ACCENTS]);
    expect(isAccent("coral")).toBe(true);
    expect(isAccent("orange")).toBe(false);
    expect(isAccent(undefined)).toBe(false);
  });

  it("leaves every theme as it is for the classic accent", () => {
    for (const base of BASES) {
      expect(accentColors("classic", base)).toBeNull();
      expect(withAccent(appThemes[base], "classic", base)).toBe(
        appThemes[base],
      );
    }
  });

  it("swaps only the accent colors, leaving the base theme untouched", () => {
    const coral = withAccent(appThemes.light, "coral", "light");
    expect(coral.colors.primary).toBe(accentColors("coral", "light")?.primary);
    expect(coral.colors.background).toBe(appThemes.light.colors.background);
    expect(appThemes.light.colors.primary).toBe("#e6a23c");
  });

  it.each(
    ACCENTS.filter((accent) => accent !== "classic").flatMap((accent) =>
      BASES.map((base) => [accent, base] as const),
    ),
  )("keeps %s readable on %s", (accent, base) => {
    const { colors } = withAccent(appThemes[base], accent, base);
    expect(contrast(colors.primaryText, colors.background)).toBeGreaterThan(
      4.5,
    );
    expect(contrast(colors.primaryText, colors.primarySoft)).toBeGreaterThan(
      4.5,
    );
    expect(contrast(colors.primaryForeground, colors.primary)).toBeGreaterThan(
      4.5,
    );
    expect(contrast(colors.onTint, colors.primary)).toBeGreaterThan(4.5);
  });
});
