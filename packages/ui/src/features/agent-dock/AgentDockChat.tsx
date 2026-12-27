/**
 * The chat in the agent dock's panel: a header, the recent text messages and a compact composer.
 * Tool steps, plans and other timeline items stay in the main window, which opens from the ⋯ menu.
 * A channel seat shows the same chat, with the author's name over each message from someone else.
 * `AgentDockChatLog` has the messages and the requests that the user answers in the chat.
 */

import {
  AppWindow,
  ArrowUp,
  Button,
  DropdownMenu,
  Ellipsis,
  IconButton,
  Maximize2,
  PanelRight,
  Pin,
  PinOff,
  Plus,
  X,
} from "@pokebots/ui";
import { Show } from "solid-js";
import type { ComposerAgent } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { ChannelAvatar, channelFaces } from "../channels/ChannelAvatar";
import { ComposerEditor } from "../conversation/ComposerEditor";
import { createComposerRowsResize } from "../conversation/createComposerRowsResize";
import { ComposerVoiceControls, type VoicePhase } from "../conversation/VoiceRecordingMorph";
import { SIDEBAR_WAIT_TITLE } from "../sidebar/sidebar-filtering";
import type { AgentDockSeat } from "./AgentDock";
import {
  type AgentDockChatAnswers,
  AgentDockChatLog,
  type AgentDockChatModel,
  type AgentDockPendingMessage,
} from "./AgentDockChatLog";

/** The microphone of one chat in the panel. */
export interface AgentDockChatVoice {
  phase: VoicePhase;
  levels: readonly number[];
  elapsedSeconds: number;
  /** The words the recording heard so far. */
  liveText: string;
  /** The download progress of the speech model, in percent, while it is prepared. */
  modelProgress: number | null;
  /** Another chat records or transcribes, so this microphone cannot start. */
  blocked: boolean;
  onStart: () => void;
  onCancel: () => void;
  /** Stops the recording. The words go into the draft. */
  onFinish: () => void;
  /** Stops the recording and sends the draft with the words. */
  onSend: () => void;
}

