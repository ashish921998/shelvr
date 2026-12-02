import {
  PillButton,
  QuestionTitle,
  ScalePressable,
} from "@/components/onboarding/parts";
import { AppSymbolIcon } from "@/components/symbol";
import { analytics } from "@/lib/analytics";
import {
  APPEARANCE_LABELS,
  resolveThemeName,
  type AppearanceMode,
  type AppThemeName,
} from "@/lib/appearance";
import { useAppearanceMode } from "@/lib/appearance-runtime";
import { haptics } from "@/lib/haptics";
import { t, useAppLocale } from "@/lib/i18n";
import { appThemes } from "@/unistyles";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";

const LOOK_MODES: readonly AppearanceMode[] = [
  "light",
  "darkWarm",
  "darkNeutral",
  "system",
];

const PIN_SPOTS = [
  { left: "22%", top: "24%" },
  { left: "58%", top: "16%" },
  { left: "44%", top: "46%" },
] as const;

function PreviewHalf({ themeName }: { themeName: AppThemeName }) {
  const colors = appThemes[themeName].colors;
  return (
    <View style={[styles.half, { backgroundColor: colors.surfaceMuted }]}>
      <View
        style={[
          styles.road,
          styles.roadAcross,
          { backgroundColor: colors.border },
        ]}
      />
      <View
        style={[
          styles.road,
          styles.roadDown,
          { backgroundColor: colors.border },
        ]}
      />
      {PIN_SPOTS.map((spot) => (
        <View
          key={`${spot.left}-${spot.top}`}
          style={[
            styles.pin,
            spot,
            { backgroundColor: colors.primary, borderColor: colors.surface },
          ]}
        />
      ))}
      <View style={[styles.sheet, { backgroundColor: colors.surface }]}>
        <View style={[styles.line, { backgroundColor: colors.foreground }]} />
        <View
          style={[
            styles.line,
            styles.lineShort,
            { backgroundColor: colors.muted },
          ]}
        />
      </View>
    </View>
  );
}

function LookPreview({ mode }: { mode: AppearanceMode }) {
  if (mode === "system") {
    return (
      <View style={styles.preview}>
        <PreviewHalf themeName="light" />
        <PreviewHalf themeName="dark" />
      </View>
    );
  }
  return (
    <View style={styles.preview}>
      <PreviewHalf themeName={resolveThemeName(mode, "light")} />
    </View>
  );
}

function LookTile({
  mode,
  selected,
  onPress,
}: {
  mode: AppearanceMode;
  selected: boolean;
  onPress: () => void;
}) {
  const { theme } = useUnistyles();
  const label = t(APPEARANCE_LABELS[mode]);
  return (
    <ScalePressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      testID={`look-${mode}`}
      onPress={onPress}
      style={styles.tile}
    >
      <View style={[styles.frame, selected && styles.frameSelected]}>
        <LookPreview mode={mode} />
      </View>
      <View style={styles.caption}>
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        <View style={[styles.mark, selected && styles.markOn]}>
          {selected ? (
            <AppSymbolIcon
              name="checkmark"
              size={10}
              weight="bold"
              tintColor={theme.colors.onTint}
            />
          ) : null}
        </View>
      </View>
    </ScalePressable>
  );
}

export function LookStep({ onContinue }: { onContinue: () => void }) {
  useAppLocale();
  const { mode, setMode } = useAppearanceMode();
  const [initial] = useState(mode);
  return (
    <View style={styles.wrap}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        <QuestionTitle
          title={t("onboardingLook.title")}
          body={t("onboardingLook.body")}
        />
        <View style={styles.grid}>
          {LOOK_MODES.map((choice) => (
            <LookTile
              key={choice}
              mode={choice}
              selected={mode === choice}
              onPress={() => {
                void haptics.selection();
                setMode(choice);
              }}
            />
          ))}
        </View>
      </ScrollView>
      <PillButton
        label={t("common.continue")}
        testID="look-continue"
        onPress={() => {
          analytics.capture("onboarding_look_picked", {
            mode,
            changed: mode !== initial,
          });
          onContinue();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  wrap: {
    flex: 1,
    gap: theme.gap(2),
  },
  scroll: {
    flex: 1,
  },
  body: {
    gap: theme.gap(3),
    paddingBottom: theme.gap(2),
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: theme.gap(2),
  },
  tile: {
    width: "48%",
    gap: theme.gap(1),
  },
  frame: {
    borderRadius: theme.radius.lg,
    borderCurve: "continuous",
    borderWidth: 2,
    borderColor: theme.colors.border,
    padding: 3,
  },
  frameSelected: {
    borderColor: theme.colors.primary,
  },
  preview: {
    aspectRatio: 0.82,
    flexDirection: "row",
    borderRadius: theme.radius.lg - 4,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  half: {
    flex: 1,
    overflow: "hidden",
  },
  road: {
    position: "absolute",
  },
  roadAcross: {
    left: 0,
    right: 0,
    top: "36%",
    height: 3,
    transform: [{ rotate: "-12deg" }],
  },
  roadDown: {
    top: 0,
    bottom: 0,
    left: "36%",
    width: 3,
    transform: [{ rotate: "8deg" }],
  },
  pin: {
    position: "absolute",
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "30%",
    paddingHorizontal: theme.gap(1),
    paddingTop: theme.gap(1),
    gap: 6,
    borderTopLeftRadius: theme.radius.md,
    borderTopRightRadius: theme.radius.md,
  },
  line: {
    height: 6,
    width: "70%",
    borderRadius: 3,
  },
  lineShort: {
    width: "45%",
  },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.gap(1),
    paddingHorizontal: theme.gap(0.5),
  },
  label: {
    ...theme.type.subheadLabel,
    flexShrink: 1,
    color: theme.colors.foreground,
  },
  mark: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: theme.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  markOn: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primary,
  },
}));
