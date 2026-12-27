/**
 * The Quick Chat bar above the other apps: one row with the agent, the message and the send button.
 * After the first message it grows down into a chat with the recent messages and the requests of the
 * agent. Its owner gives it the chat and the picked parts of the screen, and does its actions.
 */

import {
  QUICK_CHAT_LIMITS,
  type QuickChatPick,
  type QuickChatPickError,
  type ScreenPickerPermissions,
  type ScreenPickerSupport,
} from "@pokebots/contracts/ipc";
import { serializeScreenContext } from "@pokebots/contracts/screen-context";
import {
  ArrowUp,
  Button,
  Check,
  ChevronDown,
  DropdownMenu,
  IconButton,
  Input,
  LabelTooltip,
  LabelTooltipTrigger,
  Maximize2,
  Monitor,
  MousePointerClick,
  Search,
  X,
} from "@pokebots/ui";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { createMenuSearch } from "../../components/createMenuSearch";
import { createScrollFades } from "../../components/createScrollFades";
import type { ComposerAgent } from "../../data";
import { useText } from "../../text";
import { prefersReducedMotion } from "../../utils";
import type { AgentDockShapeRect, AgentDockVoice } from "../agent-dock/AgentDock";
import {
  type AgentDockChatAnswers,
  AgentDockChatLog,
  type AgentDockChatModel,
  type AgentDockPendingMessage,
  pendingMessageDelivered,
} from "../agent-dock/AgentDockChatLog";
import { AgentAvatar } from "../agents/AgentAvatar";
import { ComposerEditor } from "../conversation/ComposerEditor";
import type { SendShortcut } from "../conversation/send-shortcut";
import { ComposerVoiceControls, type VoicePhase } from "../conversation/VoiceRecordingMorph";
import { SIDEBAR_WAIT_TITLE } from "../sidebar/sidebar-filtering";

/** The bar grows into the chat, and follows its content, on this move. */
const RESIZE_MS = 260;
/** The page fades the bar out in 120 ms, and main hides its window after 140 ms. */
const COLLAPSE_DELAY_MS = 200;
const RESIZE_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
/** There is one recording at a time. The draft goes along when the user changes the agent. */
const VOICE_KEY = "quick-chat";

const EMPTY_CHAT: AgentDockChatModel = { messages: [], working: false, wait: null };

export interface QuickChatProps {
  open: boolean;
  /** Changes at each opening: the bar is one row again and takes the focus. */
  openCount: number;
  /** Changes when the window loses the focus. A bar that the user did not use yet closes. */
  blurRequest?: number | undefined;
  /** Changes when the user signed out: the text and the messages of that user go. */
  resetCount?: number | undefined;
  agents: ComposerAgent[];
  /** The last used agent. */
  agentId: string | null;
  /** The chat of an agent, or null while its owner loads it. */
  chat: (agentId: string) => AgentDockChatModel | null;
  picker: ScreenPickerSupport;
  picking: boolean;
  picks: readonly QuickChatPick[];
  pickError: QuickChatPickError | null;
  /** The picker finds only whole windows, so the bar offers the permission for the items in them. */
  windowsOnly?: boolean | undefined;
  onDismissWindowsOnly?: (() => void) | undefined;
  sendShortcut?: SendShortcut | undefined;
  /** The bar shows a microphone only when it is set. */
  voice?: AgentDockVoice | undefined;
  answers?: AgentDockChatAnswers | undefined;
  onSelectAgent: (agentId: string) => void;
  /** Sends the message with the picks. A retry has the same `messageId`. The error is text for the user. */
  onSend: (message: {
    agentId: string;
    text: string;
    pickIds: string[];
    messageId: string;
  }) => Promise<{ error: string } | undefined>;
  /** The bar grew into the chat, or is one row again. */
  onExpandedChange?: ((expanded: boolean) => void) | undefined;
  onStartPick: () => void;
  onStopPick: () => void;
  onRemovePick: (pickId: string) => void;
  onOpenPermission: (permission: keyof ScreenPickerPermissions) => void;
  onOpenInApp: (agentId: string) => void;
  onOpenLink: (url: string) => void;
  onClose: () => void;
  /** The place of the bar in the window, at its largest while its height moves. */
  onShapeChange?: ((shape: AgentDockShapeRect) => void) | undefined;
}

