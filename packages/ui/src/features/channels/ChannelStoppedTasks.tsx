import { CHANNEL_ASSIGNMENT_LIMIT_ERROR, type ChannelMember, type ChannelTask } from "@pokebots/contracts/ipc";
import { markdownPreviewText } from "@pokebots/contracts/markdown-preview-text";
import { Button, buttonVariants, DropdownMenu } from "@pokebots/ui";
import { createSignal, For, Show } from "solid-js";
import { useText } from "../../text";

type StoppedTask = Pick<ChannelTask, "id" | "ownerAgentId" | "error"> &
  Partial<Pick<ChannelTask, "instruction">> & {
    /** The owners of the tasks of the run, which the assignment limit names. */
    runAgentIds?: readonly string[];
  };

export function ChannelStoppedTasks(props: {
  /** A task with no `instruction` (an older story or caller) shows only its reason. */
  tasks: StoppedTask[];
  members: Pick<ChannelMember, "agentId">[];
  name: (agentId: string | null) => string;
  onResume: (taskId: string, recipientAgentId: string | null, operationId: string) => Promise<void>;
  /** Ends the task and its run. A host without `channel-task-cancel-v1` gives none, and the card shows no Cancel. */
  onCancel?: ((taskId: string, operationId: string) => Promise<void>) | undefined;
}) {
  const { t, format, sourceText, errorMessage } = useText();
  // The host sends the limit as a rule ("Continue or reassign"), which tells the reader nothing that the
  // buttons do not. The card says what happened instead: the members passed the work around.
  const reason = (task: StoppedTask) => {
    if (task.error !== CHANNEL_ASSIGNMENT_LIMIT_ERROR) return task.error ? sourceText(task.error) : null;
    const names = (task.runAgentIds ?? []).map((agentId) => props.name(agentId));
    return names.length > 1
      ? t("channel.stoppedTask.assignmentLoop", { names: format.list(names) })
      : t("channel.stoppedTask.assignmentLoopMembers");
  };
  return (
    <Show when={props.tasks.length}>
      <div class="channel-paused-tasks">
        <For each={props.tasks} keyed={(task) => task.id}>
          {(task) => {
            const [pending, setPending] = createSignal(false);
            const [error, setError] = createSignal<string | null>(null);
            const operations = new Map<string | null, string>();
            const alternatives = () => props.members.filter((member) => member.agentId !== task().ownerAgentId);
            const recover = async (target: string | null, cancel?: NonNullable<typeof props.onCancel>) => {
              if (pending()) return;
              const key = cancel ? "" : target;
              const operationId = operations.get(key) ?? crypto.randomUUID();
              operations.set(key, operationId);
              setPending(true);
              setError(null);
              try {
                await (cancel ? cancel(task().id, operationId) : props.onResume(task().id, target, operationId));
                operations.delete(key);
              } catch (failure) {
                setError(errorMessage(failure, t("channel.stoppedTask.actionFailed")));
              } finally {
                setPending(false);
              }
            };
            return (
              <section
                class="channel-paused-task"
                aria-label={t("channel.stoppedTask.label", { name: props.name(task().ownerAgentId) })}
              >
                <div class="channel-paused-task-text">
                  <Show when={task().instruction && markdownPreviewText(task().instruction ?? "")}>
                    {(subject) => (
                      <p class="channel-paused-task-subject" title={subject()}>
                        <strong>{props.name(task().ownerAgentId)}</strong> {subject()}
                      </p>
                    )}
                  </Show>
                  <Show when={reason(task()) !== error()}>
                    <p class="channel-paused-task-reason">{reason(task())}</p>
                  </Show>
                  <Show when={!alternatives().length}>
                    <p class="channel-paused-task-reason">{t("channel.stoppedTask.noReassignment")}</p>
                  </Show>
                  <Show when={pending()}>
                    <p class="channel-paused-task-reason" role="status">
                      {t("common.saving")}
                    </p>
                  </Show>
                  <Show when={error()}>
                    <p class="channel-paused-task-reason" role="alert">
                      {error()}
                    </p>
                  </Show>
                </div>
                <div class="channel-paused-task-actions">
                  <Show
                    when={
                      !task().ownerAgentId || props.members.some((member) => member.agentId === task().ownerAgentId)
                    }
                  >
                    <Button size="xs" disabled={pending()} onClick={() => void recover(null)}>
                      {t("common.continue")}
                    </Button>
                  </Show>
                  <Show when={alternatives().length}>
                    <DropdownMenu.Root placement="top-start">
                      <DropdownMenu.Trigger
                        class={buttonVariants({ variant: "ghost", size: "xs" })}
                        aria-label={t("channel.stoppedTask.reassignLabel", { name: props.name(task().ownerAgentId) })}
                        disabled={pending()}
                      >
                        {t("channel.stoppedTask.reassign")}
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content>
                          <For each={alternatives()}>
                            {(member) => (
                              <DropdownMenu.Item onSelect={() => void recover(member.agentId)}>
                                {props.name(member.agentId)}
                              </DropdownMenu.Item>
                            )}
                          </For>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </Show>
                  <Show when={props.onCancel}>
                    {(cancel) => (
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={pending()}
                        onClick={() => void recover(null, cancel())}
                      >
                        {t("channel.stoppedTask.cancel")}
                      </Button>
                    )}
                  </Show>
                </div>
              </section>
            );
          }}
        </For>
      </div>
    </Show>
  );
}
