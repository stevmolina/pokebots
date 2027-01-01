import { createPokebotsEntityUrl } from "@pokebots/contracts/entity-links";
import { AgentSessions } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import { MAIN_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { OpenInAppBanner } from "@pokebots/ui/features/mobile-app/OpenInAppBanner";
import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const SAMPLE_LINK = createPokebotsEntityUrl({
  serverId: "demo-server-01",
  agentId: "agent-atlas",
  sessionId: "session-42",
});

function MobileOpenInAppProof() {
  const [dismissed, setDismissed] = createSignal(false);
  return (
    <div
      style={{
        width: "390px",
        border: "1px solid rgba(255,255,255,0.12)",
        "border-radius": "16px",
        overflow: "hidden",
      }}
    >
      {!dismissed() ? (
        <OpenInAppBanner href={SAMPLE_LINK} subtitle="Atlas · Release checklist" onDismiss={() => setDismissed(true)} />
      ) : null}
      <div style={{ padding: "20px 16px", "font-size": "13px", opacity: 0.78 }}>
        {dismissed()
          ? "Banner dismissed — continuing in mobile browser."
          : "Opened via https://app.pokebots.xyz/app?host=demo-server-01&bot=agent-atlas&session=session-42"}
      </div>
    </div>
  );
}

function SessionsCopyLinkProof() {
  const [copiedId, setCopiedId] = createSignal<string | null>(null);
  return (
    <div style={{ width: "360px", padding: "12px" }}>
      <AgentSessions
        sessions={[
          {
            id: MAIN_THREAD_ID,
            kind: "main",
            title: "Main chat",
            updatedAt: "2026-11-28T20:00:00Z",
            status: { kind: "idle" },
          },
          {
            id: "session-42",
            kind: "side",
            title: "Release checklist",
            updatedAt: "2026-11-28T21:15:00Z",
            status: { kind: "working" },
          },
          {
            id: "session-43",
            kind: "side",
            title: "Customer onboarding",
            updatedAt: "2026-11-28T19:30:00Z",
            status: { kind: "idle" },
          },
        ]}
        archived={[]}
        activeId="session-42"
        canStartNew
        onOpen={() => undefined}
        onNew={() => undefined}
        onArchive={() => undefined}
        onRestore={() => undefined}
        onCopyLink={(id) => setCopiedId(id)}
      />
      {copiedId() ? (
        <p style={{ "margin-top": "8px", "font-size": "12px", opacity: 0.8 }}>Copied link for session: {copiedId()}</p>
      ) : null}
    </div>
  );
}

const meta: Meta = {
  title: "Features/EntityDeepLinks",
};

export default meta;

export const MobileOpenInAppBanner: StoryObj = {
  render: () => <MobileOpenInAppProof />,
};

export const SessionsCopyLinkMenu: StoryObj = {
  render: () => <SessionsCopyLinkProof />,
};