export function AgentDockChat(props: {
  seat: AgentDockSeat;
  chat: AgentDockChatModel;
  draft: string;
  pending: readonly AgentDockPendingMessage[];
  error: string | null;
  sending: boolean;
  focusRequest: number;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onClose: () => void;
  /** True while the chat stays open when the dock window loses the focus. The pin's label says what a click does. */
  pinned?: boolean | undefined;
  /** The header shows "Keep open" only when it is set. */
  onPinChange?: ((pinned: boolean) => void) | undefined;
  onRemove: () => void;
  /** Puts a temporary seat on the dock. */
  onAdd: () => void;
  onOpenInMain: () => void;
  /** The ⋯ menu shows "Open in new window" only when it is set. */
  onOpenWindow?: (() => void) | undefined;
  /** The composer shows a microphone only when it is set. */
  voice?: AgentDockChatVoice | undefined;
  /** The agents that mentions in the messages and the composer name. */
  agents: ComposerAgent[];
  onSelectAgent?: ((agentId: string) => void) | undefined;
  onOpenLink?: ((url: string) => void) | undefined;
  /** Answers the requests. Without it, the chat shows the wait bar, which opens the main window. */
  answers?: AgentDockChatAnswers | undefined;
}) {
  const { t } = useText();
  const agentSeat = () => (props.seat.kind === "agent" ? props.seat : undefined);
  const channel = () => (props.seat.kind === "channel" ? props.seat.channel : undefined);
  const name = () => (props.seat.kind === "agent" ? props.seat.agent.name : props.seat.channel.name);
  const subtitle = () => {
    if (props.chat.wait) return t(SIDEBAR_WAIT_TITLE[props.chat.wait]);
    if (props.chat.working) return t("agent.dock.working");
    return props.seat.kind === "agent" ? props.seat.agent.title : props.seat.channel.title;
  };
  const voicePhase = (): VoicePhase => props.voice?.phase ?? "idle";
  const recording = () => voicePhase() === "recording";
  const transcribing = () => voicePhase() === "transcribing";
  /** A send while the microphone records sends the draft with the words. */
  function submit(): void {
    if (recording()) props.voice?.onSend();
    else if (!transcribing()) props.onSend();
  }

  function sendButton() {
    const label = () => (recording() ? t("composer.send.voice") : t("agent.dock.send"));
    return (
      <Button
        type="submit"
        variant="ghost"
        class="voice-button"
        aria-label={label()}
        title={label()}
        disabled={!recording() && (props.sending || transcribing() || !props.draft.trim())}
      >
        <ArrowUp aria-hidden="true" />
      </Button>
    );
  }

  const draftRows = createComposerRowsResize(() =>
    props.seat.kind === "agent" ? props.seat.agent.id : props.seat.channel.id,
  );

  return (
    <div class="agent-dock-chat">
      <header class="agent-dock-chat-header">
        <Show
          when={channel()}
          fallback={
            <Show when={agentSeat()}>
              {(seat) => (
                <AgentAvatar agent={seat().agent} motion="idle" mood={seat().mood} class="agent-dock-chat-avatar" />
              )}
            </Show>
          }
        >
          {(shown) => (
            <span class="agent-dock-chat-channel">
              <ChannelAvatar
                members={channelFaces(shown())}
                agents={props.agents}
                layout="cluster"
                icon={shown().icon}
                imageUrl={shown().imageUrl}
              />
            </span>
          )}
        </Show>
        <div class="agent-dock-chat-title">
          <strong>{name()}</strong>
          <span>{subtitle()}</span>
        </div>
        <Show when={props.onPinChange}>
          {(change) => (
            <IconButton
              label={props.pinned ? t("agent.dock.closeOnLeave") : t("agent.dock.keepOpen")}
              variant="ghost"
              class="agent-dock-icon"
              onClick={() => change()(!props.pinned)}
            >
              <Show when={props.pinned} fallback={<Pin aria-hidden="true" />}>
                <PinOff aria-hidden="true" />
              </Show>
            </IconButton>
          )}
        </Show>
        <DropdownMenu.Root placement="bottom-end" gutter={4}>
          <DropdownMenu.Trigger class="agent-dock-icon" aria-label={t("agent.dock.more")}>
            <Ellipsis aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content>
              <DropdownMenu.Item onSelectAfterClose={() => props.onOpenInMain()}>
                <Maximize2 aria-hidden="true" />
                {t("agent.dock.openInMain")}
              </DropdownMenu.Item>
              <Show when={props.onOpenWindow}>
                {(open) => (
                  <DropdownMenu.Item onSelectAfterClose={() => open()()}>
                    <AppWindow aria-hidden="true" />
                    {t("agent.dock.openWindow")}
                  </DropdownMenu.Item>
                )}
              </Show>
              <DropdownMenu.Separator />
              <Show
                when={props.seat.temporary}
                fallback={
                  <DropdownMenu.Item onSelectAfterClose={() => props.onRemove()}>
                    <PanelRight aria-hidden="true" />
                    {t("agent.dock.remove")}
                  </DropdownMenu.Item>
                }
              >
                <DropdownMenu.Item onSelectAfterClose={() => props.onAdd()}>
                  <Plus aria-hidden="true" />
                  {t("agent.dock.add")}
                </DropdownMenu.Item>
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <IconButton label={t("common.close")} variant="ghost" class="agent-dock-icon" onClick={() => props.onClose()}>
          <X aria-hidden="true" />
        </IconButton>
      </header>

      <AgentDockChatLog
        name={name()}
        agent={agentSeat()?.agent}
        chat={props.chat}
        pending={props.pending}
        agents={props.agents}
        onSelectAgent={props.onSelectAgent}
        onOpenLink={props.onOpenLink}
        onOpenInMain={props.onOpenInMain}
        answers={props.answers}
      />

      <Show when={props.error}>{(error) => <p class="agent-dock-error">{error()}</p>}</Show>

      {/* The mention picker hangs from the composer inside its `.composer-wrap`. */}
      <div class="composer-wrap agent-dock-composer-wrap">
        <form
          ref={draftRows.form}
          class="composer agent-dock-composer"
          data-compact=""
          data-small=""
          onSubmit={(event: SubmitEvent) => {
            event.preventDefault();
            submit();
          }}
        >
          <div class="composer-input-label" ref={draftRows.label}>
            <ComposerEditor
              agentId={undefined}
              agents={props.agents}
              value={props.draft}
              placeholder={t("composer.placeholder.message", { name: name() })}
              ariaLabel={t("composer.placeholder.message", { name: name() })}
              disabled={transcribing()}
              focusRequest={props.focusRequest}
              dictation={{ text: props.voice?.liveText ?? "", final: transcribing() }}
              onValueChange={(value) => props.onDraftChange(value)}
              onSubmit={submit}
            />
          </div>
          <div class="composer-primary-actions">
            <Show when={props.voice} fallback={sendButton()}>
              {(voice) => (
                <ComposerVoiceControls
                  phase={voice().phase}
                  levels={voice().levels}
                  elapsedSeconds={voice().elapsedSeconds}
                  modelProgress={voice().modelProgress}
                  blocked={voice().blocked}
                  onStart={() => voice().onStart()}
                  onCancel={() => voice().onCancel()}
                  onFinish={() => voice().onFinish()}
                  onSend={submit}
                  send={sendButton()}
                />
              )}
            </Show>
          </div>
        </form>
      </div>
    </div>
  );
}
