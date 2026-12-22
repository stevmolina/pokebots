import { useQueryClient } from "@tanstack/react-query";
import { requireOptionalNativeModule } from "expo";
import * as Crypto from "expo-crypto";
import { File, FileMode, Paths } from "expo-file-system";
import { useLocalSearchParams } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { Button, Typography } from "heroui-native";
import { lazy, Suspense, useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { base64Bytes } from "@/features/chat/model/base64-bytes";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useText } from "@/shared/lib/text";
import { isShiplyNotFound } from "../model/shiply-text";
import { useShiplyServer, useShiplySession } from "../model/use-shiply";

/** Null in an older development build with no video module. */
const hasVideoPlayer = Boolean(requireOptionalNativeModule("ExpoVideo"));
const ReplayPlayer = lazy(() =>
  import("../components/replay-player").then((module) => ({ default: module.ReplayPlayer })),
);

/** iOS plays MP4 and QuickTime. Android also plays the WebM of a browser recording. */
function playable(mime: string): boolean {
  if (!hasVideoPlayer) return false;
  return Platform.OS === "ios" ? /mp4|quicktime/u.test(mime) : mime.startsWith("video/");
}

type Replay =
  | { state: "loading"; share: number }
  | { state: "ready"; uri: string }
  | { state: "unsupported" }
  | { state: "failed"; missing: boolean };

/**
 * The private replay of one session. The video comes over the Team connection into a temporary
 * file, which is deleted when the screen closes.
 */
function useReplayFile(serverId: string, task: string, lease: string, allowed: boolean): Replay {
  const { api, enabled } = useShiplyServer(serverId);
  const [replay, setReplay] = useState<Replay>({ state: "loading", share: 0 });
  useEffect(() => {
    if (!enabled || !allowed) return;
    let cancelled = false;
    let file: File | null = null;
    const remove = () => {
      try {
        if (file?.exists) file.delete();
      } catch {
        // The system clears the cache folder when it needs the space.
      }
    };
    const load = async () => {
      setReplay({ state: "loading", share: 0 });
      let offset = 0;
      for (;;) {
        const chunk = await api.replay({ task, lease, offset }, serverId);
        if (cancelled) return;
        if (!file) {
          if (!playable(chunk.mime)) return setReplay({ state: "unsupported" });
          const extension = chunk.mime.includes("webm") ? "webm" : chunk.mime.includes("quicktime") ? "mov" : "mp4";
          file = new File(Paths.cache, `shiply-replay-${Crypto.randomUUID()}.${extension}`);
          file.create();
        }
        const bytes = base64Bytes(chunk.data);
        // Closed after each chunk, so leaving the screen never deletes an open file.
        const handle = file.open(FileMode.ReadWrite);
        try {
          handle.offset = offset;
          await handle.writeBytes(bytes);
        } finally {
          handle.close();
        }
        offset += bytes.length;
        if (chunk.done) return setReplay({ state: "ready", uri: file.uri });
        if (bytes.length === 0) throw new Error("The replay stopped early.");
        setReplay({ state: "loading", share: chunk.size > 0 ? offset / chunk.size : 0 });
      }
    };
    const loading = load().catch((error: unknown) => {
      remove();
      if (!cancelled) setReplay({ state: "failed", missing: isShiplyNotFound(error) });
    });
    return () => {
      cancelled = true;
      void loading.then(remove);
    };
  }, [allowed, api, enabled, lease, serverId, task]);
  return replay;
}

export function DeviceReplayScreen() {
  // Retry mounts the view again, so it reads the video from the start.
  const [attempt, setAttempt] = useState(0);
  return <ReplayView key={attempt} onRetry={() => setAttempt((value) => value + 1)} />;
}

function ReplayView({ onRetry }: { onRetry: () => void }) {
  const { t, format } = useText();
  const { serverId, task, lease } = useLocalSearchParams<{ serverId: string; task: string; lease: string }>();
  const query = useShiplySession(serverId, { task, lease });
  const privateSession = isShiplyNotFound(query.error);
  const replay = useReplayFile(serverId, task, lease, !privateSession);
  const session = privateSession ? undefined : query.data;
  const { scope, online } = useShiplyServer(serverId);
  const queryClient = useQueryClient();

  if (!privateSession && replay.state === "ready" && hasVideoPlayer)
    return (
      <View className="flex-1 bg-black">
        <Suspense fallback={null}>
          <ReplayPlayer uri={replay.uri} />
        </Suspense>
      </View>
    );

  const viewer = session?.viewerUrl;
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background px-8">
      <Typography.Paragraph align="center" accessibilityRole="alert">
        {privateSession
          ? t("mobile.shiply.private")
          : !online
            ? t("mobile.shiply.serverOffline")
            : replay.state === "loading"
              ? `${t("mobile.shiply.replayLoading")} ${format.percent(replay.share, { maximumFractionDigits: 0 })}`
              : replay.state === "unsupported"
                ? t("mobile.shiply.replayUnsupported")
                : replay.state === "failed" && replay.missing
                  ? t("mobile.shiply.private")
                  : t("mobile.shiply.replayFailed")}
      </Typography.Paragraph>
      {replay.state === "failed" && !replay.missing ? (
        <Button
          variant="secondary"
          onPress={() => {
            void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId) });
            onRetry();
          }}
        >
          <Button.Label>{t("common.retry")}</Button.Label>
        </Button>
      ) : null}
      {replay.state === "unsupported" && viewer ? (
        <Button variant="primary" onPress={() => void openBrowserAsync(viewer)}>
          <Button.Label>{t("mobile.shiply.openInShiply")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
