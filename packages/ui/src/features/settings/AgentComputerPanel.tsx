/**
 * Server settings > Cloud computers: the Agent Computer account (computer.mcpbox.dev) whose API key
 * lets the agents of a server start cloud Ubuntu computers. The key is pasted once and never shown
 * again; the page shows its first characters, tests it, and lists the computers with their live views.
 */

import type { AgentComputerAccountAllowance, AgentComputerStatus } from "@pokebots/contracts/ipc";
import {
  Alert,
  Button,
  ExternalLink,
  Field,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Plus,
  RefreshCw,
  SettingsSection,
  Text,
} from "@pokebots/ui";
import { createSignal, Show } from "solid-js";
import { useText } from "../../text";
import { BuiltInLine, BuiltInState } from "../marketplace/BuiltInIntegrations";
import type { MarketplaceBuiltIn } from "../marketplace/marketplace-built-ins";
import { type CloudComputer, CloudComputerList } from "../servers/CloudComputerList";
import { type ComputerAction, ComputerStartForm } from "../servers/ComputerControls";

export interface AgentComputerPanelProps {
  standalone?: boolean | undefined;
  /** Null until the first read answers. */
  status: AgentComputerStatus | null;
  allowance?: AgentComputerAccountAllowance | null;
  accountMachines?: boolean;
  onManage?: ComputerAction | undefined;
  screenshot?: string | null | undefined;
  /** Why the status could not be read. */
  statusError: string | null;
  /** Null until the list is read, or while the list is unavailable. */
  machines: readonly CloudComputer[] | null;
  machinesError: string | null;
  /** The key of the action in flight: connect, test, disconnect or refresh. */
  busy: string | null;
  onConnect: (apiKey: string) => void;
  onTest: () => void;
  onDisconnect: () => void;
  onRefresh: () => void;
  onOpenLiveView: (url: string) => void;
  /** Opens the page where the user makes a key. */
  onGetKey: () => void;
  /**
   * Whether the built-in Agent Computer of the host works now (`integration-status-v1`), as the Apps
   * tab shows it. Absent: the host does not say.
   */
  builtIn?: MarketplaceBuiltIn | null | undefined;
  /** The host is a joined server, whose owner signs it in. */
  builtInRemote?: boolean | undefined;
}

