import type { RoutineMarker, RoutineMarkerEvent } from "@/features/chat/model/chat-messages";
import type { AgentTask } from "@pokebots/contracts/ipc";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import type { LucideIcon } from "lucide-react-native";
import CalendarClock from "lucide-react-native/icons/calendar-clock";
import CalendarPlus from "lucide-react-native/icons/calendar-plus";
import CalendarX2 from "lucide-react-native/icons/calendar-x-2";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import CircleCheck from "lucide-react-native/icons/circle-check";
import CirclePause from "lucide-react-native/icons/circle-pause";
import CircleX from "lucide-react-native/icons/circle-x";
import Clock3 from "lucide-react-native/icons/clock-3";
import LoaderCircle from "lucide-react-native/icons/loader-circle";
import TriangleAlert from "lucide-react-native/icons/triangle-alert";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

const ICONS: Record<RoutineMarkerEvent, LucideIcon> = {
  created: CalendarPlus,
  updated: CalendarClock,
  deleted: CalendarX2,
  queued: Clock3,
  running: LoaderCircle,
  "needs-attention": TriangleAlert,
  succeeded: CircleCheck,
  failed: CircleX,
  interrupted: CirclePause,
  cancelled: CirclePause,
};

/**
 * One compact row above the composer: latest routine event on the left, active task count on the
 * right. Renders nothing when both are absent.
 */
export function ChatInlineStatusRow({
  routineMarker,
  tasks,
  serverId,
  agentId,
}: {
  routineMarker: RoutineMarker | null;
  tasks: readonly AgentTask[];
  serverId: string;
  agentId: string;
}) {
  const { t } = useText();
  const colors = useCalmColors();
  const success = useCSSVariable("--color-success-text");
  const danger = useCSSVariable("--color-danger-text");

  const hasRoutine = Boolean(routineMarker);
  const hasTasks = tasks.length > 0;
  if (!hasRoutine && !hasTasks) return null;

  const Icon = routineMarker ? ICONS[routineMarker.event] : null;
  const iconColor = routineMarker
    ? routineMarker.event === "succeeded"
      ? String(success)
      : routineMarker.event === "failed" || routineMarker.event === "needs-attention"
        ? String(danger)
        : String(colors.quietLine)
    : null;

  const openFirstTask = () => {
    if (tasks.length === 0) return;
    void haptics.selection();
    const task = tasks[0];
    if (!task) return;
    router.push({ pathname: "/task/[taskId]", params: { serverId, agentId, taskId: task.id } });
  };

  return (
    <View
      accessibilityRole="none"
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 16,
        paddingVertical: 5,
        gap: 8,
        minHeight: 28,
      }}
    >
      {/* Left: latest routine event */}
      {routineMarker && Icon && iconColor ? (
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 4, overflow: "hidden" }}>
          <Icon size={13} color={iconColor} strokeWidth={1.75} />
          <Typography
            type="body-xs"
            numberOfLines={1}
            style={{ color: iconColor, flex: 1 }}
          >
            {t(routineMarker.label)}
            {" · "}
            {routineMarker.routineName}
          </Typography>
        </View>
      ) : (
        <View style={{ flex: 1 }} />
      )}

      {/* Right: active task count */}
      {hasTasks ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${tasks.length} active thread${tasks.length === 1 ? "" : "s"}`}
          onPress={openFirstTask}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.accent,
            }}
          />
          <Typography type="body-xs" style={{ color: colors.section }}>
            {tasks.length} active
          </Typography>
          <ChevronRight size={11} color={String(colors.section)} strokeWidth={2.5} />
        </Pressable>
      ) : null}
    </View>
  );
}
