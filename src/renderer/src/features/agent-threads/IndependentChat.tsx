import mascotBlue from "@pokebots/brand/assets/pokebots/blue.webp";
import {
  IndependentClient,
  IndependentSession,
  type IndependentTransport,
} from "@pokebots/team-client/independent";
import {
  ArrowUp,
  Button,
  Dialog,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  X,
} from "@pokebots/ui";
import type { AgentMessage, AgentProfile } from "@pokebots/ui/data";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { IndependentTarget } from "./IndependentAccess";
import "./independent.css";

/**
 * Independent servers as a small card. The account menu still opens it. The form is the connect
 * step. A connected server lists its chats, and an open chat makes the card wide.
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
  let login: HTMLInputElement | undefined;
  async function connect() {
    if (pending() || !login) return;
    const client = new IndependentClient(
      origin().trim(),
      login.value.trim(),
      props.transport,
    );
    login.value = "";
    setPending(true);
    const next = new IndependentSession(client);
    const source =
      origin().trim() === props.initial.url ? props.initial : undefined;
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
          <Dialog.Content
            as="section"
            class="independent-card"
            aria-describedby={undefined}
          >
            <Show
              keyed
              when={session()}
              fallback={
                <>
                  <div class="independent-top">
                    <img class="independent-mascot" src={mascotBlue} alt="" />
                    <IconButton
                      class="ui-dialog-close"
                      label={t("common.close")}
                      variant="ghost"
                      onClick={props.close}
                    >
                      <X />
                    </IconButton>
                  </div>
                  <form
                    class="independent-login"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void connect();
                    }}
                  >
                    <div class="independent-copy">
                      <Dialog.Title as="h2" class="independent-title">
                        {t("composer.peer.heading")}
                      </Dialog.Title>
                      <p>{t("composer.peer.lead")}</p>
                    </div>
                    <label>
                      {t("composer.peer.origin")}
                      <Input
                        type="url"
                        required
                        disabled={pending()}
                        placeholder={t("composer.peer.addressPlaceholder")}
                        value={origin()}
                        onInput={(event) => {
                          setOrigin(event.currentTarget.value);
                          if (login) login.value = "";
                        }}
                      />
                    </label>
                    <div class="independent-field">
                      <label>
                        {t("composer.peer.login")}
                        <Input
                          type="password"
                          required
                          autocomplete="off"
                          disabled={pending()}
                          placeholder="••••••••"
                          aria-describedby="independent-password-hint"
                          ref={(element) => {
                            login = element;
                          }}
                        />
                      </label>
                      <small id="independent-password-hint">
                        {t("composer.peer.passwordHint")}
                      </small>
                    </div>
                    <Show when={failed()}>
                      <p class="independent-alert" role="alert">
                        {t("composer.peer.connect")}
                      </p>
                    </Show>
                    <Button
                      type="submit"
                      fullWidth
                      class="independent-primary"
                      disabled={pending()}
                    >
                      {t("composer.peer.signIn")}
                    </Button>
                  </form>
                </>
              }
            >
              {(connected) => (
                <OwnerChat
                  session={connected}
                  address={origin().trim()}
                  initial={
                    origin().trim() === props.initial.url ? props.initial : {}
                  }
                  close={props.close}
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
  close: () => void;
  signOut: () => void;
}) {
  const { t } = useText();
  const session = props.session;
  const [view, setView] = createSignal(session.read());
  const [draft, setDraft] = createSignal("");
  const [title, setTitle] = createSignal("");
  const [picked, setPicked] = createSignal("");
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
  const selected = () =>
    state()?.agents.find((agent) => agent.id === thread()?.agentId);
  const source = () =>
    state()?.agents.find((agent) => agent.id === props.initial.agentId);
  const agents = () => state()?.agents ?? [];
  const chosen = () =>
    agents().find((agent) => agent.id === picked()) ?? agents()[0];
  const canMigrate = () =>
    state()?.canMigrate &&
    source() &&
    props.initial.taskId !== undefined &&
    !session.migrated(props.initial.agentId, props.initial.taskId);
  const messages = createMemo(() =>
    view().entries.map((entry): AgentMessage => ({
      id: entry.role + entry.requestId,
      author: entry.role === "user" ? "you" : "agent",
      body: entry.text,
      time: "",
    })),
  );
  const profile = createMemo((): AgentProfile => ({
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
  }));
  function move() {
    const target = confirm();
    setConfirm(undefined);
    if (target?.target && thread()) void session.transfer(target.target);
    else if (
      target &&
      !target.target &&
      canMigrate() &&
      props.initial.agentId &&
      props.initial.taskId !== undefined
    )
      void session.migrate(props.initial.agentId, props.initial.taskId);
  }
  function startChat(event: SubmitEvent) {
    event.preventDefault();
    const agent = chosen();
    const name = title().trim();
    if (!agent || !name || view().pending) return;
    setConfirm(undefined);
    void session.create(agent.id, name);
  }
  return (
    <>
      <div class="independent-top">
        <div class="independent-status">
          <span
            class={{
              "independent-dot": true,
              "is-off": Boolean(view().offline),
            }}
          />
          <Dialog.Title as="h2" class="independent-title independent-machine">
            {state()?.machineId || props.address}
          </Dialog.Title>
          <span class="independent-server-status">
            {view().offline
              ? t("composer.peer.offline")
              : t("composer.peer.online")}
          </span>
        </div>
        <div class="independent-actions">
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
          <IconButton
            class="ui-dialog-close"
            label={t("common.close")}
            variant="ghost"
            onClick={props.close}
          >
            <X />
          </IconButton>
        </div>
      </div>
      <p class="independent-note">{t("composer.peer.tools")}</p>
      <Show when={view().offline || view().error}>
        <p class="independent-alert" role="alert">
          {view().error === "migrate"
            ? t("composer.peer.refused")
            : t("composer.peer.failure")}
        </p>
      </Show>
      <Show when={confirm()}>
        <div class="independent-confirm">
          <p>
            {confirm()?.target
              ? t("composer.peer.transferWarning", {
                  name: confirm()?.target ?? "",
                })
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
              <Button
                variant="outline"
                disabled={view().pending}
                onClick={() => setConfirm({})}
              >
                {t("composer.peer.migrate", { name: source()?.name ?? "" })}
              </Button>
            </Show>
            <div class="independent-chats">
              <For each={state()?.threads} keyed={(item) => item.id}>
                {(item) => {
                  const agentName = () =>
                    state()?.agents.find((agent) => agent.id === item().agentId)
                      ?.name || item().owner;
                  const busy = () => item().status === "busy";
                  return (
                    <Button
                      type="button"
                      variant="ghost"
                      class="independent-chat-row"
                      disabled={
                        item().owner !== state()?.machineId || view().pending
                      }
                      onClick={() => {
                        setConfirm(undefined);
                        void session.select(item().id);
                      }}
                    >
                      <AgentAvatar
                        seed={item().agentId}
                        motion="idle"
                        class="independent-face"
                      />
                      <span class="independent-chat-copy">
                        <strong>{item().title}</strong>
                        <span>
                          {agentName()}
                          <Show when={busy()}>
                            {" · "}
                            <span class="independent-busy">
                              {t("composer.peer.busy")}
                            </span>
                          </Show>
                        </span>
                      </span>
                    </Button>
                  );
                }}
              </For>
            </div>
            <form class="independent-compose" onSubmit={startChat}>
              <Input
                aria-label={t("composer.peer.title")}
                placeholder={t("composer.peer.startPlaceholder")}
                value={title()}
                disabled={view().pending}
                onInput={(event) => setTitle(event.currentTarget.value)}
              />
              <Select<string>
                class="independent-picker"
                options={agents().map((agent) => agent.id)}
                value={chosen()?.id ?? null}
                disabled={agents().length === 0 || view().pending}
                placement="top"
                onChange={(id) => {
                  if (id) setPicked(id);
                }}
                itemComponent={(item) => (
                  <SelectItem item={item.item}>
                    {
                      agents().find((agent) => agent.id === item.item.rawValue)
                        ?.name
                    }
                  </SelectItem>
                )}
              >
                <SelectTrigger
                  class="independent-pill"
                  size="sm"
                  aria-label={t("composer.peer.chooseAgent")}
                >
                  <Show when={chosen()} keyed>
                    {(agent) => (
                      <AgentAvatar
                        seed={agent.id}
                        motion="idle"
                        class="independent-face independent-face-sm"
                      />
                    )}
                  </Show>
                  <SelectValue<string>>
                    {(state) =>
                      agents().find(
                        (agent) => agent.id === state.selectedOption(),
                      )?.name
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent />
              </Select>
              <Button
                type="submit"
                class="independent-send"
                size="icon-sm"
                disabled={!title().trim() || !chosen() || view().pending}
                aria-label={t("composer.peer.create", {
                  name: chosen()?.name ?? "",
                })}
              >
                <ArrowUp size={16} />
              </Button>
            </form>
          </div>
        }
      >
        {(active) => (
          <>
            <div class="independent-row">
              <Show when={active().status === "busy"}>
                {t("composer.peer.busy")}
              </Show>
              <For each={state()?.peers} keyed={(peer) => peer.id}>
                {(peer) => (
                  <Button
                    size="sm"
                    disabled={active().status === "busy" || view().pending}
                    onClick={() => setConfirm({ target: peer().id })}
                  >
                    {t(
                      active().status === "moving"
                        ? "composer.peer.retry"
                        : "composer.peer.transfer",
                      {
                        name: peer().id,
                      },
                    )}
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
