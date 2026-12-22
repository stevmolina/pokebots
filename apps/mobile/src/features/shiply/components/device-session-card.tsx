import type { ShiplySessionRef } from "@pokebots/contracts/team-protocol/shiply-v1";
import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router, useIsFocused } from "expo-router";
import { Button, Spinner } from "heroui-native";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View, type ViewInstance } from "react-native";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import {
  isShiplyNotFound,
  isShiplySessionOver,
  SHIPLY_CONTROL_TEXT,
  shiplyDeviceDetail,
  shiplySessionCost,
  shiplySessionState,
} from "../model/shiply-text";
import { useShiplyFrame, useShiplyServer, useShiplySession } from "../model/use-shiply";
import { ShiplyCard, ShiplyNote } from "./shiply-card";

/** A card reads a picture about once a second. */
const CARD_FRAME_MS = 1_000;

/** Minutes and seconds since the start, or hours too. It counts while the session runs. */
function useElapsed(startedAt: number | undefined, endedAt: number | null | undefined, running: boolean) {
  const { format } = useText();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(tick);
  }, [running]);
  if (startedAt === undefined) return "";
  const seconds = Math.max(0, Math.floor(((endedAt ?? now) - startedAt) / 1_000));
  const two = (value: number) => format.number(value, { minimumIntegerDigits: 2 });
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours > 0
    ? `${format.number(hours)}:${two(minutes)}:${two(seconds % 60)}`
    : `${format.number(minutes)}:${two(seconds % 60)}`;
}

/** Stops one session and shows the host's answer at once. */
export function useShiplyStop(serverId: string, ref: ShiplySessionRef) {
  const { api, scope } = useShiplyServer(serverId);
  const queryClient = useQueryClient();
  const { t, errorMessage } = useText();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = useRef(false);
  const stop = async () => {
    if (locked.current) return;
    locked.current = true;
    setStopping(true);
    setError(null);
    void haptics.impact("medium");
    try {
      const { session } = await api.stop({ task: ref.task, lease: ref.lease }, serverId);
      queryClient.setQueryData(queryKeys.shiply(scope, serverId, "session", ref.task, ref.lease), session);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId) });
    } catch (cause) {
      setError(errorMessage(cause, t("mobile.shiply.failed")));
    } finally {
      locked.current = false;
      setStopping(false);
    }
  };
  return { stop, stopping, error };
}

function openLive(serverId: string, ref: ShiplySessionRef, control: boolean) {
  void haptics.selection();
  router.push({
    pathname: "/device-live",
    params: { serverId, task: ref.task, lease: ref.lease, ...(control ? { control: "1" } : {}) },
  });
}

export const DeviceSessionCard = memo(function DeviceSessionCard({
  serverId,
  task,
  lease,
}: {
  serverId: string;
  task: string;
  lease: string;
}) {
  const { t } = useText();
  const { supported, online, reconnecting } = useShiplyServer(serverId);
  const ref = { task, lease };
  const query = useShiplySession(serverId, ref);
  const session = isShiplyNotFound(query.error) ? undefined : query.data;
  const over = isShiplySessionOver(session);
  const elapsed = useElapsed(session?.startedAt, session?.endedAt, Boolean(session) && !over);
  const { stop, stopping, error } = useShiplyStop(serverId, ref);
  const { format } = useText();

  if (!session) {
    return (
      <ShiplyCard title={t("mobile.shiply.title")}>
        <ShiplyNote>
          {isShiplyNotFound(query.error)
            ? t("mobile.shiply.private")
            : !online
              ? t(reconnecting ? "mobile.shiply.reconnecting" : "mobile.shiply.serverOffline")
              : !supported
                ? t("mobile.shiply.notSupported")
                : query.error
                  ? t("mobile.shiply.failed")
                  : t("mobile.shiply.starting")}
        </ShiplyNote>
        {query.error && !isShiplyNotFound(query.error) ? (
          <Button size="sm" variant="secondary" className="min-h-11 self-start" onPress={() => void query.refetch()}>
            <Button.Label>{t("common.retry")}</Button.Label>
          </Button>
        ) : null}
      </ShiplyCard>
    );
  }

  const state = !online
    ? t(reconnecting ? "mobile.shiply.reconnecting" : "mobile.shiply.serverOffline")
    : stopping
      ? t("mobile.shiply.state.stopping")
      : over
        ? t(shiplySessionState(session))
        : session.state === "ready"
          ? t(SHIPLY_CONTROL_TEXT[session.control])
          : t(shiplySessionState(session));

  return (
    <ShiplyCard
      title={session.device.name}
      subtitle={[shiplyDeviceDetail(session.device, t), elapsed, shiplySessionCost(session, t, format)].join(" · ")}
    >
      <ShiplyNote>{session.reason ? `${state}. ${session.reason}` : state}</ShiplyNote>
      {session.state === "ready" ? (
        <CardPreview serverId={serverId} task={task} lease={lease} name={session.device.name} online={online} />
      ) : session.state === "starting" && online ? (
        <View className="h-12 items-center justify-center">
          <Spinner />
        </View>
      ) : null}
      {error ? <ShiplyNote alert>{error}</ShiplyNote> : null}
      {!over ? (
        <View className="flex-row gap-2">
          {session.state === "ready" && session.control !== "person" ? (
            <Button
              size="sm"
              variant="primary"
              className="min-h-11"
              isDisabled={!online}
              onPress={() => openLive(serverId, ref, true)}
            >
              <Button.Label>{t("mobile.shiply.takeControl")}</Button.Label>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            className="min-h-11"
            isDisabled={!online || stopping || session.state === "stopping"}
            onPress={() => void stop()}
          >
            <Button.Label>{t("mobile.shiply.stop")}</Button.Label>
          </Button>
        </View>
      ) : session.replay.state === "ready" ? (
        <Button
          size="sm"
          variant="secondary"
          className="min-h-11 self-start"
          isDisabled={!online}
          onPress={() => router.push({ pathname: "/device-replay", params: { serverId, task, lease } })}
        >
          <Button.Label>{t("mobile.shiply.replay")}</Button.Label>
        </Button>
      ) : session.replay.state === "saving" ? (
        <ShiplyNote>{t("mobile.shiply.savingReplay")}</ShiplyNote>
      ) : null}
    </ShiplyCard>
  );
});

/** The live picture in the card. It reads only while the card is in view and the app is in front. */
function CardPreview({
  serverId,
  task,
  lease,
  name,
  online,
}: {
  serverId: string;
  task: string;
  lease: string;
  name: string;
  online: boolean;
}) {
  const { t } = useText();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const { height } = useWindowDimensions();
  const box = useRef<ViewInstance>(null);
  const visible = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        if (!box.current) resolve(false);
        else box.current.measureInWindow((_x, y, _width, size) => resolve(size > 0 && y < height && y + size > 0));
      }),
    [height],
  );
  const { uri } = useShiplyFrame(serverId, { task, lease }, online && focused && foreground, CARD_FRAME_MS, visible);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t("mobile.shiply.screen", { name })}. ${t("mobile.shiply.fullScreen")}`}
      onPress={() => openLive(serverId, { task, lease }, false)}
    >
      <View ref={box} collapsable={false} className="h-52 items-center justify-center overflow-hidden rounded-xl">
        {uri ? (
          <Image source={{ uri }} contentFit="contain" transition={0} style={{ width: "100%", height: "100%" }} />
        ) : (
          <ShiplyNote>{t("mobile.shiply.waiting")}</ShiplyNote>
        )}
      </View>
    </Pressable>
  );
}
