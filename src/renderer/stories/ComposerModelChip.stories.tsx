import { ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENT } from "../src/preview/fixtures";
import { STORY_AGENT_STATUS, STORY_MODELS } from "./fixtures";

/** The real thread view with the model chip in its message box, next to the microphone and the send button. */
function ChipStage(props: { chip: boolean }) {
  return (
    <AgentThreadView
      task={null}
      limit={4}
      agent={STORY_AGENT}
      agents={[STORY_AGENT]}
      messages={[]}
      draft=""
      onDraftChange={() => undefined}
      onSend={async () => false}
      onStop={() => undefined}
      onRespondApproval={async () => false}
      onOpenLink={() => undefined}
      onPreview={() => undefined}
      onAttachmentAction={() => undefined}
      composerControls={
        props.chip ? (
          <ProviderModelPicker
            variant="composer"
            provider="codex"
            value="gpt-6.3-astra"
            reasoningEffort="medium"
            modelOptions={STORY_MODELS.map((model) =>
              model.id === "gpt-5.6-luna" ? { ...model, id: "gpt-6.3-astra", name: "GPT-6.3-Astra" } : model,
            )}
            agentStatus={STORY_AGENT_STATUS}
            onChange={fn()}
            onReasoningEffortChange={fn()}
            shortcutPlatform="mac"
          />
        ) : undefined
      }
    />
  );
}

const meta = {
  title: "Conversation/Composer model chip",
  component: ChipStage,
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <div class="conversation" style={{ height: "100vh", display: "flex", "flex-direction": "column" }}>
      <ChipStage {...args} />
    </div>
  ),
} satisfies Meta<typeof ChipStage>;
export default meta;
type Story = StoryObj<typeof meta>;
/** Today's main: no chip in the message box. */
export const WithoutChip: Story = { args: { chip: false } };
/** The chip sits in the message box. Click it to open the picker upward. */
export const WithChip: Story = { args: { chip: true } };
