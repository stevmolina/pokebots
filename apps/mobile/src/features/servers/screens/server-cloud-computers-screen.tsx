import type {
  AgentComputerAccountAllowance,
  AgentComputerMachine,
  AgentComputerStatus,
  ComputerManagementInput,
} from "@pokebots/contracts/ipc";
import { router, useLocalSearchParams } from "expo-router";
import { Button, Typography } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import { Alert, Image, Linking, View } from "react-native";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { useMobileWorkspace, useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";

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
        <ComputerAllowanceNote serverId={serverId} />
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

function ComputerAllowanceNote({ serverId }: { serverId: string }) {
  const { t, format } = useText();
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
  if (!allowance) return null;
  return (
    <SettingsNote>
      {t("mobile.server.cloudComputers.allowance", {
        count: allowance.minutes_remaining,
        time: format.date(new Date(allowance.resets_at), { timeStyle: "short" }),
      })}
    </SettingsNote>
  );
}

function CloudComputerAccount({ serverId }: { serverId: string }) {
  const { t, errorMessage } = useText();
  const { agentComputer: api } = useMobileWorkspaceActions();
  const { canControlComputers, canUsePokebotsIntegrations } = useMobileWorkspace();
  const [context, setContext] = useState("");
  const [size, setSize] = useState<"standard" | "large">("standard");
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [machineDetails, setMachineDetails] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showConnection, setShowConnection] = useState(false);
  const [state, setState] = useState<{
    status: AgentComputerStatus | null;
    machines: AgentComputerMachine[];
    error: string | null;
    busy: boolean;
  }>({ status: null, machines: [], error: null, busy: false });
  const [key, setKey] = useState("");
  const generation = useRef(0);
  const locked = useRef(false);
  useEffect(() => {
    const current = ++generation.current;
    void api
      .status(serverId)
      .then(async (status) => {
        const machines = status.connected ? (await api.machines(serverId)).machines : [];
        if (current === generation.current) setState({ status, machines, error: null, busy: false });
      })
      .catch((error: unknown) => {
        if (current === generation.current)
          setState((value) => ({ ...value, error: errorMessage(error, t("mobile.server.cloudComputers.failed")) }));
      });
    return () => {
      generation.current++;
    };
  }, [api, serverId, errorMessage, t]);

  async function act(operation: () => Promise<AgentComputerStatus>) {
    if (locked.current) return;
    locked.current = true;
    const current = ++generation.current;
    setState((value) => ({ ...value, busy: true, error: null }));
    try {
      const status = await operation();
      if (current !== generation.current) return;
      setState((value) => ({
        ...value,
        status,
        machines: status.connected ? value.machines : [],
        error: status.error,
      }));
      if (!status.connected) setScreenshots({});
      const machines = status.connected ? (await api.machines(serverId)).machines : [];
      if (current === generation.current) setState({ status, machines, error: status.error, busy: false });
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
  return (
    <SettingsContent>
      {state.status?.connected ? (
        <>
          <View className="flex-row flex-wrap gap-2">
            {canControlComputers(serverId) ? (
              <Button variant="secondary" onPress={() => setShowNew(!showNew)}>
                {showNew ? t("common.cancel") : t("mobile.server.computers.new")}
              </Button>
            ) : null}
            <Button variant="ghost" isDisabled={state.busy} onPress={() => void act(() => api.status(serverId))}>
              {t("mobile.server.cloudComputers.refresh")}
            </Button>
          </View>
          {showNew && canControlComputers(serverId) ? (
            <View className="gap-3 rounded-2xl bg-grouped p-3">
              <SheetFormField
                label={t("mobile.server.computers.context")}
                value={context}
                onChangeText={setContext}
                autoCapitalize="none"
                maxLength={32}
                editable={!state.busy}
              />
              <View className="flex-row flex-wrap gap-2">
                {(["standard", "large"] as const).map((option) => (
                  <Button
                    key={option}
                    variant={size === option ? "secondary" : "ghost"}
                    accessibilityState={{ selected: size === option }}
                    isDisabled={state.busy}
                    onPress={() => setSize(option)}
                  >
                    {t(option === "standard" ? "mobile.server.computers.standard" : "mobile.server.computers.large")}
                  </Button>
                ))}
              </View>
              <SettingsRow
                disabled={state.busy || !/^[a-z0-9-]{1,32}$/u.test(context)}
                disclosure={false}
                onPress={() => void manage({ operation: "start", target: context, size, confirm: "no" }, true)}
              >
                <Typography.Paragraph>{t("mobile.server.computers.start")}</Typography.Paragraph>
              </SettingsRow>
            </View>
          ) : null}
          {state.machines.length ? (
            state.machines.map((machine) => (
              <SettingsSection key={machine.id}>
                <View className="gap-1 px-4 pt-3 pb-2">
                  <Typography className="font-semibold">{machine.context}</Typography>
                  <Typography type="body-xs" className="text-grouped-secondary">
                    {machine.status === "running"
                      ? t("mobile.server.computers.running")
                      : machine.status === "paused"
                        ? t("mobile.server.computers.paused")
                        : machine.status}
                  </Typography>
                </View>
                {machine.liveViewUrl ? (
                  <SettingsRow onPress={() => open(machine.liveViewUrl ?? "")}>
                    <Typography>{t("mobile.server.computers.liveView")}</Typography>
                  </SettingsRow>
                ) : null}
                {machine.status !== "running" && canControlComputers(serverId) ? (
                  <SettingsRow
                    disabled={state.busy}
                    disclosure={false}
                    onPress={() =>
                      void manage({ operation: "start", target: machine.context, size: "standard", confirm: "no" })
                    }
                  >
                    <Typography>
                      {t(
                        machine.status === "paused"
                          ? "mobile.server.computers.resume"
                          : "mobile.server.computers.start",
                      )}
                    </Typography>
                  </SettingsRow>
                ) : null}
                {screenshots[machine.id] ? (
                  <Image
                    source={{ uri: screenshots[machine.id] }}
                    style={{ width: "100%", aspectRatio: 16 / 9 }}
                    resizeMode="contain"
                    accessibilityLabel={t("mobile.server.computers.screenshot")}
                  />
                ) : null}
                {canControlComputers(serverId) ? (
                  <SettingsRow
                    expanded={machineDetails === machine.id}
                    onPress={() => setMachineDetails(machineDetails === machine.id ? null : machine.id)}
                  >
                    <Typography>{t("mobile.server.computers.actions")}</Typography>
                  </SettingsRow>
                ) : null}
                {canControlComputers(serverId) && machineDetails === machine.id ? (
                  <>
                    {machine.status === "running" ? (
                      <SettingsRow
                        disabled={state.busy}
                        disclosure={false}
                        onPress={() =>
                          void manage({
                            operation: "stop",
                            target: machine.id,
                            size: "standard",
                            confirm: "no",
                          })
                        }
                      >
                        <Typography.Paragraph>{t("mobile.server.computers.stop")}</Typography.Paragraph>
                      </SettingsRow>
                    ) : null}
                    {machine.status === "running" ? (
                      <SettingsRow
                        disabled={state.busy}
                        disclosure={false}
                        onPress={() =>
                          void manage({ operation: "screenshot", target: machine.id, size: "standard", confirm: "no" })
                        }
                      >
                        <Typography.Paragraph>{t("mobile.server.computers.screenshot")}</Typography.Paragraph>
                      </SettingsRow>
                    ) : null}
                    <SettingsRow
                      disabled={state.busy}
                      disclosure={false}
                      onPress={() =>
                        Alert.alert(
                          t("mobile.server.computers.destroy"),
                          t("mobile.server.computers.destroyDescription"),
                          [
                            { text: t("common.cancel"), style: "cancel" },
                            {
                              text: t("mobile.server.computers.destroy"),
                              style: "destructive",
                              onPress: () =>
                                void manage({
                                  operation: "destroy",
                                  target: machine.id,
                                  size: "standard",
                                  confirm: "yes",
                                }),
                            },
                          ],
                        )
                      }
                    >
                      <Typography.Paragraph>{t("mobile.server.computers.destroy")}</Typography.Paragraph>
                    </SettingsRow>
                  </>
                ) : null}
              </SettingsSection>
            ))
          ) : (
            <SettingsNote>{t("mobile.server.cloudComputers.empty")}</SettingsNote>
          )}
        </>
      ) : null}
      {state.error ? <SettingsNote>{state.error}</SettingsNote> : null}
      {state.status?.connected ? (
        <SettingsRow expanded={showConnection} onPress={() => setShowConnection(!showConnection)}>
          <Typography>{t("mobile.server.computers.connection")}</Typography>
        </SettingsRow>
      ) : null}
      {!state.status ? (
        <SettingsSection>
          <SettingsRow disabled={state.busy} disclosure={false} onPress={() => void act(() => api.status(serverId))}>
            <Typography.Paragraph>{t("mobile.server.cloudComputers.refresh")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : state.status.connected ? (
        showConnection ? (
          <SettingsSection footer={state.status.error || t("mobile.server.cloudComputers.description")}>
            <SettingsRow disclosure={false}>
              <Typography.Paragraph>{t("mobile.server.cloudComputers.connected")}</Typography.Paragraph>
            </SettingsRow>
            <SettingsRow disabled={state.busy} disclosure={false} onPress={() => void act(() => api.test(serverId))}>
              <Typography.Paragraph>{t("mobile.server.cloudComputers.test")}</Typography.Paragraph>
            </SettingsRow>
            <SettingsRow
              disabled={state.busy}
              disclosure={false}
              onPress={() => void act(() => api.disconnect(serverId))}
            >
              <Typography.Paragraph>{t("mobile.server.cloudComputers.disconnect")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null
      ) : !canUsePokebotsIntegrations(serverId) ? (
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
          <SettingsSection>
            <SettingsRow
              disabled={state.busy || !key.trim()}
              disclosure={false}
              onPress={() => {
                const input = key.trim();
                setKey("");
                void act(() => api.connect(input, serverId));
              }}
            >
              <Typography.Paragraph>{t("mobile.server.cloudComputers.connect")}</Typography.Paragraph>
            </SettingsRow>
            <SettingsRow onPress={() => open("https://computer.mcpbox.dev/keys")}>
              <Typography.Paragraph>{t("mobile.server.cloudComputers.getKey")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        </>
      ) : null}
      <ComputerAllowanceNote serverId={serverId} />
    </SettingsContent>
  );
}