/** A message of this bar. A failed one stays with its agent and its picks until the user sends or changes it. */
interface QuickChatPendingMessage extends AgentDockPendingMessage {
  messageId: string;
  pickIds: string[];
  /** The host has it. */
  sent: boolean;
}

interface QuickChatStore {
  draft: string;
  /** The agent that the user chose here, until its owner has it too, so the new name shows at once. */
  chosen: string | null;
  /** The bar is a chat. It stays one until the next opening. */
  expanded: boolean;
  pending: Record<string, QuickChatPendingMessage[]>;
  sending: boolean;
  /** Why a recording failed. */
  error: string | null;
  focus: number;
}

let pendingKey = 0;

export function QuickChat(props: QuickChatProps) {
  const { t } = useText();
  const [state, setState] = createStore<QuickChatStore>({
    draft: "",
    chosen: null,
    expanded: false,
    pending: {},
    sending: false,
    error: null,
    focus: 0,
  });
  /** The user sent a message in this opening, so the chat stays when another app takes the focus. */
  let sentHere = false;

  const agent = createMemo(() => {
    const byId = (id: string | null) => (id ? props.agents.find((item) => item.id === id) : undefined);
    return byId(state.chosen) ?? byId(props.agentId);
  });
  const agentId = createMemo(() => agent()?.id ?? null);
  const loadedChat = createMemo(() => {
    const id = agentId();
    return id ? props.chat(id) : null;
  });
  const chat = () => loadedChat() ?? EMPTY_CHAT;
  const pending = () => state.pending[agentId() ?? ""] ?? [];
  const name = () => agent()?.name ?? "";
  /** The picks of no message yet. The picks of a message that goes out, or that failed, show in the chat. */
  const chips = createMemo(() => {
    const held = new Set(
      Object.values(state.pending).flatMap((messages) => messages.flatMap(({ pickIds }) => pickIds)),
    );
    return props.picks.filter((pick) => !held.has(pick.id));
  });
  /** An agent that is not on screen and did not get its message. */
  const failedElsewhere = createMemo(() =>
    props.agents.find(
      ({ id }) => id !== agentId() && state.pending[id]?.some((message) => message.failed !== undefined),
    ),
  );
  const busy = () => {
    const current = chat();
    return (
      Boolean(
        current.working || current.wait || current.approval || current.prompt || current.takeover || current.usageLimit,
      ) || pending().some((message) => message.failed !== undefined)
    );
  };
  const focusComposer = () =>
    setState((draft) => {
      draft.focus += 1;
    });

  createEffect(
    () => props.agentId,
    (id) =>
      setState((draft) => {
        if (draft.chosen === id) draft.chosen = null;
      }),
  );
  // A memo: other news of the owner, such as a new pick, is not an opening.
  const openCount = createMemo(() => props.openCount);
  createEffect(
    () => ({ openCount: openCount(), expanded: untrack(busy) }),
    ({ expanded }) => {
      sentHere = false;
      showAtOnce();
      setState((draft) => {
        draft.expanded = expanded;
        draft.error = null;
        draft.focus += 1;
      });
    },
  );
  createEffect(
    () => props.open && busy(),
    (grow) => {
      if (grow)
        setState((draft) => {
          draft.expanded = true;
        });
    },
  );
  /* A bar that nobody used gets out of the way, as a menu does. A draft, a pick, a recording or a sent
     message keeps it. */
  const blurRequest = createMemo(() => props.blurRequest ?? 0);
  createEffect(
    () => {
      const request = blurRequest();
      return {
        request,
        unused: untrack(
          () =>
            props.open &&
            !props.picking &&
            chips().length === 0 &&
            state.draft.trim() === "" &&
            (props.voice?.phase ?? "idle") === "idle",
        ),
      };
    },
    ({ request, unused }) => {
      if (request > 0 && unused && !sentHere) props.onClose();
    },
  );
  /* One row again after the fade, so a hidden chat draws nothing. */
  createEffect(
    () => props.open,
    (open) => {
      if (open) return;
      const timer = setTimeout(
        () =>
          setState((draft) => {
            draft.expanded = false;
          }),
        COLLAPSE_DELAY_MS,
      );
      return () => clearTimeout(timer);
    },
  );
  createEffect(
    () => props.open && state.expanded,
    (expanded) => props.onExpandedChange?.(expanded),
  );
  const resetCount = createMemo(() => props.resetCount ?? 0);
  createEffect(resetCount, (count) => {
    if (count === 0) return;
    setState((draft) => {
      draft.draft = "";
      draft.chosen = null;
      draft.pending = {};
      draft.error = null;
    });
  });
  /* The words of a recording go into the draft, which stays for the next opening. The phase counts too: a
     microphone can open just after the bar closed. */
  createEffect(
    () => !props.open && props.voice?.phase === "recording",
    (stop) => {
      if (stop) props.voice?.onFinish();
    },
  );

  function choose(id: string): void {
    setState((draft) => {
      draft.chosen = id;
      draft.error = null;
      draft.focus += 1;
    });
    props.onSelectAgent(id);
  }

  async function send(value = state.draft): Promise<void> {
    const id = agentId();
    const text = value.trim();
    const picks = chips();
    if (!id || state.sending || (!text && picks.length === 0)) return;
    // Only what the chips show. Main has the rest, and the copy of the host brings it.
    const screen = serializeScreenContext(
      picks.map(({ appName, title }) => ({
        appName,
        windowTitle: title,
        pageTitle: null,
        pageUrl: null,
        selectedText: null,
      })),
    );
    const message: QuickChatPendingMessage = {
      key: ++pendingKey,
      text,
      messageId: crypto.randomUUID(),
      after: chat().messages.at(-1)?.id ?? null,
      screen: screen || undefined,
      pickIds: picks.map((pick) => pick.id),
      sent: false,
    };
    setState((draft) => {
      draft.draft = "";
      draft.error = null;
      draft.expanded = true;
      draft.pending[id] = [...(draft.pending[id] ?? []), message];
    });
    await deliver(id, message);
  }

  /** Sends a message, or sends a failed one again. */
  async function deliver(id: string, { key, text, pickIds, messageId }: QuickChatPendingMessage): Promise<void> {
    sentHere = true;
    const update = (change: (message: QuickChatPendingMessage) => void) => (draft: QuickChatStore) => {
      const message = draft.pending[id]?.find((item) => item.key === key);
      if (message) change(message);
    };
    setState((draft) => {
      draft.sending = true;
      update((message) => {
        message.failed = undefined;
      })(draft);
    });
    const result = await props.onSend({ agentId: id, text, pickIds: [...pickIds], messageId });
    setState((draft) => {
      draft.sending = false;
      update((message) => {
        if (result) message.failed = result.error;
        else message.sent = true;
      })(draft);
    });
  }

  /** The words and the picks of a failed message go back to the input. */
  function edit(id: string, key: number): void {
    const message = state.pending[id]?.find((item) => item.key === key);
    if (!message) return;
    setState((draft) => {
      draft.pending[id] = (draft.pending[id] ?? []).filter((item) => item.key !== key);
      draft.draft = [message.text, draft.draft].filter(Boolean).join("\n");
      draft.focus += 1;
    });
  }

  /* A message leaves `pending` when its copy from the host is in the chat. The host can also have a failed
     one, when only its answer was lost. A chat that does not show has no messages here, so what the host
     took leaves at once: its copy can be too old for the next page of the chat. */
  createEffect(
    () => {
      const shown = props.open ? agentId() : null;
      const messages = chat().messages;
      return Object.entries(state.pending).flatMap(([id, items]) =>
        items
          .filter((item) =>
            id === shown
              ? (item.sent || item.failed !== undefined) && pendingMessageDelivered(item, messages)
              : item.sent,
          )
          .map((item) => ({ key: item.key, unusedPicks: item.sent ? [] : [...item.pickIds] })),
      );
    },
    (delivered) => {
      if (delivered.length === 0) return;
      const keys = new Set(delivered.map(({ key }) => key));
      for (const pickId of delivered.flatMap(({ unusedPicks }) => unusedPicks)) props.onRemovePick(pickId);
      setState((draft) => {
        for (const [id, items] of Object.entries(draft.pending))
          draft.pending[id] = items.filter((item) => !keys.has(item.key));
      });
    },
  );

  const voicePhase = (): VoicePhase => props.voice?.phase ?? "idle";
  const recording = () => voicePhase() === "recording";
  const transcribing = () => voicePhase() === "transcribing";
  function submit(): void {
    // Return in the fade of a bar that closes.
    if (!props.open) return;
    if (recording()) props.voice?.onSend();
    else if (!transcribing()) void send();
  }
  function startVoice(): void {
    props.voice?.onStart({
      seatKey: VOICE_KEY,
      draft: () => state.draft,
      setDraft: (text) =>
        setState((draft) => {
          draft.draft = text;
        }),
      send: (text) => void send(text),
      showError: (message) =>
        setState((draft) => {
          draft.error = message;
        }),
      focus: focusComposer,
    });
  }

  /** Escape goes to an open menu or mention list first, then ends the pointing, then closes the bar. */
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || !props.open) return;
    if (document.querySelector(".ui-action-menu, .mention-picker")) return;
    event.preventDefault();
    if (recording()) props.voice?.onCancel();
    else if (props.picking) props.onStopPick();
    else props.onClose();
  };

  /* The height follows the content: the bar grows into the chat and with each message. The top edge stays,
     and the composer stays at the lower edge. */
  let card: HTMLElement | undefined;
  let motion: Animation | undefined;
  let painted = 0;
  /** An opening shows its first height with no move from the last one. */
  let instant = true;
  function showAtOnce(): void {
    instant = true;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        instant = false;
      }),
    );
  }
  function reportShape(height: number): void {
    if (!card) return;
    props.onShapeChange?.({ x: card.offsetLeft, y: card.offsetTop, width: card.offsetWidth, height });
  }
  function fitHeight(): void {
    if (!card) return;
    const from = motion ? card.offsetHeight : painted;
    motion?.cancel();
    motion = undefined;
    card.removeAttribute("data-resizing");
    card.style.height = "";
    const to = card.offsetHeight;
    // New content does not change this height: the next call does, with a move.
    card.style.height = `${to}px`;
    painted = to;
    if (instant || from <= 0 || Math.abs(to - from) < 1 || prefersReducedMotion()) {
      reportShape(to);
      return;
    }
    // The messages take their last height at once, and the input moves over them with the lower edge.
    const log = card.querySelector<HTMLElement>(".agent-dock-log");
    if (log) card.style.setProperty("--quick-chat-log-height", `${log.offsetHeight}px`);
    card.setAttribute("data-resizing", "");
    reportShape(Math.max(from, to));
    const current = card.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: RESIZE_MS,
      easing: RESIZE_EASE,
    });
    motion = current;
    current.addEventListener("finish", () => {
      if (motion !== current) return;
      motion = undefined;
      card?.removeAttribute("data-resizing");
      reportShape(to);
    });
  }
  // The parts, not the card: the move changes the height of the card itself.
  let frame = 0;
  const sizes = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fitHeight);
  });
  // New text is measured before the browser draws it, so the log does not scroll for one frame first.
  const texts = new MutationObserver(fitHeight);
  let content: Element | null = null;
  createEffect(
    () => state.expanded,
    () => {
      if (content) sizes.unobserve(content);
      content = card?.querySelector(".agent-dock-messages-content") ?? null;
      if (content) sizes.observe(content);
      fitHeight();
    },
  );
  onSettled(() => {
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  });
  onCleanup(() => {
    sizes.disconnect();
    texts.disconnect();
    cancelAnimationFrame(frame);
    motion?.cancel();
  });

  function sendButton() {
    const label = () => (recording() ? t("composer.send.voice") : t("agent.dock.send"));
    return (
      <Button
        type="submit"
        variant="ghost"
        class="voice-button"
        aria-label={label()}
        title={label()}
        disabled={
          !recording() && (state.sending || transcribing() || !agent() || (!state.draft.trim() && chips().length === 0))
        }
      >
        <ArrowUp aria-hidden="true" />
      </Button>
    );
  }

  const placeholder = () =>
    agent()
      ? t("composer.placeholder.message", { name: name() })
      : t(props.agents.length > 0 ? "quickChat.agent.nonePlaceholder" : "quickChat.agent.none");
  const permission = (): keyof ScreenPickerPermissions | null => {
    if (props.pickError === "permission-screen") return "screen";
    if (props.pickError === "permission-accessibility" || (props.picking && props.windowsOnly)) return "accessibility";
    return null;
  };
  const switcher = () => (
    <Show when={agent()}>
      {(shown) => (
        <QuickChatAgentMenu
          agent={shown()}
          agents={props.agents}
          status={
            state.expanded
              ? chat().wait
                ? t(SIDEBAR_WAIT_TITLE[chat().wait ?? "question"])
                : chat().working
                  ? t("agent.dock.working")
                  : shown().title
              : undefined
          }
          shown={props.open}
          onSelect={choose}
          onClose={focusComposer}
        />
      )}
    </Show>
  );

  return (
    <section
      ref={(element) => {
        card = element;
        texts.observe(element, { childList: true, characterData: true, subtree: true });
      }}
      class="quick-chat"
      aria-label={t("quickChat.label")}
      data-open={props.open ? "" : undefined}
      data-expanded={state.expanded ? "" : undefined}
      data-loading={agent() && loadedChat() === null ? "" : undefined}
    >
      <Show when={state.expanded && agent()}>
        {(shown) => (
          <>
            <header class="quick-chat-header">
              {switcher()}
              <span class="quick-chat-header-space" />
              <IconButton
                label={t("quickChat.openInApp")}
                variant="ghost"
                class="agent-dock-icon"
                onClick={() => props.onOpenInApp(shown().id)}
              >
                <Maximize2 aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t("common.close")}
                variant="ghost"
                class="agent-dock-icon"
                onClick={() => props.onClose()}
              >
                <X aria-hidden="true" />
              </IconButton>
            </header>
            {/* Another agent starts its log at the end. */}
            <Show when={agentId()} keyed>
              {(id) => (
                <AgentDockChatLog
                  name={name()}
                  agent={agent()}
                  chat={chat()}
                  pending={pending()}
                  onRetryPending={(key) => {
                    const message = pending().find((item) => item.key === key);
                    if (message && !state.sending) void deliver(id, message);
                    focusComposer();
                  }}
                  onEditPending={(key) => edit(id, key)}
                  agents={props.agents}
                  onSelectAgent={(mentioned) => props.onOpenInApp(mentioned)}
                  onOpenLink={(url) => props.onOpenLink(url)}
                  onOpenInMain={() => props.onOpenInApp(id)}
                  answers={props.answers}
                />
              )}
            </Show>
          </>
        )}
      </Show>

      <div class="quick-chat-foot" ref={(element) => sizes.observe(element)}>
        <Show when={chips().length > 0}>
          <ul class="quick-chat-picks" aria-label={t("quickChat.picks.label")}>
            <For each={chips()}>
              {(pick) => (
                <QuickChatPickChip
                  pick={pick}
                  onRemove={() => {
                    props.onRemovePick(pick.id);
                    focusComposer();
                  }}
                />
              )}
            </For>
          </ul>
        </Show>
        <Show when={permission()}>
          {(missing) => (
            <div class="quick-chat-permission" role="alert">
              <span class="quick-chat-permission-icon" aria-hidden="true">
                <MousePointerClick />
              </span>
              <div class="quick-chat-permission-text">
                <p>
                  {t(missing() === "screen" ? "quickChat.permission.screen" : "quickChat.permission.accessibility")}
                </p>
                <Show when={missing() === "screen"}>
                  <p>{t("quickChat.permission.restart")}</p>
                </Show>
              </div>
              <Button variant="secondary" size="sm" onClick={() => props.onOpenPermission(missing())}>
                {t("quickChat.permission.open")}
              </Button>
              <Show when={missing() === "accessibility" ? props.onDismissWindowsOnly : undefined}>
                {(dismiss) => (
                  <IconButton
                    label={t("common.close")}
                    variant="ghost"
                    class="agent-dock-icon"
                    onClick={() => dismiss()()}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                )}
              </Show>
            </div>
          )}
        </Show>
        <Show when={props.pickError === "failed" || props.pickError === "limit"}>
          <div class="quick-chat-error" role="alert">
            <p>
              {props.pickError === "limit"
                ? t("quickChat.pickError.limit", { count: QUICK_CHAT_LIMITS.picks })
                : t("quickChat.pickError.failed")}
            </p>
            <Show when={props.pickError === "failed"}>
              <Button variant="ghost" size="sm" onClick={() => props.onStartPick()}>
                {t("common.retry")}
              </Button>
            </Show>
          </div>
        </Show>
        <Show when={state.error}>
          {(error) => (
            <div class="quick-chat-error" role="alert">
              <p>{error()}</p>
            </div>
          )}
        </Show>
        <Show when={failedElsewhere()}>
          {(other) => (
            <div class="quick-chat-error" role="alert">
              <p>{t("quickChat.sendFailed", { name: other().name })}</p>
              <Button variant="ghost" size="sm" onClick={() => choose(other().id)}>
                {t("common.open")}
              </Button>
            </div>
          )}
        </Show>
        {/* The mention list hangs from the composer inside its `.composer-wrap`. */}
        <div class="composer-wrap quick-chat-composer-wrap">
          <form
            class="composer quick-chat-composer"
            data-compact=""
            data-small=""
            onSubmit={(event: SubmitEvent) => {
              event.preventDefault();
              submit();
            }}
          >
            <Show when={!state.expanded}>{switcher()}</Show>
            <div class="composer-input-label">
              <ComposerEditor
                agentId={undefined}
                agents={props.agents}
                value={state.draft}
                placeholder={placeholder()}
                ariaLabel={placeholder()}
                disabled={transcribing() || !agent()}
                focusRequest={state.focus}
                sendShortcut={props.sendShortcut}
                dictation={{ text: props.voice?.liveText ?? "", final: transcribing() }}
                onValueChange={(value) =>
                  setState((draft) => {
                    draft.draft = value;
                  })
                }
                onSubmit={submit}
              />
            </div>
            <div class="composer-primary-actions">
              <Show when={props.picker !== "unsupported" && !recording()}>
                <IconButton
                  type="button"
                  variant="ghost"
                  label={t(props.picking ? "quickChat.point.stop" : "quickChat.point.start")}
                  class="quick-chat-point"
                  aria-pressed={props.picking ? "true" : "false"}
                  onClick={() => {
                    if (props.picking) props.onStopPick();
                    else props.onStartPick();
                    // The user types about the parts while the pointer picks them.
                    focusComposer();
                  }}
                >
                  <MousePointerClick aria-hidden="true" />
                </IconButton>
              </Show>
              <Show when={props.voice} fallback={sendButton()}>
                {(voice) => (
                  <ComposerVoiceControls
                    phase={voice().phase}
                    levels={voice().levels}
                    elapsedSeconds={voice().elapsedSeconds}
                    modelProgress={voice().modelProgress}
                    blocked={!agent()}
                    onStart={startVoice}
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
    </section>
  );
}

