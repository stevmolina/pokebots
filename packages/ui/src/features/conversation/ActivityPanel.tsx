import { Button, X } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import type { AgentMessage, AgentProfile } from "../../data";
import { useText } from "../../text";
import { sidebarElapsedTime } from "../sidebar/sidebar-filtering";
import { ChatActionMarker } from "./ChatActionMarker";
import { ContextCompactionMarker, type ContextCompactionView } from "./ContextUsage";

export interface ActivityPanelProps {
  /** The current context compaction of this chat. Null when this chat has none. */
  compaction: ContextCompactionView | null;
  messages: readonly AgentMessage[];
  agents: AgentProfile[];
  onSelectAgent: (id: string) => void;
  availableRoutineIds?: readonly string[] | undefined;
  onOpenRoutine: (routine: { routineId: string; name: string }) => void;
  onClosePanel: () => void;
  /** The handle on the start edge that sets the width of the side panel. */
  resizer?: JSX.Element;
}

/** Shows recent background events first, scoped to the loaded conversation. */
export function ActivityPanel(props: ActivityPanelProps) {
  const { t, format } = useText();
  /** A short time, as on a chat row: "3h" in the last day, else the date. */
  const shortTime = (timestamp: string) => {
    const at = Date.parse(timestamp);
    if (Number.isNaN(at)) return "";
    const now = Date.now();
    if (now - at < 24 * 60 * 60 * 1000) return sidebarElapsedTime(timestamp, now, t, format);
    return format.date(new Date(at), { month: "short", day: "numeric" });
  };
  return (
    <aside
      id="activity-panel"
      class="browser-panel activity-panel"
      aria-label={t("conversation.sidePanel.pane.activity")}
    >
      {props.resizer}
      <header class="file-preview-header side-panel-pane-header">
        <h2 class="side-panel-pane-title">{t("conversation.sidePanel.pane.activity")}</h2>
        <Button
          type="button"
          variant="ghost"
          class="browser-toolbar-button side-panel-pane-close"
          aria-label={t("conversation.sidePanel.closePanel")}
          onClick={() => props.onClosePanel()}
        >
          <X class="browser-toolbar-icon" />
        </Button>
      </header>
      <div class="activity-panel-body">
        <Show when={props.compaction}>{(compaction) => <ContextCompactionMarker compaction={compaction()} />}</Show>
        <For
          each={props.messages
            .filter((m) => m.actionMarker?.kind === "routine-run" || m.actionMarker?.kind === "agent-message")
            .reverse()}
          fallback={
            <Show when={!props.compaction}>
              <p class="activity-panel-empty">{t("conversation.activity.empty")}</p>
            </Show>
          }
        >
          {(message) => (
            <Show when={message.actionMarker}>
              {(marker) => (
                <div class="activity-panel-item">
                  <ChatActionMarker
                    marker={marker()}
                    onOpenRoutine={props.onOpenRoutine}
                    routineAvailable={
                      !message.routine || props.availableRoutineIds?.includes(message.routine.routineId) === true
                    }
                    agents={props.agents}
                    onSelectAgent={props.onSelectAgent}
                  />
                  <time class="activity-panel-time" datetime={marker().timestamp}>
                    {shortTime(marker().timestamp)}
                  </time>
                  <Show when={message.body.trim()}>
                    <p>{message.body}</p>
                  </Show>
                </div>
              )}
            </Show>
          )}
        </For>
      </div>
    </aside>
  );
}
