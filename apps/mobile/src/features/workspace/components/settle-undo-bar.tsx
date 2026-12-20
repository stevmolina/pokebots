import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import X from "lucide-react-native/icons/x";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { dismissSettleUndo, undoSettle, useSettleUndo } from "@/features/workspace/model/settle-undo";
import { GlassCapsule } from "@/shared/components/glass-capsule";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { useLiquidGlass } from "@/shared/lib/use-liquid-glass";

const HEIGHT = 44;

/** Says that a chat is settled or back, with Undo. It goes by itself after some seconds. */
export function SettleUndoBar(position: { bottom: number } | { top: number }) {
  const { t } = useText();
  const reducedMotion = useReducedMotion();
  const liquidGlass = useLiquidGlass();
  const [foreground, surface] = useThemeColor(["foreground", "surface"]);
  const offer = useSettleUndo((state) => state.offer);
  if (!offer) return null;
  return (
    <Animated.View
      entering={reducedMotion ? undefined : FadeIn.duration(200)}
      exiting={reducedMotion ? undefined : FadeOut.duration(150)}
      pointerEvents="box-none"
      className="absolute inset-x-0 z-30 items-center"
      style={position}
      accessibilityLiveRegion="polite"
    >
      <GlassCapsule liquidGlass={liquidGlass} fallbackBackground={surface} height={HEIGHT}>
        <View className="h-full flex-row items-center gap-1 ps-4 pe-1">
          <Typography type="body-sm" numberOfLines={1} className="shrink">
            {t(offer.action === "settled" ? "mobile.agent.list.settled.done" : "mobile.agent.list.settled.restored")}
          </Typography>
          <Button
            size="sm"
            variant="ghost"
            onPress={() => {
              void haptics.selection();
              undoSettle();
            }}
          >
            <Button.Label>{t("mobile.chat.backdrop.undo")}</Button.Label>
          </Button>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("mobile.chat.backdrop.dismiss")}
            hitSlop={8}
            className="size-8 items-center justify-center rounded-full"
            onPress={dismissSettleUndo}
          >
            <X size={16} color={String(foreground)} strokeWidth={2.2} />
          </Pressable>
        </View>
      </GlassCapsule>
    </Animated.View>
  );
}
