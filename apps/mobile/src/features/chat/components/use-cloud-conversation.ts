import { useLayoutEffect, useRef } from "react";
import { liveVoiceWebRtc } from "@/features/voice/model/live-voice-webrtc";
import { useVoiceSettings } from "@/features/voice/model/voice-settings";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { useGeminiLiveConversation } from "./use-gemini-live-conversation";
import { useGptLiveConversation } from "./use-gpt-live-conversation";
import type { useManagedVoice } from "./use-managed-voice";

export function useCloudConversation({
  target,
  managedVoice,
  isFocused,
  foregroundVisit,
  writable,
  taskId,
  resolveTask: reserve,
}: {
  target: { id: string; serverId: string; kind: string };
  managedVoice: ReturnType<typeof useManagedVoice>;
  isFocused: boolean;
  foregroundVisit: boolean;
  writable: boolean;
  taskId: string | null;
  resolveTask?: () => Promise<string>;
}) {
  // Only an explicit main-chat target can omit the task id on the wire.
  const resolveTask = async () => {
    if (taskId === null) return null;
    const id = reserve ? await reserve() : taskId;
    if (!id) throw new Error("Missing voice thread");
    return id;
  };
  const workspace = useMobileWorkspaceReader();
  const server = useMobileWorkspaceSelector((current) => current.servers.find((item) => item.id === target.serverId));
  const liveConnection = server?.state === "online";
  const available = target.kind === "agent" && writable;
  const geminiLiveChosen = useVoiceSettings((state) => state.geminiLive);
  const geminiLiveTimings = useVoiceSettings((state) => state.geminiLiveTimings);
  const serverGeminiLive = useMobileWorkspaceSelector((current) => current.canUseGeminiLive(target.serverId));
  const managedTasks = useMobileWorkspaceSelector((current) => current.canUseGeminiLive(target.serverId, true));
  const managedLive = managedVoice.status?.live === true && managedTasks;
  const geminiLive = useGeminiLiveConversation({
    active:
      available &&
      geminiLiveChosen &&
      managedVoice.choice !== "local" &&
      (managedLive || (serverGeminiLive && server?.role === "owner")),
    enabled: isFocused && writable,
    online: liveConnection,
    focused: isFocused,
    foreground: foregroundVisit,
    agentId: target.id,
    resolveTask,
    serverId: target.serverId,
    requests: () => {
      const host = workspace().geminiLiveRequests(target.serverId, managedLive);
      const calls = managedVoice.calls;
      if (!managedLive || !calls) return host;
      return {
        ...host,
        token: calls.token,
        vocabulary: async () => [...managedVoice.terms, ...((await host.vocabulary?.()) ?? [])],
      };
    },
    showTimings: geminiLiveTimings,
  });
  const gptLiveChosen = useVoiceSettings((state) => state.gptLive);
  const gptLiveVoice = useVoiceSettings((state) => state.gptLiveVoice);
  const serverLiveVoice = useMobileWorkspaceSelector((current) =>
    current.canUseLiveVoice(target.serverId, taskId !== null),
  );
  const gptLive = useGptLiveConversation({
    active: available && gptLiveChosen && serverLiveVoice && liveVoiceWebRtc !== null,
    enabled: isFocused && writable,
    online: liveConnection,
    focused: isFocused,
    foreground: foregroundVisit,
    agentId: target.id,
    resolveTask,
    voice: gptLiveVoice,
    serverId: target.serverId,
    startSession: (input) => workspace().startLiveVoice(input, target.serverId),
    stopSession: (sessionId) => workspace().stopLiveVoice(sessionId, target.serverId),
  });
  // A consent dialog can stay open while a tablet changes its detail pane.
  const key = JSON.stringify([target.serverId, target.id, taskId]);
  const visit = useRef<{ key: string } | null>(null);
  useLayoutEffect(() => {
    visit.current = isFocused && foregroundVisit && writable ? { key } : null;
    return () => {
      visit.current = null;
    };
  }, [key, isFocused, foregroundVisit, writable]);
  async function startGemini() {
    const current = visit.current;
    if (current?.key === key && (await managedVoice.ask()) === "cloud" && visit.current === current) geminiLive.start();
  }
  return { geminiLive, gptLive, startGemini };
}
