import { Button, ChevronRight, Plus } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { For, Show } from "solid-js";
import type { RoutineSelectionRequest } from "./AgentRoutinesSettings";
import { routineCompleted, routineListSummary } from "./routine-summary";
import type { RoutineEditorRecord } from "./routines-port";

interface AgentRoutinesOverviewProps {
  routines: RoutineEditorRecord[];
  /** Opens the routines page on one routine, on a new one (`routineId` null), or on the whole list (null). */
  onOpen: (request: RoutineSelectionRequest | null) => void;
}

/** The Routines tab of the agent panel: the list of routines, a new-routine button and a link to the page. */
export function AgentRoutinesOverview(props: AgentRoutinesOverviewProps) {
  const text = useText();
  const { t } = text;
  return (
    <div class="agent-routines-tab">
      <div class="agent-routines-tab-header">
        <h3 class="agent-sessions-group-title">
          {t("agentSettings.links.routines")}
          <span class="agent-sessions-group-count">{props.routines.length}</span>
        </h3>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          class="agent-sessions-new"
          aria-label={t("routine.calendar.new")}
          title={t("routine.calendar.new")}
          onClick={() => props.onOpen({ routineId: null, routineName: "", nonce: Date.now() })}
        >
          <Plus aria-hidden="true" />
        </Button>
      </div>
      <Show
        when={props.routines.length > 0}
        fallback={<p class="agent-routines-tab-empty">{t("routine.settings.empty")}</p>}
      >
        <div class="agent-sessions-list">
          <For each={props.routines} keyed={(routine) => routine.id}>
            {(routine) => (
              <Button
                variant="ghost"
                type="button"
                class="agent-routines-tab-row"
                data-paused={routine().active ? undefined : ""}
                onClick={() =>
                  props.onOpen({ routineId: routine().id, routineName: routine().name, nonce: Date.now() })
                }
              >
                <span class="agent-routines-tab-text">
                  <span class="agent-routines-tab-name">{routine().name}</span>
                  <span class="agent-routines-tab-summary">
                    {routineCompleted(routine())
                      ? t("routine.settings.completed", { schedule: routineListSummary(routine(), text) })
                      : routineListSummary(routine(), text)}
                  </span>
                </span>
                <Show when={!routine().active && !routineCompleted(routine())}>
                  <span class="agent-sessions-time">{t("routine.settings.paused")}</span>
                </Show>
              </Button>
            )}
          </For>
        </div>
      </Show>
      <Button
        variant="ghost"
        size="sm"
        type="button"
        class="agent-sessions-footer-link"
        onClick={() => props.onOpen(null)}
      >
        <span>{t("agentSettings.links.routines")}</span>
        <ChevronRight class="agent-sessions-chevron" aria-hidden="true" />
      </Button>
    </div>
  );
}
