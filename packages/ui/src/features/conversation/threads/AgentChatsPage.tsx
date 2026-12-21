import { Button, Input, Search, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, createUniqueId } from "solid-js";
import { AgentSessions, type AgentSessionsProps } from "./AgentSessions";

export interface AgentChatsPageProps {
  /** The name of the bot, as the title of the page. */
  name: string;
  /** The chats of the bot and their actions, as the Chats tab gets them. */
  sessions: AgentSessionsProps;
  /** Closes the page. A click on a chat, the close button and Escape call it. */
  onClose: () => void;
}

/**
 * All chats of one bot, as a page over the chat: the name, the number of chats, a search field, and the
 * list of the Chats tab. A click on a chat opens it and closes the page.
 */
export function AgentChatsPage(props: AgentChatsPageProps) {
  const { t } = useText();
  const titleId = createUniqueId();
  const [query, setQuery] = createSignal("");
  const count = () =>
    props.sessions.sessions.filter((session) => session.kind !== "draft").length + props.sessions.archived.length;
  const sessions = (): AgentSessionsProps => ({
    ...props.sessions,
    onOpen: (id) => {
      props.sessions.onOpen(id);
      props.onClose();
    },
    onRestore: (id) => {
      props.sessions.onRestore(id);
      props.onClose();
    },
  });
  return (
    <section
      // The page takes the focus when it opens, so Escape closes it. The search field does not take it:
      // a focused field shows its ring before the user goes to it.
      ref={(page: HTMLElement) => requestAnimationFrame(() => page.focus({ preventScroll: true }))}
      tabindex={-1}
      class="agent-chats-page"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        // The first Escape clears the search text, the next one closes the page.
        if (event.target instanceof HTMLInputElement && event.target.type === "search" && query()) setQuery("");
        else props.onClose();
      }}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        class="agent-chats-page-close"
        aria-label={t("common.close")}
        title={t("common.close")}
        onClick={() => props.onClose()}
      >
        <X aria-hidden="true" />
      </Button>
      <div class="agent-chats-page-column">
        <header class="agent-chats-page-header">
          <h1 id={titleId} class="agent-chats-page-title" dir="auto">
            {props.name}
          </h1>
          <p class="agent-chats-page-meta">{t("conversation.chats.count", { count: count() })}</p>
        </header>
        <label class="agent-chats-page-search">
          <Search aria-hidden="true" />
          <Input
            type="search"
            size="md"
            value={query()}
            onValueChange={setQuery}
            placeholder={t("conversation.chats.search")}
            aria-label={t("conversation.chats.search")}
          />
        </label>
        <AgentSessions {...sessions()} query={query()} layout="page" />
      </div>
    </section>
  );
}
