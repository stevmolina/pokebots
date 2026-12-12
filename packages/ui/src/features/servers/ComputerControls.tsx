import type { ComputerManagementInput } from "@pokebots/contracts/ipc";
import { Button, buttonVariants, ConfirmDialog, DropdownMenu, Ellipsis, Field, Input } from "@pokebots/ui";
import { createStore, Show } from "solid-js";
import { useText } from "../../text";
import type { CloudComputer } from "./CloudComputerList";

export type ComputerAction = (input: ComputerManagementInput) => Promise<void>;

export function ComputerStartForm(props: { busy: boolean; onManage: ComputerAction }) {
  const { t } = useText();
  const [state, setState] = createStore<{ context: string; size: "standard" | "large" }>({
    context: "",
    size: "standard",
  });
  return (
    <form
      class="agent-computer-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!props.busy && /^[a-z0-9-]{1,32}$/u.test(state.context))
          void props.onManage({ operation: "start", target: state.context, size: state.size, confirm: "no" });
      }}
    >
      <Field label={t("server.computers.context")} description={t("server.computers.contextHint")}>
        <Input
          value={state.context}
          maxlength={32}
          pattern="[a-z0-9-]{1,32}"
          required
          onValueChange={(value) =>
            setState((state) => {
              state.context = value;
            })
          }
        />
      </Field>
      <div class="agent-computer-actions">
        <Button
          type="button"
          variant={state.size === "standard" ? "secondary" : "ghost"}
          aria-pressed={state.size === "standard" ? "true" : "false"}
          disabled={props.busy}
          onClick={() =>
            setState((state) => {
              state.size = "standard";
            })
          }
        >
          {t("server.computers.standard")}
        </Button>
        <Button
          type="button"
          variant={state.size === "large" ? "secondary" : "ghost"}
          aria-pressed={state.size === "large" ? "true" : "false"}
          disabled={props.busy}
          onClick={() =>
            setState((state) => {
              state.size = "large";
            })
          }
        >
          {t("server.computers.large")}
        </Button>
        <Button type="submit" disabled={props.busy || !/^[a-z0-9-]{1,32}$/u.test(state.context)}>
          {t("server.computers.start")}
        </Button>
      </div>
    </form>
  );
}

export function ComputerControls(props: {
  machine: CloudComputer;
  busy: boolean;
  showStart: boolean;
  onManage: ComputerAction;
}) {
  const { t } = useText();
  const [state, setState] = createStore({ confirm: false });
  const act = (operation: ComputerManagementInput["operation"]) =>
    props.onManage({
      operation,
      target: operation === "start" ? props.machine.context : props.machine.id,
      size: props.machine.size === "large" ? "large" : "standard",
      confirm: operation === "destroy" ? "yes" : "no",
    });
  return (
    <>
      <DropdownMenu.Root placement="bottom-end" gutter={4} modal={false}>
        <DropdownMenu.Trigger
          class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label={t("server.computers.actions")}
          disabled={props.busy}
        >
          <Ellipsis aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <Show when={props.machine.status === "running"}>
              <DropdownMenu.Item disabled={props.busy} onSelect={() => void act("stop")}>
                {t("server.computers.stop")}
              </DropdownMenu.Item>
              <DropdownMenu.Item disabled={props.busy} onSelect={() => void act("screenshot")}>
                {t("server.computers.screenshot")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
            </Show>
            <Show when={props.machine.status !== "running" && !props.showStart}>
              <DropdownMenu.Item disabled={props.busy} onSelect={() => void act("start")}>
                {t(props.machine.status === "paused" ? "server.computers.resume" : "server.computers.start")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
            </Show>
            <DropdownMenu.Item
              class="ui-action-menu-danger"
              disabled={props.busy}
              onSelectAfterClose={() =>
                setState((state) => {
                  state.confirm = true;
                })
              }
            >
              {t("server.computers.destroy")}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ConfirmDialog
        open={state.confirm}
        onCancel={() =>
          setState((state) => {
            state.confirm = false;
          })
        }
        title={t("server.computers.destroyTitle", { name: props.machine.context })}
        description={t("server.computers.destroyDescription")}
        confirmLabel={t("server.computers.destroy")}
        pending={props.busy}
        onConfirm={async () => {
          await act("destroy");
          setState((state) => {
            state.confirm = false;
          });
        }}
      />
    </>
  );
}
