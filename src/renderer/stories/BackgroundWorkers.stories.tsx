import {
  AwaitingReplies,
  type AwaitingReplyItem,
  composerProgress,
} from "@pokebots/ui/features/conversation/AwaitingReplies";
import { type BackgroundWorker, BackgroundWorkers } from "@pokebots/ui/features/conversation/BackgroundWorkers";
import { createSignal, onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENTS } from "./fixtures";

const meta = {
  title: "Conversation/Background workers",
  component: BackgroundWorkers,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof BackgroundWorkers>;
export default meta;
type Story = StoryObj<typeof meta>;
export const ReferenceRow: Story = {
  render: () => {
    const [open, setOpen] = createSignal(false);
    const [active, setActive] = createSignal(true);
    return (
      <>
        <BackgroundWorkers
          items={
            active()
              ? [
                  {
                    id: "worker",
                    agent: STORY_AGENTS[0],
                    title: "Add background worker visibility",
                    since: new Date(Date.now() - 89_000).toISOString(),
                    state: "running",
                    onOpen: () => {
                      setOpen(true);
                      setActive(false);
                    },
                  },
                ]
              : []
          }
        />
        <output>{open() ? "Worker details opened" : ""}</output>
      </>
    );
  },
};

/** A reply that streams: the parent rebuilds the item list on each token, every 50 ms. Rows must stay mounted. */
export const Streaming: Story = {
  render: () => {
    const [tick, setTick] = createSignal(0);
    const since = new Date(Date.now() - 89_000).toISOString();
    const timer = window.setInterval(() => setTick((value) => value + 1), 50);
    onCleanup(() => window.clearInterval(timer));
    const rows = (): BackgroundWorker[] => {
      tick();
      return [
        {
          id: "worker",
          agent: STORY_AGENTS[0],
          title: "Add background worker visibility",
          since,
          state: "running",
          onOpen: () => undefined,
        },
        {
          id: "queued",
          agent: STORY_AGENTS[1],
          title: "Check broken links",
          since,
          state: "running",
          onOpen: () => undefined,
        },
      ];
    };
    return (
      <>
        <BackgroundWorkers items={rows()} />
        <output data-tick={tick()} />
      </>
    );
  },
};

export const ManyRunning: Story = {
  render: () => {
    const since = new Date(Date.now() - 81_000).toISOString();
    const items: BackgroundWorker[] = [
      {
        id: "w1",
        agent: STORY_AGENTS[0],
        title: "Order active sessions first",
        since,
        state: "running",
        onOpen: () => undefined,
      },
      {
        id: "w2",
        agent: STORY_AGENTS[0],
        title: "Minimalist bot list toggle mockups",
        since,
        state: "running",
        onOpen: () => undefined,
      },
      {
        id: "w3",
        agent: STORY_AGENTS[0],
        title: "Send agent messages into side threads",
        since,
        state: "running",
        onOpen: () => undefined,
      },
      {
        id: "w4",
        agent: STORY_AGENTS[0],
        title: "Automating Pokebots VPS updates",
        since,
        state: "running",
        onOpen: () => undefined,
      },
      {
        id: "w5",
        agent: STORY_AGENTS[0],
        title: "Bot search broken on all machines",
        since,
        state: "running",
        onOpen: () => undefined,
      },
    ];
    return <BackgroundWorkers items={items} />;
  },
};

function ProgressExample(props: {
  workers: number;
  unrelated?: boolean;
  sameAgent?: boolean;
  states: AwaitingReplyItem["state"][];
}) {
  const [action, setAction] = createSignal("");
  const workers = Array.from(
    { length: props.workers },
    (_, index): BackgroundWorker => ({
      id: String(index),
      recipientAgentId: props.unrelated ? "other" : String(props.sameAgent ? 0 : index),
      agent: STORY_AGENTS[0],
      title: index ? "Check links" : "Pokebots | Share report",
      activity: "Reviewing the latest tool result…",
      step: 2,
      total: 4,
      since: new Date(Date.now() - 420000).toISOString(),
      state: props.states[index] === "replied" ? "completed" : "running",
      onOpen: () => setAction(`Opened ${index}`),
    }),
  );
  const items = props.states.map(
    (state, index): AwaitingReplyItem => ({
      id: String(index),
      recipientAgentId: String(props.sameAgent ? 0 : index),
      name: index && !props.sameAgent ? "Scout" : "Pokebot",
      state,
      ...(state === "replied" ? { deliveryId: String(index), preview: "Report ready" } : {}),
    }),
  );
  const progress = composerProgress(workers, items);
  return (
    <div style={{ "max-width": "760px", margin: "24px auto" }}>
      <BackgroundWorkers items={progress.workers} />
      <div class="composer-stack">
        <AwaitingReplies
          items={progress.replies}
          onSteer={(id) => setAction(`Steered ${id}`)}
          onDismiss={() => setAction("Dismissed")}
        />
      </div>
      <output>{action()}</output>
    </div>
  );
}
export const SingleReply: Story = { render: () => <ProgressExample workers={1} states={["working"]} /> };
export const MultipleReplies: Story = { render: () => <ProgressExample workers={2} states={["working", "working"]} /> };
export const PartialReplies: Story = { render: () => <ProgressExample workers={2} states={["replied", "working"]} /> };
export const CompleteReplies: Story = { render: () => <ProgressExample workers={2} states={["replied", "replied"]} /> };
export const StandaloneReply: Story = { render: () => <ProgressExample workers={0} states={["working"]} /> };
export const UnrelatedReply: Story = { render: () => <ProgressExample workers={1} unrelated states={["working"]} /> };
export const SameAgent: Story = {
  render: () => <ProgressExample workers={2} sameAgent states={["replied", "working"]} />,
};

/** Work given to other agents in each state, with nested work and a chat of its own. Click the line to open it. */
function DelegatedExample(props: { items: readonly Partial<BackgroundWorker>[] }) {
  const since = new Date(Date.now() - 420_000).toISOString();
  return (
    <div style={{ "max-width": "760px", margin: "24px auto" }}>
      <BackgroundWorkers
        items={props.items.map((item, index) => ({
          id: String(index),
          agent: STORY_AGENTS[index % STORY_AGENTS.length],
          name: STORY_AGENTS[index % STORY_AGENTS.length]?.name,
          title: "Conversion audit",
          since,
          state: "running" as const,
          onOpen: () => undefined,
          ...item,
        }))}
      />
    </div>
  );
}
export const DelegatedStates: Story = {
  render: () => (
    <DelegatedExample
      items={[
        { state: "waiting", wait: "approval", title: "Publish the report" },
        { activity: "Reading the pricing page", step: 2, total: 5 },
        { depth: 1, title: "Check broken links", activity: "Opening page 12" },
        { state: "queued", title: "Compare the forms" },
        { state: "failed", title: "Load test", activity: "The provider refused the request" },
        { state: "stopped", title: "Old sitemap" },
        { state: "completed", title: "Collect the pages" },
        { linked: true, title: "Portfolio redesign", activity: "Writing the plan" },
      ]}
    />
  ),
};
export const DelegatedOffline: Story = {
  render: () => <DelegatedExample items={[{ stale: true, activity: "Reading the pricing page" }]} />,
};
export const LinkedChatOnly: Story = {
  render: () => <DelegatedExample items={[{ linked: true, title: "Portfolio redesign" }]} />,
};
