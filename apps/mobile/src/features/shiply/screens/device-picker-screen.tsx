import type { ShiplyDevice } from "@pokebots/contracts/team-protocol/shiply-v1";
import { SHIPLY_MAX_GOAL } from "@pokebots/contracts/team-protocol/shiply-v1";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { Button, Spinner, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Check from "lucide-react-native/icons/check";
import { useEffect, useRef, useState } from "react";
import { Alert, View } from "react-native";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { DeviceApprovalCard } from "../components/device-approval-card";
import { isShiplySessionOver, SHIPLY_AVAILABILITY_TEXT, shiplyDeviceDetail, shiplyMoney } from "../model/shiply-text";
import { useShiplyServer } from "../model/use-shiply";

/** The code is checked this often while the person approves the link. */
const LINKING_REFRESH_MS = 3_000;
/** The preview of the Auto choice waits for the person to stop typing. */
const ROUTE_DEBOUNCE_MS = 600;

/** The devices of the person who asks: connect Shiply, see what runs, and start one. */
export function DevicePickerScreen() {
  const { t, format, errorMessage, sourceText } = useText();
  const { serverId, threadId } = useLocalSearchParams<{ serverId: string; threadId?: string }>();
  const { api, scope, enabled, online, reconnecting, supported } = useShiplyServer(serverId);
  const queryClient = useQueryClient();
  const foreground = useAppForeground();
  const focused = useIsFocused();
  const live = foreground && focused;
  const [accent] = useThemeColor(["accent"]);
  const [goal, setGoal] = useState("");
  const [asked, setAsked] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const locked = useRef(false);
  const attempt = useRef<{ goal: string; device: string | null; key: string } | null>(null);
  const key = (part: string, ...more: string[]) => queryKeys.shiply(scope, serverId, part, ...more);

  useEffect(() => {
    const timer = setTimeout(() => setAsked(goal.trim()), ROUTE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [goal]);

  const status = useQuery({
    queryKey: key("status"),
    queryFn: () => api.status(serverId),
    enabled,
    refetchInterval: (query) => (live && query.state.data?.state === "linking" ? LINKING_REFRESH_MS : false),
  });
  const included = status.data?.state === "unlinked" && status.data?.included === true;
  const usable = status.data?.state === "linked" || included;
  const devices = useQuery({
    queryKey: key("devices"),
    queryFn: () => api.devices(serverId),
    enabled: enabled && usable,
  });
  const sessions = useQuery({
    queryKey: key("sessions"),
    queryFn: () => api.sessions(serverId),
    enabled: enabled && usable,
  });
  // The host needs a goal. An empty field means a general try of the device.
  const route = useQuery({
    queryKey: key("route", asked),
    queryFn: () => api.route({ goal: asked || t("mobile.shiply.defaultGoal") }, serverId),
    enabled: enabled && usable && selected === null,
  });

  async function act(run: () => Promise<unknown>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setNote(null);
    try {
      await run();
    } catch (cause) {
      setNote(errorMessage(cause, t("mobile.shiply.failed")));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const link = (run: () => ReturnType<typeof api.status>) =>
    void act(async () => {
      queryClient.setQueryData(key("status"), await run());
      void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId) });
    });

  function start() {
    void haptics.impact("medium");
    void act(async () => {
      const text = goal.trim() || t("mobile.shiply.defaultGoal");
      if (!attempt.current || attempt.current.goal !== text || attempt.current.device !== selected)
        attempt.current = { goal: text, device: selected, key: Crypto.randomUUID() };
      const result = await api.start(
        {
          goal: text,
          key: attempt.current.key,
          ...(selected ? { device: selected } : {}),
          ...(threadId ? { threadId } : {}),
        },
        serverId,
      );
      attempt.current = null;
      if (result.state === "approval_required") {
        queryClient.setQueryData(key("request", result.request.requestId), result.request);
        setRequestId(result.request.requestId);
      } else if (result.state === "unavailable") {
        setNote([sourceText(result.reason), result.action].filter(Boolean).join(" "));
        if (included) void devices.refetch();
      } else {
        const { task, lease } = result.session;
        queryClient.setQueryData(key("session", task, lease), result.session);
        void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId) });
        router.dismiss();
        // A chat with a thread shows the card. Without one, the screen of the device opens.
        if (!threadId) router.push({ pathname: "/device-live", params: { serverId, task, lease } });
      }
    });
  }

  const check = (chosen: boolean) => (chosen ? <Check size={20} color={String(accent)} /> : undefined);
  const price = (device: ShiplyDevice) =>
    device.estimatedCents === device.maxCents
      ? shiplyMoney(device.estimatedCents, t, format)
      : t("mobile.shiply.estimate", {
          cost: shiplyMoney(device.estimatedCents, t, format),
          max: shiplyMoney(device.maxCents, t, format),
        });
  const row = (device: ShiplyDevice) => {
    const usable = device.availability === "available" && device.shiplyId !== null;
    const state = t(SHIPLY_AVAILABILITY_TEXT[device.availability]);
    return (
      <SettingsRow
        key={device.id}
        checked={selected === device.id}
        disabled={!usable}
        disclosure={false}
        onPress={() => setSelected(device.id)}
        supportingText={[
          shiplyDeviceDetail(device, t),
          state,
          device.where === "cloud" ? price(device) : null,
          usable ? null : device.note,
        ]
          .filter(Boolean)
          .join(" · ")}
        trailing={check(selected === device.id)}
      >
        <Typography.Paragraph numberOfLines={1}>{device.name}</Typography.Paragraph>
      </SettingsRow>
    );
  };

  if (!supported || !online)
    return (
      <SettingsContent>
        <SettingsNote>
          {!online
            ? t(reconnecting ? "mobile.shiply.reconnecting" : "mobile.shiply.serverOffline")
            : t("mobile.shiply.notSupported")}
        </SettingsNote>
      </SettingsContent>
    );

  const account = status.data;
  if (!account)
    return (
      <SettingsContent>
        {status.error ? (
          <View className="gap-3">
            <SettingsNote>{errorMessage(status.error, t("mobile.shiply.failed"))}</SettingsNote>
            <Button variant="secondary" onPress={() => void status.refetch()}>
              <Button.Label>{t("common.retry")}</Button.Label>
            </Button>
          </View>
        ) : (
          <Spinner className="self-center" />
        )}
      </SettingsContent>
    );

  if (!usable) {
    const url = account.verificationUrl;
    return (
      <SettingsContent>
        <Typography.Paragraph align="center" className="px-4">
          {account.state === "linking"
            ? t("mobile.shiply.linkCode")
            : account.state === "reconnect"
              ? (account.reason ?? t("mobile.shiply.refused"))
              : account.state === "offline"
                ? (account.reason ?? t("mobile.shiply.offline"))
                : t("mobile.shiply.unlinked")}
        </Typography.Paragraph>
        {account.state === "linking" ? (
          <View className="gap-3">
            <Typography.Heading align="center" selectable>
              {account.userCode}
            </Typography.Heading>
            {account.expiresAt ? (
              <SettingsNote>
                {t("mobile.shiply.expires", {
                  time: format.date(account.expiresAt, { hour: "numeric", minute: "2-digit" }),
                })}
              </SettingsNote>
            ) : null}
            {url ? (
              <Button variant="primary" onPress={() => void openBrowserAsync(url)}>
                <Button.Label>{t("mobile.shiply.open")}</Button.Label>
              </Button>
            ) : null}
            <Button variant="secondary" isDisabled={busy} onPress={() => link(() => api.linkCancel(serverId))}>
              <Button.Label>{t("common.cancel")}</Button.Label>
            </Button>
          </View>
        ) : (
          <Button
            variant="primary"
            isDisabled={busy}
            onPress={() =>
              account.state === "offline"
                ? void devices.refetch().then(() => status.refetch())
                : link(() => api.linkStart(serverId))
            }
          >
            <Button.Label>
              {t(
                account.state === "offline"
                  ? "common.retry"
                  : account.state === "reconnect"
                    ? "mobile.shiply.connectAgain"
                    : "mobile.shiply.connect",
              )}
            </Button.Label>
          </Button>
        )}
        {note ? <SettingsNote>{note}</SettingsNote> : null}
      </SettingsContent>
    );
  }

  const list = devices.data?.devices ?? [];
  const usage = devices.data?.usage;
  const cloud = list.filter((device) => device.where === "cloud");
  const own = list.filter((device) => device.where !== "cloud");
  const cheapest = cloud.length ? Math.min(...cloud.map((device) => device.estimatedCents)) : null;
  const running = (sessions.data?.sessions ?? []).filter((session) => !isShiplySessionOver(session));
  const waiting = (sessions.data?.requests ?? []).filter(
    (request) => request.state === "pending" && request.requestId !== requestId,
  );
  const choice = route.data?.choice;
  const auto = choice
    ? `${route.data?.reason} ${price(choice.device)}`
    : route.data
      ? route.data.reason || t("mobile.shiply.failed")
      : route.error
        ? errorMessage(route.error, t("mobile.shiply.failed"))
        : t("mobile.shiply.autoChecking");

  return (
    <SettingsContent>
      {running.length ? (
        <SettingsSection title={t("mobile.shiply.running")}>
          {running.map((session) => (
            <SettingsRow
              key={`${session.task}.${session.lease}`}
              supportingText={`${shiplyDeviceDetail(session.device, t)} · ${session.goal}`}
              onPress={() => {
                router.dismiss();
                router.push({
                  pathname: "/device-live",
                  params: { serverId, task: session.task, lease: session.lease },
                });
              }}
            >
              <Typography.Paragraph numberOfLines={1}>{session.device.name}</Typography.Paragraph>
            </SettingsRow>
          ))}
        </SettingsSection>
      ) : null}
      {waiting.map((request) => (
        <DeviceApprovalCard key={request.requestId} serverId={serverId} requestId={request.requestId} />
      ))}
      <SheetFormField
        label={t("mobile.shiply.goal")}
        placeholder={t("mobile.shiply.goalHint")}
        maxLength={SHIPLY_MAX_GOAL}
        value={goal}
        onChangeText={setGoal}
      />
      <SettingsSection footer={devices.data?.policy?.stopped ? t("mobile.shiply.stopped") : undefined}>
        <SettingsRow
          checked={selected === null}
          disclosure={false}
          supportingText={auto}
          onPress={() => setSelected(null)}
          trailing={check(selected === null)}
        >
          <Typography.Paragraph>{t("mobile.shiply.auto")}</Typography.Paragraph>
        </SettingsRow>
        {own.map(row)}
        {cloud.length ? (
          <SettingsRow
            expanded={cloudOpen}
            disclosure={false}
            value={t("mobile.shiply.cloudFrom", { cost: shiplyMoney(cheapest ?? 0, t, format) })}
            onPress={() => setCloudOpen((open) => !open)}
          >
            <Typography.Paragraph>{t("mobile.shiply.cloud")}</Typography.Paragraph>
          </SettingsRow>
        ) : null}
        {cloudOpen ? cloud.map(row) : null}
      </SettingsSection>
      {usage ? (
        <SettingsNote>
          {t("mobile.shiply.includedAllowance", { minutes: usage.maxMinutes, starts: usage.remainingStarts })}{" "}
          {t("mobile.shiply.includedBalance", {
            amount: shiplyMoney(usage.remainingCents, t, format),
            date: format.date(usage.resetAt, { month: "short", day: "numeric" }),
          })}
          {usage.remainingStarts === 0
            ? ` ${t("mobile.shiply.includedDailyReset", {
                date: format.date(usage.dailyResetAt, { month: "short", day: "numeric", hour: "numeric" }),
              })}`
            : ""}
        </SettingsNote>
      ) : null}
      {devices.data?.includedIssue ? <SettingsNote>{sourceText(devices.data.includedIssue)}</SettingsNote> : null}
      {devices.isPending ? <Spinner className="self-center" /> : null}
      {devices.error ? <SettingsNote>{errorMessage(devices.error, t("mobile.shiply.failed"))}</SettingsNote> : null}
      {devices.data && list.length === 0 ? <SettingsNote>{t("mobile.shiply.empty")}</SettingsNote> : null}
      {note ? <SettingsNote>{note}</SettingsNote> : null}
      {requestId ? (
        <DeviceApprovalCard serverId={serverId} requestId={requestId} />
      ) : (
        <Button variant="primary" isDisabled={busy} onPress={start}>
          <Button.Label>{t(busy ? "mobile.shiply.starting" : "mobile.shiply.start")}</Button.Label>
        </Button>
      )}
      {included ? (
        <Button variant="ghost" isDisabled={busy} onPress={() => link(() => api.linkStart(serverId))}>
          <Button.Label>{t("mobile.shiply.includedConnect")}</Button.Label>
        </Button>
      ) : (
        <Button
          variant="ghost"
          isDisabled={busy}
          onPress={() =>
            Alert.alert(t("mobile.shiply.disconnect"), account.email ?? undefined, [
              { text: t("common.cancel"), style: "cancel" },
              {
                text: t("mobile.shiply.disconnect"),
                style: "destructive",
                onPress: () => link(() => api.unlink(serverId)),
              },
            ])
          }
        >
          <Button.Label>{t("mobile.shiply.disconnect")}</Button.Label>
        </Button>
      )}
    </SettingsContent>
  );
}
