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
  ChevronDown,
  ChevronRight,
  Ellipsis,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  Play,
  X,
} from "../../icons";
import { SlidingTabs } from "../../sliding-tabs";
import { useText } from "../../text";
import { MarkdownFilePreview } from "../conversation/MarkdownFilePreview";
import { sidebarElapsedTime } from "../sidebar/sidebar-filtering";
import { checksLine, LineCount, PullRequestFace, PullRequestStatus, pullLabels } from "./PullRequestParts";
import {
  diffLines,
  type FileKind,
  fileGroups,
  pullRequestGroups,
  pullRequestKey,
  pullRequestMedia,
  pullRequestSummary,
  pullRequestVerdict,
} from "./pull-request-model";
import type {
  PullRequest,
  PullRequestCheck,
  PullRequestFile,
  PullRequestMergeMethod,
  PullRequestSource,
} from "./pull-request-types";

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
    <aside id="pull-request-panel" class="browser-panel pull-panel" aria-label={t("conversation.sidePanel.pane.pulls")}>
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
        <p>{t("conversation.pulls.empty")}</p>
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
  const [form, setForm] = createSignal<PullForm | null>(null);
  const key = () => pullRequestKey(props.pull);
  const showChecks = () => {
    setPage("overview");
    setChecksOpen(true);
  };
  return (
    <>
      <div class="pull-crumbs">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("conversation.sidePanel.pane.pulls")}
          title={t("conversation.sidePanel.pane.pulls")}
          onClick={() => props.onSelect(null)}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <div class="pull-crumbs-end">
          <PullMenu
            {...props}
            onForm={(next) => {
              setPage("overview");
              setForm(next);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("conversation.pulls.github")}
            title={t("conversation.pulls.github")}
            onClick={() => props.onOpenLink(props.pull.url)}
          >
            <ExternalLink aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div class="pull-scroll">
        <Verdict {...props} onShowChecks={showChecks} />
        <SlidingTabs.Root
          value={page()}
          onChange={(value: string) => {
            if (value === "overview" || value === "changes" || value === "activity") setPage(value);
          }}
          class="pull-tabs"
        >
          <SlidingTabs.List aria-label={t("conversation.sidePanel.pane.pulls")}>
            <SlidingTabs.Trigger value="overview">{t("conversation.pulls.overview")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="changes">{t("conversation.pulls.changes")}</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="activity">{t("conversation.pulls.activity")}</SlidingTabs.Trigger>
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
          <Changes {...props} />
        </Show>
        <Show when={page() === "activity"}>
          <Activity {...props} onSend={(body) => props.source.comment(key(), body)} />
        </Show>
      </div>
    </>
  );
}

type DetailProps = PullRequestPanelProps & { pull: PullRequest };
type PullForm = "label" | "request" | "edit";
type FormProps = { form: PullForm | null; onForm: (form: PullForm | null) => void };

function pullEditable(props: DetailProps): boolean {
  return props.pull.state === "open" && !!props.source.write?.() && !!props.source.update && !!props.pull.reviewers;
}

function failedNames(pull: PullRequest): string {
  return pull.checks
    .filter((check) => check.state === "failed")
    .map((check) => `"${check.name}"`)
    .join(", ");
}

