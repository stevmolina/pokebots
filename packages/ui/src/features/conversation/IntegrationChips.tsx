import { For, Show } from "solid-js";
import { Brain, MessageCircle, Monitor } from "../../icons";
import { Spinner } from "../../surface";
import { useText } from "../../text";
import {
  distinctIntegrationSteps,
  type IntegrationStep,
  integrationStep,
  integrationStepDetail,
  integrationStepLabel,
} from "./integration-steps";

/**
 * One Second Brain, Rooms or Agent Computer step as a small chip: the app's icon, or a spinner while
 * it runs, the action and what it worked on. "Searched brain · pricing", "Posted in · launch".
 */
export function IntegrationChip(props: { step: IntegrationStep; running?: boolean | undefined }) {
  const { t } = useText();
  const detail = () => integrationStepDetail(props.step);
  return (
    <span class="integration-chip" data-app={props.step.app} data-running={props.running ? "" : undefined}>
      <span class="integration-chip-icon" aria-hidden="true">
        <Show when={!props.running} fallback={<Spinner size="sm" />}>
          <Show when={props.step.app !== "computer"} fallback={<Monitor />}>
            {props.step.app === "brain" ? <Brain /> : <MessageCircle />}
          </Show>
        </Show>
      </span>
      <span class="integration-chip-action">{t(integrationStepLabel(props.step, props.running === true))}</span>
      <Show when={detail()}>
        {(text) => (
          <>
            <span class="integration-chip-separator" aria-hidden="true">
              ·
            </span>
            {/* A query or a room name is the user's text, so it takes its direction from its letters. */}
            <span class="integration-chip-detail" dir="auto" title={text()}>
              {text()}
            </span>
          </>
        )}
      </Show>
    </span>
  );
}

/**
 * The Second Brain and Rooms steps of a finished turn, as a row of chips, and one grey line for its
 * brain writes, as "Brain updated, 2 changes". Nothing when the turn used neither app.
 */
export function IntegrationChips(props: { texts: readonly string[] }) {
  const { t } = useText();
  const chips = () => distinctIntegrationSteps(props.texts).filter((step) => step.action !== "save");
  const saves = () =>
    props.texts.filter((text) => {
      const step = integrationStep(text);
      return step?.app === "brain" && step.action === "save";
    }).length;
  return (
    <Show when={chips().length > 0 || saves() > 0}>
      <div class="integration-chips">
        <Show when={chips().length > 0}>
          <ul class="integration-chip-row" aria-label={t("chat.integration.chips")}>
            <For each={chips()}>
              {(step) => (
                <li>
                  <IntegrationChip step={step} />
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={saves() > 0}>
          <p class="integration-summary">
            <Brain class="integration-summary-icon" aria-hidden="true" />
            {t("chat.integration.brainSummary", { count: saves() })}
          </p>
        </Show>
      </div>
    </Show>
  );
}