/** A pointer that moves less than this between press and release is a click, not a drag into the menu. */
const CLICK_DISTANCE = 6;

/** The agent of the chat, and the menu that changes it. Typing in the menu filters the agents. */
function QuickChatAgentMenu(props: {
  agent: ComposerAgent;
  agents: ComposerAgent[];
  /** The second line under the name, in the chat. */
  status: string | undefined;
  /** The bar is open. Its menu closes with it. */
  shown: boolean;
  onSelect: (agentId: string) => void;
  onClose: () => void;
}) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  createEffect(
    () => props.shown,
    (shown) => {
      if (!shown) setOpen(false);
    },
  );
  const [query, setQuery] = createSignal("");
  const matches = createMemo(() => {
    const text = query().trim().toLocaleLowerCase();
    return text ? props.agents.filter((agent) => agent.name.toLocaleLowerCase().includes(text)) : props.agents;
  });
  const fades = createScrollFades();
  onCleanup(() => fades.stop());
  const search = createMenuSearch({
    row: '[role="menuitem"]:not([data-disabled])',
    // Enter chooses the first match.
    enter: () => query().trim() !== "",
  });
  // The menu opens on the press and lies over its button until it has its place. The end of that same
  // press must not choose the agent that is under it.
  let press: { x: number; y: number } | null = null;
  function endPress(event: PointerEvent) {
    const start = press;
    press = null;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < CLICK_DISTANCE) event.stopPropagation();
  }
  return (
    <DropdownMenu.Root
      placement="bottom-start"
      gutter={props.status === undefined ? 16 : 8}
      open={open()}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setQuery("");
      }}
    >
      <DropdownMenu.Trigger
        class="quick-chat-agent"
        onPointerDown={(event: PointerEvent) => {
          press = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={() => {
          press = null;
        }}
        aria-label={t("quickChat.agent.switch", { name: props.agent.name })}
      >
        <AgentAvatar agent={props.agent} motion="idle" class="quick-chat-avatar" />
        <span class="quick-chat-agent-text">
          <strong>{props.agent.name}</strong>
          <Show when={props.status}>{(status) => <span>{status()}</span>}</Show>
        </span>
        <ChevronDown aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {/* The add menu of the agent dock has the same search field and rows. */}
        <DropdownMenu.Content
          ref={(element: HTMLElement) => element.addEventListener("pointerup", endPress, { capture: true })}
          class="agent-dock-add-menu agent-dock-add-menu-search quick-chat-agent-menu"
          onOpenAutoFocus={search.onOpenAutoFocus}
          onFocusIn={search.onFocusIn}
          onCloseAutoFocus={(event: Event) => {
            // The input gets the focus, and not the button of the menu.
            event.preventDefault();
            props.onClose();
          }}
        >
          <div class="ui-search-select-search agent-dock-add-search">
            <Search aria-hidden="true" />
            <Input
              ref={search.bindField}
              class="ui-search-select-input agent-dock-add-search-input"
              aria-label={t("quickChat.agent.search")}
              placeholder={t("quickChat.agent.search")}
              autocomplete="off"
              spellcheck={false}
              value={query()}
              onValueChange={(value) => {
                setQuery(value);
                fades.remeasure();
              }}
              onKeyDown={search.onFieldKey}
            />
          </div>
          <div
            class={["agent-dock-add-list", fades.classes()]}
            ref={(element) => {
              search.bindList(element);
              fades.bind(element);
            }}
            onScroll={fades.measure}
          >
            <For
              each={matches()}
              fallback={
                <DropdownMenu.Item class="agent-dock-add-empty" disabled>
                  {t("quickChat.agent.noMatch", { query: query().trim() })}
                </DropdownMenu.Item>
              }
            >
              {(agent) => (
                <DropdownMenu.Item onSelect={() => props.onSelect(agent.id)}>
                  <AgentAvatar agent={agent} motion="idle" class="agent-dock-menu-avatar" />
                  <span class="quick-chat-menu-name">{agent.name}</span>
                  <Show when={agent.id === props.agent.id}>
                    <Check class="quick-chat-menu-check" aria-hidden="true" />
                  </Show>
                </DropdownMenu.Item>
              )}
            </For>
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** One picked part of the screen. Its tooltip says what goes to the agent before the user sends it. */
function QuickChatPickChip(props: { pick: QuickChatPick; onRemove: () => void }) {
  const { t, format } = useText();
  const title = () => props.pick.title ?? (props.pick.kind === "region" ? t("quickChat.picks.region") : null);
  const parts = () => {
    const { includes } = props.pick;
    return format.list([
      t("quickChat.picks.picture"),
      t("quickChat.picks.appName"),
      ...(includes.windowTitle ? [t("quickChat.picks.windowTitle")] : []),
      ...(includes.page ? [t("quickChat.picks.page")] : []),
      ...(includes.selectedText ? [t("quickChat.picks.selectedText")] : []),
    ]);
  };
  const about = () =>
    props.pick.pending ? t("quickChat.picks.pending") : t("quickChat.picks.sendsWith", { parts: parts() });
  return (
    <li
      class="quick-chat-pick"
      data-pending={props.pick.pending ? "" : undefined}
      aria-busy={props.pick.pending ? "true" : "false"}
    >
      <LabelTooltip content={about()} class="quick-chat-pick-about">
        <LabelTooltipTrigger as="span" class="quick-chat-pick-body">
          <Show when={props.pick.iconUrl} fallback={<Monitor class="quick-chat-pick-icon" aria-hidden="true" />}>
            {(url) => <img class="quick-chat-pick-icon" src={url()} alt="" />}
          </Show>
          <span class="quick-chat-pick-text">
            <strong>{props.pick.appName}</strong>
            <Show when={title()}>{(shown) => <span>{shown()}</span>}</Show>
          </span>
          <Show
            when={props.pick.previewUrl}
            fallback={
              <Show when={props.pick.pending}>
                <span class="quick-chat-pick-preview" />
              </Show>
            }
          >
            {(url) => <img class="quick-chat-pick-preview" src={url()} alt="" />}
          </Show>
          <span class="agent-dock-sr">{about()}</span>
        </LabelTooltipTrigger>
      </LabelTooltip>
      <Button
        variant="ghost"
        class="quick-chat-pick-remove"
        aria-label={t("quickChat.picks.remove", { name: props.pick.appName })}
        onClick={() => props.onRemove()}
      >
        <X aria-hidden="true" />
      </Button>
    </li>
  );
}