/** The bot, one sentence, and the one thing to do next. */
function Verdict(props: DetailProps & { onShowChecks: () => void }) {
  const { t } = useText();
  const [busy, setBusy] = createSignal(false);
  const verdict = createMemo(() => pullRequestVerdict(props.pull));
  const key = () => pullRequestKey(props.pull);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const merge = (method: PullRequestMergeMethod) => void run(() => props.source.merge(key(), method));
  return (
    <section class="pull-verdict" aria-live="polite">
      <PullRequestFace pull={props.pull} agent={props.agent} />
      <h2 class="pull-title">{props.pull.title}</h2>
      <PullRequestStatus pull={props.pull} />
      <Show when={props.source.write?.() !== false && verdict().next === "merge"}>
        <div class="pull-actions">
          <div class="pull-split">
            <Button type="button" class="pull-main-action" disabled={busy()} onClick={() => merge("squash")}>
              {busy() ? t("conversation.pulls.loading") : t("conversation.pulls.merge")}
            </Button>
            <DropdownMenu.Root placement="bottom-end" gutter={4}>
              <DropdownMenu.Trigger
                class={buttonVariants({ class: "pull-split-more" })}
                aria-label={t("conversation.pulls.methods")}
                disabled={busy()}
              >
                <ChevronDown aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content>
                  <For each={["squash", "merge", "rebase"] as const}>
                    {(method) => (
                      <DropdownMenu.Item onSelect={() => merge(method)}>
                        {t(pullLabels[method === "merge" ? "mergeAll" : method])}
                      </DropdownMenu.Item>
                    )}
                  </For>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
          <Button
            type="button"
            variant="ghost"
            class="pull-second"
            onClick={() => props.onAsk(`${t("conversation.pulls.review")} · ${props.pull.url}`)}
          >
            {t("conversation.pulls.review")}
          </Button>
        </div>
      </Show>
      <Show when={verdict().next === "fix"}>
        <div class="pull-actions">
          <Button
            type="button"
            class="pull-main-action"
            onClick={() =>
              props.onAsk(`${t("conversation.pulls.fix")} · ${props.pull.url} · ${failedNames(props.pull)}`)
            }
          >
            {t("conversation.pulls.fix")}
          </Button>
          <Button type="button" variant="ghost" class="pull-second" onClick={() => props.onShowChecks()}>
            {t("conversation.pulls.seeFailure")}
          </Button>
        </div>
      </Show>
      <Show when={verdict().next === "conflicts"}>
        <div class="pull-actions">
          <Button
            type="button"
            class="pull-main-action"
            onClick={() => props.onAsk(`${t("conversation.pulls.resolve")} · ${props.pull.url} ← ${props.pull.base}`)}
          >
            {t("conversation.pulls.resolve")}
          </Button>
        </div>
      </Show>
      <Show when={props.source.write?.() !== false && !props.pull.draft && verdict().next === "wait"}>
        <div class="pull-actions">
          <Button
            type="button"
            variant={props.pull.autoMerge ? "ghost" : "default"}
            class={props.pull.autoMerge ? "pull-second" : "pull-main-action"}
            disabled={busy()}
            onClick={() => void run(() => props.source.setAutoMerge(key(), !props.pull.autoMerge))}
          >
            {props.pull.autoMerge ? t("conversation.pulls.cancel") : t("conversation.pulls.enable")}
          </Button>
        </div>
      </Show>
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
            {checksLine(props.pull, t)}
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
          {t("conversation.pulls.description")}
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

function Changes(props: DetailProps) {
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
  const toggled = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    return next;
  };
  const groups = createMemo(() => fileGroups(props.pull.files));
  return (
    <div class="pull-page">
      <div class="pull-progress">
        <span class="pull-branch" title={`${props.pull.head} → ${props.pull.base}`}>
          {props.pull.head}
        </span>
        <LineCount additions={props.pull.additions} deletions={props.pull.deletions} />
        <span
          class="pull-progress-track"
          title={`${t("conversation.pulls.seen")} · ${seen().size}/${props.pull.changedFiles}`}
        >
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
                    onSeen={() => setSeen((set) => toggled(set, file.path))}
                  />
                )}
              </For>
            </Show>
          </section>
        )}
      </For>
    </div>
  );
}

function FileRow(props: DetailProps & { file: PullRequestFile; seen: boolean; onSeen: () => void }) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const name = () => props.file.path.slice(props.file.path.lastIndexOf("/") + 1);
  return (
    <div class="pull-file" data-seen={props.seen ? "" : undefined}>
      <div class="pull-file-row">
        <Button
          type="button"
          variant="ghost"
          class="pull-file-open"
          aria-expanded={open() ? "true" : "false"}
          title={props.file.path}
          onClick={() => setOpen(!open())}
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
          aria-label={`${t("conversation.pulls.mark")} ${name()}`}
          title={props.seen ? t("conversation.pulls.seen") : t("conversation.pulls.mark")}
          onClick={() => {
            if (!props.seen) setOpen(false);
            props.onSeen();
          }}
        >
          <Check aria-hidden="true" />
        </Button>
      </div>
      <Show when={open()}>
        <Diff {...props} />
      </Show>
    </div>
  );
}

