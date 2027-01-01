import { type BugReport, type FeatureRequest, type Feedback, feedbackPreview } from "@pokebots/contracts/feedback";
import type { AgentApproval } from "@pokebots/contracts/ipc";
import { SHARED_ROOM_ACTION_REQUEST, SHARED_ROOM_RESULT_REQUEST } from "@pokebots/contracts/shared-room-approvals";
import { sourceText } from "@pokebots/i18n/source";
import { ApprovalCard } from "@pokebots/ui/features/conversation/ConversationPrompts";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const approval: AgentApproval = {
  requestId: "approval-story",
  agentId: "agent-story",
  threadId: "thread-story",
  turnId: "turn-story",
  kind: "command",
  command: "bun run lint",
  cwd: "~/OpenBot/Agents/agent-story/project",
  reason: "Check the project before continuing.",
  grantRoot: null,
  permissions: null,
};

const meta = {
  title: "Conversation/ApprovalCard",
  component: ApprovalCard,
  args: { approval, onApprove: fn(async () => false), onReject: fn(async () => false) },
  decorators: [
    (Story) => (
      <main class="foundation-story">
        <Story />
      </main>
    ),
  ],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ApprovalCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Command: Story = {};
export const FileChange: Story = {
  args: {
    approval: {
      ...approval,
      kind: "file-change",
      command: null,
      cwd: null,
      grantRoot: "~/OpenBot/Agents/agent-story/project",
      reason: "Update the project files.",
    },
  },
};
export const Permissions: Story = {
  args: {
    approval: {
      ...approval,
      kind: "permissions",
      command: null,
      cwd: null,
      reason: "Read the source files and download dependencies.",
      permissions: {
        fileSystem: { read: ["~/Projects/site"], write: ["~/Projects/site/node_modules"] },
        network: true,
      },
    },
  },
};
export const Minimal: Story = {
  args: { approval: { ...approval, command: null, cwd: null, reason: null } },
};
export const LongContent: Story = {
  args: {
    approval: {
      ...approval,
      command:
        "bun run test:desktop -- src/renderer/src/features/conversation/ConversationPrompts.test.tsx src/renderer/src/components/QuestionPromptBubble.test.tsx",
      cwd: "~/OpenBot/Agents/agent-story/projects/a-project-with-a-long-directory-name/packages/desktop",
      reason: "Run the conversation interaction checks before sharing the updated project with the team.",
    },
  },
};
export const Narrow: Story = {
  ...Permissions,
  // The narrowest chat: a pop-out chat window at its 380px minimum width.
  decorators: [
    (Story) => (
      <div style={{ width: "340px", "max-width": "100%" }}>
        <Story />
      </div>
    ),
  ],
};
/** The three-button card: the agent runs on this computer, so the standing grant is the user's to give. */
export const AlwaysAllow: Story = {
  args: { agentName: "Chief", onAlwaysAllow: fn(async () => false) },
};
/** The same card without that option, which is what a remote agent and a permissions request both show. */
export const WithoutAlwaysAllow: Story = { args: { agentName: "Chief" } };

const sentFacts = {
  platform: "macOS",
  installSource: "Other",
  version: "0.65.0",
  os: "macOS 26.1 (arm64)",
  provider: "Claude (Claude Code)",
  providerVersion: "2.3.1",
  model: "claude-opus-5-5",
  effort: "high",
  host: "Desktop app",
  surface: null,
  foundBy: "user",
  recentErrors: "",
  sameAs: null,
} as const;
const bugReport: BugReport = {
  kind: "bug",
  ...sentFacts,
  title: "The chat stops scrolling after a long reply",
  area: "Conversations and messages",
  severity: "Works, but incorrectly or slowly",
  frequency: null,
  regression: null,
  description:
    "After a long reply, the chat stops moving down with new text. I expected to see the newest message without scrolling.",
  reproduction: "1. Ask for a long answer.\n2. Send a second message while the answer is still coming.",
  phone: null,
};
const featureRequest: FeatureRequest = {
  kind: "idea",
  ...sentFacts,
  title: "Save a chat as a PDF",
  type: "New feature",
  proposal: "Let me save a whole chat as a PDF file, with the pictures in it.",
  problem: "I send the plans that my agent writes to my team, and I copy them by hand now.",
};
const feedbackApproval = (text: string, reason = sourceText("status.agent.reportProblem")): AgentApproval => ({
  ...approval,
  kind: "permissions",
  command: text,
  cwd: null,
  reason,
});
/** An agent asks its owner after a message of another person in a shared room. */
export const SharedRoomAction: Story = {
  args: {
    agentName: "Researcher",
    onAlwaysAllow: async () => true,
    approval: {
      ...feedbackApproval(
        "Read the file May report.pdf in my workspace and write a summary of three lines for Ana, with no salaries.",
        sourceText("status.agent.sharedRoomAction", { agent: "Researcher", person: "Ana", room: "Launch week" }),
      ),
      requestId: `${SHARED_ROOM_ACTION_REQUEST}story`,
    },
  },
};
/** The result of that action. Only the owner reads it until Share. */
export const SharedRoomResult: Story = {
  args: {
    agentName: "Researcher",
    approval: {
      ...feedbackApproval(
        "Sales grew 8% in May.\nThe new plan brought 41 teams.\nSupport answers in two hours on average.",
        sourceText("status.agent.sharedRoomResult", { agent: "Researcher", room: "Launch week" }),
      ),
      requestId: `${SHARED_ROOM_RESULT_REQUEST}story`,
    },
  },
};
/** The card text, with the host's notes in English as the host writes them. */
const preview = (feedback: Feedback) =>
  feedbackPreview(feedback, {
    recentErrors: sourceText("status.agent.feedbackRecentErrors"),
    sameAs: (issue) => sourceText("status.agent.feedbackSameAs", { issue: String(issue) }),
  });
/** `pokebots.send_feedback` with a bug: the agent offers to send it to the Pokebots team. */
export const ReportProblem: Story = {
  args: { agentName: "Chief", approval: feedbackApproval(preview(bugReport)) },
};
/** `pokebots.send_feedback` with a feature idea: the same card, with what the user wants and why. */
export const SendIdea: Story = {
  args: {
    agentName: "Chief",
    approval: feedbackApproval(preview(featureRequest), sourceText("status.agent.sendIdea")),
  },
};
/** A bug with the chat's recent errors, added to an open issue that has the same problem. */
export const ReportProblemWithErrors: Story = {
  args: {
    agentName: "Chief",
    approval: feedbackApproval(
      preview({
        ...bugReport,
        recentErrors: "pokebots.history_search: The query is too long.\nThe provider stopped: 529 Overloaded",
        sameAs: 6812,
      }),
    ),
  },
};
/**
 * A bug in the phone app: only the phone has its version, system and support log, so the card has no
 * Send here and tells the user to send the report from the phone app.
 */
export const ReportPhoneProblem: Story = {
  args: {
    agentName: "Chief",
    approval: feedbackApproval(
      preview({
        ...bugReport,
        title: "The phone app stays on Reconnecting with a VPN on",
        surface: "Phone app",
        area: "Phone app and pairing",
        description:
          "The phone app shows Reconnecting and never connects while my VPN is on. I expected it to connect.",
        reproduction: "1. Turn on the VPN on the phone.\n2. Open the Pokebots app.",
      }),
      sourceText("status.agent.reportPhoneProblem"),
    ),
  },
};
/** After Send: the card keeps its loader until GitHub opens the issue. */
export const SendingFeedback: Story = {
  args: { agentName: "Chief", approval: feedbackApproval(preview(bugReport)), sending: true },
};
