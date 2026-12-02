import type { TextMessageKey } from "@/locales/message-types";

export const ACCENTS = [
  "classic",
  "coral",
  "pink",
  "blue",
  "green",
  "purple",
] as const;

export type Accent = (typeof ACCENTS)[number];

export type BaseThemeName = "light" | "dark" | "darkNeutral";

export type AccentColors = {
  primary: string;
  primarySoft: string;
  primaryText: string;
  tabTint: string;
};

export const ACCENT_LABELS: Record<Accent, TextMessageKey> = {
  classic: "accent.classic",
  coral: "accent.coral",
  pink: "accent.pink",
  blue: "accent.blue",
  green: "accent.green",
  purple: "accent.purple",
};

const PALETTES: Record<
  Exclude<Accent, "classic">,
  Record<"light" | "dark", AccentColors>
> = {
  coral: {
    light: {
      primary: "#f2765f",
      primarySoft: "#fbe0d9",
      primaryText: "#b03a24",
      tabTint: "#b03a24",
    },
    dark: {
      primary: "#f2765f",
      primarySoft: "#3d231d",
      primaryText: "#ff9f8c",
      tabTint: "#f2765f",
    },
  },
  pink: {
    light: {
      primary: "#f07ab4",
      primarySoft: "#fbe1ee",
      primaryText: "#a8286a",
      tabTint: "#a8286a",
    },
    dark: {
      primary: "#f07ab4",
      primarySoft: "#3b2030",
      primaryText: "#f8a9d0",
      tabTint: "#f07ab4",
    },
  },
  blue: {
    light: {
      primary: "#5d9cf2",
      primarySoft: "#dfe9fa",
      primaryText: "#1d5bb8",
      tabTint: "#1d5bb8",
    },
    dark: {
      primary: "#5d9cf2",
      primarySoft: "#1d2a3e",
      primaryText: "#93bdf7",
      tabTint: "#5d9cf2",
    },
  },
  green: {
    light: {
      primary: "#3fb97c",
      primarySoft: "#d9f0e2",
      primaryText: "#15704a",
      tabTint: "#15704a",
    },
    dark: {
      primary: "#3fb97c",
      primarySoft: "#1a3227",
      primaryText: "#7fd8aa",
      tabTint: "#3fb97c",
    },
  },
  purple: {
    light: {
      primary: "#a88bef",
      primarySoft: "#ebe4fb",
      primaryText: "#6338c2",
      tabTint: "#6338c2",
    },
    dark: {
      primary: "#a88bef",
      primarySoft: "#2a2341",
      primaryText: "#c6b3f7",
      tabTint: "#a88bef",
    },
  },
};

export function isAccent(value: unknown): value is Accent {
  return (
    typeof value === "string" && (ACCENTS as readonly string[]).includes(value)
  );
}

export function accentColors(
  accent: Accent,
  base: BaseThemeName,
): AccentColors | null {
  if (accent === "classic") return null;
  return PALETTES[accent][base === "light" ? "light" : "dark"];
}

export function withAccent<Theme extends { colors: object }>(
  theme: Theme,
  accent: Accent,
  base: BaseThemeName,
): Theme {
  const colors = accentColors(accent, base);
  return colors === null
    ? theme
    : { ...theme, colors: { ...theme.colors, ...colors } };
}