export function AgentComputerPanel(props: AgentComputerPanelProps) {
  const { t, format } = useText();
  const [key, setKey] = createSignal("");
  const [query, setQuery] = createSignal("");
  const [newComputer, setNewComputer] = createSignal(false);
  const connected = () => props.status?.connected === true;
  const allowance = () => (connected() ? null : props.allowance);
  const allowanceDescription = () => {
    const current = allowance();
    return current
      ? t("server.cloudComputers.allowance", {
          count: current.minutes_remaining,
          time: format.date(new Date(current.resets_at), { timeStyle: "short" }),
        })
      : t("server.cloudComputers.listDescription");
  };
  const canList = () => connected() || props.accountMachines;
  const filtered = () => {
    const machines = props.machines ?? [];
    const search = query().trim().toLowerCase();
    return search ? machines.filter((machine) => machine.context.toLowerCase().includes(search)) : machines;
  };
  const refresh = () => (
    <Button
      type="button"
      size={props.standalone ? "default" : "sm"}
      variant="ghost"
      loading={props.busy === "refresh"}
      disabled={Boolean(props.busy)}
      onClick={props.onRefresh}
    >
      <RefreshCw aria-hidden="true" />
      {t("server.cloudComputers.refresh")}
    </Button>
  );
  const machinesList = () => (
    <>
      <Show when={props.screenshot}>
        {(image) => <img class="computer-screenshot" src={image()} alt={t("server.computers.screenshot")} />}
      </Show>
      <Show when={canList()}>
        <Show when={props.machinesError}>{(error) => <Alert tone="danger">{error()}</Alert>}</Show>
        <Show when={props.machines}>
          <Show
            when={filtered().length > 0}
            fallback={
              <Text variant="caption" tone="muted" role="status">
                {t(props.machines?.length ? "server.cloudComputers.noMatch" : "server.cloudComputers.empty")}
              </Text>
            }
          >
            <CloudComputerList
              machines={filtered()}
              busy={Boolean(props.busy)}
              onManage={props.onManage}
              onOpenLiveView={props.onOpenLiveView}
            />
          </Show>
        </Show>
      </Show>
    </>
  );
  return (
    <div class={props.standalone ? "cloud-computers-page" : "cloud-computers-settings"}>
      <Show when={props.standalone}>
        <h1 class="cloud-computers-heading">{t("server.cloudComputers.title")}</h1>
      </Show>
      <Show when={props.standalone && (connected() || allowance())}>
        <div class="cloud-computers-toolbar">
          <Show when={canList()}>
            <Input
              class="cloud-computers-filter"
              type="search"
              size="lg"
              aria-label={t("server.cloudComputers.search")}
              placeholder={t("server.cloudComputers.search")}
              value={query()}
              onValueChange={setQuery}
            />
          </Show>
          {refresh()}
          <Show when={props.onManage}>
            <Button
              type="button"
              size="default"
              aria-expanded={newComputer() ? "true" : "false"}
              onClick={() => setNewComputer((open) => !open)}
            >
              <Plus aria-hidden="true" />
              {t("server.cloudComputers.new")}
            </Button>
          </Show>
        </div>
        <Show when={newComputer() && props.onManage}>
          {(manage) => <ComputerStartForm busy={Boolean(props.busy)} onManage={manage()} />}
        </Show>
        {machinesList()}
        <Show when={allowance()}>
          <Text variant="caption" tone="muted">
            {allowanceDescription()} {t("server.cloudComputers.accountMinutes")}
          </Text>
        </Show>
      </Show>
      <Show when={props.standalone && !props.status && !props.statusError}>
        <Text variant="caption" tone="muted" role="status">
          {t("common.loading")}
        </Text>
      </Show>
      <Show when={props.builtIn}>
        {(entry) => (
          <SettingsSection title={t("marketplace.builtIn.title")} description={t("marketplace.builtIn.description")}>
            <ItemGroup class="settings-modal-card">
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("marketplace.builtIn.computer.name")}</ItemTitle>
                  <ItemDescription>
                    <BuiltInLine entry={entry()} remote={props.builtInRemote === true} />
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <BuiltInState entry={entry()} />
                </ItemActions>
              </Item>
            </ItemGroup>
          </SettingsSection>
        )}
      </Show>
      <Show when={!props.standalone && (connected() || allowance())}>
        <SettingsSection
          title={t("server.cloudComputers.title")}
          description={allowanceDescription()}
          actions={refresh()}
        >
          <Show when={allowance()}>
            <Text variant="caption" tone="muted">
              {t("server.cloudComputers.accountMinutes")}
            </Text>
          </Show>
          <Show when={connected() && props.onManage}>
            {(manage) => <ComputerStartForm busy={Boolean(props.busy)} onManage={manage()} />}
          </Show>
          {machinesList()}
        </SettingsSection>
      </Show>
      <details class="cloud-computer-account" open={!connected() || Boolean(props.statusError || props.status?.error)}>
        <summary>{t("server.cloudComputers.accountTitle")}</summary>
        <Text variant="caption" tone="muted">
          {t("server.cloudComputers.accountDescription")}
        </Text>
        <ItemGroup class="settings-modal-card">
          <Show when={props.statusError}>{(error) => <Alert tone="danger">{error()}</Alert>}</Show>
          <Show
            when={connected()}
            fallback={
              <form
                class="agent-computer-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = key().trim();
                  if (!value || props.busy) return;
                  setKey("");
                  props.onConnect(value);
                }}
              >
                <Field label={t("server.cloudComputers.apiKey")} description={t("server.cloudComputers.apiKeyHint")}>
                  <Input
                    type="password"
                    size="sm"
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={t("server.cloudComputers.apiKeyPlaceholder")}
                    value={key()}
                    onInput={(event) => setKey(event.currentTarget.value)}
                  />
                </Field>
                <div class="agent-computer-actions">
                  <Button type="submit" size="sm" loading={props.busy === "connect"} disabled={!key().trim()}>
                    {t("server.cloudComputers.connect")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => props.onGetKey()}>
                    <ExternalLink aria-hidden="true" />
                    {t("server.cloudComputers.getKey")}
                  </Button>
                </div>
              </form>
            }
          >
            <Item>
              <ItemContent>
                <ItemTitle>{t("server.cloudComputers.connected")}</ItemTitle>
                <ItemDescription>
                  {t("server.cloudComputers.keyHint", { hint: props.status?.keyHint ?? "" })}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={props.busy === "test"}
                  disabled={Boolean(props.busy)}
                  onClick={() => props.onTest()}
                >
                  {t("server.cloudComputers.test")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  loading={props.busy === "disconnect"}
                  disabled={Boolean(props.busy)}
                  onClick={() => props.onDisconnect()}
                >
                  {t("server.cloudComputers.disconnect")}
                </Button>
              </ItemActions>
            </Item>
          </Show>
          <Show when={props.status?.error}>{(error) => <Alert tone="danger">{error()}</Alert>}</Show>
        </ItemGroup>
      </details>
    </div>
  );
}
