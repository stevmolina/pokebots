import type {
  ShiplyDevice,
  ShiplyRequest,
  ShiplyRoute,
  ShiplySessionRef,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import { SHIPLY_MAX_GOAL } from "@pokebots/contracts/team-protocol/shiply-v1";
import { createTeamRequestId } from "@pokebots/team-client/request-id";
import { Button, ChevronDown, Input, Skeleton, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, For, Show } from "solid-js";
import { ShiplyApprovalBody } from "./ShiplyApprovalBody";
import { ShiplyDeviceRow } from "./ShiplyDeviceRow";
import { ShiplyLink } from "./ShiplyLink";
import { sessionRuns } from "./shiply-format";
import { createShiplyRead } from "./shiply-hooks";
import type { ShiplyTarget } from "./shiply-target";

const AUTO = "auto";
const ROUTE_PAUSE = 500;

export interface ShiplyPickerProps {
  target: ShiplyTarget;
  serverName: string | undefined;
  /** The chat that asks. */
  threadId?: string | undefined;
  openUrl: (url: string) => void;
  onOpenSession: (session: ShiplySessionRef) => void;
  /** A simulator of the host that only the Device pane reaches. */
  onOpenLocal: (udid: string) => void;
  onClose: () => void;
}

const randomKey = () => createTeamRequestId((size) => crypto.getRandomValues(new Uint8Array(size)));

/** The choice of a device for the chat: the sessions that run, one goal line, and the devices. */
export default function ShiplyPicker(props: ShiplyPickerProps) {
  const { t, format, errorMessage, sourceText } = useText();
  const calls = props.target.calls;
  const status = createShiplyRead(calls, () => calls.status());
  const list = createShiplyRead(calls, () => calls.devices());
  const sessions = createShiplyRead(calls, async () =>
    calls
      .status()
      .then((value) =>
        value.state === "linked" || value.included ? calls.sessions() : { sessions: [], requests: [] },
      ),
  );
  const [goal, setGoal] = createSignal("");
  const [selected, setSelected] = createSignal(AUTO);
  const [cloudOpen, setCloudOpen] = createSignal(false);
  const [personalLink, setPersonalLink] = createSignal(false);
  const [route, setRoute] = createSignal<ShiplyRoute | undefined>(undefined);
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | undefined>(undefined);
  const [request, setRequest] = createSignal<ShiplyRequest | undefined>(undefined);
  const money = (cents: number) => format.currencyUsd(cents / 100);

  const included = () => status.value()?.state === "unlinked" && status.value()?.included === true;
  const usable = () => status.value()?.state === "linked" || (included() && !personalLink());
  const devices = () => list.value()?.devices ?? [];
  const freeDevices = () => devices().filter((device) => device.where !== "cloud");
  const cloudDevices = () => devices().filter((device) => device.where === "cloud");
  const localDevices = () => devices().filter((device) => device.where === "local");
  const running = () => (sessions.value()?.sessions ?? []).filter(sessionRuns);
  const waiting = () => (sessions.value()?.requests ?? []).filter((item) => item.state === "pending");

  createEffect(
    () => ({ text: goal().trim(), linked: usable() }),
    ({ text, linked: isLinked }) => {
      setRoute(undefined);
      if (!text || !isLinked) return;
      let stale = false;
      const timer = window.setTimeout(() => {
        void calls.route({ goal: text }).then(
          (next) => {
            if (!stale) setRoute(next);
          },
          () => undefined,
        );
      }, ROUTE_PAUSE);
      return () => {
        stale = true;
        window.clearTimeout(timer);
      };
    },
  );

  const autoText = () => {
    const next = route();
    if (!next) return t("shiply.picker.autoHint");
    if (!next.choice) return next.reason;
    return t("shiply.picker.autoChoice", { device: next.choice.device.name });
  };
  const autoPrice = () => {
    const approval = route()?.approval;
    return approval ? t("shiply.cost.estimate", { amount: money(approval.estimatedCents) }) : money(0);
  };

  const pick = (device: ShiplyDevice) => {
    // A simulator that Shiply does not have opens in today's Device pane.
    if (device.shiplyId === null && device.where === "local") props.onOpenLocal(device.id.replace(/^local:/u, ""));
    else setSelected(device.id);
  };

  const finish = async (work: () => ReturnType<typeof calls.start>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await work();
      if (result.state === "ready") props.onOpenSession(result.session);
      else if (result.state === "approval_required") setRequest(result.request);
      else {
        const reason = sourceText(result.reason);
        setProblem(result.action ? `${reason} ${result.action}` : reason);
        if (included()) void list.reload();
      }
    } catch (error) {
      setProblem(errorMessage(error, t("shiply.picker.startFailed")));
    } finally {
      setBusy(false);
    }
  };
  let attempt: { goal: string; device: string; key: string } | undefined;
  const start = () => {
    if (busy()) return;
    const device = selected();
    const text = goal().trim() || t("shiply.picker.defaultGoal");
    if (!attempt || attempt.goal !== text || attempt.device !== device)
      attempt = { goal: text, device, key: randomKey() };
    const key = attempt.key;
    void finish(async () => {
      const result = await calls.start({
        goal: text,
        key,
        ...(device === AUTO ? {} : { device }),
        ...(props.threadId ? { threadId: props.threadId } : {}),
      });
      attempt = undefined;
      return result;
    });
  };

  const DeviceRow = (rowProps: { device: ShiplyDevice; selected: boolean; onSelect: () => void }) => (
    <ShiplyDeviceRow
      device={rowProps.device}
      ownComputer={props.target.ownComputer}
      serverName={props.serverName}
      selected={rowProps.selected}
      onSelect={rowProps.onSelect}
    />
  );

  return (
    <div class="shiply-picker">
      <header class="shiply-picker-header">
        <h2>{t("shiply.picker.title")}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          class="shiply-action"
          aria-label={t("shiply.picker.close")}
          onClick={() => props.onClose()}
        >
          <X aria-hidden="true" />
        </Button>
      </header>
      <Show
        when={status.value()}
        fallback={
          <Show when={status.failed()} fallback={<Skeleton class="shiply-screen-skeleton" />}>
            <p class="shiply-error" role="alert">
              {t("shiply.link.offlineText")}
            </p>
            <Button type="button" variant="secondary" class="shiply-action" onClick={() => void status.reload()}>
              {t("shiply.link.retry")}
            </Button>
          </Show>
        }
      >
        {(value) => (
          <Show
            when={usable()}
            fallback={
              <>
                <ShiplyLink
                  calls={calls}
                  status={value()}
                  onStatus={(next) => {
                    status.accept(next);
                    if (next.state !== "linking") setPersonalLink(false);
                  }}
                  onReload={() => void list.reload().then(status.reload)}
                  openUrl={props.openUrl}
                />
                <Show when={included() && personalLink()}>
                  <Button type="button" variant="ghost" class="shiply-action" onClick={() => setPersonalLink(false)}>
                    {t("common.cancel")}
                  </Button>
                </Show>
                <Show when={localDevices().length > 0}>
                  <div class="shiply-list">
                    <For each={localDevices()} keyed={(device) => device.id}>
                      {(device) => (
                        <DeviceRow
                          device={device()}
                          selected={false}
                          onSelect={() => props.onOpenLocal(device().id.replace(/^local:/u, ""))}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </>
            }
          >
            <Show when={request()}>
              {(pending) => (
                <ShiplyApprovalBody
                  request={pending()}
                  busy={busy()}
                  onApprove={(maxCents) => void finish(() => calls.approve(pending().requestId, maxCents))}
                  onDismiss={() => setRequest(undefined)}
                />
              )}
            </Show>
            <Show when={!request()}>
              <Show when={running().length > 0 || waiting().length > 0}>
                <section class="shiply-list" aria-label={t("shiply.picker.running")}>
                  <h3 class="shiply-list-title">{t("shiply.picker.running")}</h3>
                  <For each={running()} keyed={(session) => session.lease}>
                    {(session) => (
                      <Button
                        type="button"
                        variant="ghost"
                        class="shiply-row"
                        onClick={() => props.onOpenSession({ task: session().task, lease: session().lease })}
                      >
                        <span class="shiply-row-text">
                          <span class="shiply-row-name">{session().device.name}</span>
                          <span class="shiply-muted">{session().goal}</span>
                        </span>
                      </Button>
                    )}
                  </For>
                  <For each={waiting()} keyed={(item) => item.requestId}>
                    {(item) => (
                      <Button type="button" variant="ghost" class="shiply-row" onClick={() => setRequest(item())}>
                        <span class="shiply-row-text">
                          <span class="shiply-row-name">{item().device.name}</span>
                          <span class="shiply-muted">{t("shiply.approval.waiting")}</span>
                        </span>
                        <span class="shiply-row-price">{money(item().approval.maxCents)}</span>
                      </Button>
                    )}
                  </For>
                </section>
              </Show>
              <Input
                class="shiply-goal"
                value={goal()}
                maxlength={SHIPLY_MAX_GOAL}
                placeholder={t("shiply.picker.goal")}
                aria-label={t("shiply.picker.goal")}
                onInput={(event) => setGoal(event.currentTarget.value)}
              />
              <div class="shiply-list">
                <Button
                  type="button"
                  variant="ghost"
                  class="shiply-row"
                  aria-pressed={selected() === AUTO ? "true" : "false"}
                  onClick={() => setSelected(AUTO)}
                >
                  <span class="shiply-row-text">
                    <span class="shiply-row-name">{t("shiply.picker.auto")}</span>
                    <span class="shiply-muted">{autoText()}</span>
                  </span>
                  <span class="shiply-row-price">{autoPrice()}</span>
                </Button>
                <For each={freeDevices()} keyed={(device) => device.id}>
                  {(device) => (
                    <DeviceRow
                      device={device()}
                      selected={selected() === device().id}
                      onSelect={() => pick(device())}
                    />
                  )}
                </For>
                <Show when={cloudDevices().length > 0}>
                  <Button
                    type="button"
                    variant="ghost"
                    class="shiply-row shiply-cloud-toggle"
                    aria-expanded={cloudOpen() ? "true" : "false"}
                    onClick={() => setCloudOpen(!cloudOpen())}
                  >
                    <span class="shiply-row-text">{t("shiply.picker.cloud")}</span>
                    <ChevronDown aria-hidden="true" />
                  </Button>
                  <Show when={cloudOpen()}>
                    <For each={cloudDevices()} keyed={(device) => device.id}>
                      {(device) => (
                        <DeviceRow
                          device={device()}
                          selected={selected() === device().id}
                          onSelect={() => pick(device())}
                        />
                      )}
                    </For>
                  </Show>
                </Show>
              </div>
              <Show when={list.value()?.usage}>
                {(usage) => (
                  <div class="shiply-muted">
                    <p>
                      {t("shiply.included.allowance", { minutes: usage().maxMinutes, starts: usage().remainingStarts })}
                    </p>
                    <p>
                      {t("shiply.included.balance", {
                        amount: money(usage().remainingCents),
                        date: format.date(usage().resetAt, { month: "short", day: "numeric" }),
                      })}
                    </p>
                    <Show when={usage().remainingStarts === 0}>
                      <p>
                        {t("shiply.included.dailyReset", {
                          date: format.date(usage().dailyResetAt, { month: "short", day: "numeric", hour: "numeric" }),
                        })}
                      </p>
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={list.value()?.includedIssue}>
                {(message) => (
                  <p class="shiply-error" role="alert">
                    {sourceText(message())}
                  </p>
                )}
              </Show>
              <Show when={list.failed()}>
                <p class="shiply-error" role="alert">
                  {t("shiply.picker.listFailed")}
                </p>
              </Show>
              <Button type="button" class="shiply-action shiply-start" disabled={busy()} onClick={start}>
                {busy() ? t("shiply.state.starting") : t("shiply.picker.start")}
              </Button>
              <Show when={included()}>
                <Button type="button" variant="ghost" class="shiply-action" onClick={() => setPersonalLink(true)}>
                  {t("shiply.included.connect")}
                </Button>
              </Show>
            </Show>
            <Show when={problem()}>
              {(text) => (
                <p class="shiply-error" role="alert">
                  {text()}
                </p>
              )}
            </Show>
          </Show>
        )}
      </Show>
    </div>
  );
}
