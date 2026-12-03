import { MemberAvatars } from "@/components/shared-list/member-avatars";
import { AppSymbolIcon } from "@/components/symbol";
import { ThemedText } from "@/components/ui/themed-text";
import { t } from "@/lib/i18n";
import {
  alsoAddLists,
  partnerName,
  useAlsoAddTo,
  useSharedLists,
  withLine,
} from "@/lib/shared-lists";
import type { Id } from "@convex/_generated/dataModel";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import Animated from "react-native-reanimated";
import { motion, motionCSS } from "@/lib/motion";
import { useLiveReducedMotion } from "@/lib/use-live-reduced-motion";

export function AlsoAddTo({
  itemId,
  city,
  count,
  beforeToggle,
}: {
  itemId: Id<"items">;
  city: string;
  count: number;
  beforeToggle?: () => Promise<boolean>;
}) {
  const { theme } = useUnistyles();
  const reduced = useLiveReducedMotion();
  const lists = alsoAddLists(useSharedLists().data);
  const { state, toggle } = useAlsoAddTo(itemId, city);
  const pending = useRef(new Set<string>());
  const [waiting, setWaiting] = useState<readonly string[]>([]);
  if (lists.length === 0) return null;
  return (
    <View style={styles.section}>
      <ThemedText variant="captionStrong" style={styles.label}>
        {t("sharedLists.alsoAddTo")}
      </ThemedText>
      {lists.map((list) => {
        const status = state[list._id] ?? "off";
        const on = status === "on" || status === "removing";
        const busy =
          status === "adding" ||
          status === "removing" ||
          waiting.includes(list._id);
        const line =
          on && list.members.length > 1
            ? t("sharedLists.willSee", {
                name: partnerName(list.members),
                count,
              })
            : withLine(list.members);
        return (
          <Pressable
            key={list._id}
            accessibilityRole="checkbox"
            accessibilityLabel={`${list.name}, ${line}`}
            accessibilityState={{ checked: on, busy, disabled: busy }}
            disabled={busy}
            onPress={async () => {
              if (pending.current.has(list._id)) return;
              pending.current.add(list._id);
              setWaiting((ids) => [...ids, list._id]);
              try {
                if ((await beforeToggle?.()) === false) return;
                await toggle(list);
              } finally {
                pending.current.delete(list._id);
                setWaiting((ids) => ids.filter((id) => id !== list._id));
              }
            }}
            style={({ pressed }) => [
              styles.row,
              on && styles.on,
              pressed && styles.pressed,
            ]}
          >
            <MemberAvatars members={list.members} size={28} />
            <View style={styles.text}>
              <ThemedText variant="subheadStrong" numberOfLines={1}>
                {list.name}
              </ThemedText>
              <ThemedText
                variant="footnote"
                style={styles.muted}
                numberOfLines={1}
              >
                {line}
              </ThemedText>
            </View>
            <View style={[styles.check, on && styles.checkOn]}>
              <Animated.View
                style={{
                  opacity: on ? 1 : 0,
                  transform: [
                    { scale: on || reduced ? 1 : motion.scale.pressed },
                  ],
                  transitionProperty: reduced
                    ? "opacity"
                    : ["opacity", "transform"],
                  transitionDuration: motion.duration.feedback,
                  transitionTimingFunction: motionCSS.out,
                }}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <AppSymbolIcon
                  name="checkmark"
                  size={14}
                  weight="bold"
                  tintColor={theme.colors.surface}
                />
              </Animated.View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  section: { gap: theme.gap(1), paddingTop: theme.gap(2) },
  label: {
    color: theme.colors.muted,
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  row: {
    minHeight: theme.control.minHeight,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.gap(1.5),
    paddingVertical: theme.gap(1.25),
    paddingHorizontal: theme.gap(1.5),
    borderRadius: theme.radius.lg,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  on: {
    borderColor: theme.colors.primarySoft,
    backgroundColor: theme.colors.primarySoft,
  },
  text: { flex: 1, gap: theme.gap(0.25) },
  muted: { color: theme.colors.muted },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  checkOn: {
    borderColor: theme.colors.foreground,
    backgroundColor: theme.colors.foreground,
  },
  pressed: { opacity: theme.opacity.pressed },
}));
