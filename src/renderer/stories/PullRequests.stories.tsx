import type { ConversationMessage } from "@pokebots/contracts/ipc";
import { pullRequestKey } from "@pokebots/ui/features/pull-requests/pull-request-model";
import type { PullRequest } from "@pokebots/ui/features/pull-requests/pull-request-types";
import { createSignal, onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { App } from "../src/App";
import { setPullRequestSource } from "../src/features/pull-requests/pull-requests-port";
import { LEFT_PANEL_COLLAPSED_STORAGE_KEY } from "../src/layout-constants";
import { STORY_AGENT_SUMMARIES, STORY_SNAPSHOTS } from "./fixtures";
import { PrototypeApp } from "./prototype-support";
import recorded from "./pull-request-fixtures.json";

/** Pull requests of stevmolina/pokebots, read from GitHub on 2026-12-28. Changes stay in this page. */
const RECORDED = (recorded as PullRequest[]).map((pull) =>
  // `?running` shows the state before the check failed. No recorded pull request was in it.
  pull.number === 825 && new URLSearchParams(window.location.search).has("running")
    ? {
        ...pull,
        checks: pull.checks.map((check) =>
          check.state === "failed" ? { ...check, state: "running" as const } : check,
        ),
      }
    : pull,
);

const REPO = "https://github.com/stevmolina/pokebots/pull";
const message = (id: string, author: "user" | "assistant", text: string, createdAt: string): ConversationMessage => ({
  id,
  author,
  source: author,
  text,
  createdAt,
  status: "completed",
});

/** The chat is sample text. The pull requests in it are real. */
const MESSAGES = [
  message("pr-1", "user", "Where are we with the Bot OS switch and the tool updates?", "2026-12-28T04:36:00.000Z"),
  message(
    "pr-2",
    "assistant",
    `Here is the Bot OS switch: [Let Bot OS manage your bots](${REPO}/822)`,
    "2026-12-28T04:36:20.000Z",
  ),
  message(
    "pr-3",
    "assistant",
    `And the tool update: [Update the build and test tools](${REPO}/825)`,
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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function PullRequestApp() {
  window.localStorage.setItem(LEFT_PANEL_COLLAPSED_STORAGE_KEY, "false");
  const [pulls, setPulls] = createSignal<readonly PullRequest[]>(RECORDED);
  const change = (key: string, update: (pull: PullRequest) => PullRequest) =>
    setPulls((list) => list.map((pull) => (pullRequestKey(pull) === key ? update(pull) : pull)));
  setPullRequestSource({
    list: pulls,
    find: (key) => pulls().find((pull) => pullRequestKey(pull) === key),
    merge: async (key) => {
      await pause(900);
      const now = new Date().toISOString();
      change(key, (pull) => ({ ...pull, state: "merged", mergedAt: now, mergedBy: "stevmolina" }));
    },
    setAutoMerge: async (key, on) => {
      await pause(300);
      change(key, (pull) => ({ ...pull, autoMerge: on }));
    },
    comment: async (key, body) => {
      change(key, (pull) => ({
        ...pull,
        comments: [...pull.comments, { author: "stevmolina", body, at: new Date().toISOString() }],
      }));
    },
  });
  onCleanup(() => {
    setPullRequestSource(null);
  });
  const chief = STORY_SNAPSHOTS.chief;
  return (
    <PrototypeApp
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
