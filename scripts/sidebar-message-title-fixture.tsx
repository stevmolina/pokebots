// One bot for each kind of last user message. The real Sidebar shows its main chat title.
import { serializeAttachmentReference } from "@pokebots/contracts/attachment-references";
import { serializeChatTagReference } from "@pokebots/contracts/chat-tag-references";
import { CODING_SENDER_ID } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "@pokebots/ui/data";
import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { render } from "@solidjs/web";
import { sidebarMainThreadActivity } from "../src/renderer/src/features/sidebar/sidebar-active-threads";
import "../src/renderer/src/styles.css";

const noop = () => {};
const now = Date.now();
const quoteId = "bd7279c0-9a3a-4c1e-9d55-6f0b2a1c7e11";

const MESSAGES: Record<string, string> = {
  Quote: `${serializeChatTagReference("quote", "Front desk", quoteId)} can you check this?`,
  Encoded: serializeChatTagReference("quote", "1. Sales & revenue\n2. Costs", quoteId),
  Mention: `${serializeChatTagReference("agent", "Chief", "chief")} please review`,
  Attachment: serializeAttachmentReference("report.pdf", "attachment-1"),
  Plain: "1. Fix the **login** bug\nthen ship",
  Woken: "Add dark mode and ship it",
  Long: `${"x".repeat(90)} ${serializeChatTagReference("quote", "Front desk", quoteId)}`,
};

const agents: AgentProfile[] = Object.keys(MESSAGES).map((name) => ({
  id: name,
  name,
  provider: "codex",
  model: "gpt-5",
  reasoningEffort: "medium",
  preview: "Done",
  avatarSeed: name,
  updatedAt: new Date(now).toISOString(),
  time: "",
  title: "",
  description: "",
  threadId: null,
  avatarHue: null,
  avatarUrl: null,
  notifications: true,
}));

function main(id: string) {
  return sidebarMainThreadActivity({
    state: undefined,
    updatedAt: new Date(now).toISOString(),
    messages: [
      { author: "you", body: MESSAGES[id], createdAt: new Date(now - 2000).toISOString() },
      // The host woke this chat for open coding work. The title stays the request of the person.
      ...(id === "Woken"
        ? [
            {
              author: "you",
              body: "The host still holds your coding request open.",
              senderMember: { id: CODING_SENDER_ID },
              createdAt: new Date(now - 1500).toISOString(),
            },
          ]
        : []),
      { author: "assistant", body: "Done", status: "completed", createdAt: new Date(now - 1000).toISOString() },
    ],
    userAuthor: "you",
    queue: [],
    unread: true,
  });
}

function Fixture() {
  return (
    <div class="app-frame" style={{ width: "375px", height: "100vh" }}>
      <Sidebar
        serverName="This computer"
        agents={agents}
        activeAgentId=""
        people={[]}
        directThreads={[]}
        activeDirectMemberId={null}
        agentStates={{}}
        agentMoods={{}}
        layout={{ revision: 1, sections: [], order: [], agentAssignments: {}, agentOrder: [] }}
        collapsedSectionIds={[]}
        pinnedItems={[]}
        peopleOrder={[]}
        onToggleSection={noop}
        onSelectAgent={noop}
        onSelectPerson={noop}
        onCreateAgent={noop}
        onEditAgent={noop}
        onDeleteAgent={async () => {}}
        compact={false}
        onExpand={noop}
        onOpenSearch={noop}
        onOpenMarketplace={noop}
        onMutateLayout={async () => {}}
        onPin={noop}
        onUnpin={noop}
        onReorderPinned={noop}
        onReorderPeople={noop}
        activeThreads={{
          preference: () => ({}),
          update: noop,
          updateMany: noop,
          main,
          reconnecting: () => false,
        }}
        pages={{
          current: "chats",
          pinned: [],
          onPinChange: noop,
          onChats: noop,
          onUsage: noop,
          onSettings: noop,
          onCollapse: noop,
          help: {
            news: [],
            onOpenWhatsNew: noop,
            onOpenChangelog: noop,
            onOpenGuides: noop,
            onOpenDiscord: noop,
            onReportProblem: noop,
            onSendFeedback: noop,
          },
          usageRows: [],
          shortcutPlatform: "mac",
        }}
        agentThreads={{ threads: () => [], openId: () => undefined, load: noop, onOpen: noop, activity: () => [] }}
      />
    </div>
  );
}
render(() => <Fixture />, document.body);
