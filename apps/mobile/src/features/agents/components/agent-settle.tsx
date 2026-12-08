import Check from "lucide-react-native/icons/check";
import { useCallback } from "react";
import { Pressable } from "react-native";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { useSettleAgents } from "@/features/chat/components/use-agent-thread-reads";
import { usePreviewColors } from "@/features/design-preview/components/preview-parts";
import type { MobileAgent } from "@/features/workspace/context/mobile-workspace-context";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";

/** Settles these agents and says when a server refuses it. */
export function useSettle(): (agents: readonly MobileAgent[]) => void {
  const settle = useSettleAgents();
  return useCallback(
    (agents) => {
      void haptics.selection();
      settle(agents).catch((error: unknown) => {
        void haptics.notification("error");
        const text = currentText();
        showFailureAlert(
          error,
          "agent",
          text.t("mobile.agent.list.settleFailed"),
          text.errorMessage(error, text.t("mobile.agent.menu.actionFailed")),
        );
      });
    },
    [settle],
  );
}

/** The check button of a "Done" row. */
export function AgentSettleButton({ agent }: { agent: MobileAgent }) {
  const { t } = useText();
  const colors = usePreviewColors();
  const settle = useSettle();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("mobile.agent.list.settleNamed", { name: agent.name })}
      hitSlop={10}
      onPress={() => settle([agent])}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        marginLeft: 10,
        borderRadius: 17,
        borderWidth: 1.5,
        borderColor: colors.accent,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.4 : 1,
      })}
    >
      <Check size={18} color={colors.accent} />
    </Pressable>
  );
}
