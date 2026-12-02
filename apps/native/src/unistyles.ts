import { StyleSheet } from "react-native-unistyles";
import { Appearance } from "react-native";
import { motion } from "@/lib/motion";
import { withAccent } from "@/lib/accent-colors";
import {
  readStoredAccent,
  readStoredAppearanceMode,
  resolveThemeName,
  type AppThemeName,
} from "@/lib/appearance";

const fonts = {
  regular: "Satoshi-Regular",
  medium: "Satoshi-Medium",
  bold: "Satoshi-Bold",
  display: "CrimsonProRoman-Regular",
} as const;

const shared = {
  fonts,
  type: {
    hero: { fontFamily: fonts.bold, fontSize: 48, letterSpacing: -1.2 },
    displayTitle: { fontFamily: fonts.bold, fontSize: 34, letterSpacing: -0.8 },
    largeTitle: { fontFamily: fonts.bold, fontSize: 26, letterSpacing: -0.5 },
    sheetTitle: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: -0.4 },
    title: { fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.3 },
    header: { fontFamily: fonts.bold, fontSize: 19, letterSpacing: -0.2 },
    displaySmall: { fontFamily: fonts.bold, fontSize: 18, letterSpacing: -0.2 },
    reader: { fontFamily: fonts.regular, fontSize: 18 },
    headline: { fontFamily: fonts.bold, fontSize: 17 },
    body: { fontFamily: fonts.regular, fontSize: 16 },
    bodyLabel: { fontFamily: fonts.medium, fontSize: 16 },
    button: { fontFamily: fonts.bold, fontSize: 16 },
    subhead: { fontFamily: fonts.regular, fontSize: 15 },
    subheadLabel: { fontFamily: fonts.medium, fontSize: 15 },
    subheadStrong: { fontFamily: fonts.bold, fontSize: 15 },
    footnote: { fontFamily: fonts.regular, fontSize: 14 },
    secondaryLabel: { fontFamily: fonts.medium, fontSize: 14 },
    caption: { fontFamily: fonts.regular, fontSize: 13 },
    label: { fontFamily: fonts.medium, fontSize: 13 },
    labelStrong: { fontFamily: fonts.bold, fontSize: 13 },
    captionLabel: { fontFamily: fonts.medium, fontSize: 12 },
    captionStrong: { fontFamily: fonts.bold, fontSize: 12 },
    finePrint: { fontFamily: fonts.regular, fontSize: 11 },
    badge: { fontFamily: fonts.bold, fontSize: 10 },
  },
  gap: (v: number) => v * 8,
  motion,
  opacity: { pressed: 0.7, disabled: 0.4 },
  control: { minHeight: 48, pressRetentionOffset: 12 },
  radius: {
    sm: 8,
    md: 11,
    lg: 16,
    xl: 24,
  },
} as const;

const lightTheme = {
  ...shared,
  colors: {
    background: "#faf6ee",
    surface: "#fffdf8",
    surfaceMuted: "#f3ecdd",
    foreground: "#2b2418",
    muted: "#6f6455",
    faint: "#6f6455",
    primary: "#e6a23c",
    primaryForeground: "#2b2418",
    primarySoft: "#f7e8cd",
    primaryText: "#935d09",
    border: "#ece3d1",
    imageBorder: "rgba(0, 0, 0, 0.07)",
    frame: "#ffffff",
    danger: "#b75232",
    overlay: "rgba(43, 36, 24, 0.45)",
    onTint: "#2b2418",
    onOverlay: "#ffffff",
    keep: "#34d399",
    onKeep: "#065f46",
    tabTint: "#8a5a0b",
    bezel: "#2b2418",
    globeOcean: "#e9eef0",
    globeLand: "#e4d6bb",
    globeLandEdge: "#cdbb98",
    // One hue per trip day, cycling past eight. Deep steps so a white day number clears
    // 4.5:1 on every fill and each route clears 3:1 on the light map and the paper surfaces.
    tripDays: ["#c25100", "#15803d", "#7a45c9", "#8f6b00", "#2563c9"],
    onTripDay: "#ffffff",
  },
} as const;

