/**
 * The machine chips over the chat list, and the notices of the "All machines" view.
 *
 * The chips sit over the list in every view while the user has more than one machine: "All", then
 * one round chip per machine with its logo. "All" is the "All machines" view; a machine is that
 * machine's own chat list. The chosen chip
 * shows its name. A dot marks a machine with a chat that waits for the user (warning color) or one
 * that is unread (accent), and a machine that does not answer is dimmed. The chips are one radio
 * group, so the arrow keys move between them.
 *
 * A chosen machine that does not answer shows one muted line in the list, with a retry. "All" shows no
 * line for a machine that is offline: the other machines still show, and its chip is dimmed.
 */

import { Button } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, For, Show } from "solid-js";
import { useText } from "../../text";
import { AllMachinesMark } from "../servers/MachineIcon";
import { MACHINE_STATE_LABEL, type Machine } from "../servers/MachinesPage";
import { ServerMark } from "../servers/ServerRail";
import { useSidebarScope } from "./sidebar-scope";
import type { SidebarAllMachines, SidebarMachineChipsProps } from "./sidebar-types";

/** The machines that the list shows now: the chosen one, or all of them. */
function shownMachines(view: SidebarAllMachines): readonly Machine[] {
  return view.filter === null ? view.machines : view.machines.filter((machine) => machine.id === view.filter);
}

/**
 * The machine of a shared room row and of a folder, for the small mark at its end. The mark tells
 * machines apart, so it shows only while the list shows more than one machine.
 */
export function useSidebarMachineMarks() {
  const { props } = useSidebarScope();
  const marksShown = () => {
    const view = props.allMachines;
    return view !== undefined && view.filter === null && view.machines.length > 1;
  };
  const machineById = createMemo(
    () => new Map((props.allMachines?.machines ?? []).map((machine) => [machine.id, machine])),
  );
  const sharedNames = createMemo(() => {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const machine of props.allMachines?.machines ?? []) {
      if (seen.has(machine.name)) shared.add(machine.name);
      seen.add(machine.name);
    }
    return shared;
  });
  const mark = (serverId: string | undefined): Machine | undefined => {
    if (!marksShown() || serverId === undefined) return undefined;
    const machine = machineById().get(serverId);
    return machine && sharedNames().has(machine.name) ? machine : undefined;
  };
  return {
    /** A shared room row marks its machine only when another machine in view has the same name. */
    channel: (channelId: string) => mark(props.allMachines?.channelServers?.get(channelId)?.serverId),
  };
}

/**
 * The machine of a bot row, while the user has more than one machine. The row does not show it: the
 * tooltip of the row does, on hover and on keyboard focus. An offline machine greys its rows.
 */
export function useSidebarAgentMachine() {
  const { props } = useSidebarScope();
  return (agentId: string): { machine: Machine; offline: boolean } | undefined => {
    const view = props.allMachines;
    if (!view || view.machines.length < 2) return undefined;
    const ref = view.agentServers.get(agentId);
    const machine = ref && view.machines.find((candidate) => candidate.id === ref.serverId);
    return machine && { machine, offline: ref.offline === true };
  };
}

/** One chip of the group. Only the checked chip is in the tab order; the arrow keys move the choice. */
function MachineChip(chipProps: {
  checked: boolean;
  label: string;
  state?: Machine["state"] | undefined;
  attention?: "waiting" | "unread" | undefined;
  name: string;
  onChoose: () => void;
  children: JSX.Element;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      role="radio"
      class="sidebar-machine-chip no-drag"
      aria-checked={chipProps.checked ? "true" : "false"}
      aria-label={chipProps.label}
      tabindex={chipProps.checked ? 0 : -1}
      title={chipProps.checked ? undefined : chipProps.name}
      data-state={chipProps.state}
      onClick={() => chipProps.onChoose()}
    >
      <span class="sidebar-machine-chip-mark" aria-hidden="true">
        {chipProps.children}
      </span>
      <Show when={chipProps.checked}>
        <span class="sidebar-machine-chip-name" aria-hidden="true">
          {chipProps.name}
        </span>
      </Show>
      <Show when={chipProps.attention}>
        {(attention) => <span class="sidebar-machine-chip-dot" data-attention={attention()} aria-hidden="true" />}
      </Show>
    </Button>
  );
}

