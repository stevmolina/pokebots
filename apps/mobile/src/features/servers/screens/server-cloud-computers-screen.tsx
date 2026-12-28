import type {
  AgentComputerAccountAllowance,
  AgentComputerMachine,
  AgentComputerStatus,
  ComputerManagementInput,
} from "@pokebots/contracts/ipc";
import { router, useLocalSearchParams } from "expo-router";
import { Button, ListGroup, Typography } from "heroui-native";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronUp from "lucide-react-native/icons/chevron-up";
import Cloud from "lucide-react-native/icons/cloud";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import KeyRound from "lucide-react-native/icons/key-round";
import Monitor from "lucide-react-native/icons/monitor";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Image, Linking, View } from "react-native";
import { useCSSVariable } from "uniwind";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { useMobileWorkspace, useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";

type ListedComputer = AgentComputerMachine & { size: string | null };

export function CloudComputersSection({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { canManageAgentComputer, canUsePokebotsIntegrations } = useMobileWorkspace();
  if (!canManageAgentComputer(serverId) && !canUsePokebotsIntegrations(serverId)) return null;
  return (
    <SettingsSection>
      <SettingsRow onPress={() => router.push({ pathname: "/server-settings/cloud-computers", params: { serverId } })}>
        <Typography.Paragraph>{t("mobile.server.cloudComputers.title")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

/** Human bearer links stay in mounted screen state. Offline or role loss unmounts the account. */
export function ServerCloudComputersScreen() {
  const { t } = useText();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { canManageAgentComputer, canUsePokebotsIntegrations } = useMobileWorkspace();
  if (!canManageAgentComputer(serverId) && canUsePokebotsIntegrations(serverId))
    return (
      <SettingsContent>
        <View className="w-full max-w-xl gap-7 self-center">
          <View className="gap-2">
            <Typography type="h4" accessibilityRole="header">
              {t("mobile.server.cloudComputers.inventory")}
            </Typography>
            <Typography.Paragraph type="body-sm" className="text-text-secondary">
              {t("mobile.server.cloudComputers.listUnavailable")}
            </Typography.Paragraph>
          </View>
          <MemberComputerAllowanceNote serverId={serverId} />
        </View>
      </SettingsContent>
    );
  if (!canManageAgentComputer(serverId))
    return (
      <SettingsContent>
        <SettingsNote>{t("mobile.server.cloudComputers.unavailable")}</SettingsNote>
      </SettingsContent>
    );
  return <CloudComputerAccount key={serverId} serverId={serverId} />;
}

function MemberComputerAllowanceNote({ serverId }: { serverId: string }) {
  const { agentComputer: api } = useMobileWorkspaceActions();
  const [allowance, setAllowance] = useState<AgentComputerAccountAllowance | null>(null);
  useEffect(() => {
    let active = true;
    setAllowance(null);
    void api.allowance?.(serverId).then(
      (value) => {
        if (active) setAllowance(value);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [api, serverId]);
  const { t } = useText();
  return allowance ? (
    <View className="gap-3">
      <Typography type="h4" accessibilityRole="header">
        {t("mobile.server.cloudComputers.options")}
      </Typography>
      <ComputerAllowanceNote allowance={allowance} />
    </View>
  ) : null;
}

function ComputerAllowanceNote({ allowance }: { allowance: AgentComputerAccountAllowance }) {
  const { t, format } = useText();
  return (
    <View className="gap-0.5 border-grouped-border border-t py-3">
      <Typography className="font-medium">{t("mobile.server.cloudComputers.pokebotsAccount")}</Typography>
      <Typography.Paragraph type="body-sm" className="text-text-secondary">
        {t("mobile.server.cloudComputers.allowance", {
          count: allowance.minutes_remaining,
          time: format.date(new Date(allowance.resets_at), { timeStyle: "short" }),
        })}
      </Typography.Paragraph>
      <Typography.Paragraph type="body-sm" className="text-text-secondary">
        {t("mobile.server.cloudComputers.accountMinutes")}
      </Typography.Paragraph>
    </View>
  );
}

function CloudComputerAccount({ serverId }: { serverId: string }) {
  const { t, format, errorMessage } = useText();
  const { agentComputer: api } = useMobileWorkspaceActions();
  const { canControlComputers, canListAccountComputers } = useMobileWorkspace();
  const listAccountComputers = canListAccountComputers(serverId);
  const controlComputers = canControlComputers(serverId);
  const iconColor = String(useCSSVariable("--pokebots-text-secondary"));
  const [context, setContext] = useState("");
  const [size, setSize] = useState<"standard" | "large">("standard");
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [showNew, setShowNew] = useState(false);
  const [showConnection, setShowConnection] = useState(false);
  const [state, setState] = useState<{
    status: AgentComputerStatus | null;
    allowance: AgentComputerAccountAllowance | null;
    machines: ListedComputer[] | null;
    error: string | null;
    busy: boolean;
  }>({ status: null, allowance: null, machines: null, error: null, busy: false });
  const [key, setKey] = useState("");
  const generation = useRef(0);
  const locked = useRef(false);
  const readStatus = useCallback(
    async (status: AgentComputerStatus, current: number) => {
      if (current !== generation.current) return;
      setState((value) => ({
        ...value,
        status,
        allowance: null,
        machines: null,
        error: status.error,
      }));
      if (!status.connected) setScreenshots({});
      const allowance = status.connected ? null : ((await api.allowance?.(serverId).catch(() => null)) ?? null);
      if (current !== generation.current) return;
      setState((value) => ({ ...value, allowance }));
      const machines =
        status.connected || (allowance && listAccountComputers) ? (await api.machines(serverId)).machines : null;
      if (current !== generation.current) return;
      const metadata =
        status.connected && controlComputers && machines?.length
          ? await api
              .manage({ operation: "list", target: "registry", size: "standard", confirm: "no" }, serverId)
              .catch(() => null)
          : null;
      if (current !== generation.current) return;
      setState({
        status,
        allowance,
        machines:
          machines?.map((machine) => ({
            ...machine,
            size: metadata?.sizes.find((row) => row.id === machine.id)?.size ?? null,
          })) ?? null,
        error: status.error,
        busy: false,
      });
    },
    [api, serverId, listAccountComputers, controlComputers],
  );

  useEffect(() => {
    const current = ++generation.current;
    void api
      .status(serverId)
      .then((status) => readStatus(status, current))
      .catch((error: unknown) => {
        if (current === generation.current)
          setState((value) => ({ ...value, error: errorMessage(error, t("mobile.server.cloudComputers.failed")) }));
      });
    return () => {
      generation.current++;
    };
  }, [api, serverId, errorMessage, t, readStatus]);

  async function act(operation: () => Promise<AgentComputerStatus>) {
    if (locked.current) return;
    locked.current = true;
    const current = ++generation.current;
    setState((value) => ({ ...value, busy: true, error: null }));
    try {
      await readStatus(await operation(), current);
    } catch (error) {
      if (current === generation.current)
        setState((value) => ({
          ...value,
          busy: false,
          error: errorMessage(error, t("mobile.server.cloudComputers.failed")),
        }));
    } finally {
      locked.current = false;
    }
  }
  async function manage(input: ComputerManagementInput, creating = false) {
    await act(async () => {
      const result = await api.manage(input, serverId);
      if (input.operation === "screenshot" && result.screenshot) {
        const image = result.screenshot;
        setScreenshots((previous) => ({ ...previous, [input.target]: image }));
      }
      if (creating) setShowNew(false);
      return api.status(serverId);
    });
  }
  function open(url: string) {
    if (!/^https?:\/\//u.test(url)) return;
    void Linking.openURL(url).catch(() =>
      setState((value) => ({ ...value, error: t("mobile.server.cloudComputers.failed") })),
    );
  }
  const canManage = state.status?.connected === true && controlComputers;
  const canList = state.status?.connected || Boolean(state.allowance && listAccountComputers);
  const canToggleConnection = Boolean(state.status?.connected || state.allowance);
  const connectionOpen = showConnection || !canToggleConnection;
  const ConnectionChevron = connectionOpen ? ChevronUp : ChevronDown;
  return (
    <SettingsContent>
      <View className="w-full max-w-xl gap-7 self-center">
        <View className="gap-2">
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Typography type="h4" accessibilityRole="header">
              {t("mobile.server.cloudComputers.inventory")}
            </Typography>
            {canList || state.error ? (
              <Button
                size="sm"
                variant="ghost"
                isDisabled={state.busy}
                onPress={() => void act(() => api.status(serverId))}
              >
                {t("mobile.server.cloudComputers.refresh")}
              </Button>
            ) : null}
          </View>
          {state.error ? (
            <Typography.Paragraph type="body-sm" accessibilityRole="alert" className="text-danger-text">
              {state.error}
            </Typography.Paragraph>
          ) : null}
          {state.machines?.length ? (
            <View className="border-grouped-border border-b">
              {state.machines.map((machine) => (
                <ComputerRow
                  key={machine.id}
                  machine={machine}
                  screenshot={screenshots[machine.id]}
                  busy={state.busy}
                  canManage={canManage}
                  onManage={manage}
                  onOpen={open}
                />
              ))}
            </View>
          ) : !state.error ? (
            <Typography.Paragraph type="body-sm" className="text-text-secondary" accessibilityLiveRegion="polite">
              {state.machines
                ? t("mobile.server.cloudComputers.empty")
                : !state.status || canList
                  ? t("common.loading")
                  : t(
                      state.allowance
                        ? "mobile.server.cloudComputers.listUnavailable"
                        : "mobile.server.cloudComputers.noConnection",
                    )}
            </Typography.Paragraph>
          ) : null}
        </View>

        <View className="gap-3">
          <Typography type="h4" accessibilityRole="header">
            {t("mobile.server.cloudComputers.options")}
          </Typography>
          <View className="border-grouped-border border-b">
            {canManage ? (
              <View className="gap-3 border-grouped-border border-t py-3">
                <View className="flex-row flex-wrap items-center gap-3">
                  <Cloud size={20} color={iconColor} />
                  <View className="min-w-28 flex-1 gap-0.5">
                    <Typography className="font-medium">{t("mobile.server.computers.new")}</Typography>
                    <Typography.Paragraph type="body-sm" className="text-text-secondary">
                      {format.list([t("mobile.server.computers.standard"), t("mobile.server.computers.large")])}
                    </Typography.Paragraph>
                  </View>
                  <Button
                    size="sm"
                    variant={showNew ? "ghost" : "primary"}
                    accessibilityState={{ expanded: showNew }}
                    onPress={() => setShowNew(!showNew)}
                  >
                    {t(showNew ? "common.cancel" : "mobile.server.cloudComputers.create")}
                  </Button>
                </View>
                {showNew ? (
                  <View className="gap-3">
                    <SheetFormField
                      label={t("mobile.server.computers.context")}
                      value={context}
                      onChangeText={setContext}
                      autoCapitalize="none"
                      autoCorrect={false}
                      maxLength={32}
                      editable={!state.busy}
                    />
                    <View className="flex-row flex-wrap items-center gap-2">
                      {(["standard", "large"] as const).map((option) => (
                        <Button
                          key={option}
                          size="sm"
                          variant={size === option ? "secondary" : "ghost"}
                          accessibilityState={{ selected: size === option }}
                          isDisabled={state.busy}
                          onPress={() => setSize(option)}
                        >
                          {t(
                            option === "standard"
                              ? "mobile.server.computers.standard"
                              : "mobile.server.computers.large",
                          )}
                        </Button>
                      ))}
                      <Button
                        size="sm"
                        isDisabled={state.busy || !/^[a-z0-9-]{1,32}$/u.test(context)}
                        onPress={() => void manage({ operation: "start", target: context, size, confirm: "no" }, true)}
                      >
                        {t("mobile.server.computers.start")}
                      </Button>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
            {state.allowance ? <ComputerAllowanceNote allowance={state.allowance} /> : null}
            {state.status ? (
              <View className="border-grouped-border border-t">
                <ListGroup.Item
                  accessibilityRole={canToggleConnection ? "button" : undefined}
                  accessibilityState={canToggleConnection ? { expanded: connectionOpen } : undefined}
                  className="min-h-14 flex-row items-center gap-3 px-0 py-2"
                  onPress={canToggleConnection ? () => setShowConnection(!showConnection) : undefined}
                >
                  <KeyRound size={20} color={iconColor} />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Typography className="font-medium">{t("mobile.server.cloudComputers.keyConnection")}</Typography>
                    <Typography.Paragraph type="body-sm" className="text-text-secondary">
                      {t(
                        state.status.connected
                          ? "mobile.server.cloudComputers.connected"
                          : "mobile.server.cloudComputers.connect",
                      )}
                    </Typography.Paragraph>
                  </View>
                  {canToggleConnection ? <ConnectionChevron size={18} color={iconColor} /> : null}
                </ListGroup.Item>
                {connectionOpen ? (
                  <View className="gap-3 pb-3">
                    <Typography.Paragraph type="body-sm" className="text-text-secondary">
                      {t("mobile.server.cloudComputers.description")}
                    </Typography.Paragraph>
                    {state.status.connected ? (
                      <View className="flex-row flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={state.busy}
                          onPress={() => void act(() => api.test(serverId))}
                        >
                          {t("mobile.server.cloudComputers.test")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          isDisabled={state.busy}
                          onPress={() => void act(() => api.disconnect(serverId))}
                        >
                          {t("mobile.server.cloudComputers.disconnect")}
                        </Button>
                      </View>
                    ) : (
                      <>
                        <SheetFormField
                          label={t("mobile.server.cloudComputers.apiKey")}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          maxLength={4096}
                          value={key}
                          editable={!state.busy}
                          onChangeText={setKey}
                        />
                        <View className="flex-row flex-wrap gap-2">
                          <Button
                            size="sm"
                            isDisabled={state.busy || !key.trim()}
                            onPress={() => {
                              const input = key.trim();
                              setKey("");
                              void act(() => api.connect(input, serverId));
                            }}
                          >
                            {t("mobile.server.cloudComputers.connect")}
                          </Button>
                          <Button size="sm" variant="ghost" onPress={() => open("https://computer.mcpbox.dev/keys")}>
                            {t("mobile.server.cloudComputers.getKey")}
                          </Button>
                        </View>
                      </>
                    )}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </SettingsContent>
  );
}

function ComputerRow({
  machine,
  screenshot,
  busy,
  canManage,
  onManage,
  onOpen,
}: {
  machine: ListedComputer;
  screenshot: string | undefined;
  busy: boolean;
  canManage: boolean;
  onManage: (input: ComputerManagementInput) => Promise<void>;
  onOpen: (url: string) => void;
}) {
  const { t, format } = useText();
  const iconColor = String(useCSSVariable("--pokebots-text-secondary"));
  const running = machine.status === "running";
  const status = running
    ? t("mobile.server.computers.running")
    : machine.status === "paused"
      ? t("mobile.server.computers.paused")
      : machine.status;
  const size =
    machine.size === "standard"
      ? t("mobile.server.computers.standard")
      : machine.size === "large"
        ? t("mobile.server.computers.large")
        : machine.size;
  const deadline = running && machine.deadlineAt ? Date.parse(machine.deadlineAt) : NaN;
  const until = Number.isFinite(deadline)
    ? t("mobile.server.cloudComputers.until", { time: format.date(deadline, { timeStyle: "short" }) })
    : null;
  const startLabel = t(
    machine.status === "paused" ? "mobile.server.computers.resume" : "mobile.server.computers.start",
  );
  const actions: MenuAction[] = [];
  if (running) {
    actions.push(
      { id: "stop", title: t("mobile.server.computers.stop"), attributes: { disabled: busy } },
      { id: "screenshot", title: t("mobile.server.computers.screenshot"), attributes: { disabled: busy } },
    );
  } else if (machine.liveViewUrl) {
    actions.push({ id: "start", title: startLabel, attributes: { disabled: busy } });
  }
  actions.push({
    id: "destroy",
    title: t("mobile.server.computers.destroy"),
    attributes: { destructive: true, disabled: busy },
  });

  function perform(operation: ComputerManagementInput["operation"]) {
    if (busy || !canManage) return;
    void onManage({
      operation,
      target: operation === "start" ? machine.context : machine.id,
      size: machine.size === "large" ? "large" : "standard",
      confirm: operation === "destroy" ? "yes" : "no",
    });
  }

  return (
    <View className="border-grouped-border border-t">
      <View className="min-h-14 flex-row flex-wrap items-center gap-3 py-2">
        <Monitor size={20} color={iconColor} />
        <View className="min-w-20 flex-1 gap-0.5">
          <Typography weight="medium">{machine.context}</Typography>
          <View className="flex-row items-center gap-1.5">
            <View className={running ? "size-1.5 rounded-full bg-success" : "size-1.5 rounded-full bg-muted"} />
            <Typography.Paragraph type="body-sm" className="min-w-0 shrink text-text-secondary">
              {[status, until].filter(Boolean).join(" ")}
            </Typography.Paragraph>
          </View>
          {size ? (
            <Typography.Paragraph type="body-sm" className="text-text-secondary">
              {size}
            </Typography.Paragraph>
          ) : null}
        </View>
        <View className="ms-auto flex-row flex-wrap items-center gap-1">
          {machine.liveViewUrl ? (
            <Button size="sm" variant="secondary" onPress={() => onOpen(machine.liveViewUrl ?? "")}>
              {t("mobile.server.computers.liveView")}
            </Button>
          ) : !running && canManage ? (
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => perform("start")}>
              {startLabel}
            </Button>
          ) : null}
          {canManage ? (
            <MenuView
              actions={actions}
              onPressAction={({ nativeEvent }) => {
                switch (nativeEvent.event) {
                  case "start":
                    perform("start");
                    break;
                  case "stop":
                    perform("stop");
                    break;
                  case "screenshot":
                    perform("screenshot");
                    break;
                  case "destroy":
                    Alert.alert(t("mobile.server.computers.destroy"), t("mobile.server.computers.destroyDescription"), [
                      { text: t("common.cancel"), style: "cancel" },
                      {
                        text: t("mobile.server.computers.destroy"),
                        style: "destructive",
                        onPress: () => perform("destroy"),
                      },
                    ]);
                    break;
                }
              }}
            >
              <View
                accessible
                accessibilityRole="button"
                accessibilityLabel={t("mobile.server.computers.actions")}
                className="size-11 items-center justify-center"
              >
                <Ellipsis size={20} color={iconColor} />
              </View>
            </MenuView>
          ) : null}
        </View>
      </View>
      {screenshot ? (
        <Image
          source={{ uri: screenshot }}
          className="mb-3 aspect-video w-full rounded-xl"
          resizeMode="contain"
          accessibilityLabel={t("mobile.server.computers.screenshot")}
        />
      ) : null}
    </View>
  );
}
