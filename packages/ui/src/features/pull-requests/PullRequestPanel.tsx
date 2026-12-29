import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import {
  checkoutCommand,
  checkParts,
  checkSeconds,
  diffLines,
  type FileKind,
  failedCheckNames,
  failedRuns,
  fileGroups,
  OTHER_MERGES,
  orderedChecks,
  type PullMenuItem,
  pullRequestActions,
  pullRequestEditable,
  pullRequestEvents,
  pullRequestGroups,
  pullRequestKey,
  pullRequestMedia,
  pullRequestMenu,
  pullRequestSummary,
  removableNames,
  threadsAt,
  validPullRequestName,
} from "@pokebots/team-client/pull-request-model";
import type {
  PullRequest,
  PullRequestCheck,
  PullRequestFile,
  PullRequestForm,
  PullRequestThread,
  PullReview,
} from "@pokebots/team-client/pull-request-types";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { Button, buttonVariants } from "../../button";
import { DropdownMenu } from "../../complex";
import type { AgentProfile } from "../../data";
import { Input, Textarea } from "../../form";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Ellipsis,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  Play,
  Plus,
  X,
} from "../../icons";
import { SlidingTabs } from "../../sliding-tabs";
import { useText } from "../../text";
import { MarkdownFilePreview } from "../conversation/MarkdownFilePreview";
import { sidebarElapsedTime } from "../sidebar/sidebar-filtering";
import { LineCount, PullRequestFace, PullRequestStatus } from "./PullRequestParts";
import type { PullRequestSource } from "./pull-request-source";

type Page = "overview" | "changes" | "activity";

export interface PullRequestPanelProps {
  source: PullRequestSource;
  /** The open pull request, or null for the list. */
  selected: string | null;
  onSelect: (key: string | null) => void;
  agent: AgentProfile | undefined;
  agents: AgentProfile[];
  /** Puts a request in the composer of the chat, where the user can change it before the send. */
  onAsk: (text: string) => void;
  onOpenLink: (url: string) => void;
  resizer?: JSX.Element;
}

function useAge() {
  const { t, format } = useText();
  return (at: string | null) => sidebarElapsedTime(at, Date.now(), t, format);
}

export function PullRequestPanel(props: PullRequestPanelProps) {
  const { t } = useText();
  createEffect(
    () => [props.source, props.selected] as const,
    ([source, key]) => source.watch?.(key ?? ""),
  );
  const pull = createMemo(() => (props.selected ? props.source.find(props.selected) : undefined));
  return (
    <aside id="pull-request-panel" class="browser-panel pull-panel" aria-label={t("pulls.name")}>
      {props.resizer}
      <Show when={props.source.status?.()}>{(state) => <p role="status">{t(pullLabels[state()])}</p>}</Show>
      {/* Keyed, so another pull request starts at its overview, at the top. */}
      <Show when={pull() ? props.selected : null} keyed fallback={<PullRequestList {...props} />}>
        {(_key) => <Show when={pull()}>{(open) => <PullRequestDetail {...props} pull={open()} />}</Show>}
      </Show>
    </aside>
  );
}

function PullRequestList(props: PullRequestPanelProps) {
  const { t } = useText();
  const age = useAge();
  const groups = createMemo(() => pullRequestGroups(props.source.list()));
  return (
    <div class="pull-scroll">
      <Show when={!groups().length && !props.source.status?.()}>
        <p>{t("pulls.empty")}</p>
      </Show>
      <For each={groups()}>
        {(group) => (
          <section class="pull-group">
            <h3 class="pull-group-title">{t(pullLabels[group.id])}</h3>
            <For each={group.items}>
              {(pull) => (
                <Button
                  type="button"
                  variant="ghost"
                  class="pull-row"
                  data-group={group.id}
                  onClick={() => props.onSelect(pullRequestKey(pull))}
                >
                  <span class="pull-row-title">{pull.title}</span>
                  <Show
                    when={group.id !== "done"}
                    fallback={<time class="pull-status">{age(pull.mergedAt ?? pull.updatedAt)}</time>}
                  >
                    <PullRequestStatus pull={pull} />
                  </Show>
                </Button>
              )}
            </For>
          </section>
        )}
      </For>
    </div>
  );
}

