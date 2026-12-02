import { UnistylesRuntime } from "react-native-unistyles";
import { Appearance } from "react-native";
import { withAccent, type Accent } from "@/lib/accent-colors";
import { appThemes } from "@/unistyles";
import {
  readStoredAccent,
  readStoredAppearanceMode,
  writeStoredAccent,
  resolveThemeName,
  writeStoredAppearanceMode,
  type AppearanceMode,
} from "@/lib/appearance";
import { useCallback, useState } from "react";

function setAppearanceMode(mode: AppearanceMode): void {
  writeStoredAppearanceMode(mode);
  Appearance.setColorScheme(
    mode === "system" ? "unspecified" : mode === "light" ? "light" : "dark",
  );
  if (mode === "system") {
    UnistylesRuntime.setAdaptiveThemes(true);
    return;
  }
  UnistylesRuntime.setAdaptiveThemes(false);
  UnistylesRuntime.setTheme(resolveThemeName(mode, "light"));
}

export function useAppearanceMode(): {
  mode: AppearanceMode;
  setMode: (mode: AppearanceMode) => void;
} {
  const [mode, setModeState] = useState<AppearanceMode>(() =>
    readStoredAppearanceMode(),
  );

  const setMode = useCallback((next: AppearanceMode) => {
    setModeState(next);
    setAppearanceMode(next);
  }, []);

  return { mode, setMode };
}

function setAccent(accent: Accent): void {
  writeStoredAccent(accent);
  UnistylesRuntime.updateTheme("light", () =>
    withAccent(appThemes.light, accent, "light"),
  );
  UnistylesRuntime.updateTheme("dark", () =>
    withAccent(appThemes.dark, accent, "dark"),
  );
  UnistylesRuntime.updateTheme("darkNeutral", () =>
    withAccent(appThemes.darkNeutral, accent, "darkNeutral"),
  );
}

export function useAccent(): {
  accent: Accent;
  setAccent: (accent: Accent) => void;
} {
  const [accent, setAccentState] = useState<Accent>(() => readStoredAccent());

  const update = useCallback((next: Accent) => {
    setAccentState(next);
    setAccent(next);
  }, []);

  return { accent, setAccent: update };
}
