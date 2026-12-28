import { THREAD_SNOOZE_PRESETS, type ThreadSnoozePreset } from "@pokebots/contracts/ipc";
import {
  AlarmClock,
  Badge,
  Button,
  buttonVariants,
  Clock3,
  DropdownMenu,
  History,
  Lock,
  Monitor,
  MotionTooltip,
  Plus,
  RotateCcw,
  X,
} from "@pokebots/ui";
import { ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import type { AgentProfile } from "@pokebots/ui/data";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { agentAccessLockLabel } from "@pokebots/ui/features/agents/agent-access";
import { PinnedMessages, type PinnedMessagesProps } from "@pokebots/ui/features/conversation/PinnedMessages";
import { UnreadMessagesChip, type UnreadMessagesChipProps } from "@pokebots/ui/features/conversation/UnreadMessages";
import { SidebarToggleButton } from "@pokebots/ui/features/sidebar/SidebarToggle";
import { SNOOZE_PRESET_LABELS, snoozeRemainingTitle } from "@pokebots/ui/features/sidebar/sidebar-snooze";
import { useText } from "@pokebots/ui/text";
import type { ComponentProps, JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

export interface ConversationHeaderProps {
  agent: AgentProfile | null | undefined;
  /** The title of a chat that has no one agent, such as a channel. It shows when `agent` is missing. */
  title?: JSX.Element | undefined;
  /** The model picker of the agent. Absent where the message box shows it instead. */
  modelPicker?: ComponentProps<typeof ProviderModelPicker> | undefined;
  /** A model, effort, provider or account chosen during the running turn. It applies from the next turn. */
  pendingModel?: ConversationHeaderPendingModel | undefined;
  settingsOpen?: boolean | undefined;
  onSettingsIntent: () => void;
  onOpenSettings: () => void;
  remoteControl?: ConversationHeaderRemoteControl | undefined;
  /** The pinned messages of the chat in view. Without it, the header has no pin button. */
  pinnedMessages?: PinnedMessagesProps | undefined;
  /** Compact unread jump and mark-as-read chip shown while the unread divider is above the fold. */
  unread?: UnreadMessagesChipProps | undefined;
  /**
   * The agent's sessions. The header then shows the agent as a pill. A header without `sessionsInPane`
   * has a "+" that starts a new session. Missing on a host without side threads.
   */
  session?: ConversationHeaderSession | undefined;
  /** The chat switcher in the pill, after the name of the agent. It shows the title of the open chat. */
  switcher?: JSX.Element | undefined;
  /** The "More" menu of the header, with the actions that the header does not show as buttons. */
  /** Actions of this chat alone, such as "Invite people" of a shared room. */
  actions?: JSX.Element | undefined;
  threads?: JSX.Element | undefined;
  /**
   * The Activity pane of an agent chat on a computer. It holds the context summary. Absent on a
   * phone and in a channel.
   */
  activity?: ConversationHeaderActivity | undefined;
  /** Snooze trigger for the open chat. Shows a subtle dot while snoozed and offers presets + Bring back. */
  snooze?: ConversationHeaderSnooze | undefined;
  /**
   * A phone chat. The header keeps the thread menu and hides New thread, the pin, and the side
   * panel button. Those actions are in the menu.
   */
  phoneMenu?: boolean | undefined;
  /**
   * A desktop chat with threads. The header has no "New session" button and no pin button: the switcher
   * has the first one, and the details pane that the name opens has both.
   */
  sessionsInPane?: boolean | undefined;
}

export interface ConversationHeaderSession {
  /** False at the limit of threads. */
  canStartNew: boolean;
  onNew: () => void;
}

export interface ConversationHeaderPendingModel {
  /** The model, and the effort when it changes too, of the running turn. */
  running: string;
  /** The same for the next turn. */
  next: string;
  onUndo?: (() => void) | undefined;
}

export interface ConversationHeaderActivity {
  open: boolean;
  /** True while this chat is compacting its context. */
  running: boolean;
  onOpen: () => void;
}

export interface ConversationHeaderSnooze {
  /** Active snooze end time (ms since epoch), or undefined when not snoozed. */
  snoozedUntil?: number | undefined;
  onSnooze: (preset: ThreadSnoozePreset) => void;
  onUnsnooze: () => void;
}

export interface ConversationHeaderRemoteControl {
  enabled: boolean;
  active: boolean;
  visible: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}

export function ConversationHeader(props: ConversationHeaderProps) {
  const text = useText();
  const { t } = text;
  return (
    <header
      class="window-drag conversation-header"
      data-session-pill={props.agent && props.session ? "" : undefined}
      data-phone-menu={props.phoneMenu ? "" : undefined}
      data-sessions-in-pane={props.sessionsInPane ? "" : undefined}
    >
      <div class="conversation-heading-group">
        <SidebarToggleButton />
        <Show when={props.agent} fallback={props.title}>
          {(agent) => (
            <div class="conversation-session-pill" data-switcher={props.switcher ? "" : undefined}>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                class="conversation-title no-drag"
                aria-label={t("conversation.header.settings")}
                aria-expanded={props.settingsOpen ? "true" : "false"}
                onPointerEnter={() => props.onSettingsIntent()}
                onFocus={() => props.onSettingsIntent()}
                onClick={() => props.onOpenSettings()}
              >
                <AgentAvatar agent={agent()} />
                <h1 class="conversation-agent-heading" dir="auto">
                  <span class="conversation-agent-name">{agent().name}</span>
                </h1>
              </Button>
              {props.switcher}
              <Show when={agentAccessLockLabel(agent(), t)}>
                {(label) => (
                  <span class="conversation-access-lock" role="img" aria-label={label()} title={label()}>
                    <Lock aria-hidden="true" />
                  </span>
                )}
              </Show>
              {/* The switcher and the details pane of a desktop chat start a new session, so the pill has no button for it. */}
              <Show when={!props.sessionsInPane ? props.session : undefined}>
                {(session) => (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    class="conversation-new-session no-drag"
                    aria-label={t("conversation.sessions.new")}
                    title={t("conversation.sessions.new")}
                    disabled={!session().canStartNew}
                    onClick={() => session().onNew()}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                )}
              </Show>
            </div>
          )}
        </Show>
        {props.threads}
      </div>
      <div class="conversation-header-actions no-drag">
        {props.actions}
        <Show when={props.unread}>{(unread) => <UnreadMessagesChip {...unread()} />}</Show>
        <Show when={props.agent && props.pendingModel}>
          {(change) => {
            const detail = () => t("conversation.header.modelNextTurnDetail", change());
            return (
              <div class="conversation-model-change">
                <Badge variant="info-light" class="conversation-model-pending" role="status" title={detail()}>
                  <Clock3 aria-hidden="true" />
                  <Show when={change().onUndo} fallback={t("conversation.header.modelNextTurn")}>
                    <span class="conversation-model-change-label" aria-hidden="true">
                      {change().running} → {change().next}
                    </span>
                  </Show>
                  <span class="sr-only">{detail()}</span>
                </Badge>
                <Show when={change().onUndo}>
                  {(undo) => (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title={t("conversation.header.undoModelChange")}
                      aria-label={t("conversation.header.undoModelChange")}
                      onClick={() => undo()()}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </Show>
              </div>
            );
          }}
        </Show>
        <Show when={props.agent && props.modelPicker}>{(picker) => <ProviderModelPicker {...picker()} />}</Show>
        <Show when={props.agent && props.snooze && !props.phoneMenu ? props.snooze : undefined}>
          {(snooze) => {
            const label = () => {
              const until = snooze().snoozedUntil;
              return until ? snoozeRemainingTitle(until, Date.now(), text) : t("sidebar.snooze.menu");
            };
            return (
              <DropdownMenu.Root modal={false} placement="bottom-end" gutter={4}>
                <MotionTooltip content={label()} placement="bottom">
                  <DropdownMenu.Trigger
                    as="button"
                    type="button"
                    class={`${buttonVariants({ variant: "ghost" })} header-panel-toggle snooze-header-button no-drag`}
                    aria-label={label()}
                  >
                    <AlarmClock aria-hidden="true" />
                    <Show when={snooze().snoozedUntil}>
                      <span class="remote-desktop-button-dot" aria-hidden="true" />
                    </Show>
                  </DropdownMenu.Trigger>
                </MotionTooltip>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content class="ui-action-menu agent-context-menu" aria-label={t("sidebar.snooze.menu")}>
                    <Show when={snooze().snoozedUntil}>
                      <DropdownMenu.Item onSelect={() => snooze().onUnsnooze()}>
                        <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
                        <span>{t("conversation.chats.bringBack")}</span>
                      </DropdownMenu.Item>
                      <DropdownMenu.Separator />
                    </Show>
                    <For each={THREAD_SNOOZE_PRESETS}>
                      {(preset) => (
                        <DropdownMenu.Item onSelect={() => snooze().onSnooze(preset)}>
                          <span>{t(SNOOZE_PRESET_LABELS[preset])}</span>
                        </DropdownMenu.Item>
                      )}
                    </For>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            );
          }}
        </Show>
        <Show when={props.activity}>
          {(activity) => {
            const label = () =>
              activity().open
                ? t("conversation.sidePanel.closePanel")
                : t("conversation.sidePanel.openPane", {
                    name: t("conversation.sidePanel.pane.activity"),
                  });
            return (
              <MotionTooltip content={label()} placement="bottom">
                <Button
                  variant="ghost"
                  type="button"
                  class="header-panel-toggle activity-header-button"
                  aria-label={label()}
                  aria-expanded={activity().open ? "true" : "false"}
                  onClick={() => activity().onOpen()}
                >
                  <History aria-hidden="true" />
                  <Show when={activity().running}>
                    <span class="remote-desktop-button-dot" aria-hidden="true" />
                  </Show>
                </Button>
              </MotionTooltip>
            );
          }}
        </Show>
        <Show when={props.remoteControl}>
          {(control) => {
            const label = () =>
              !control().enabled
                ? t("conversation.header.remoteOffline")
                : t(control().active ? "conversation.header.resumeRemote" : "conversation.header.openRemote");
            return (
              <MotionTooltip content={label()} placement="bottom" suppressed={control().visible}>
                <Button
                  variant="ghost"
                  type="button"
                  class="header-panel-toggle remote-desktop-button"
                  aria-label={label()}
                  aria-expanded={control().visible ? "true" : "false"}
                  disabled={!control().enabled}
                  onClick={(event) => control().onOpen(event.currentTarget)}
                  data-cuelume-tap="open"
                >
                  <Monitor aria-hidden="true" />
                  <span class="remote-desktop-button-label">{t("server.desktop.remoteControl")}</span>
                  <Show when={control().active}>
                    <span class="remote-desktop-button-dot" aria-hidden="true" />
                  </Show>
                </Button>
              </MotionTooltip>
            );
          }}
        </Show>
        <Show when={props.pinnedMessages}>{(pins) => <PinnedMessages {...pins()} />}</Show>
      </div>
    </header>
  );
}
