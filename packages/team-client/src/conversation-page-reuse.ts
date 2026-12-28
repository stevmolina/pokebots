import { CHAT_HISTORY_ROUTES } from "@pokebots/contracts/team-protocol/chat-history-v1";
import { CONTEXT_RESET_ROUTES } from "@pokebots/contracts/team-protocol/context-reset-v1";
import {
  CONVERSATION_PAGE_REUSE_CAPABILITY,
  isLatestAgentPage,
  isPageTag,
} from "@pokebots/contracts/team-protocol/conversation-page-reuse-v1";
import { MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { decodeTeamProtocolV2Json, type TeamProtocolV2Json } from "@pokebots/contracts/team-protocol/v2";

interface HeldPage {
  path: string;
  tag: string;
  text: string;
}

// One wire page in memory per live connection. Serialize before the adapter gives mutable data to
// callers. A request keeps its own reference so concurrent replies cannot substitute another page.
export class ConversationPageReuse {
  #held: HeldPage | null = null;

  #generation = 0;
  #expiry: ReturnType<typeof setTimeout> | undefined;

  clear(): void {
    this.#generation++;
    this.#held = null;
    clearTimeout(this.#expiry);
    this.#expiry = undefined;
  }

  begin(method: string, path: string, capabilities: readonly string[] | undefined) {
    if (
      method === "DELETE" ||
      path === MESSAGE_DELETE_ROUTES.agent ||
      path === CHAT_HISTORY_ROUTES.agentDelete ||
      path === CONTEXT_RESET_ROUTES.clear
    )
      this.clear();
    if (!isLatestAgentPage(method, path) || !capabilities?.includes(CONVERSATION_PAGE_REUSE_CAPABILITY)) return null;
    if (this.#held && this.#held.path !== path) this.clear();
    const held = this.#held;
    const generation = ++this.#generation;
    return {
      pageTag: held?.tag ?? "",
      restore: (status: number, body: TeamProtocolV2Json, pageTag: unknown, samePage: unknown): TeamProtocolV2Json => {
        if (status !== 200) {
          if (this.#generation === generation) this.clear();
          return body;
        }
        if (samePage !== undefined) {
          if (
            !held ||
            samePage !== held.tag ||
            pageTag !== undefined ||
            !body ||
            typeof body !== "object" ||
            Array.isArray(body) ||
            Object.keys(body).some((key) => key !== "readState")
          )
            throw new Error("Invalid conversation page reference.");
          const page = decodeTeamProtocolV2Json(JSON.parse(held.text));
          if (!page || typeof page !== "object" || Array.isArray(page)) throw new Error("Invalid conversation page.");
          return { ...page, ...body };
        }
        if (this.#generation !== generation) return body;
        this.clear();
        if (
          isPageTag(pageTag) &&
          body &&
          typeof body === "object" &&
          !Array.isArray(body) &&
          Array.isArray(body.messages)
        ) {
          const { readState: _readState, ...page } = body;
          this.#held = { path, tag: pageTag, text: JSON.stringify(page) };
          this.#expiry = setTimeout(() => this.clear(), 60_000);
        }
        return body;
      },
    };
  }
}
export type PageRead = ReturnType<ConversationPageReuse["begin"]>;
