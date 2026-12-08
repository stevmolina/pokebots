import { sourceText } from "@pokebots/i18n/source-english";
import { AgentActivityIndicator } from "@pokebots/ui/features/conversation/AgentActivity";
import { AgentComputerCard } from "@pokebots/ui/features/conversation/AgentComputerCard";
import { type AgentStep, AgentStepChips, AgentStepsDisclosure } from "@pokebots/ui/features/conversation/AgentSteps";
import { IntegrationChip } from "@pokebots/ui/features/conversation/IntegrationChips";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENTS } from "./fixtures";

/*
 * Second Brain, Rooms and Agent Computer steps as small chips, and the agent's cloud computer in the details pane,
 * as Grok Bot draws them. The host writes each step as a progress line; the chat reads the line back
 * and draws a chip. A line from an older host stays plain text.
 */

const progress = (id: string, text: string): AgentStep => ({ id, kind: "progress", text });

const TURN: AgentStep[] = [
  { id: "t1", kind: "thinking", text: "Check what we decided about pricing, then tell the room." },
  progress("p1", sourceText("status.agent.brainSearching", { query: "pricing decision" })),
  progress("p2", sourceText("status.agent.brainReading")),
  progress("p3", sourceText("status.agent.roomReading", { room: "launch" })),
  progress("p4", sourceText("status.agent.roomPostingUnnamed")),
  progress("p5", sourceText("status.agent.brainSaving")),
  progress("p6", sourceText("status.agent.brainSaving")),
  progress("p7", sourceText("status.agent.roomListening", { room: "launch" })),
  progress("p9", sourceText("status.agent.computersChecking")),
  progress("p10", sourceText("status.agent.computerStarting")),
  progress("p8", "Reading the file pricing.md…"),
];

const onOpen = fn();

const meta = {
  title: "Conversation/Integration Chips",
  parameters: { layout: "padded" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function Gallery(props: { width: string }) {
  return (
    <div style={{ width: props.width, display: "grid", "grid-template-columns": "minmax(0, 1fr)", gap: "24px" }}>
      <section aria-label="Chips">
        <div style={{ display: "flex", "flex-wrap": "wrap", gap: "8px" }}>
          <IntegrationChip step={{ app: "brain", action: "search", query: "pricing decision" }} running />
          <IntegrationChip step={{ app: "brain", action: "search", query: "pricing decision" }} />
          <IntegrationChip step={{ app: "brain", action: "read" }} />
          <IntegrationChip step={{ app: "brain", action: "save" }} />
          <IntegrationChip step={{ app: "rooms", action: "read", room: "launch" }} />
          <IntegrationChip step={{ app: "rooms", action: "post", room: "launch" }} />
          <IntegrationChip step={{ app: "rooms", action: "post" }} />
          <IntegrationChip step={{ app: "rooms", action: "listen", room: "launch" }} running />
          <IntegrationChip step={{ app: "rooms", action: "list" }} />
          <IntegrationChip step={{ app: "computer", action: "list" }} />
          <IntegrationChip step={{ app: "computer", action: "start" }} running />
          <IntegrationChip
            step={{
              app: "brain",
              action: "search",
              query: "a very long question about the HaloRx rebate tiers and what changed in the last month",
            }}
          />
        </div>
      </section>
      <section aria-label="Finished turn, steps beside the answer">
        <AgentStepChips steps={TURN} />
      </section>
      <section aria-label="Finished turn">
        <AgentStepsDisclosure steps={TURN} defaultOpen={false} facts={{ durationMs: 41_000, failed: 0 }} />
      </section>
      <section aria-label="Finished turn, open">
        <AgentStepsDisclosure steps={TURN} defaultOpen facts={{ durationMs: 41_000, failed: 0 }} />
      </section>
      <section aria-label="Running turn">
        <AgentActivityIndicator
          agent={STORY_AGENTS[0]}
          label="Working on it…"
          detail={sourceText("status.agent.roomListening", { room: "launch" })}
          steps={TURN.slice(0, 5)}
          stepsOpenByDefault
        />
      </section>
      <section aria-label="Computer card" style={{ display: "grid", gap: "12px", "max-width": "459px" }}>
        <AgentComputerCard agentName="Ada" status="asleep" onOpen={onOpen} />
        <AgentComputerCard agentName="Ada" status="starting" onOpen={onOpen} />
        <AgentComputerCard agentName="Ada" status="active" onOpen={onOpen} busy />
        <AgentComputerCard agentName="Ada" status="asleep" />
      </section>
    </div>
  );
}

export const Desktop: Story = { render: () => <Gallery width="960px" /> };

export const DesktopLight: Story = { globals: { colorScheme: "light" }, render: () => <Gallery width="960px" /> };

export const Phone: Story = { render: () => <Gallery width="390px" /> };

export const PhoneLight: Story = { globals: { colorScheme: "light" }, render: () => <Gallery width="390px" /> };