function PullRequestDetail(props: PullRequestPanelProps & { pull: PullRequest }) {
  const { t } = useText();
  const [page, setPage] = createSignal<Page>("overview");
  const [checksOpen, setChecksOpen] = createSignal(false);
  const [form, setForm] = createSignal<PullRequestForm | null>(null);
  const [reviewEvent, setReviewEvent] = createSignal<"APPROVE" | "REQUEST_CHANGES" | "COMMENT">("COMMENT");
  const [focusThread, setFocusThread] = createSignal<string | null>(null);
  const showChecks = () => {
    setPage("overview");
    setChecksOpen(true);
  };
  const showReview = (event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT") => {
    setReviewEvent(event);
    setPage("changes");
    queueMicrotask(() => document.getElementById("pull-review")?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <>
      <div class="pull-crumbs">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("pulls.name")}
          title={t("pulls.name")}
          onClick={() => props.onSelect(null)}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
      </div>
      <div class="pull-scroll">
        <Calm
          {...props}
          onShowChecks={showChecks}
          onForm={(next) => {
            setPage("overview");
            setForm(next);
          }}
          onReview={showReview}
        />
        <SlidingTabs.Root
          value={page()}
          onChange={(value: string) => {
            if (value === "overview" || value === "changes" || value === "activity") setPage(value);
          }}
          class="pull-tabs"
        >
          <SlidingTabs.List aria-label={t("pulls.name")}>
            <SlidingTabs.Trigger value="overview">{t("pulls.overview")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="changes">{t("pulls.changes")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="activity">{t("pulls.activity")}</SlidingTabs.Trigger>
          </SlidingTabs.List>
        </SlidingTabs.Root>
        {/* Only the open page is in the DOM: a long diff costs nothing until someone looks at it. */}
        <Show when={page() === "overview"}>
          <Overview
            {...props}
            checksOpen={checksOpen()}
            onChecks={() => setChecksOpen(!checksOpen())}
            form={form()}
            onForm={setForm}
          />
        </Show>
        <Show when={page() === "changes"}>
          <Changes {...props} reviewEvent={reviewEvent()} onReviewEvent={setReviewEvent} focusThread={focusThread()} />
        </Show>
        <Show when={page() === "activity"}>
          <Activity
            {...props}
            onSend={(body) => props.source.comment(pullRequestKey(props.pull), body)}
            onThread={(id) => {
              setFocusThread(id);
              setPage("changes");
            }}
          />
        </Show>
      </div>
    </>
  );
}

type DetailProps = PullRequestPanelProps & { pull: PullRequest };
type FormProps = { form: PullRequestForm | null; onForm: (form: PullRequestForm | null) => void };

function pullEditable(props: DetailProps): boolean {
  return !!props.source.update && pullRequestEditable(props.pull, !!props.source.write?.());
}

type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
const PRIMARY = {
  merge: "pulls.merge",
  enable: "pulls.enable",
  fix: "pulls.fix",
  resolve: "pulls.resolve",
  cancel: "pulls.cancel",
} as const;

function primaryText(action: string) {
  if (action === "merge" || action === "enable" || action === "fix" || action === "resolve" || action === "cancel")
    return PRIMARY[action];
  return "pulls.loading" as const;
}

/** The same header on every page: the repository, the bot, the title, and one next action. */
function Calm(
  props: DetailProps & {
    onShowChecks: () => void;
    onForm: (form: PullRequestForm) => void;
    onReview: (event: ReviewEvent) => void;
  },
) {
  const { t } = useText();
  const age = useAge();
  const [busy, setBusy] = createSignal(false);
  const key = () => pullRequestKey(props.pull);
  const allowed = () => props.source.write?.() !== false;
  const actions = createMemo(() => pullRequestActions(props.pull, allowed()));
  const primary = () => actions().main ?? (actions().second === "cancel" ? "cancel" : null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const press = () => {
    const action = primary();
    if (action === "merge") return void run(() => props.source.merge(key(), "squash"));
    if (action === "enable") return void run(() => props.source.setAutoMerge(key(), true));
    if (action === "cancel") return void run(() => props.source.setAutoMerge(key(), false));
    if (action === "fix") props.onAsk(`${t("pulls.fix")} · ${props.pull.url} · ${failedCheckNames(props.pull)}`);
    if (action === "resolve") props.onAsk(`${t("pulls.resolve")} · ${props.pull.url} ← ${props.pull.base}`);
  };
  return (
    <section class="pull-calm" aria-live="polite">
      <div class="pull-kicker">
        <span class="pull-kicker-id">
          {props.pull.repository} #{props.pull.number}
        </span>
        <PullRequestStatus pull={props.pull} words />
      </div>
      <div class="pull-calm-main">
        <PullRequestFace pull={props.pull} agent={props.agent} />
        <div class="pull-calm-copy">
          <h2 class="pull-title">{props.pull.title}</h2>
          <p class="pull-by">
            {props.pull.author} · {age(props.pull.createdAt)}
          </p>
        </div>
      </div>
      <div class="pull-calm-meta">
        <span>
          {props.pull.base} ← {props.pull.head}
        </span>
        <span>{t("files.count", { count: props.pull.changedFiles })}</span>
        <LineCount additions={props.pull.additions} deletions={props.pull.deletions} />
      </div>
      <div class="pull-calm-actions">
        <Show when={primary()} keyed>
          {(action) => (
            <Button type="button" class="pull-main-action" disabled={busy()} onClick={press}>
              {busy() ? t("pulls.loading") : t(primaryText(action))}
            </Button>
          )}
        </Show>
        <PullMenu {...props} />
      </div>
    </section>
  );
}

function Overview(props: DetailProps & FormProps & { checksOpen: boolean; onChecks: () => void }) {
  const { t } = useText();
  const [full, setFull] = createSignal(false);
  const summary = createMemo(() => pullRequestSummary(props.pull.body));
  const media = createMemo(() => pullRequestMedia(props.pull.body));
  return (
    <div class="pull-page">
      <PullMetadata {...props} />
      <Show when={summary()}>
        {(text) => (
          <section class="pull-summary">
            <Body text={text()} {...props} />
          </section>
        )}
      </Show>
      <Show when={media().length > 0}>
        <section>
          <div class="pull-media">
            <For each={media()}>
              {(item) => (
                <Button
                  type="button"
                  variant="ghost"
                  class="pull-shot"
                  title={item.label}
                  aria-label={item.label}
                  onClick={() => props.onOpenLink(item.url)}
                >
                  <Show
                    when={item.kind === "image"}
                    fallback={
                      <span class="pull-shot-video">
                        <Show when={media().find((other) => other.kind === "image")}>
                          {(still) => <img src={still().url} alt="" />}
                        </Show>
                        <Play aria-hidden="true" />
                      </span>
                    }
                  >
                    <img src={item.url} alt={item.label} loading="lazy" decoding="async" />
                  </Show>
                </Button>
              )}
            </For>
          </div>
        </section>
      </Show>
      <section class="pull-more">
        <Show when={props.pull.checks.length > 0}>
          <Button
            type="button"
            variant="ghost"
            class="pull-disclosure"
            aria-expanded={props.checksOpen ? "true" : "false"}
            onClick={() => props.onChecks()}
          >
            <ChevronRight aria-hidden="true" />
            {checkParts(props.pull)
              .map((part) => `${t(pullLabels[part.state])} · ${part.count}`)
              .join("  /  ")}
          </Button>
          <Show when={props.checksOpen}>
            <Checks {...props} />
          </Show>
        </Show>
        <Button
          type="button"
          variant="ghost"
          class="pull-disclosure"
          aria-expanded={full() ? "true" : "false"}
          onClick={() => setFull(!full())}
        >
          <ChevronRight aria-hidden="true" />
          {t("pulls.description")}
        </Button>
        <Show when={full()}>
          <Body text={props.pull.body} {...props} />
        </Show>
      </section>
    </div>
  );
}

function Body(props: DetailProps & { text: string }) {
  return (
    <MarkdownFilePreview
      class="pull-body"
      body={props.text}
      agents={props.agents}
      renderedClass="message-markdown"
      statusClass="file-preview-markdown-status"
      truncatedClass="file-preview-markdown-status"
      onSelectAgent={() => undefined}
      onOpenLink={props.onOpenLink}
      onOpenSharedFile={() => undefined}
    />
  );
}

/** Translations and docs are long and seldom the point, so their groups start closed. */
const OPEN_GROUPS: ReadonlySet<FileKind> = new Set(["code"]);

function Changes(
  props: DetailProps & {
    reviewEvent: ReviewEvent;
    onReviewEvent: (event: ReviewEvent) => void;
    focusThread: string | null;
  },
) {
  const { t } = useText();
  const source = props.source;
  const key = pullRequestKey(props.pull);
  createEffect(
    () => props.pull.sha ?? props.pull.updatedAt,
    () => {
      void source.files?.(key);
    },
  );
  const [closed, setClosed] = createSignal<ReadonlySet<FileKind>>(
    new Set((["code", "tests", "docs", "translations"] as const).filter((kind) => !OPEN_GROUPS.has(kind))),
  );
  const [seen, setSeen] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [openFiles, setOpenFiles] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [query, setQuery] = createSignal("");
  const [unresolvedOnly, setUnresolvedOnly] = createSignal(false);
  const toggled = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    return next;
  };
  createEffect(
    () => props.focusThread,
    (id) => {
      const thread = props.pull.threads?.find((item) => item.id === id);
      if (!thread) return;
      const group = fileGroups(props.pull.files).find((item) => item.items.some((file) => file.path === thread.path));
      if (group) setClosed((set) => new Set([...set].filter((kind) => kind !== group.id)));
      setOpenFiles((files) => new Set(files).add(thread.path));
      queueMicrotask(() => document.getElementById(`pull-thread-${id}`)?.scrollIntoView({ block: "nearest" }));
    },
  );
  const unresolved = createMemo(() => (props.pull.threads ?? []).some((thread) => !thread.resolved));
  const files = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return props.pull.files.filter((file) => {
      if (needle && !file.path.toLowerCase().includes(needle)) return false;
      if (unresolvedOnly() && !props.pull.threads?.some((thread) => thread.path === file.path && !thread.resolved))
        return false;
      return true;
    });
  });
  const groups = createMemo(() => fileGroups(files()));
  const canReview = () => !!props.source.review && props.source.write?.() !== false && props.pull.threads !== undefined;
  return (
    <div class="pull-page">
      <div class="pull-tools">
        <Input
          value={query()}
          placeholder={t("pulls.search")}
          aria-label={t("pulls.search")}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
        <Show when={unresolved()}>
          <Button
            type="button"
            variant={unresolvedOnly() ? "default" : "ghost"}
            aria-pressed={unresolvedOnly() ? "true" : "false"}
            onClick={() => setUnresolvedOnly(!unresolvedOnly())}
          >
            {t("pulls.unresolved")}
          </Button>
        </Show>
      </div>
      <div class="pull-progress">
        <span class="pull-progress-track" title={`${t("pulls.seen")} · ${seen().size}/${props.pull.changedFiles}`}>
          <span style={{ width: `${(100 * seen().size) / Math.max(1, props.pull.changedFiles)}%` }} />
        </span>
      </div>
      <For each={groups()}>
        {(group) => (
          <section class="pull-files">
            <Button
              type="button"
              variant="ghost"
              class="pull-disclosure"
              aria-expanded={closed().has(group.id) ? "false" : "true"}
              onClick={() => setClosed((set) => toggled(set, group.id))}
            >
              <ChevronRight aria-hidden="true" />
              {t(pullLabels[group.id])} <span class="pull-count">{group.items.length}</span>
            </Button>
            <Show when={!closed().has(group.id)}>
              <For each={group.items}>
                {(file) => (
                  <FileRow
                    {...props}
                    file={file}
                    seen={seen().has(file.path)}
                    open={openFiles().has(file.path)}
                    onOpen={() => setOpenFiles((set) => toggled(set, file.path))}
                    onSeen={() => setSeen((set) => toggled(set, file.path))}
                  />
                )}
              </For>
            </Show>
          </section>
        )}
      </For>
      <Show when={canReview() && props.pull.state === "open" && !props.pull.draft}>
        <ReviewComposer {...props} />
      </Show>
    </div>
  );
}

