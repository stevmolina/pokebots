/**
 * The cloud computers of a server's Agent Computer account: one row each, with its state, when it
 * pauses itself, and a button that opens its live view. The live view link is a bearer link: it opens
 * in the user's browser and the list never shows it as text.
 */

import { Button, ExternalLink, Monitor } from "@pokebots/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";
import { type ComputerAction, ComputerControls } from "./ComputerControls";

export interface CloudComputer {
  id: string;
  size?: string | null | undefined;
  context: string;
  /** `running` or `paused`. Another state shows as it comes. */
  status: string;
  deadlineAt: string | null;
  liveViewUrl: string | null;
}

export interface CloudComputerListProps {
  machines: readonly CloudComputer[];
  busy?: boolean | undefined;
  onManage?: ComputerAction | undefined;
  onOpenLiveView: (url: string) => void;
  screenshot?: { machineId: string; image: string } | null | undefined;
}

export function CloudComputerList(props: CloudComputerListProps) {
  return (
    <ul class="cloud-computers">
      <For each={props.machines} keyed={(machine) => machine.id}>
        {(machine) => (
          <li>
            <CloudComputerRow
              machine={machine()}
              busy={props.busy}
              onManage={props.onManage}
              onOpenLiveView={props.onOpenLiveView}
              screenshot={props.screenshot?.machineId === machine().id ? props.screenshot?.image : undefined}
            />
          </li>
        )}
      </For>
    </ul>
  );
}

function CloudComputerRow(props: {
  machine: CloudComputer;
  busy?: boolean | undefined;
  onManage?: ComputerAction | undefined;
  onOpenLiveView: (url: string) => void;
  screenshot?: string | undefined;
}) {
  const { t, format } = useText();
  const running = () => props.machine.status === "running";
  const state = () =>
    running()
      ? t("server.cloudComputers.running")
      : props.machine.status === "paused"
        ? t("server.cloudComputers.paused")
        : props.machine.status;
  const until = () => {
    const deadline = props.machine.deadlineAt;
    if (!running() || !deadline) return null;
    const time = Date.parse(deadline);
    return Number.isNaN(time) ? null : format.date(time, { hour: "numeric", minute: "2-digit" });
  };
  return (
    <>
      <div class="cloud-computer" data-state={running() ? "running" : "paused"}>
        <Monitor class="cloud-computer-icon" aria-hidden="true" />
        <span class="cloud-computer-copy">
          <strong class="cloud-computer-name">{props.machine.context}</strong>
          <span class="cloud-computer-meta">
            <span class="cloud-computer-meta-item">
              <span class="cloud-computer-dot" aria-hidden="true" />
              {state()}
            </span>
            <Show when={props.machine.size}>
              <span class="cloud-computer-meta-item">
                {props.machine.size === "large"
                  ? t("server.computers.large")
                  : props.machine.size === "standard"
                    ? t("server.computers.standard")
                    : props.machine.size}
              </span>
            </Show>
            <Show when={until()}>
              {(time) => (
                <span class="cloud-computer-meta-item">{t("server.cloudComputers.until", { time: time() })}</span>
              )}
            </Show>
          </span>
        </span>
        <div class="cloud-computer-actions">
          <Show when={props.machine.liveViewUrl}>
            {(url) => (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label={t("server.cloudComputers.openLiveViewOf", { name: props.machine.context })}
                onClick={() => {
                  const target = URL.parse(url());
                  if (target?.protocol === "https:" || target?.protocol === "http:") props.onOpenLiveView(url());
                }}
              >
                <ExternalLink aria-hidden="true" />
                {t("server.cloudComputers.liveView")}
              </Button>
            )}
          </Show>
          <Show when={props.onManage}>
            {(manage) => (
              <>
                <Show when={!running() && !props.machine.liveViewUrl}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={props.busy}
                    onClick={() =>
                      void manage()({
                        operation: "start",
                        target: props.machine.context,
                        size: props.machine.size === "large" ? "large" : "standard",
                        confirm: "no",
                      })
                    }
                  >
                    {t(props.machine.status === "paused" ? "server.computers.resume" : "server.computers.start")}
                  </Button>
                </Show>
                <ComputerControls
                  machine={props.machine}
                  busy={Boolean(props.busy)}
                  showStart={!props.machine.liveViewUrl}
                  onManage={manage()}
                />
              </>
            )}
          </Show>
        </div>
      </div>
      <Show when={props.screenshot}>
        {(image) => <img class="computer-screenshot" src={image()} alt={t("server.computers.screenshot")} />}
      </Show>
    </>
  );
}
