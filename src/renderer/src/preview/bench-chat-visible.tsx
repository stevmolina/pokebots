// The page of the `chat` phase of `bun run perf:web` (`scripts/web-client-perf-chat.ts`). It shows the web
// client (`?surface=web`) or the desktop app with a joined server open (`?surface=desktop`) over the host of
// `bench-chat-host.ts`. The script reads the driver from `globalThis.pokebotsChatBench`.
import type { ConversationPage, PokebotsDesktopApi, ResponseStyle, ServerSummary } from "@pokebots/contracts/ipc";
import { previewBytes } from "@pokebots/team-client/conversation-preview";
import { Toaster } from "@pokebots/ui";
import { render } from "@solidjs/web";
import { rememberServerPersonality } from "../features/servers/server-personality";
import { createChatBenchHost } from "./bench-chat-host";
import { mockAccountCatalogFetch } from "./mock-account-catalog";
import { mockWebRuntimeFor } from "./mock-web-runtime";

const query = new URLSearchParams(window.location.search);
const surface = query.get("surface") === "desktop" ? "desktop" : "web";
const responseStyle: ResponseStyle = query.get("style") === "natural" ? "natural" : "classic";
const number = (name: string, fallback: number) => Number(query.get(name) ?? fallback);

const host = createChatBenchHost({
  agents: number("agents", 40),
  messageCharacters: number("messageCharacters", 600),
  content: query.get("content") === "markdown" ? "markdown" : "plain",
  roundTripMs: number("roundTripMs", 0),
  bitsPerSecond: number("bitsPerSecond", 256_000),
});
const root = document.getElementById("root");
if (!root) throw new Error("The bench page has no root.");

/** Null as on a host without the capability, which gets no request. */
const previews =
  query.get("previews") === "no"
    ? null
    : host.overLink({ read: (agentId: string) => host.preview(agentId, previewBytes()) }, true);

/** The page of a chat that the host sends, noted once the client has it. */
async function noted(agentId: string, latest: boolean, read: Promise<ConversationPage>): Promise<ConversationPage> {
  const page = await read;
  if (latest) host.noteFullPage(agentId, page);
  return page;
}

async function renderWeb(container: HTMLElement): Promise<string> {
  await import("../features/web-client/web-client.css");
  const { WebWorkspace } = await import("../features/web-client/WebWorkspace");
  render(
    () => (
      <div class="web-app">
        <Toaster />
        <WebWorkspace
          accountId="bench-account"
          accountEmail="you@example.com"
          accountName="Bench User"
          accountFetch={mockAccountCatalogFetch()}
          onSessionCheck={async () => {}}
          onLogout={async () => {}}
          accountSwitcher={{ listSavedAccounts: async () => [], switchAccount: async () => {}, addAccount: () => {} }}
          appearance="dark"
          onChangeAppearance={() => {}}
          language="en"
          onChangeLanguage={() => {}}
          createRuntime={(_accountId, events) => {
            const base = mockWebRuntimeFor(host.mock, {
              ...events,
              event: (id, event) => host.deliverEvent(event, () => events.event(id, event)),
            });
            const linked = host.overLink(base);
            return {
              ...linked,
              conversationPreview: async (agentId) => previews?.read(agentId) ?? null,
              conversation: (agentId, before) =>
                noted(agentId, before === undefined, linked.conversation(agentId, before)),
            };
          }}
        />
      </div>
    ),
    container,
  );
  return "preview-host";
}

/** The desktop app over IPC. Main keeps the newest page of each chat of a joined server, and gives it at once. */
async function renderDesktop(container: HTMLElement): Promise<string> {
  await import("../styles.css");
  const { api } = host.mock;
  const serverId = "team";
  const linked = host.overLink(api.agent);
  const agent: PokebotsDesktopApi["agent"] = {
    ...linked,
    onEvent: (listener) => api.agent.onEvent((event) => host.deliverEvent(event, () => listener(event))),
    readSavedConversationPage: async (input) => structuredClone(host.servedPages.get(input.agentId) ?? null),
    // Main asks the server only for a chat that it has no copy of.
    readConversationPreview: async (agentId) =>
      host.servedPages.has(agentId) ? null : (previews?.read(agentId) ?? null),
    readConversationPage: (input, id) =>
      noted(input.agentId, !input.anchor || input.anchor.type === "latest", linked.readConversationPage(input, id)),
  };
  window.pokebots = { ...api, agent };
  await window.pokebots.servers.select(serverId);
  const { App } = await import("../App");
  render(() => <App />, container);
  return serverId;
}

const ready = (surface === "desktop" ? renderDesktop(root) : renderWeb(root)).then(
  async (serverId: ServerSummary["id"]) => {
    await host.link.idle();
    rememberServerPersonality(serverId, { responseStyle });
  },
);

Object.assign(globalThis, { pokebotsChatBench: { ...host.driver, ready } });
