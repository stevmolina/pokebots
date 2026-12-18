import { Button, Popover } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { MAIN_THREAD_ID } from "../conversation/threads/thread-types";
import { sidebarMessageTime } from "./sidebar-filtering";
import { useSidebarScope } from "./sidebar-scope";
import type { SidebarAgentThreads } from "./sidebar-types";

type Messages = readonly { mine: boolean; text: string }[];

export function ThreadPreviewCard(props: {
  agentId: string;
  taskId: string;
  title: string;
  updatedAt?: string | undefined;
  model: SidebarAgentThreads | undefined;
  onOpen: () => void;
  onKeep?: () => void;
  onLeave?: () => void;
  class?: string;
  child?: boolean;
  style?: JSX.CSSProperties;
  children: JSX.Element;
}) {
  const { t, format } = useText();
  const scope = useSidebarScope();
  const [anchor, setAnchor] = createSignal<HTMLElement>();
  const [scrollable, setScrollable] = createSignal(false);
  let observer: ResizeObserver | undefined;
  const measure = (element: HTMLDivElement) => {
    if (typeof ResizeObserver === "undefined") return;
    observer?.disconnect();
    observer = new ResizeObserver(() => setScrollable(element.scrollHeight > element.clientHeight));
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
  };
  const [messages, setMessages] = createSignal<Messages | "loading" | "error">("loading");
  let timer: ReturnType<typeof setTimeout>;
  let generation = 0;
  const keep = () => clearTimeout(timer);
  const close = () => {
    keep();
    generation++;
    observer?.disconnect();
    observer = undefined;
    setAnchor(undefined);
    setMessages("loading");
    setScrollable(false);
  };
  const leave = () => {
    keep();
    timer = setTimeout(close, 160);
  };
  const enter = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (event.pointerType === "touch" || props.taskId === MAIN_THREAD_ID) return;
    keep();
    if (anchor() || !props.model?.preview) return;
    const target = event.currentTarget;
    timer = setTimeout(async () => {
      const request = props.model?.preview?.(props.agentId, props.taskId);
      if (!request) return;
      const token = ++generation;
      setMessages("loading");
      setAnchor(target);
      try {
        const result = await request;
        if (token === generation) setMessages(result);
      } catch {
        if (token === generation) setMessages("error");
      }
    }, 180);
  };
  createEffect(() => [props.agentId, props.taskId], close);
  onCleanup(close);
  const rows = () => {
    const value = messages();
    return typeof value === "string" ? [] : value;
  };
  return (
    <li
      class={props.class}
      data-child={props.child ? "" : undefined}
      style={props.style}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onPointerDown={close}
    >
      {props.children}
      <Show when={anchor()}>
        <Popover.Root
          open={!!anchor()}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          anchorRef={anchor}
          placement="right"
          gutter={6}
          modal={false}
          overlap
        >
          <Popover.Portal>
            <Popover.Content
              class="ui-action-menu sidebar-chat-preview"
              aria-label={props.title}
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => event.preventDefault()}
              onPointerEnter={() => {
                keep();
                props.onKeep?.();
              }}
              onPointerLeave={() => {
                leave();
                props.onLeave?.();
              }}
            >
              <header>
                <Show when={scope.props.agents.find((agent) => agent.id === props.agentId)}>
                  {(agent) => <AgentAvatar agent={agent()} motion="idle" />}
                </Show>
                <strong dir="auto">{props.title}</strong>
                <Show when={props.updatedAt}>{(date) => <small>{sidebarMessageTime(date(), format)}</small>}</Show>
              </header>
              <div class="sidebar-preview-scroll" ref={measure}>
                <div>
                  <For
                    each={rows()}
                    fallback={
                      <p>
                        {messages() === "loading"
                          ? t("conversation.direct.loading")
                          : messages() === "error"
                            ? t("app.errorStatus.messageLoad")
                            : t("sidebar.channel.noMessages")}
                      </p>
                    }
                  >
                    {(message) => (
                      <p dir="auto" data-mine={message.mine ? "" : undefined}>
                        {message.text}
                      </p>
                    )}
                  </For>
                </div>
              </div>
              <footer>
                <Button
                  variant="ghost"
                  onClick={() => {
                    close();
                    props.onOpen();
                  }}
                >
                  {t("chat.marker.openRoutineThread")} ↗
                </Button>
                <Show when={scrollable()}>
                  <small>↑ {t("chat.scrollRail.earlier")}</small>
                </Show>
              </footer>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </Show>
    </li>
  );
}
