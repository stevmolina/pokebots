/**
 * Server settings > Cloud computers: the Agent Computer account (computer.mcpbox.dev) whose API key
 * lets the agents of a server start cloud Ubuntu computers. The key is pasted once and never shown
 * again; the page shows its first characters, tests it, and lists the computers with their live views.
 */

import type { AgentComputerAccountAllowance, AgentComputerStatus } from "@pokebots/contracts/ipc";
import {
  Alert,
  Button,
  ChevronDown,
  Cloud,
  ExternalLink,
  Field,
  Input,
  KeyRound,
  Plus,
  RefreshCw,
  Text,
  UserRound,
} from "@pokebots/ui";
import { createSignal, Match, Show, Switch } from "solid-js";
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
  screenshot?: { machineId: string; image: string } | null | undefined;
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
  const canList = () => connected() || Boolean(allowance() && props.accountMachines);
  const filtered = () => {
    const machines = props.machines ?? [];
    const search = query().trim().toLowerCase();
    return search ? machines.filter((machine) => machine.context.toLowerCase().includes(search)) : machines;
  };

  return (
    <div class={props.standalone ? "cloud-computers-page" : "cloud-computers-settings"}>
      <Show when={props.standalone}>
        <h1 class="cloud-computers-heading">{t("server.computers.title")}</h1>
      </Show>
      <section class="cloud-computers-section">
        <div class="cloud-computers-section-header">
          <h2>{t("server.cloudComputers.inventory")}</h2>
          <div class="cloud-computers-tools">
            <Show when={props.machines?.length}>
              <Input
                class="cloud-computers-filter"
                type="search"
                size="sm"
                aria-label={t("server.cloudComputers.search")}
                placeholder={t("server.cloudComputers.search")}
                value={query()}
                onValueChange={setQuery}
              />
            </Show>
            <Show when={canList() || props.statusError}>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                loading={props.busy === "refresh"}
                disabled={Boolean(props.busy)}
                onClick={props.onRefresh}
              >
                <RefreshCw aria-hidden="true" />
                {t("server.cloudComputers.refresh")}
              </Button>
            </Show>
          </div>
        </div>
        <Show when={props.statusError || props.machinesError}>{(error) => <Alert tone="danger">{error()}</Alert>}</Show>
        <Switch>
          <Match when={filtered().length > 0}>
            <CloudComputerList
              machines={filtered()}
              busy={Boolean(props.busy)}
              onManage={props.onManage}
              onOpenLiveView={props.onOpenLiveView}
              screenshot={props.screenshot}
            />
          </Match>
          <Match when={props.machines}>
            <Text variant="body-sm" tone="muted" role="status">
              {t(props.machines?.length ? "server.cloudComputers.noMatch" : "server.cloudComputers.empty")}
            </Text>
          </Match>
          <Match when={!props.statusError && !props.machinesError && (!props.status || canList())}>
            <Text variant="body-sm" tone="muted" role="status">
              {t("common.loading")}
            </Text>
          </Match>
          <Match when={props.status && !canList() && !props.statusError}>
            <Text variant="body-sm" tone="muted" role="status">
              {t(allowance() ? "server.cloudComputers.listUnavailable" : "server.cloudComputers.noConnection")}
            </Text>
          </Match>
        </Switch>
      </section>

      <section class="cloud-computers-section">
        <h2>{t("server.cloudComputers.options")}</h2>
        <div class="cloud-computer-options">
          <Show when={props.onManage}>
            {(manage) => (
              <div class="cloud-computer-option">
                <div class="cloud-computer-option-head">
                  <Cloud aria-hidden="true" />
                  <div class="cloud-computer-option-copy">
                    <h3>{t("server.cloudComputers.new")}</h3>
                    <Text variant="body-sm" tone="muted">
                      {format.list([t("server.computers.standard"), t("server.computers.large")])}
                    </Text>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={newComputer() ? "ghost" : "default"}
                    aria-expanded={newComputer() ? "true" : "false"}
                    onClick={() => setNewComputer((open) => !open)}
                  >
                    <Show when={!newComputer()}>
                      <Plus aria-hidden="true" />
                    </Show>
                    {t(newComputer() ? "common.cancel" : "server.cloudComputers.create")}
                  </Button>
                </div>
                <Show when={newComputer()}>
                  <ComputerStartForm
                    busy={Boolean(props.busy)}
                    onManage={async (input) => {
                      await manage()(input);
                      if (!props.machinesError && props.machines?.some((machine) => machine.context === input.target)) {
                        setQuery("");
                        setNewComputer(false);
                      }
                    }}
                  />
                </Show>
              </div>
            )}
          </Show>
          <Show when={props.builtIn || allowance()}>
            <div class="cloud-computer-option">
              <div class="cloud-computer-option-head">
                <UserRound aria-hidden="true" />
                <div class="cloud-computer-option-copy">
                  <h3>{t("server.cloudComputers.pokebotsAccount")}</h3>
                  <Show
                    when={allowance()}
                    fallback={
                      <Show when={props.builtIn}>
                        {(entry) => (
                          <Text variant="body-sm" tone="muted">
                            <BuiltInLine entry={entry()} remote={props.builtInRemote === true} />
                          </Text>
                        )}
                      </Show>
                    }
                  >
                    {(current) => (
                      <>
                        <Text variant="body-sm" tone="muted">
                          {t("server.cloudComputers.allowance", {
                            count: current().minutes_remaining,
                            time: format.date(new Date(current().resets_at), { timeStyle: "short" }),
                          })}
                        </Text>
                        <Text variant="body-sm" tone="muted">
                          {t("server.cloudComputers.accountMinutes")}
                        </Text>
                      </>
                    )}
                  </Show>
                </div>
                <Show when={props.builtIn}>{(entry) => <BuiltInState entry={entry()} />}</Show>
              </div>
            </div>
          </Show>
          <details
            class="cloud-computer-option cloud-computer-account"
            open={Boolean(props.statusError || props.status?.error || (props.status && !connected() && !allowance()))}
          >
            <summary class="cloud-computer-option-head">
              <KeyRound aria-hidden="true" />
              <span class="cloud-computer-option-copy">
                <strong>{t("server.cloudComputers.keyConnection")}</strong>
                <Text as="span" variant="body-sm" tone="muted">
                  {connected() ? t("server.cloudComputers.connected") : t("server.cloudComputers.connect")}
                </Text>
              </span>
              <ChevronDown class="cloud-computer-disclosure" aria-hidden="true" />
            </summary>
            <div class="cloud-computer-account-body">
              <Text variant="body-sm" tone="muted">
                {t("server.cloudComputers.accountDescription")}
              </Text>
              <Show when={props.status?.error}>{(error) => <Alert tone="danger">{error()}</Alert>}</Show>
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
                    <Field
                      label={t("server.cloudComputers.apiKey")}
                      description={t("server.cloudComputers.apiKeyHint")}
                    >
                      <Input
                        type="password"
                        autocomplete="off"
                        spellcheck={false}
                        placeholder={t("server.cloudComputers.apiKeyPlaceholder")}
                        value={key()}
                        onInput={(event) => setKey(event.currentTarget.value)}
                      />
                    </Field>
                    <div class="agent-computer-actions">
                      <Button
                        type="submit"
                        size="sm"
                        loading={props.busy === "connect"}
                        disabled={!key().trim() || Boolean(props.busy)}
                      >
                        {t("server.cloudComputers.connect")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={props.onGetKey}>
                        <ExternalLink aria-hidden="true" />
                        {t("server.cloudComputers.getKey")}
                      </Button>
                    </div>
                  </form>
                }
              >
                <Text variant="body-sm" tone="muted">
                  {t("server.cloudComputers.keyHint", { hint: props.status?.keyHint ?? "" })}
                </Text>
                <div class="agent-computer-actions">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={props.busy === "test"}
                    disabled={Boolean(props.busy)}
                    onClick={props.onTest}
                  >
                    {t("server.cloudComputers.test")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    loading={props.busy === "disconnect"}
                    disabled={Boolean(props.busy)}
                    onClick={props.onDisconnect}
                  >
                    {t("server.cloudComputers.disconnect")}
                  </Button>
                </div>
              </Show>
            </div>
          </details>
        </div>
      </section>
    </div>
  );
}
