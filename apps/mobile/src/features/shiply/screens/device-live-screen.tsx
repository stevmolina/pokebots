import { Image } from "expo-image";
import { Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { Button, Input, Spinner, Typography } from "heroui-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  clamp,
  clampFraction,
  fittedRect,
  type Point,
  type Size,
  toFraction,
} from "@/features/browser/model/live-view-geometry";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { useShiplyStop } from "../components/device-session-card";
import { ShiplyNote } from "../components/shiply-card";
import { isShiplyNotFound, isShiplySessionOver, SHIPLY_CONTROL_TEXT, shiplySessionState } from "../model/shiply-text";
import { useShiplyControl, useShiplyFrame, useShiplyServer, useShiplySession } from "../model/use-shiply";

/** Full screen reads faster than a card. */
const LIVE_FRAME_MS = 350;
const KEYS = [
  ["backspace", "mobile.shiply.key.delete"],
  ["enter", "mobile.shiply.key.return"],
  ["tab", "mobile.shiply.key.tab"],
] as const;

export function DeviceLiveScreen() {
  const { t, errorMessage } = useText();
  const params = useLocalSearchParams<{ serverId: string; task: string; lease: string; control?: string }>();
  const { serverId, task, lease } = params;
  const ref = { task, lease };
  const insets = useSafeAreaInsets();
  const { online, reconnecting } = useShiplyServer(serverId);
  const query = useShiplySession(serverId, ref);
  const session = isShiplyNotFound(query.error) ? undefined : query.data;
  const ready = session?.state === "ready";
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const visible = focused && foreground && online && ready;
  const { uri, refresh } = useShiplyFrame(serverId, ref, visible, LIVE_FRAME_MS);
  const control = useShiplyControl(serverId, ref, visible);
  const { stop, stopping, error: stopError } = useShiplyStop(serverId, ref);
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const [frame, setFrame] = useState<Size>({ width: 0, height: 0 });
  const [text, setText] = useState("");

  // "Take control" on a card opens this screen and takes it once.
  const wanted = useRef(params.control === "1");
  const { take, send, holding } = control;
  useEffect(() => {
    if (!wanted.current || !visible) return;
    wanted.current = false;
    void take();
  }, [take, visible]);

  const act = (action: Parameters<typeof send>[0]) => void send(action).then(refresh);
  const actRef = useRef(act);
  actRef.current = act;
  const view = useRef({ stage, frame });
  view.current = { stage, frame };

  // A point of the stage as a fraction of the device screen. Outside 0..1 on the bars around it.
  const gesture = useMemo(() => {
    const at = (point: Point) => {
      const rect = fittedRect(view.current.stage, view.current.frame);
      if (rect.width <= 0) return null;
      const fraction = toFraction(point, rect);
      return {
        fraction: clampFraction(fraction),
        inside: fraction.x >= 0 && fraction.x <= 1 && fraction.y >= 0 && fraction.y <= 1,
      };
    };
    let down: Point = { x: 0, y: 0 };
    let downAt = 0;
    const tap = Gesture.Tap()
      .enabled(holding)
      .runOnJS(true)
      .onEnd((event, success) => {
        const point = at(event);
        if (!success || !point?.inside) return;
        void haptics.selection();
        actRef.current({ type: "tap", ...point.fraction });
      });
    const drag = Gesture.Pan()
      .enabled(holding)
      .maxPointers(1)
      .runOnJS(true)
      .onBegin((event) => {
        down = { x: event.x, y: event.y };
        downAt = Date.now();
      })
      .onEnd((event, success) => {
        const start = at(down);
        const end = at(event);
        if (!success || !start?.inside || !end) return;
        actRef.current({
          type: "drag",
          ...start.fraction,
          endX: end.fraction.x,
          endY: end.fraction.y,
          duration: Math.round(clamp(Date.now() - downAt, 50, 2_000)),
        });
      });
    const scroll = Gesture.Pan()
      .enabled(holding)
      .minPointers(2)
      .runOnJS(true)
      .onEnd((event, success) => {
        const point = at(event);
        const rect = fittedRect(view.current.stage, view.current.frame);
        if (!success || !point) return;
        const vertical = Math.abs(event.translationY) >= Math.abs(event.translationX);
        const distance = vertical ? event.translationY : event.translationX;
        // The page follows the fingers, as a scroll view does: fingers up scroll down.
        const direction = vertical ? (distance < 0 ? "down" : "up") : distance < 0 ? "right" : "left";
        const amount = Math.round(clamp((Math.abs(distance) * view.current.frame.width) / rect.width, 1, 5_000));
        actRef.current({ type: "scroll", direction, amount, ...point.fraction });
      });
    return Gesture.Race(scroll, drag, tap);
  }, [holding]);

  const scrollBy = (direction: "up" | "down") =>
    act({
      type: "scroll",
      direction,
      amount: Math.round(clamp(frame.height / 2, 1, 5_000)),
      x: 0.5,
      y: 0.5,
    });
  const sendText = () => {
    if (!text) return;
    act({ type: "type", text });
    setText("");
  };

  const over = isShiplySessionOver(session);
  const status = !online
    ? t(reconnecting ? "mobile.shiply.reconnecting" : "mobile.shiply.serverOffline")
    : !session
      ? t(
          isShiplyNotFound(query.error)
            ? "mobile.shiply.private"
            : query.error
              ? "mobile.shiply.failed"
              : "mobile.shiply.starting",
        )
      : stopping
        ? t("mobile.shiply.state.stopping")
        : session.state === "ready"
          ? t(SHIPLY_CONTROL_TEXT[holding ? "you" : session.control])
          : t(shiplySessionState(session));
  const failure = control.error ?? stopError;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Stack.Screen options={{ title: session?.device.name ?? t("mobile.shiply.title") }} />
      <View className="flex-1 bg-background">
        <Typography.Paragraph type="body-xs" align="center" className="px-4 py-2 text-text-secondary">
          {status}
        </Typography.Paragraph>
        <GestureDetector gesture={gesture}>
          <View
            className="flex-1 items-center justify-center"
            collapsable={false}
            accessible
            accessibilityRole="image"
            accessibilityLabel={t("mobile.shiply.screen", { name: session?.device.name ?? "" })}
            onLayout={(event: LayoutChangeEvent) => {
              const { width, height } = event.nativeEvent.layout;
              setStage({ width, height });
            }}
          >
            {uri && !over ? (
              <Image
                source={{ uri }}
                contentFit="contain"
                transition={0}
                style={{ width: "100%", height: "100%" }}
                onLoad={({ source }) =>
                  setFrame((current) =>
                    current.width === source.width && current.height === source.height
                      ? current
                      : { width: source.width, height: source.height },
                  )
                }
              />
            ) : ready || session?.state === "starting" ? (
              <Spinner />
            ) : null}
          </View>
        </GestureDetector>
        <View className="gap-2 px-4 pt-2" style={{ paddingBottom: insets.bottom + 8 }}>
          {failure ? <ShiplyNote alert>{errorMessage(failure, t("mobile.shiply.failed"))}</ShiplyNote> : null}
          {holding ? (
            <>
              <View className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <Input
                    accessibilityLabel={t("mobile.shiply.typeHint")}
                    placeholder={t("mobile.shiply.typeHint")}
                    className="min-h-11"
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={2_000}
                    returnKeyType="send"
                    submitBehavior="submit"
                    value={text}
                    onChangeText={setText}
                    onSubmitEditing={sendText}
                  />
                </View>
                <Button size="sm" variant="secondary" className="min-h-11" isDisabled={!text} onPress={sendText}>
                  <Button.Label>{t("mobile.shiply.send")}</Button.Label>
                </Button>
              </View>
              <View className="flex-row flex-wrap gap-2">
                {KEYS.map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant="tertiary"
                    className="min-h-11"
                    onPress={() => act({ type: "press-key", key })}
                  >
                    <Button.Label>{t(label)}</Button.Label>
                  </Button>
                ))}
                <Button size="sm" variant="tertiary" className="min-h-11" onPress={() => scrollBy("up")}>
                  <Button.Label>{t("mobile.shiply.scrollUp")}</Button.Label>
                </Button>
                <Button size="sm" variant="tertiary" className="min-h-11" onPress={() => scrollBy("down")}>
                  <Button.Label>{t("mobile.shiply.scrollDown")}</Button.Label>
                </Button>
              </View>
            </>
          ) : null}
          {session && !over ? (
            <View className="flex-row gap-2">
              <Button
                variant={holding ? "secondary" : "primary"}
                className="min-h-11 flex-1"
                isDisabled={!visible || (!holding && session.control === "person")}
                onPress={() => {
                  void haptics.impact("soft");
                  void (holding ? control.release() : take());
                }}
              >
                <Button.Label>{t(holding ? "mobile.shiply.giveBack" : "mobile.shiply.takeControl")}</Button.Label>
              </Button>
              <Button
                variant="secondary"
                className="min-h-11"
                isDisabled={!online || stopping || session.state === "stopping"}
                onPress={() => void stop()}
              >
                <Button.Label>{t("mobile.shiply.stop")}</Button.Label>
              </Button>
            </View>
          ) : null}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
