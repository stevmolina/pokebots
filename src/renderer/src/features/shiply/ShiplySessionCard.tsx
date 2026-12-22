import type { ShiplySession, ShiplySessionRef } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Button, Maximize2, Skeleton, Smartphone } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, Loading, lazy, Show } from "solid-js";
import { ShiplyScreen } from "./ShiplyScreen";
import { elapsedLabel, endedKey, sessionRuns } from "./shiply-format";
import { createNow, createShiplyRead, createVisible } from "./shiply-hooks";
import type { ShiplyTarget } from "./shiply-target";

const ShiplyReplay = lazy(() => import("./ShiplyReplay"));

/** A change can get lost while the connection is down, so a live card also reads on its own. */
const SAFETY_INTERVAL = 10_000;
/** About one picture each second. */
const CARD_FRAME_INTERVAL = 1_000;

export type ShiplyOpen = (session: ShiplySessionRef, control: boolean) => void;

/** The state text of a session. */
function useSessionStatus() {
  const { t } = useText();
  return (session: ShiplySession): string => {
    if (session.state === "starting") return t("shiply.state.starting");
    if (session.state === "stopping") return t("shiply.state.stopping");
    if (session.state === "ready") {
      if (session.control === "you") return t("shiply.state.youControl");
      if (session.control === "person") return t("shiply.state.personControls");
      return t("shiply.state.agentControls");
    }
    if (session.replay.state === "recording" || session.replay.state === "saving")
      return t("shiply.state.savingReplay");
    return t(endedKey(session));
  };
}

export function sessionCost(
  session: ShiplySession,
  money: (cents: number) => string,
  t: ReturnType<typeof useText>["t"],
) {
  if (session.free) return t("shiply.cost.free");
  return t("shiply.cost.ofMaximum", { amount: money(session.actualCents), maximum: money(session.maxCents) });
}

/**
 * The inline card of a booked device: a small live picture while it runs, and the replay after.
 * Only the person who started the session can read it.
 */
export default function ShiplySessionCard(props: {
  target: ShiplyTarget;
  session: ShiplySessionRef;
  onOpen: ShiplyOpen | undefined;
}) {
  const { t, format } = useText();
  const statusText = useSessionStatus();
  const calls = props.target.calls;
  const read = createShiplyRead(
    calls,
    () => calls.session({ task: props.session.task, lease: props.session.lease }),
    false,
  );
  const visibility = createVisible();
  const [stopping, setStopping] = createSignal(false);
  const [stopFailed, setStopFailed] = createSignal(false);
  /** The list answers but not this session: it is not ours. */
  const [hidden, setHidden] = createSignal(false);
  const session = () => read.value();
  const running = () => {
    const value = session();
    return value !== undefined && sessionRuns(value);
  };
  const settled = () => {
    const value = session();
    return value !== undefined && !sessionRuns(value) && ["ready", "none"].includes(value.replay.state);
  };
  const now = createNow(running);
  const money = (cents: number) => format.currencyUsd(cents / 100);

  createEffect(
    () => read.failed() && session() === undefined,
    (missing) => {
      if (!missing) {
        setHidden(false);
        return;
      }
      let current = true;
      void calls.sessions().then(
        () => {
          if (current) setHidden(true);
        },
        () => {
          if (current) setHidden(false);
        },
      );
      return () => {
        current = false;
      };
    },
  );
  createEffect(
    () => visibility.visible() && !settled() && !hidden(),
    (poll) => {
      if (!poll) return;
      const timer = window.setInterval(() => void read.reload(), SAFETY_INTERVAL);
      return () => window.clearInterval(timer);
    },
  );

  const stop = async () => {
    setStopping(true);
    setStopFailed(false);
    try {
      const result = await calls.stop({ task: props.session.task, lease: props.session.lease });
      read.accept(result.session);
    } catch {
      setStopFailed(true);
    } finally {
      setStopping(false);
    }
  };

  const status = () => {
    const value = session();
    if (hidden()) return "";
    if (read.failed()) return t("shiply.state.reconnecting");
    return value ? statusText(value) : t("shiply.state.loading");
  };
  const duration = () => {
    const value = session();
    if (!value) return "";
    const end = value.endedAt ?? (sessionRuns(value) ? now() : value.startedAt);
    return elapsedLabel(end - value.startedAt);
  };

  return (
    <article class="shiply-card" ref={visibility.watch} aria-label={t("shiply.card.label")}>
      <header class="shiply-card-header">
        <Smartphone class="shiply-card-icon" aria-hidden="true" />
        <span class="shiply-card-title">{session()?.device.name ?? t("shiply.card.label")}</span>
        <Show when={session()}>
          {(value) => <span class="shiply-muted">{value().device.model ?? value().device.os}</span>}
        </Show>
        <span class="shiply-spacer" />
        <span class="shiply-status" role="status">
          {status()}
        </span>
      </header>
      <Show
        when={!hidden()}
        fallback={
          <div class="shiply-message">
            <p class="shiply-message-body">{t("shiply.card.private")}</p>
          </div>
        }
      >
        <Show when={session()} fallback={<Skeleton class="shiply-screen-skeleton" />}>
          {(value) => (
            <>
              <p class="shiply-meta">
                <span>{duration()}</span>
                <span>{sessionCost(value(), money, t)}</span>
                <Show when={value().reason}>
                  <span class="shiply-meta-reason">{value().reason}</span>
                </Show>
              </p>
              <Show
                when={sessionRuns(value())}
                fallback={
                  <Show when={value().replay.state === "ready"}>
                    <div class="shiply-viewport">
                      <Loading>
                        <ShiplyReplay calls={calls} session={props.session} />
                      </Loading>
                    </div>
                  </Show>
                }
              >
                <div class="shiply-viewport">
                  <Show when={value().state !== "starting"} fallback={<Skeleton class="shiply-screen-skeleton" />}>
                    <ShiplyScreen
                      calls={calls}
                      session={props.session}
                      interval={CARD_FRAME_INTERVAL}
                      active={visibility.visible() && value().state === "ready"}
                      alt={t("shiply.screen.alt", { name: value().device.name })}
                    />
                  </Show>
                </div>
                <Show when={stopFailed()}>
                  <p class="shiply-error" role="alert">
                    {t("shiply.stop.failed")}
                  </p>
                </Show>
                <div class="shiply-actions">
                  <Show when={props.onOpen}>
                    {(open) => (
                      <>
                        <Show when={value().control !== "you"}>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            class="shiply-action"
                            disabled={value().state !== "ready"}
                            onClick={() => open()(props.session, true)}
                          >
                            {t("shiply.action.takeControl")}
                          </Button>
                        </Show>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          class="shiply-action"
                          onClick={() => open()(props.session, false)}
                        >
                          <Maximize2 aria-hidden="true" />
                          {t("shiply.action.expand")}
                        </Button>
                      </>
                    )}
                  </Show>
                  <span class="shiply-spacer" />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="shiply-action"
                    disabled={stopping() || value().state === "stopping"}
                    onClick={() => void stop()}
                  >
                    {t("shiply.action.stop")}
                  </Button>
                </div>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </article>
  );
}
