import { IndependentClient, IndependentSession, type IndependentTransport } from "@pokebots/team-client/independent";
import { Button, Dialog, Input } from "@pokebots/ui";
import type { AgentMessage, AgentProfile } from "@pokebots/ui/data";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { IndependentTarget } from "./IndependentAccess";
import "./independent.css";

export default function IndependentChat(props: {
  initial: IndependentTarget;
  transport?: IndependentTransport;
  close: () => void;
}) {
  const { t } = useText();
  const [origin, setOrigin] = createSignal(props.initial.url ?? "");
  const [session, setSession] = createSignal<IndependentSession>();
  const [failed, setFailed] = createSignal(false);
  const [pending, setPending] = createSignal(false);
  let login: HTMLInputElement | undefined;
  async function connect() {
    if (pending() || !login) return;
    const client = new IndependentClient(origin().trim(), login.value.trim(), props.transport);
    login.value = "";
    setPending(true);
    const next = new IndependentSession(client);
    const source = origin().trim() === props.initial.url ? props.initial : undefined;
    await next.open(source?.agentId, source?.taskId);
    setPending(false);
    setFailed(!next.read().directory);
    if (next.read().directory) setSession(next);
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="independent-overlay">
          <Dialog.Content class="independent-panel" aria-describedby={undefined}>
            <div class="independent-row">
              <Dialog.Title>{t("composer.runOn.independentTitle")}</Dialog.Title>
              <Button variant="ghost" onClick={props.close}>
                {t("composer.peer.close")}
              </Button>
            </div>
            <Show
              keyed
              when={session()}
              fallback={
                <form
                  class="independent-login"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void connect();
                  }}
                >
                  <label>
                    {t("composer.peer.origin")}
                    <Input
                      type="url"
                      required
                      disabled={pending()}
                      value={origin()}
                      onInput={(event) => {
                        setOrigin(event.currentTarget.value);
                        if (login) login.value = "";
                      }}
                    />
                  </label>
                  <label>
                    {t("composer.peer.login")}
                    <Input
                      type="password"
                      required
                      autocomplete="off"
                      disabled={pending()}
                      ref={(element) => {
                        login = element;
                      }}
                    />
                  </label>
                  <Show when={failed()}>
                    <p role="alert">{t("composer.peer.connect")}</p>
                  </Show>
                  <Button type="submit" disabled={pending()}>
                    {t("composer.peer.signIn")}
                  </Button>
                </form>
              }
            >
              {(connected) => (
                <OwnerChat
                  session={connected}
                  initial={origin().trim() === props.initial.url ? props.initial : {}}
                  signOut={() => {
                    setSession(undefined);
                    setFailed(false);
                  }}
                />
              )}
            </Show>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function OwnerChat(props: { session: IndependentSession; initial: IndependentTarget; signOut: () => void }) {
  const { t } = useText();
  const session = props.session;
  const [view, setView] = createSignal(session.read());
  const [draft, setDraft] = createSignal("");
  const [title, setTitle] = createSignal("");
  const [confirm, setConfirm] = createSignal<{ target?: string }>();
  onSettled(() => {
    const unsubscribe = session.subscribe(() => setView(session.read()));
    const timer = setInterval(() => void session.poll(), 2500);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  });
  const state = () => view().directory;
  const thread = () => view().thread;
  const selected = () => state()?.agents.find((a) => a.id === thread()?.agentId);
  const source = () => state()?.agents.find((a) => a.id === props.initial.agentId);
  const canMigrate = () =>
    state()?.canMigrate &&
    source() &&
    props.initial.taskId !== undefined &&
    !session.migrated(props.initial.agentId, props.initial.taskId);
  const messages = createMemo(() =>
    view().entries.map(
      (e): AgentMessage => ({
        id: e.role + e.requestId,
        author: e.role === "user" ? "you" : "agent",
        body: e.text,
        time: "",
      }),
    ),
  );
  const profile = createMemo(
    (): AgentProfile => ({
      id: thread()?.agentId ?? "",
      name: selected()?.name ?? "",
      provider: "codex",
      model: "codex",
      reasoningEffort: "medium",
      title: "",
      description: "",
      notifications: false,
      avatarSeed: thread()?.agentId ?? "",
      avatarHue: null,
      avatarUrl: null,
      threadId: thread()?.id ?? null,
      preview: "",
      time: "",
    }),
  );
  function move() {
    const target = confirm();
    setConfirm(undefined);
    if (target?.target && thread()) void session.transfer(target.target);
    else if (target && !target.target && canMigrate() && props.initial.agentId && props.initial.taskId !== undefined)
      void session.migrate(props.initial.agentId, props.initial.taskId);
  }
  return (
    <>
      <div class="independent-row">
        <strong>{state()?.machineId}</strong>
        <Show when={thread()}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setDraft("");
              setConfirm(undefined);
              void session.select();
            }}
          >
            {t("composer.peer.list")}
          </Button>
        </Show>
        <Button size="sm" variant="ghost" onClick={props.signOut}>
          {t("composer.peer.signOut")}
        </Button>
      </div>
      <p>{t("composer.peer.tools")}</p>
      <Show when={view().offline || view().error}>
        <p role="alert">{view().error === "migrate" ? t("composer.peer.refused") : t("composer.peer.failure")}</p>
      </Show>
      <Show when={confirm()}>
        <div class="independent-login">
          <p>
            {confirm()?.target
              ? t("composer.peer.transferWarning", { name: confirm()?.target ?? "" })
              : t("composer.peer.warning")}
          </p>
          <div class="independent-row">
            <Button variant="ghost" onClick={() => setConfirm(undefined)}>
              {t("composer.peer.cancel")}
            </Button>
            <Button onClick={move}>{t("composer.peer.confirm")}</Button>
          </div>
        </div>
      </Show>
      <Show
        when={thread()}
        fallback={
          <div class="independent-list">
            <Show when={canMigrate() && !confirm()}>
              <Button disabled={view().pending} onClick={() => setConfirm({})}>
                {t("composer.peer.migrate", { name: source()?.name ?? "" })}
              </Button>
            </Show>
            <For each={state()?.threads} keyed={(thread) => thread.id}>
              {(item) => (
                <Button
                  variant="ghost"
                  disabled={item().owner !== state()?.machineId || view().pending}
                  onClick={() => {
                    setConfirm(undefined);
                    void session.select(item().id);
                  }}
                >
                  {item().title} · {item().owner}
                </Button>
              )}
            </For>
            <Input
              aria-label={t("composer.peer.title")}
              placeholder={t("composer.peer.title")}
              value={title()}
              onInput={(event) => setTitle(event.currentTarget.value)}
            />
            <For each={state()?.agents} keyed={(agent) => agent.id}>
              {(agent) => (
                <Button
                  disabled={!title().trim() || view().pending}
                  onClick={() => {
                    setConfirm(undefined);
                    void session.create(agent().id, title());
                  }}
                >
                  {t("composer.peer.create", { name: agent().name })}
                </Button>
              )}
            </For>
          </div>
        }
      >
        {(active) => (
          <>
            <div class="independent-row">
              <Show when={active().status === "busy"}>{t("composer.peer.busy")}</Show>
              <For each={state()?.peers} keyed={(peer) => peer.id}>
                {(peer) => (
                  <Button
                    size="sm"
                    disabled={active().status === "busy" || view().pending}
                    onClick={() => setConfirm({ target: peer().id })}
                  >
                    {t(active().status === "moving" ? "composer.peer.retry" : "composer.peer.transfer", {
                      name: peer().id,
                    })}
                  </Button>
                )}
              </For>
            </div>
            <div class="conversation independent-chat">
              <AgentThreadView
                task={{
                  id: active().id,
                  agentId: active().agentId,
                  threadId: active().id,
                  origin: "user",
                  title: active().title,
                  state: "idle",
                  outcome: null,
                  hold: null,
                  activeTurnId: null,
                  progress: null,
                  error: null,
                  queuedMessages: [],
                  createdAt: "",
                  updatedAt: "",
                  closedAt: null,
                }}
                limit={1}
                agent={profile()}
                agents={[profile()]}
                messages={messages()}
                draft={draft()}
                onDraftChange={setDraft}
                onSend={async (text) => {
                  const sent = await session.send(text, crypto.randomUUID());
                  if (sent) setDraft("");
                  return sent;
                }}
                onStop={() => undefined}
                onRespondApproval={async () => false}
                onOpenLink={() => undefined}
                onPreview={() => undefined}
                onAttachmentAction={() => undefined}
              />
            </div>
          </>
        )}
      </Show>
    </>
  );
}
