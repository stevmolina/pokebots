import { chatSteerWaits, STEER_WAIT_SHOWN_AFTER_MS } from "@pokebots/contracts/ipc";
import { useQuery } from "@tanstack/react-query";
import { Button, Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { Alert, View } from "react-native";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** True when the time `since` is long enough ago. Most messages are read before that. */
function useWaitShown(since: string | undefined): boolean {
  const [shownSince, setShownSince] = useState<string>();
  useEffect(() => {
    if (since === undefined) return;
    const left = Date.parse(since) + STEER_WAIT_SHOWN_AFTER_MS - Date.now();
    const timer = setTimeout(() => setShownSince(since), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [since]);
  return since !== undefined && shownSince === since;
}

/**
 * The line of a chat whose steered message waits, because a step of the agent still runs, with the
 * action that stops the step: the agent's own chat, or the side thread `taskId`. The action sends each
 * waiting message of the chat, so one line is enough.
 */
export function SteerWaitLine({
  serverId,
  agentId,
  taskId = null,
}: {
  serverId: string;
  agentId: string;
  taskId?: string | null;
}) {
  const { t } = useText();
  const scope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const online = useMobileWorkspaceSelector((current) =>
    current.servers.some((server) => server.id === serverId && server.state === "online"),
  );
  const waits = useQuery({
    queryKey: queryKeys.steerWaits(scope, serverId),
    enabled: online,
    retry: false,
    queryFn: () => workspace().loadSteerWaits(serverId),
  });
  const wait = online ? chatSteerWaits(waits.data, agentId, taskId)[0] : undefined;
  const shown = useWaitShown(wait?.since);
  /** The turn that the action stops. The turn after it reads the message, or offers the action again. */
  const [stopping, setStopping] = useState<string | null>(null);
  if (!wait || !shown) return null;
  return (
    <View className="flex-row items-center gap-1 ps-4 pe-2">
      <Typography type="body-sm" color="muted" className="shrink" accessibilityLiveRegion="polite">
        {t("common.steerWait.waiting")}
      </Typography>
      <Button
        size="sm"
        variant="ghost"
        accessibilityHint={t("common.steerWait.sendNowTooltip")}
        isDisabled={stopping === wait.turnId}
        onPress={() => {
          void haptics.selection();
          setStopping(wait.turnId);
          void workspace()
            .sendSteerNow(wait, serverId)
            .catch(() => {
              setStopping(null);
              Alert.alert(t("common.steerWait.failed"));
            });
        }}
      >
        <Button.Label>{t("common.steerWait.sendNow")}</Button.Label>
      </Button>
    </View>
  );
}