function FileRow(
  props: DetailProps & {
    file: PullRequestFile;
    seen: boolean;
    open: boolean;
    onOpen: () => void;
    onSeen: () => void;
  },
) {
  const { t } = useText();
  const name = () => props.file.path.slice(props.file.path.lastIndexOf("/") + 1);
  return (
    <div class="pull-file" data-seen={props.seen ? "" : undefined}>
      <div class="pull-file-row">
        <Button
          type="button"
          variant="ghost"
          class="pull-file-open"
          aria-expanded={props.open ? "true" : "false"}
          title={props.file.path}
          onClick={() => props.onOpen()}
        >
          <ChevronRight aria-hidden="true" />
          <span class="pull-file-name">{name()}</span>
          <LineCount additions={props.file.additions} deletions={props.file.deletions} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          class="pull-seen"
          role="checkbox"
          aria-checked={props.seen ? "true" : "false"}
          aria-label={`${t("pulls.mark")} ${name()}`}
          title={props.seen ? t("pulls.seen") : t("pulls.mark")}
          onClick={() => {
            if (!props.seen && props.open) props.onOpen();
            props.onSeen();
          }}
        >
          <Check aria-hidden="true" />
        </Button>
      </div>
      <Show when={props.open}>
        <Diff {...props} />
      </Show>
    </div>
  );
}

