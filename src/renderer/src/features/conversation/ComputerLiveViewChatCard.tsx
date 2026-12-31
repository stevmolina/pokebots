import type { AgentMessage } from "@pokebots/ui/data";
import type { AgentComputerCardProps } from "@pokebots/ui/features/conversation/AgentComputerCard";
import {
  ComputerLiveViewCard,
  type ComputerLiveViewStatus,
  ComputerPreviewOverlay,
} from "@pokebots/ui/features/conversation/ComputerLiveViewCard";
import { useText } from "@pokebots/ui/text";
import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { ComputerTimeUpChatCard } from "./ComputerTimeUpChatCard";
import { openWithPage } from "./computer-live-view-opener";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationProps } from "./conversation-types";

export interface ComputerLiveViewChatCardProps {
  machineId: string;
  onOpenLiveView?: ConversationProps["onOpenComputerLiveView"];
  onFetchScreenshot?: ConversationProps["onFetchComputerScreenshot"];
}

const REFRESH_INTERVAL = 5000;

export function ComputerLiveViewChatCard(props: ComputerLiveViewChatCardProps) {
  const { t } = useText();
  const { props: view, canOpenInBuiltInBrowser, openInBuiltInBrowser } = useConversationViewScope();
  const [busy, setBusy] = createSignal(false);
  const [note, setNote] = createSignal<string | undefined>(undefined);
  const [screenshotUrl, setScreenshotUrl] = createSignal<string | undefined>(undefined);
  const [screenshotFailed, setScreenshotFailed] = createSignal(false);
  const [maximized, setMaximized] = createSignal(false);

  const inPanel = openWithPage(openInBuiltInBrowser);
  const panelByDefault = () =>
    view.openLinksInBrowser === true && view.server?.kind !== "remote" && canOpenInBuiltInBrowser();

  const isAgentRunning = createMemo(() => {
    for (let i = view.messages.length - 1; i >= 0; i--) {
      const msg = view.messages[i];
      if (msg?.actionMarker?.kind === "computer-live-view" && msg.actionMarker.machineId === props.machineId) {
        return Boolean(msg.turnId) && msg.turnId === view.activeTurnId;
      }
    }
    return false;
  });

  const status = createMemo<ComputerLiveViewStatus>(() => {
    if (!screenshotUrl() && !screenshotFailed()) return "loading";
    if (isAgentRunning()) return "live";
    if (screenshotUrl()) return "snapshot";
    return "unavailable";
  });

  const fetchScreenshot = async () => {
    const fetcher = props.onFetchScreenshot;
    if (!fetcher) return;
    try {
      const url = await fetcher(props.machineId);
      if (url) {
        setScreenshotUrl(url);
        setScreenshotFailed(false);
      } else {
        setScreenshotFailed(true);
      }
    } catch {
      setScreenshotFailed(true);
    }
  };

  createEffect(
    () => props.onFetchScreenshot,
    (fetcher) => {
      if (!fetcher) return;
      void fetchScreenshot();
    },
  );

  createEffect(
    () => [isAgentRunning(), props.onFetchScreenshot] as const,
    ([running, fetcher]) => {
      if (!running || !fetcher) return;
      const timer = setInterval(() => void fetchScreenshot(), REFRESH_INTERVAL);
      return () => clearInterval(timer);
    },
  );

  const open = async (opener: NonNullable<ConversationProps["onOpenComputerLiveView"]>, here?: typeof inPanel) => {
    if (busy()) return;
    setBusy(true);
    setNote(undefined);
    try {
      if (!(await opener(props.machineId, here))) setNote(t("chat.computerLiveView.notFound"));
    } catch {
      setNote(t("chat.computerLiveView.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ComputerLiveViewCard
        screenshotUrl={screenshotUrl()}
        status={status()}
        busy={busy()}
        onOpen={
          props.onOpenLiveView
            ? () => {
                const opener = props.onOpenLiveView;
                if (opener) void open(opener, panelByDefault() ? inPanel : undefined);
              }
            : undefined
        }
        onMaximize={screenshotUrl() ? () => setMaximized(true) : undefined}
        note={props.onOpenLiveView ? note() : t("chat.computerLiveView.unavailable")}
      />
      <Show when={maximized() && screenshotUrl()}>
        {(url) => (
          <Portal>
            <ComputerPreviewOverlay screenshotUrl={url()} status={status()} onClose={() => setMaximized(false)} />
          </Portal>
        )}
      </Show>
    </>
  );
}

export function useThreadComputerLiveViewCard() {
  const { props } = useConversationViewScope();
  return (message: AgentMessage) => {
    const marker = message.actionMarker;
    if (marker?.kind === "computer-time-up")
      return <ComputerTimeUpChatCard resetsAt={marker.resetsAt} saved={marker.saved} routineId={marker.routineId} />;
    if (marker?.kind !== "computer-live-view") return undefined;
    return (
      <ComputerLiveViewChatCard
        machineId={marker.machineId}
        onOpenLiveView={props.onOpenComputerLiveView}
        onFetchScreenshot={props.onFetchComputerScreenshot}
      />
    );
  };
}

export function useChatCloudComputer(agentName: () => string | undefined): () => AgentComputerCardProps | undefined {
  const { t } = useText();
  const { props: view, canOpenInBuiltInBrowser, openInBuiltInBrowser } = useConversationViewScope();
  const [busy, setBusy] = createSignal(false);
  const inPanel = openWithPage(openInBuiltInBrowser);
  const newest = createMemo(() => {
    for (let index = view.messages.length - 1; index >= 0; index--) {
      const message = view.messages[index];
      const marker = message?.actionMarker;
      if (marker?.kind === "computer-live-view") return { machineId: marker.machineId, turnId: message?.turnId };
    }
    return undefined;
  });
  return () => {
    const machine = newest();
    if (!machine) return undefined;
    const opener = view.onOpenComputerLiveView;
    const running = Boolean(machine.turnId) && machine.turnId === view.activeTurnId;
    return {
      agentName: agentName() ?? t("chat.activity.agentFallback"),
      status: running ? "active" : "asleep",
      busy: busy(),
      onOpen: opener
        ? () => {
            if (busy()) return;
            setBusy(true);
            const here =
              view.openLinksInBrowser === true && view.server?.kind !== "remote" && canOpenInBuiltInBrowser()
                ? inPanel
                : undefined;
            void opener(machine.machineId, here)
              .catch(() => false)
              .finally(() => setBusy(false));
          }
        : undefined,
    };
  };
}