function Diff(props: DetailProps & { file: PullRequestFile }) {
  const { t } = useText();
  const lines = createMemo(() => diffLines(props.file.patch));
  return (
    <Show when={props.file.patch} fallback={<p class="pull-empty">{t("conversation.pulls.diff")}</p>}>
      <div class="pull-diff">
        <For each={lines()}>
          {(line) => (
            <div class="pull-line" data-kind={line.kind}>
              <span class="pull-line-number">{line.number ?? ""}</span>
              <code>{line.text || " "}</code>
              <Show when={line.kind !== "hunk"}>
                <Button
                  type="button"
                  variant="ghost"
                  class="pull-line-ask"
                  tabindex={-1}
                  title={t("conversation.pulls.ask")}
                  aria-label={t("conversation.pulls.ask")}
                  onClick={() =>
                    props.onAsk(
                      `${props.pull.url} · ${props.file.path}#L${line.number}\n\n\`${line.text.trim()}\`\n\n${t("conversation.pulls.ask")}`,
                    )
                  }
                >
                  <MessageSquare aria-hidden="true" />
                </Button>
              </Show>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

const CHECK_ORDER = ["failed", "running", "cancelled", "passed"] as const;
function checkTime(check: PullRequestCheck, locale: string): string {
  if (!check.startedAt || !check.completedAt || check.state === "skipped") return "";
  const seconds = Math.round((Date.parse(check.completedAt) - Date.parse(check.startedAt)) / 1000);
  if (seconds < 0) return "";
  return new Intl.NumberFormat(locale, { style: "unit", unit: "second", unitDisplay: "narrow" }).format(seconds);
}

/** Each check in one row, the worst first. A row opens its log. Only a check with news has a word. */
function Checks(props: DetailProps) {
  const { t, locale } = useText();
  const checks = createMemo(() =>
    CHECK_ORDER.flatMap((state) => props.pull.checks.filter((check) => check.state === state)),
  );
  return (
    <div class="pull-checks">
      <For each={checks()}>
        {(check) => (
          <Button
            type="button"
            variant="ghost"
            class="pull-check"
            title={t("conversation.pulls.log")}
            disabled={!check.url}
            onClick={() => props.onOpenLink(check.url)}
          >
            <span class="pull-check-name">{check.name}</span>
            <span class="pull-check-time" data-state={check.state}>
              {check.state === "failed" || check.state === "running" || check.state === "cancelled"
                ? t(pullLabels[check.state === "cancelled" ? "stopped" : check.state])
                : checkTime(check, locale())}
            </span>
          </Button>
        )}
      </For>
    </div>
  );
}

interface ActivityEvent {
  at: string;
  kind: "opened" | "commit" | "comment" | "merged";
  title: string;
  note?: string;
}

function Activity(props: DetailProps & { onSend: (body: string) => Promise<void> }) {
  const { t } = useText();
  const age = useAge();
  const [draft, setDraft] = createSignal("");
  const events = createMemo((): ActivityEvent[] =>
    [
      {
        at: props.pull.createdAt,
        kind: "opened" as const,
        title: `${props.pull.author} · ${t("conversation.pulls.opened")}`,
      },
      ...props.pull.commits.map((commit) => ({
        at: commit.at,
        kind: "commit" as const,
        title: commit.title,
        note: commit.sha,
      })),
      ...props.pull.comments.map((comment) => ({
        at: comment.at,
        kind: "comment" as const,
        title: comment.author,
        note: comment.body,
      })),
      ...(props.pull.mergedAt
        ? [
            {
              at: props.pull.mergedAt,
              kind: "merged" as const,
              title: `${props.pull.mergedBy ?? "GitHub"} · ${t("conversation.pulls.merged", { base: props.pull.base })}`,
            },
          ]
        : []),
    ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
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
              </span>
              <span class="pull-event-title">{event.title}</span>
              <time>{age(event.at)}</time>
              <Show when={event.kind === "comment"}>
                <p>{event.note}</p>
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
            placeholder={t("conversation.pulls.comment")}
            aria-label={t("conversation.pulls.comment")}
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
          <Button type="submit" size="icon-sm" aria-label={t("conversation.pulls.send")} disabled={!draft().trim()}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </form>
      </Show>
    </div>
  );
}

/** Every edit starts here, so the overview itself stays plain text. */
function PullMenu(props: DetailProps & { onForm: (form: PullForm) => void }) {
  const { t } = useText();
  const [copy, setCopy] = createSignal<"copied" | "failed" | null>(null);
  const command = () => `gh pr checkout ${props.pull.number} -R ${props.pull.repository}`;
  createEffect(copy, (state) => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setCopy(null), 2000);
    return () => window.clearTimeout(timer);
  });
  async function checkout() {
    try {
      await navigator.clipboard.writeText(command());
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }
  return (
    <>
      <span class="pull-copied" role="status">
        <Show when={copy() === "copied"}>{t("common.copied")}</Show>
        <Show when={copy() === "failed"}>
          <code>{command()}</code>
        </Show>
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
            <Show when={pullEditable(props)}>
              <DropdownMenu.Item onSelect={() => props.onForm("edit")}>{t("common.edit")}</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => props.onForm("request")}>
                {t("conversation.pulls.reviewers")}
              </DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => props.onForm("label")}>
                {t("conversation.pulls.labels")}
              </DropdownMenu.Item>
            </Show>
            <DropdownMenu.Item onSelect={() => void checkout()}>{t("conversation.pulls.checkout")}</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>
  );
}

function PullMetadata(props: DetailProps & FormProps) {
  const { t } = useText();
  const verdict = {
    requested: t("conversation.pulls.requested"),
    approved: t("conversation.pulls.approved"),
    changes: t("conversation.pulls.needsChanges"),
    commented: t("conversation.pulls.commented"),
    dismissed: t("conversation.pulls.dismissed"),
  };
  const form = () => (pullEditable(props) ? props.form : null);
  return (
    <>
      <Show when={(props.pull.reviewers?.length || props.pull.labels.length) && !form()}>
        <dl class="pull-meta">
          <Show when={props.pull.reviewers?.length}>
            <dt>{t("conversation.pulls.reviewers")}</dt>
            <dd>
              <For each={props.pull.reviewers}>
                {(reviewer) => (
                  <span>
                    {reviewer.name} · {verdict[reviewer.state]}
                  </span>
                )}
              </For>
            </dd>
          </Show>
          <Show when={props.pull.labels.length}>
            <dt>{t("conversation.pulls.labels")}</dt>
            <dd>
              <For each={props.pull.labels}>{(label) => <span>{label}</span>}</For>
            </dd>
          </Show>
        </dl>
      </Show>
      <Show when={form()} keyed>
        {(kind) => <PullEditForm {...props} kind={kind} onClose={() => props.onForm(null)} />}
      </Show>
    </>
  );
}

function PullEditForm(props: DetailProps & { kind: PullForm; onClose: () => void }) {
  const { t } = useText();
  const key = () => pullRequestKey(props.pull);
  const { kind } = props;
  const { title, body, updatedAt } = props.pull;
  const [draft, setDraft] = createSignal({ title, body, updatedAt });
  const [name, setName] = createSignal("");
  const label = () => (kind === "request" ? t("conversation.pulls.askReviewer") : t("conversation.pulls.addLabel"));
  /** A team or a finished review cannot be taken back from here. */
  const removable = () =>
    kind === "label"
      ? props.pull.labels
      : (props.pull.reviewers ?? [])
          .filter((r) => r.state === "requested" && !r.name.startsWith("@"))
          .map((r) => r.name);
  const valid = () => {
    const value = name().trim();
    if (kind === "edit") return !!draft().title.trim();
    if (kind === "request") return /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/iu.test(value);
    return !!value && !/^\.{1,2}$/u.test(value);
  };
  async function save() {
    if (!valid()) return;
    if (kind === "edit") {
      if (await props.source.update?.(key(), { action: "edit", ...draft() })) props.onClose();
    } else if (await props.source.update?.(key(), { action: kind, name: name().trim() })) setName("");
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
                        onClick={() =>
                          void props.source.update?.(key(), {
                            action: kind === "label" ? "unlabel" : "unrequest",
                            name: item,
                          })
                        }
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
              maxlength={kind === "request" ? 39 : 50}
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </>
        }
      >
        <Input
          aria-label={t("conversation.pulls.title")}
          maxlength={256}
          value={draft().title}
          onInput={(event) => setDraft({ ...draft(), title: event.currentTarget.value })}
        />
        <Textarea
          aria-label={t("conversation.pulls.description")}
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