function Diff(props: DetailProps & { file: PullRequestFile }) {
  const { t } = useText();
  const lines = createMemo(() => diffLines(props.file.patch));
  const [comment, setComment] = createSignal<number | null>(null);
  const canReview = () => !!props.source.review && props.source.write?.() !== false && props.pull.threads !== undefined;
  const canComment = () => canReview() && props.pull.state === "open";
  return (
    <Show when={props.file.patch} fallback={<p class="pull-empty">{t("pulls.diff")}</p>}>
      <div class="pull-diff">
        <For each={lines()}>
          {(line, index) => (
            <>
              <div class="pull-line" data-kind={line.kind}>
                <span class="pull-line-number">{line.number ?? ""}</span>
                <code>{line.text || " "}</code>
                <Show when={line.kind !== "hunk"}>
                  <Button
                    type="button"
                    variant="ghost"
                    class="pull-line-ask"
                    title={t("pulls.ask")}
                    aria-label={t("pulls.ask")}
                    onClick={() =>
                      props.onAsk(
                        `${props.pull.url} · ${props.file.path}#L${line.number}\n\n\`${line.text.trim()}\`\n\n${t("pulls.ask")}`,
                      )
                    }
                  >
                    <MessageSquare aria-hidden="true" />
                  </Button>
                </Show>
                <Show when={canComment() && line.number && line.side}>
                  <Button
                    type="button"
                    variant="ghost"
                    class="pull-line-note"
                    title={t("pulls.lineComment")}
                    aria-label={t("pulls.lineComment")}
                    onClick={() => setComment(comment() === index() ? null : index())}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </Show>
              </div>
              <For each={threadsAt(props.pull, props.file.path, line)}>
                {(thread) => <Thread {...props} thread={thread} canReview={canReview()} />}
              </For>
              <Show when={comment() === index() && line.number && line.side}>
                <LineNote
                  {...props}
                  path={props.file.path}
                  line={line.number ?? 0}
                  side={line.side ?? "RIGHT"}
                  onDone={() => setComment(null)}
                />
              </Show>
            </>
          )}
        </For>
      </div>
    </Show>
  );
}