/** The chips over the list: "All", then each machine in the order of the server menu. */
export function SidebarMachineChips(chipsProps: { chips: SidebarMachineChipsProps }) {
  const { t } = useText();
  const chips = () => chipsProps.chips;
  /** The choices in order: null is "All". */
  const choices = createMemo(() => [null, ...chips().machines.map((machine) => machine.id)]);
  const choose = (serverId: string | null) => {
    if (serverId !== chips().chosen) chips().onChoose(serverId);
  };
  const machineLabel = (machine: Machine) => {
    const attention = chips().attention[machine.id];
    return [
      machine.name,
      machine.state === "online" ? "" : t(MACHINE_STATE_LABEL[machine.state]),
      attention === "waiting" ? t("sidebar.waiting.title") : attention === "unread" ? t("sidebar.chat.unread") : "",
    ]
      .filter(Boolean)
      .join(". ");
  };
  let group: HTMLDivElement | undefined;
  // The chosen chip stays in view when the row of chips scrolls sideways.
  createEffect(
    () => chipsProps.chips.chosen,
    () => {
      requestAnimationFrame(() =>
        group
          ?.querySelector<HTMLElement>("[aria-checked='true']")
          ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
      );
    },
  );
  /** The arrow keys, Home and End move the choice, and the focus with it, as in a radio group. */
  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const ids = choices();
    const index = ids.indexOf(chips().chosen);
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const step = { ArrowRight: rtl ? -1 : 1, ArrowDown: 1, ArrowLeft: rtl ? 1 : -1, ArrowUp: -1 }[event.key];
    let next: number | undefined;
    if (step !== undefined) next = (index + step + ids.length) % ids.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = ids.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    choose(ids[next] ?? null);
    const group = event.currentTarget;
    requestAnimationFrame(() => group.querySelectorAll<HTMLElement>("[role='radio']")[next ?? 0]?.focus());
  };
  return (
    <div
      ref={group}
      class="sidebar-machine-chips"
      role="radiogroup"
      aria-label={t("server.allMachines.filter")}
      onKeyDown={onKeyDown}
    >
      <MachineChip
        checked={chips().chosen === null}
        label={t("server.allMachines.all")}
        name={t("server.allMachines.all")}
        onChoose={() => choose(null)}
      >
        <AllMachinesMark />
      </MachineChip>
      <For each={chips().machines} keyed={(machine) => machine.id}>
        {(machine) => (
          <MachineChip
            checked={chips().chosen === machine().id}
            label={machineLabel(machine())}
            name={machine().name}
            state={machine().state}
            attention={chips().attention[machine().id]}
            onChoose={() => choose(machine().id)}
          >
            <ServerMark server={machine()} />
          </MachineChip>
        )}
      </For>
    </div>
  );
}

/** Why a machine of the choice shows no chats, or null while its chats show. */
function machineNotice(
  machine: Machine,
  single: boolean,
  hasRows: boolean,
  t: ReturnType<typeof useText>["t"],
): string | null {
  const name = machine.name;
  // "All" stays quiet about a machine that is offline, asleep or connecting: its chip is dimmed, and its
  // agents show when it is back. Only the machine's own list says why it is empty.
  if (!single && machine.state !== "online") return null;
  if (machine.state === "connecting") return t("server.allMachines.connecting", { name });
  // Between two attempts: the retry starts the next attempt now.
  if (machine.state === "reconnecting") return t("server.allMachines.reconnecting", { name });
  if (machine.state === "sleeping") return t("server.allMachines.sleeping", { name });
  if (machine.state !== "online") {
    // Its agents stay in the list, so the line does not say that they show later.
    return hasRows && machine.state === "offline"
      ? t("sidebar.agent.machineOffline", { name })
      : t("server.allMachines.offline", { name });
  }
  if (machine.agents.status === "failed") return t("server.allMachines.loadFailed", { name });
  // "All" shows the other machines while one loads or has no agents, so only one machine says so.
  if (!single) return null;
  if (machine.agents.status === "loading") return t("server.machines.loading");
  return hasRows ? null : t("server.machines.noAgents");
}

/** One muted line for each machine of the choice that shows no chats, with a retry where one helps. */
export function SidebarMachineNotices(noticeProps: { view: SidebarAllMachines }) {
  const { t } = useText();
  const notices = createMemo(() => {
    const single = noticeProps.view.filter !== null;
    // The rows of the list are the agents that the machine shows, the open server's live ones too.
    const withRows = new Set([...noticeProps.view.agentServers.values()].map((ref) => ref.serverId));
    return shownMachines(noticeProps.view).flatMap((machine) => {
      const text = machineNotice(machine, single, withRows.has(machine.id), t);
      return text === null ? [] : [{ machine, text }];
    });
  });
  return (
    <For each={notices()} keyed={(notice) => notice.machine.id}>
      {(notice) => (
        <div class="sidebar-machine-notice">
          <span>{notice().text}</span>
          {/* A machine that connects or loads needs no retry. */}
          <Show
            when={
              notice().machine.state !== "connecting" &&
              !(notice().machine.state === "online" && notice().machine.agents.status !== "failed")
            }
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => noticeProps.view.onRetry(notice().machine.id)}
            >
              {t("server.machines.retry")}
            </Button>
          </Show>
        </div>
      )}
    </For>
  );
}
