import {
  PillButton,
  QuestionTitle,
  ScalePressable,
} from "@/components/onboarding/parts";
import { AppSymbolIcon } from "@/components/symbol";
import {
  ACCENT_LABELS,
  ACCENTS,
  withAccent,
  type Accent,
  type BaseThemeName,
} from "@/lib/accent-colors";
import { useAccent } from "@/lib/appearance-runtime";
import { haptics } from "@/lib/haptics";
import { t, useAppLocale } from "@/lib/i18n";
import { appThemes } from "@/unistyles";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";

const PIN_SPOTS = [
  { left: "20%", top: "22%" },
  { left: "60%", top: "14%" },
  { left: "42%", top: "44%" },
] as const;

function baseTheme(themeName: string | undefined): BaseThemeName {
  return themeName === "dark" || themeName === "darkNeutral"
    ? themeName
    : "light";
}

function AccentPreview({
  accent,
  base,
}: {
  accent: Accent;
  base: BaseThemeName;
}) {
  const colors = withAccent(appThemes[base], accent, base).colors;
  return (
    <View style={[styles.preview, { backgroundColor: colors.surfaceMuted }]}>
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
        <View style={[styles.chip, { backgroundColor: colors.primarySoft }]}>
          <View style={[styles.chipDot, { backgroundColor: colors.primary }]} />
        </View>
        <View style={[styles.button, { backgroundColor: colors.primary }]} />
      </View>
    </View>
  );
}

function AccentTile({
  accent,
  base,
  selected,
  onPress,
}: {
  accent: Accent;
  base: BaseThemeName;
  selected: boolean;
  onPress: () => void;
}) {
  const { theme } = useUnistyles();
  const label = t(ACCENT_LABELS[accent]);
  return (
    <ScalePressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      testID={`look-${accent}`}
      onPress={onPress}
      style={styles.tile}
    >
      <View style={[styles.frame, selected && styles.frameSelected]}>
        <AccentPreview accent={accent} base={base} />
      </View>
      <View style={styles.caption}>
        {selected ? (
          <View style={styles.mark}>
            <AppSymbolIcon
              name="checkmark"
              size={9}
              weight="bold"
              tintColor={theme.colors.onTint}
            />
          </View>
        ) : null}
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </ScalePressable>
  );
}

export function LookStep({ onContinue }: { onContinue: () => void }) {
  useAppLocale();
  const { rt } = useUnistyles();
  const base = baseTheme(rt.themeName);
  const { accent, setAccent } = useAccent();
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
          {ACCENTS.map((choice) => (
            <AccentTile
              key={choice}
              accent={choice}
              base={base}
              selected={accent === choice}
              onPress={() => {
                void haptics.selection();
                setAccent(choice);
              }}
            />
          ))}
        </View>
      </ScrollView>
      <PillButton
        label={t("common.continue")}
        testID="look-continue"
        onPress={onContinue}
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
    rowGap: theme.gap(2.5),
  },
  tile: {
    width: "31%",
    gap: theme.gap(1),
  },
  frame: {
    borderRadius: theme.radius.lg,
    borderCurve: "continuous",
    borderWidth: 2,
    borderColor: "transparent",
    padding: 3,
  },
  frameSelected: {
    borderColor: theme.colors.primary,
  },
  preview: {
    aspectRatio: 0.72,
    borderRadius: theme.radius.lg - 4,
    borderCurve: "continuous",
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
    height: "34%",
    padding: theme.gap(0.75),
    gap: 6,
    borderTopLeftRadius: theme.radius.md,
    borderTopRightRadius: theme.radius.md,
  },
  chip: {
    height: 12,
    width: "55%",
    borderRadius: 6,
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  chipDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  button: {
    height: 14,
    borderRadius: 7,
  },
  caption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.gap(0.5),
  },
  label: {
    ...theme.type.label,
    flexShrink: 1,
    color: theme.colors.foreground,
  },
  mark: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.primary,
  },
}));