function checkTime(check: PullRequestCheck, locale: string): string {
  const seconds = checkSeconds(check);
  if (seconds === null) return "";
  return new Intl.NumberFormat(locale, { style: "unit", unit: "second", unitDisplay: "narrow" }).format(seconds);
}

/** Each check in one row, the worst first. A row opens its log. A failed Actions run can be started again. */
function Checks(props: DetailProps) {
  const { t, locale } = useText();
  const checks = createMemo(() => orderedChecks(props.pull));
  const canRerun = () =>
    !!props.source.review &&
    props.source.write?.() !== false &&
    props.pull.threads !== undefined &&
    props.pull.state === "open";
  const word = (check: PullRequestCheck) => {
    if (check.state === "passed") return checkTime(check, locale());
    return t(pullLabels[check.state]);
  };
  return (
    <div class="pull-checks">
      <For each={checks()}>
        {(check) => (
          <div class="pull-check-row">
            <Button
              type="button"
              variant="ghost"
              class="pull-check"
              title={t("pulls.log")}
              disabled={!check.url}
              onClick={() => props.onOpenLink(check.url)}
            >
              <span class="pull-check-name">{check.name}</span>
              <span class="pull-check-time" data-state={check.state}>
                {word(check)}
              </span>
            </Button>
            <Show when={canRerun() && check.state === "failed" && check.run}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  void props.source.review?.(pullRequestKey(props.pull), { action: "rerun", run: check.run ?? 0 })
                }
              >
                {t("pulls.rerun")}
              </Button>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}

function Activity(props: DetailProps & { onSend: (body: string) => Promise<unknown>; onThread: (id: string) => void }) {
  const { t } = useText();
  const age = useAge();
  const [draft, setDraft] = createSignal("");
  const events = createMemo(() =>
    pullRequestEvents(props.pull).map((event) => ({
      ...event,
      title:
        event.kind === "opened"
          ? `${event.who} · ${t("pulls.opened")}`
          : event.kind === "merged"
            ? `${event.who} · ${t("pulls.merged", { base: props.pull.base })}`
            : event.kind === "thread"
              ? `${event.who} · ${t("pulls.thread")}`
              : event.who,
    })),
  );
  const send = async () => {
    const body = draft().trim();
    if (!body) return;
    await props.onSend(body);
    if (!props.source.status?.()) setDraft("");
  };
  return (
    <div class="pull-page">
      <ol class="pull-events">
        <For each={events()}>
          {(event) => (
            <li class="pull-event" data-kind={event.kind}>
              <span class="pull-event-mark">
                <Show when={event.kind === "opened"}>
                  <GitPullRequest aria-hidden="true" />
                </Show>
                <Show when={event.kind === "comment"}>
                  <MessageSquare aria-hidden="true" />
                </Show>
                <Show when={event.kind === "merged"}>
                  <GitMerge aria-hidden="true" />
                </Show>
                <Show when={event.kind === "thread"}>
                  <MessageSquare aria-hidden="true" />
                </Show>
              </span>
              <Show
                when={event.kind === "thread" && event.id}
                fallback={<span class="pull-event-title">{event.title}</span>}
              >
                <Button
                  type="button"
                  variant="ghost"
                  class="pull-event-title"
                  onClick={() => event.id && props.onThread(event.id)}
                >
                  {event.title}
                  <Show when={event.path}>
                    {" "}
                    · {event.path}
                    <Show when={event.line}>:{event.line}</Show>
                    <Show when={event.line === null}> · {t("pulls.outdated")}</Show>
                  </Show>
                </Button>
              </Show>
              <time>{age(event.at)}</time>
              <Show when={event.kind === "comment" || event.kind === "thread"}>
                <p>{event.body}</p>
              </Show>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.source.write?.() !== false}>
        <form
          class="pull-reply"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <Input
            value={draft()}
            placeholder={t("pulls.comment")}
            aria-label={t("pulls.comment")}
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
          <Button type="submit" size="icon-sm" aria-label={t("pulls.send")} disabled={!draft().trim()}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </form>
      </Show>
    </div>
  );
}

const MENU = {
  edit: "common.edit",
  request: "pulls.reviewers",
  label: "pulls.labels",
  assign: "pulls.assignees",
  approve: "pulls.approve",
  changes: "pulls.requestChanges",
  note: "pulls.reviewComment",
  methods: "pulls.methods",
  draft: "pulls.markDraft",
  ready: "pulls.markReady",
  close: "pulls.close",
  reopen: "pulls.reopen",
  update: "pulls.updateBranch",
  rerun: "pulls.rerun",
  review: "pulls.review",
  seeFailure: "pulls.seeFailure",
  cancel: "pulls.cancel",
  checkout: "pulls.checkout",
  link: "pulls.copyLink",
  github: "pulls.github",
} as const satisfies Record<PullMenuItem, string>;

const MERGE_LABEL = { merge: "pulls.mergeAll", rebase: "pulls.rebase" } as const;

/** Every secondary action starts here. The one next action stays beside this menu. */
function PullMenu(
  props: DetailProps & {
    onForm: (form: PullRequestForm) => void;
    onReview: (event: ReviewEvent) => void;
    onShowChecks: () => void;
  },
) {
  const { t } = useText();
  const [copy, setCopy] = createSignal<string | null>(null);
  const items = createMemo(() => pullRequestMenu(props.pull, props.source.write?.() !== false));
  const runs = createMemo(() => failedRuns(props.pull));
  const key = () => pullRequestKey(props.pull);
  createEffect(copy, (state) => {
    if (!state) return;
    const timer = window.setTimeout(() => setCopy(null), 2000);
    return () => window.clearTimeout(timer);
  });
  async function write(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopy(t("common.copied"));
    } catch {
      setCopy(text);
    }
  }
  const review = (action: PullReview) => void props.source.review?.(key(), action);
  function choose(id: PullMenuItem) {
    if (id === "edit" || id === "request" || id === "label" || id === "assign") props.onForm(id);
    else if (id === "approve") props.onReview("APPROVE");
    else if (id === "changes") props.onReview("REQUEST_CHANGES");
    else if (id === "note") props.onReview("COMMENT");
    else if (id === "review") props.onAsk(`${t("pulls.review")} · ${props.pull.url}`);
    else if (id === "seeFailure") props.onShowChecks();
    else if (id === "draft" || id === "ready" || id === "close" || id === "reopen" || id === "update")
      review({ action: id });
    else if (id === "cancel") void props.source.setAutoMerge(key(), false);
    else if (id === "rerun") {
      const run = runs()[0];
      if (runs().length === 1 && run) review({ action: "rerun", run });
    } else if (id === "checkout") void write(checkoutCommand(props.pull));
    else if (id === "link") void write(props.pull.url);
    else if (id === "github") props.onOpenLink(props.pull.url);
  }
  return (
    <>
      <span class="pull-copied" role="status">
        <Show when={copy()}>{(text) => (text().includes(" ") ? <code>{text()}</code> : text())}</Show>
      </span>
      <DropdownMenu.Root placement="bottom-end" gutter={4}>
        <DropdownMenu.Trigger
          class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label={t("chat.actions.more")}
          title={t("chat.actions.more")}
        >
          <Ellipsis aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content>
            <For each={items()}>
              {(id) => (
                <Show
                  when={id === "methods"}
                  fallback={
                    <Show
                      when={id === "rerun" && runs().length > 1}
                      fallback={<DropdownMenu.Item onSelect={() => choose(id)}>{t(MENU[id])}</DropdownMenu.Item>}
                    >
                      <DropdownMenu.Sub>
                        <DropdownMenu.SubTrigger>{t("pulls.rerun")}</DropdownMenu.SubTrigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.SubContent>
                            <For each={runs()}>
                              {(run) => (
                                <DropdownMenu.Item onSelect={() => review({ action: "rerun", run })}>
                                  {t("pulls.rerun")} · {run}
                                </DropdownMenu.Item>
                              )}
                            </For>
                          </DropdownMenu.SubContent>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Sub>
                    </Show>
                  }
                >
                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger>{t("pulls.methods")}</DropdownMenu.SubTrigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.SubContent>
                        <For each={OTHER_MERGES}>
                          {(method) => (
                            <DropdownMenu.Item onSelect={() => void props.source.merge(key(), method)}>
                              {t(MERGE_LABEL[method])}
                            </DropdownMenu.Item>
                          )}
                        </For>
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Sub>
                </Show>
              )}
            </For>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>
  );
}

function PullMetadata(props: DetailProps & FormProps) {
  const { t } = useText();
  const [expanded, setExpanded] = createSignal(false);
  const assignable = () =>
    props.source.write?.() !== false && props.pull.state === "open" && props.pull.assignees !== undefined;
  const form = () => {
    const kind = props.form;
    if (kind === "assign") return assignable() ? kind : null;
    return kind && pullEditable(props) ? kind : null;
  };
  const people = () => {
    const rows: { label: string; names: readonly string[]; open?: () => void }[] = [];
    const row = (label: string, names: readonly string[], open: (() => void) | false) => {
      if (open) rows.push({ label, names, open });
      else rows.push({ label, names });
    };
    if (props.pull.reviewers)
      row(
        t("pulls.reviewers"),
        props.pull.reviewers.map((reviewer) => `${reviewer.name} · ${t(pullLabels.reviewers[reviewer.state])}`),
        pullEditable(props) && (() => props.onForm("request")),
      );
    if (props.pull.labels.length || pullEditable(props))
      row(t("pulls.labels"), props.pull.labels, pullEditable(props) && (() => props.onForm("label")));
    if (props.pull.assignees)
      row(t("pulls.assignees"), props.pull.assignees, assignable() && (() => props.onForm("assign")));
    return rows;
  };
  return (
    <>
      <Show when={people().length && !form()}>
        <div class="pull-meta">
          <Show when={people().every((row) => !row.names.length)}>
            <Button
              type="button"
              variant="ghost"
              class="pull-disclosure"
              aria-expanded={expanded() ? "true" : "false"}
              onClick={() => setExpanded(!expanded())}
            >
              <ChevronRight aria-hidden="true" />
              {people()
                .map((row) => row.label)
                .join(" · ")}
            </Button>
          </Show>
          <Show when={expanded() || people().some((row) => row.names.length)}>
            <For each={people()}>
              {(row) => (
                <Show
                  when={row.open}
                  fallback={
                    <div>
                      <MetaLine label={row.label} names={row.names} />
                    </div>
                  }
                >
                  <Button type="button" variant="ghost" class="pull-meta-row" onClick={() => row.open?.()}>
                    <MetaLine label={row.label} names={row.names} />
                  </Button>
                </Show>
              )}
            </For>
          </Show>
        </div>
      </Show>
      <Show when={form()} keyed>
        {(kind) => <PullEditForm {...props} kind={kind} onClose={() => props.onForm(null)} />}
      </Show>
    </>
  );
}

function MetaLine(props: { label: string; names: readonly string[] }) {
  const { t } = useText();
  return (
    <>
      <span>{props.label}</span>
      <span>{props.names.length ? props.names.join(", ") : t("pulls.none")}</span>
    </>
  );
}

function PullEditForm(props: DetailProps & { kind: PullRequestForm; onClose: () => void }) {
  const { t } = useText();
  const key = () => pullRequestKey(props.pull);
  const { kind } = props;
  const { title, body, updatedAt } = props.pull;
  const [draft, setDraft] = createSignal({ title, body, updatedAt });
  const [name, setName] = createSignal("");
  const label = () =>
    kind === "request" ? t("pulls.askReviewer") : kind === "assign" ? t("pulls.addAssignee") : t("pulls.addLabel");
  const removable = () => (kind === "edit" ? [] : removableNames(props.pull, kind));
  const valid = () => (kind === "edit" ? !!draft().title.trim() : validPullRequestName(name(), kind));
  async function save() {
    if (!valid()) return;
    if (kind === "edit") {
      if (await props.source.update?.(key(), { action: "edit", ...draft() })) props.onClose();
    } else if (kind === "assign") {
      if (await props.source.review?.(key(), { action: "assign", name: name().trim() })) setName("");
    } else if (await props.source.update?.(key(), { action: kind, name: name().trim() })) setName("");
  }
  function remove(item: string) {
    if (kind === "assign") return props.source.review?.(key(), { action: "unassign", name: item });
    return props.source.update?.(key(), { action: kind === "label" ? "unlabel" : "unrequest", name: item });
  }
  return (
    <form
      class="pull-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Show
        when={kind === "edit"}
        fallback={
          <>
            <Show when={removable().length}>
              <div class="pull-chips">
                <For each={removable()}>
                  {(item) => (
                    <span class="pull-chip">
                      {item}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${t("common.remove")} ${item}`}
                        onClick={() => void remove(item)}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <Input
              aria-label={label()}
              placeholder={label()}
              maxlength={kind === "label" ? 50 : 39}
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </>
        }
      >
        <Input
          aria-label={t("pulls.title")}
          maxlength={256}
          value={draft().title}
          onInput={(event) => setDraft({ ...draft(), title: event.currentTarget.value })}
        />
        <Textarea
          aria-label={t("pulls.description")}
          rows={8}
          maxlength={65536}
          value={draft().body}
          onInput={(event) => setDraft({ ...draft(), body: event.currentTarget.value })}
        />
      </Show>
      <div class="pull-form-actions">
        <Button type="submit" disabled={!valid()}>
          {kind === "edit" ? t("common.save") : t("common.add")}
        </Button>
        <Button type="button" variant="ghost" onClick={() => props.onClose()}>
          {kind === "edit" ? t("common.cancel") : t("common.done")}
        </Button>
      </div>
    </form>
  );
}

function Thread(props: DetailProps & { thread: PullRequestThread; canReview: boolean }) {
  const { t } = useText();
  const age = useAge();
  const [reply, setReply] = createSignal("");
  const key = () => pullRequestKey(props.pull);
  const root = () => props.thread.comments[0]?.id;
  async function send() {
    const id = root();
    const body = reply().trim();
    if (!id || !body) return;
    if (await props.source.review?.(key(), { action: "reply", id, body })) setReply("");
  }
  return (
    <article
      class="pull-thread"
      id={`pull-thread-${props.thread.id}`}
      data-resolved={props.thread.resolved ? "" : undefined}
    >
      <For each={props.thread.comments}>
        {(comment) => (
          <p>
            <span class="pull-thread-who">
              {comment.author} · {age(comment.at)}
            </span>
            <br />
            {comment.body}
          </p>
        )}
      </For>
      <Show when={props.canReview}>
        <div class="pull-thread-actions">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              void props.source.review?.(key(), {
                action: props.thread.resolved ? "unresolve" : "resolve",
                id: props.thread.id,
              })
            }
          >
            {props.thread.resolved ? t("pulls.reopenThread") : t("pulls.resolveThread")}
          </Button>
        </div>
        <form
          class="pull-reply"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <Input
            value={reply()}
            placeholder={t("pulls.reply")}
            aria-label={t("pulls.reply")}
            onInput={(event) => setReply(event.currentTarget.value)}
          />
          <Button type="submit" size="icon-sm" aria-label={t("pulls.reply")} disabled={!reply().trim() || !root()}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </form>
      </Show>
    </article>
  );
}

function LineNote(props: DetailProps & { path: string; line: number; side: "LEFT" | "RIGHT"; onDone: () => void }) {
  const { t } = useText();
  const [body, setBody] = createSignal("");
  async function send() {
    const text = body().trim();
    if (!text) return;
    if (
      await props.source.review?.(pullRequestKey(props.pull), {
        action: "line",
        path: props.path,
        line: props.line,
        side: props.side,
        body: text,
      })
    )
      props.onDone();
  }
  return (
    <form
      class="pull-review"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
        aria-label={t("pulls.lineComment")}
        placeholder={t("pulls.lineComment")}
        rows={3}
        maxlength={65536}
        value={body()}
        onInput={(event) => setBody(event.currentTarget.value)}
      />
      <div class="pull-form-actions">
        <Button type="submit" disabled={!body().trim()}>
          {t("pulls.reply")}
        </Button>
        <Button type="button" variant="ghost" onClick={() => props.onDone()}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

const REVIEW_KINDS = [
  ["APPROVE", "pulls.approve"],
  ["REQUEST_CHANGES", "pulls.requestChanges"],
  ["COMMENT", "pulls.reviewComment"],
] as const;

function ReviewComposer(
  props: DetailProps & { reviewEvent: ReviewEvent; onReviewEvent: (event: ReviewEvent) => void },
) {
  const { t } = useText();
  const [body, setBody] = createSignal("");
  const ready = () => props.reviewEvent === "APPROVE" || !!body().trim();
  async function send() {
    if (!ready()) return;
    if (
      await props.source.review?.(pullRequestKey(props.pull), {
        action: "submit",
        event: props.reviewEvent,
        body: body().trim(),
      })
    )
      setBody("");
  }
  return (
    <form
      id="pull-review"
      class="pull-review"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <fieldset class="pull-review-kinds">
        <legend class="sr-only">{t("pulls.reviewBody")}</legend>
        <For each={REVIEW_KINDS}>
          {([event, label]) => (
            <Button
              type="button"
              variant={props.reviewEvent === event ? "default" : "ghost"}
              aria-pressed={props.reviewEvent === event ? "true" : "false"}
              onClick={() => props.onReviewEvent(event)}
            >
              {t(label)}
            </Button>
          )}
        </For>
      </fieldset>
      <Textarea
        aria-label={t("pulls.reviewBody")}
        placeholder={t("pulls.reviewBody")}
        rows={4}
        maxlength={65536}
        value={body()}
        onInput={(event) => setBody(event.currentTarget.value)}
      />
      <Button type="submit" disabled={!ready()}>
        {t("pulls.send")}
      </Button>
    </form>
  );
}
