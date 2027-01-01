import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { Button, Dialog, Field, Input } from "@pokebots/ui";
import { Show } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "./AgentAvatar";
import type { FirstAgentDraft } from "./FirstAgentSetup";
import { instructionsTooLong } from "./InstructionsLimit";
import { MascotPicker } from "./MascotPicker";
import { type NewAgentMachineChoice, NewAgentMachineRow } from "./NewAgentMachineRow";

// A fast save can replace the dialog with a chat between the clicks of a double-click.
// The new target can start its own click count, so compare pointer positions instead.
function guardCreateClick(event: MouseEvent): void {
  if (!event.detail) return;
  const { clientX, clientY } = event;
  function guard(next: MouseEvent): void {
    if (!next.detail || Math.hypot(next.clientX - clientX, next.clientY - clientY) > 12) return;
    next.preventDefault();
    next.stopImmediatePropagation();
  }
  window.addEventListener("click", guard, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", guard, true), 450);
}

export interface NewAgentDialogProps {
  value: FirstAgentDraft;
  submitting?: boolean;
  error?: string | null;
  /** With several computers, the one of the new agent. */
  machine?: NewAgentMachineChoice | undefined;
  onChange: (value: FirstAgentDraft) => void;
  onSubmit: (value: FirstAgentDraft) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * A new agent, as a small dialog: a face, a color and a name. The purpose and the model are not asked here: the
 * draft keeps the model that the window resolved for it, and the user sets both in Edit agent later. The first
 * agent of a server keeps the full page (`FirstAgentSetup`), where a suggestion fills all of the form.
 */
export function NewAgentDialog(props: NewAgentDialogProps) {
  const { t, sourceText } = useText();
  const canSubmit = () =>
    Boolean(props.value.name.trim()) &&
    !instructionsTooLong(props.value.purpose) &&
    !props.submitting &&
    props.machine?.selectedId !== null;

  function updateDraft(updates: Partial<FirstAgentDraft>): void {
    if (props.submitting) return;
    props.onChange({ ...props.value, ...updates, suggestionId: null });
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !props.submitting) props.onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="new-agent-dialog-overlay" />
        <Dialog.Content class="new-agent-dialog" aria-describedby={undefined}>
          <form
            class="new-agent-dialog-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSubmit()) void props.onSubmit(props.value);
            }}
          >
            <Dialog.Title as="h2" class="new-agent-dialog-title">
              {t("agent.setup.titleAdditional")}
            </Dialog.Title>

            <div class="new-agent-dialog-avatar">
              <AgentAvatar
                seed={props.value.avatarSeed}
                hue={props.value.avatarHue}
                color={props.value.avatarColor ?? null}
                motion="idle"
                animationOffset={0.4}
              />
            </div>

            <div class="first-mascots">
              <MascotPicker
                seed={props.value.avatarSeed}
                hue={props.value.avatarHue}
                color={props.value.avatarColor ?? null}
                disabled={Boolean(props.submitting)}
                onChange={(choice) => updateDraft(choice)}
              />
            </div>
            <Field label={t("agent.setup.name")} required>
              <Input
                value={props.value.name}
                maxlength={INPUT_LIMITS.agentName}
                autocomplete="off"
                disabled={props.submitting}
                onValueChange={(name) => updateDraft({ name })}
              />
            </Field>

            <Show when={props.machine}>
              {(choice) => <NewAgentMachineRow choice={choice()} disabled={props.submitting} />}
            </Show>

            <Show when={props.error}>
              {(error) => (
                <p class="first-agent-error" role="alert">
                  {sourceText(error())}
                </p>
              )}
            </Show>

            <div class="new-agent-dialog-actions">
              <Button type="button" variant="ghost" disabled={props.submitting} onClick={() => props.onCancel()}>
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                onClick={guardCreateClick}
                variant="default"
                disabled={!canSubmit()}
                loading={props.submitting}
                loadingLabel={t("agent.setup.creating")}
              >
                {t("agent.setup.create")}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
