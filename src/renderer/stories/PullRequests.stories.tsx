import type { ConversationMessage } from "@pokebots/contracts/ipc";
import { decodePullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { App } from "../src/App";

import { LEFT_PANEL_COLLAPSED_STORAGE_KEY } from "../src/layout-constants";
import { STORY_AGENT_SUMMARIES, STORY_SNAPSHOTS } from "./fixtures";
import { PrototypeApp } from "./prototype-support";
import recorded from "./pull-request-fixtures.json";

const REPO = "https://github.com/demo/chat/pull";
const message = (id: string, author: "user" | "assistant", text: string, createdAt: string): ConversationMessage => ({
  id,
  author,
  source: author,
  text,
  createdAt,
  status: "completed",
});

/** The chat and pull requests use sample data. */
const MESSAGES = [
  message("pr-1", "user", "Where are we with the spacing change and the tool updates?", "2026-12-28T04:36:00.000Z"),
  message(
    "pr-2",
    "assistant",
    `Here is the spacing change: [Adjust chat spacing](${REPO}/1)`,
    "2026-12-28T04:36:20.000Z",
  ),
  message(
    "pr-3",
    "assistant",
    `And the tool update: [Update the build and test tools](${REPO}/2)`,
    "2026-12-28T04:36:40.000Z",
  ),
];

const AGENTS = STORY_AGENT_SUMMARIES.map((agent) =>
  agent.id === "chief"
    ? {
        ...agent,
        name: "Pokedev",
        title: "Development partner for pokebots.xyz",
        preview: "The tool update has a failed test",
      }
    : agent,
);

export function PullRequestApp() {
  window.localStorage.setItem(LEFT_PANEL_COLLAPSED_STORAGE_KEY, "false");
  const data = decodePullResult({ pulls: recorded, write: true, error: null });
  const chief = STORY_SNAPSHOTS.chief;
  return (
    <PrototypeApp
      setup={(mock) => {
        mock.api.chatPulls.run = async (input) => {
          if (input.action === "list") return data;
          const pull = data.pulls.find((p) => `${p.repository}#${p.number}` === input.key);
          if (!pull) return { ...data, pulls: [], error: "access" };
          if (input.action === "merge") {
            pull.state = "merged";
            pull.mergedAt = new Date().toISOString();
          }
          if (input.action === "enable" || input.action === "disable") pull.autoMerge = input.action === "enable";
          if (input.action === "comment")
            pull.comments.push({ author: "demo", body: input.body, at: new Date().toISOString() });
          if (input.action === "draft") pull.draft = true;
          if (input.action === "ready") pull.draft = false;
          if (input.action === "close") pull.state = "closed";
          if (input.action === "reopen" && pull.state === "closed") pull.state = "open";
          if (input.action === "assign" && pull.assignees && !pull.assignees.includes(input.name))
            pull.assignees = [...pull.assignees, input.name];
          if (input.action === "unassign" && pull.assignees)
            pull.assignees = pull.assignees.filter((name) => name !== input.name);
          if (input.action === "submit")
            pull.comments.push({ author: "demo", body: input.body || input.event, at: new Date().toISOString() });
          if (input.action === "resolve" || input.action === "unresolve") {
            const thread = pull.threads?.find((item) => item.id === input.id);
            if (thread) thread.resolved = input.action === "resolve";
          }
          if (input.action === "update") pull.behind = false;
          if (input.action === "rerun") {
            for (const check of pull.checks) if (check.run === input.run) check.state = "running";
          }
          return { ...data, pulls: [{ ...pull }] };
        };
      }}
      options={{
        agents: AGENTS,
        queues: {},
        snapshots: chief ? { ...STORY_SNAPSHOTS, chief: { ...chief, messages: MESSAGES } } : STORY_SNAPSHOTS,
      }}
    />
  );
}

const meta = {
  title: "Prototypes/Pull requests",
  component: App,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof App>;

export default meta;
export const InTheApp: StoryObj<typeof meta> = { render: () => <PullRequestApp /> };