const darkTheme = {
  ...shared,
  colors: {
    background: "#191510",
    surface: "#231e16",
    surfaceMuted: "#2c261c",
    foreground: "#f4eddd",
    muted: "#a2977f",
    faint: "#6f6650",
    primary: "#e6a23c",
    primaryForeground: "#2b2418",
    primarySoft: "#3a2f1c",
    primaryText: "#f0c078",
    border: "#332c20",
    imageBorder: "rgba(255, 255, 255, 0.07)",
    frame: "#231e16",
    danger: "#e07a58",
    overlay: "rgba(0, 0, 0, 0.55)",
    onTint: "#2b2418",
    onOverlay: "#ffffff",
    keep: "#34d399",
    onKeep: "#065f46",
    tabTint: "#e6a23c",
    bezel: "#0e0b07",
    globeOcean: "#1f2a2e",
    globeLand: "#3b3427",
    globeLandEdge: "#54493a",
    // The same eight hues lifted for the dark map: a dark day number clears 4.5:1 on each fill.
    tripDays: ["#e8833a", "#3fae62", "#a98bf0", "#e3c24a", "#6f9cf5"],
    onTripDay: "#191510",
  },
} as const;

const darkNeutralTheme = {
  ...shared,
  colors: {
    background: "#111417",
    surface: "#1b1f24",
    surfaceMuted: "#242a31",
    foreground: "#e8ebee",
    muted: "#a2abb5",
    faint: "#929ba5",
    primary: "#ffd60a",
    primaryForeground: "#111417",
    primarySoft: "#2e3339",
    primaryText: "#ffd60a",
    border: "#2c3238",
    imageBorder: "rgba(255, 255, 255, 0.08)",
    frame: "#1b1f24",
    danger: "#ff6f5e",
    overlay: "rgba(0, 0, 0, 0.6)",
    onTint: "#111417",
    onOverlay: "#ffffff",
    keep: "#34d399",
    onKeep: "#065f46",
    tabTint: "#e6a23c",
    bezel: "#07090b",
    globeOcean: "#1a2530",
    globeLand: "#30363d",
    globeLandEdge: "#48505a",
    tripDays: ["#e8833a", "#3fae62", "#a98bf0", "#e3c24a", "#6f9cf5"],
    onTripDay: "#111417",
  },
} as const;

export const appThemes = {
  light: lightTheme,
  dark: darkTheme,
  darkNeutral: darkNeutralTheme,
};

const breakpoints = {
  xs: 0,
  sm: 300,
  md: 500,
  lg: 800,
  xl: 1200,
} as const;

type AppThemes = typeof appThemes;
type AppBreakpoints = typeof breakpoints;

declare module "react-native-unistyles" {
  // Declaration merging needs interfaces; type aliases cannot merge.
  export interface UnistylesThemes extends AppThemes {}
  export interface UnistylesBreakpoints extends AppBreakpoints {}
}

const storedAppearanceMode = readStoredAppearanceMode();
Appearance.setColorScheme(
  storedAppearanceMode === "system"
    ? "unspecified"
    : storedAppearanceMode === "light"
      ? "light"
      : "dark",
);

const appearanceSettings =
  storedAppearanceMode === "system"
    ? ({ adaptiveThemes: true } as const)
    : ({
        initialTheme: (): AppThemeName =>
          resolveThemeName(storedAppearanceMode, "light"),
        adaptiveThemes: false,
      } as const);

const storedAccent = readStoredAccent();

StyleSheet.configure({
  themes: {
    light: withAccent(lightTheme, storedAccent, "light"),
    dark: withAccent(darkTheme, storedAccent, "dark"),
    darkNeutral: withAccent(darkNeutralTheme, storedAccent, "darkNeutral"),
  },
  breakpoints,
  settings: appearanceSettings,
});
