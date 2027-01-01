import { IndependentAccess, openIndependent } from "../src/renderer/src/features/agent-threads/IndependentAccess";

const params = new URLSearchParams(location.search);
const home = params.get("home") ?? "";
const agentId = params.get("agent") ?? "";

import type { AgentTask } from "@pokebots/contracts/ipc";
import { ComposerRunOn } from "@pokebots/ui/features/conversation/ComposerRunOn";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { render } from "@solidjs/web";
import "../src/renderer/src/styles.css";
import { STORY_AGENT } from "../src/renderer/src/preview/fixtures";

const NOW = "2026-11-11T12:00:00.000Z";

const task: AgentTask = {
  id: "task-1",
  agentId: STORY_AGENT.id,
  threadId: "thread-1",
  origin: "user",
  title: "Run on",
  state: "idle",
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: null,
  error: null,
  queuedMessages: [],
  createdAt: NOW,
  updatedAt: NOW,
  closedAt: null,
};

/** The real message box with the Run on icon button in its action row, beside the mic and send. */
function RunOnStage(props: { current: string | null }) {
  return (
    <AgentThreadView
      task={task}
      limit={4}
      agent={STORY_AGENT}
      agents={[STORY_AGENT]}
      messages={[
        { id: "a", author: "you", body: "Save the field notes in this workspace.", time: "10:12" },
        { id: "b", author: "agent", body: "The field notes are in notes.txt.", time: "10:12" },
      ]}
      draft=""
      onDraftChange={() => undefined}
      onSend={async () => false}
      onStop={() => undefined}
      onRespondApproval={async () => false}
      onOpenLink={() => undefined}
      onPreview={() => undefined}
      onAttachmentAction={() => undefined}
      surface={{
        below: (
          <ComposerRunOn
            machines={[{ id: "home", name: "Contabo", kind: "home", online: true }]}
            independentServers={[{ id: "Contabo", url: home }]}
            onOpenIndependent={(url) => openIndependent(url, agentId, null)}
            current={props.current}
            busy={false}
            fresh
            onRefresh={() => undefined}
            onChange={() => undefined}
          />
        ),
      }}
    />
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
render(
  () => (
    <div class="conversation" style={{ height: "100vh", display: "flex", "flex-direction": "column" }}>
      <RunOnStage current={null} />
      <IndependentAccess transport={window.pokebots?.independent?.request} />
    </div>
  ),
  root,
);
