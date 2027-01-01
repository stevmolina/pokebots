import { ComputerTimeUpCard, type ComputerTimeUpState } from "@pokebots/ui/features/conversation/ComputerTimeUpCard";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal } from "solid-js";
import { useConversationViewScope } from "./conversation-scope";

export interface ComputerTimeUpChatCardProps {
  resetsAt: string;
  saved: boolean;
  routineId: string | null;
}

export function ComputerTimeUpChatCard(props: ComputerTimeUpChatCardProps) {
  const { t, format, errorMessage } = useText();
  const { props: view } = useConversationViewScope();
  const [now, setNow] = createSignal(Date.now());
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | undefined>(undefined);
  const [stopped, setStopped] = createSignal(false);

  createEffect(
    () => Date.parse(props.resetsAt) - Date.now(),
    (wait) => {
      if (wait <= 0) return;
      const timer = setTimeout(() => setNow(Date.now()), wait + 1000);
      return () => clearTimeout(timer);
    },
  );

  // The card promises to continue only while its routine is there and on.
  const state = (): ComputerTimeUpState => {
    if (now() >= Date.parse(props.resetsAt)) return "reset";
    const routine = view.routines?.find((candidate) => candidate.id === props.routineId);
    return routine?.active && !stopped() ? "continues" : "ask";
  };

  const stop = async () => {
    const agentId = view.agent?.id;
    const routineId = props.routineId;
    if (!agentId || !routineId) return;
    const remote = view.runtime?.routines;
    if (remote) await remote.deleteRoutine({ agentId, routineId });
    else await window.pokebots.agent.deleteRoutine({ agentId, routineId }, view.server?.id);
    setStopped(true);
  };

  const run = async (action: () => Promise<void>) => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause, t("chat.computerTimeUp.failed")));
    } finally {
      setBusy(false);
    }
  };

  // A joined server has a name to show. The computer in front of the person is "here".
  const serverName = () => (view.server?.kind === "remote" ? view.server.name : undefined);

  // A second try after a failed delete must not send the message again.
  let messageSent = false;
  const sendContinueMessage = async () => {
    if (messageSent) return;
    const name = serverName();
    const text = name
      ? t("chat.computerTimeUp.continueOnMessage", { server: name })
      : t("chat.computerTimeUp.continueHereMessage");
    // The routine stays until the message is sent, so a failed send loses nothing.
    const sent = await view.onSendMessage(text, [], null);
    if ("error" in sent) throw new Error(t("chat.computerTimeUp.failed"));
    messageSent = true;
  };
  const continueHere = async () => {
    await sendContinueMessage();
    await stop();
    messageSent = false;
  };

  return (
    <ComputerTimeUpCard
      time={format.date(new Date(props.resetsAt), { hour: "numeric", minute: "2-digit" })}
      saved={props.saved}
      state={state()}
      serverName={serverName()}
      busy={busy()}
      error={error()}
      onStop={() => void run(stop)}
      onContinueHere={() => void run(continueHere)}
    />
  );
}
