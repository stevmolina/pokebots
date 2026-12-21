import { IndependentClient, IndependentSession, type IndependentTransport } from "@pokebots/team-client/independent";
import { Button, Dialog, IconButton, Input, Plus, X } from "@pokebots/ui";
import type { AgentMessage, AgentProfile } from "@pokebots/ui/data";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { IndependentTarget } from "./IndependentAccess";
import "./independent.css";

/**
 * The Independent servers sheet: a small dialog with the connected server as a plain row and an
 * "Add server" row that shows the address and owner login fields. An open chat makes the sheet wide.
 */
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
  // A "Run on" entry gives the address, so the fields show at once.
  const [adding, setAdding] = createSignal(Boolean(props.initial.url));
  let address: HTMLInputElement | undefined;
  let login: HTMLInputElement | undefined;
  function add() {
    setAdding(true);
    requestAnimationFrame(() => address?.focus());
  }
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
          <Dialog.Content as="section" class="independent-sheet" aria-describedby={undefined}>
            <IconButton class="independent-close" label={t("common.close")} variant="ghost" onClick={props.close}>
              <X />
            </IconButton>
            <Dialog.Title as="h2" class="independent-title">
              {t("composer.runOn.independentTitle")}
            </Dialog.Title>
            <Show
              keyed
              when={session()}
              fallback={
                <>
                  <p class="independent-meta">{t("composer.peer.empty")}</p>
                  <Show
                    when={adding()}
                    fallback={
                      <Button variant="ghost" class="independent-item" onClick={add}>
                        <span>{t("composer.peer.add")}</span>
                        <Plus class="independent-item-end" aria-hidden="true" />
                      </Button>
                    }
                  >
                    <form
                      class="independent-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void connect();
                      }}
                    >
                      <label>
                        <span>{t("composer.peer.origin")}</span>
                        <Input
                          type="url"
                          required
                          disabled={pending()}
                          value={origin()}
                          ref={(element) => {
                            address = element;
                          }}
                          onInput={(event) => {
                            setOrigin(event.currentTarget.value);
                            if (login) login.value = "";
                          }}
                        />
                      </label>
                      <label>
                        <span>{t("composer.peer.login")}</span>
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
                        <p class="independent-alert" role="alert">
                          {t("composer.peer.connect")}
                        </p>
                      </Show>
                      <Button type="submit" disabled={pending()}>
                        {t("composer.peer.signIn")}
                      </Button>
                    </form>
                  </Show>
                </>
              }
            >
              {(connected) => (
                <OwnerChat
                  session={connected}
                  address={origin().trim()}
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

function OwnerChat(props: {
  session: IndependentSession;
  address: string;
  initial: IndependentTarget;
  signOut: () => void;
}) {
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
      <p class="independent-meta">{t("composer.peer.tools")}</p>
      <div class="independent-server">
        <span class="independent-server-name">{state()?.machineId || props.address}</span>
        <span class="independent-server-status">
          {view().offline ? t("composer.peer.offline") : t("composer.peer.online")}
        </span>
        <Show when={thread()}>
          <Button
            size="xs"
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
        <Button size="xs" variant="ghost" onClick={props.signOut}>
          {t("composer.peer.signOut")}
        </Button>
      </div>
      <Show when={view().offline || view().error}>
        <p class="independent-alert" role="alert">
          {view().error === "migrate" ? t("composer.peer.refused") : t("composer.peer.failure")}
        </p>
      </Show>
      <Show when={confirm()}>
        <div class="independent-confirm">
          <p class="independent-meta">
            {confirm()?.target
              ? t("composer.peer.transferWarning", { name: confirm()?.target ?? "" })
              : t("composer.peer.warning")}
          </p>
          <div class="independent-actions">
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
                  class="independent-item"
                  disabled={item().owner !== state()?.machineId || view().pending}
                  onClick={() => {
                    setConfirm(undefined);
                    void session.select(item().id);
                  }}
                >
                  <span>{item().title}</span>
                  <span class="independent-item-end">{item().owner}</span>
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
                  variant="ghost"
                  class="independent-item"
                  disabled={!title().trim() || view().pending}
                  onClick={() => {
                    setConfirm(undefined);
                    void session.create(agent().id, title());
                  }}
                >
                  <span>{t("composer.peer.create", { name: agent().name })}</span>
                </Button>
              )}
            </For>
          </div>
        }
      >
        {(active) => (
          <>
            <div class="independent-actions">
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
