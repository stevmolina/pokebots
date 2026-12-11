import { buttonVariants, Check, ChevronDown, DropdownMenu, Laptop, Server } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { For, Show } from "solid-js";

/** One machine that can run a session: the home server, or a member's own computer. */
interface RunOnMachine {
  id: string;
  name: string;
  kind: "home" | "computer";
  /** False for a computer that is off now: the menu shows it greyed, and it cannot be chosen. */
  online: boolean;
}

export interface ComposerRunOnProps {
  /** The home and each computer that the member may choose. The menu shows only when there is more than the home. */
  machines: readonly RunOnMachine[];
  /** The id of the machine that the session runs on. Null means the home. */
  current: string | null;
  /** A turn of the session runs: the session cannot move now. */
  busy: boolean;
  /** The session has no message yet, so a choice only sets where it starts. */
  fresh?: boolean | undefined;
  /** Reads the machines again. It runs when the row shows and when the menu opens. */
  onRefresh: () => void;
  /** Chooses a machine. Null returns the session to the home. */
  onChange: (runOn: string | null) => void;
}

/**
 * The "Run on" menu under a message box. It names the machine that runs the agent process of this
 * session. The agent and its history stay on the home server.
 */
export function ComposerRunOn(props: ComposerRunOnProps) {
  const { t } = useText();
  const label = (machine: RunOnMachine) => (machine.kind === "home" ? t("composer.runOn.home") : machine.name);
  const isCurrent = (machine: RunOnMachine) =>
    machine.kind === "home" ? props.current === null || props.current === machine.id : props.current === machine.id;
  const current = () => props.machines.find(isCurrent);
  const currentLabel = () => {
    const machine = current();
    return machine ? label(machine) : (props.current ?? t("composer.runOn.home"));
  };
  return (
    <Show when={props.machines.length > 1}>
      <div class="composer-run-on">
        <DropdownMenu.Root
          placement="top-start"
          gutter={6}
          modal={false}
          onOpenChange={(open) => {
            if (open) props.onRefresh();
          }}
        >
          <DropdownMenu.Trigger
            class={`${buttonVariants({ variant: "ghost", size: "xs" })} composer-run-on-trigger`}
            aria-label={`${t("composer.runOn.label")}: ${t("composer.runOn.current", { machine: currentLabel() })}`}
          >
            <Show when={current()?.kind === "computer"} fallback={<Server aria-hidden="true" />}>
              <Laptop aria-hidden="true" />
            </Show>
            <span class="composer-run-on-label">{t("composer.runOn.label")}</span>
            <span class="composer-run-on-value">{currentLabel()}</span>
            <ChevronDown aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="composer-run-on-menu" aria-label={t("composer.runOn.menuTitle")}>
              <p class="ui-menu-label" aria-hidden="true">
                {t("composer.runOn.menuTitle")}
              </p>
              <Show when={props.busy}>
                <p class="composer-run-on-note" role="status">
                  {t("composer.runOn.busy")}
                </p>
              </Show>
              <For each={props.machines} keyed={(machine) => machine.id}>
                {(machine) => (
                  <DropdownMenu.Item
                    disabled={props.busy || !machine().online}
                    onSelect={() => {
                      if (!isCurrent(machine())) props.onChange(machine().kind === "home" ? null : machine().id);
                    }}
                  >
                    <span class="ui-menu-check" data-checked={isCurrent(machine()) ? "" : undefined} aria-hidden="true">
                      <Show when={isCurrent(machine())}>
                        <Check />
                      </Show>
                    </span>
                    <span>{label(machine())}</span>
                    <Show when={!machine().online}>
                      <span class="ui-menu-trailing">{t("composer.runOn.offline")}</span>
                    </Show>
                  </DropdownMenu.Item>
                )}
              </For>
              <DropdownMenu.Separator />
              <p class="composer-run-on-note">{t(props.fresh ? "composer.runOn.note" : "composer.runOn.switchNote")}</p>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </Show>
  );
}
