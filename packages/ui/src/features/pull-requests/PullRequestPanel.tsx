import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { Button, buttonVariants } from "../../button";
import { DropdownMenu } from "../../complex";
import type { AgentProfile } from "../../data";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  Play,
} from "../../icons";
import { SlidingTabs } from "../../sliding-tabs";
import { useText } from "../../text";
import { MarkdownFilePreview } from "../conversation/MarkdownFilePreview";
import { sidebarElapsedTime } from "../sidebar/sidebar-filtering";
import { checksLine, LineCount, PullRequestFace, PullRequestStatus } from "./PullRequestParts";
import {
  diffLines,
  type FileKind,
  fileGroups,
  type PullRequestGroupId,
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

const GROUPS: Record<PullRequestGroupId, string> = { you: "Your turn", working: "In progress", done: "Done lately" };
const FILE_GROUPS: Record<FileKind, string> = {
  code: "Code",
  tests: "Tests",
  docs: "Docs",
  translations: "Translations",
};
const METHODS: Record<PullRequestMergeMethod, string> = {
  squash: "Squash into one commit",
  merge: "Keep all commits",
  rebase: "Rebase",
};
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
  createEffect(
    () => [props.source, props.selected] as const,
    ([source, key]) => source.watch?.(key ?? ""),
  );
  const pull = createMemo(() => (props.selected ? props.source.find(props.selected) : undefined));
  return (
    <aside id="pull-request-panel" class="browser-panel pull-panel" aria-label="Pull requests">
      {props.resizer}
      <Show when={props.source.status?.()}>{(state) => <p role="status">{state()}</p>}</Show>
      {/* Keyed, so another pull request starts at its overview, at the top. */}
      <Show when={pull() ? props.selected : null} keyed fallback={<PullRequestList {...props} />}>
        {(_key) => <Show when={pull()}>{(open) => <PullRequestDetail {...props} pull={open()} />}</Show>}
      </Show>
    </aside>
  );
}

function PullRequestList(props: PullRequestPanelProps) {
  const age = useAge();
  const groups = createMemo(() => pullRequestGroups(props.source.list()));
  return (
    <div class="pull-scroll">
      <Show when={!groups().length && !props.source.status?.()}>
        <p>No pull requests yet</p>
      </Show>
      <For each={groups()}>
        {(group) => (
          <section class="pull-group">
            <h3 class="pull-group-title">{GROUPS[group.id]}</h3>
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
  const [page, setPage] = createSignal<Page>("overview");
  const [checksOpen, setChecksOpen] = createSignal(false);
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
          aria-label="All pull requests"
          title="All pull requests"
          onClick={() => props.onSelect(null)}
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Open on GitHub"
          title="Open on GitHub"
          onClick={() => props.onOpenLink(props.pull.url)}
        >
          <ExternalLink aria-hidden="true" />
        </Button>
      </div>
      <div class="pull-scroll">
        <Verdict {...props} onShowChecks={showChecks} />
        <SlidingTabs.Root value={page()} onChange={(value: string) => setPage(value as Page)} class="pull-tabs">
          <SlidingTabs.List aria-label="Pull request">
            <SlidingTabs.Trigger value="overview">Overview</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="changes">Changes</SlidingTabs.Trigger>
            <SlidingTabs.Trigger value="activity">Activity</SlidingTabs.Trigger>
          </SlidingTabs.List>
        </SlidingTabs.Root>
        {/* Only the open page is in the DOM: a long diff costs nothing until someone looks at it. */}
        <Show when={page() === "overview"}>
          <Overview {...props} checksOpen={checksOpen()} onChecks={() => setChecksOpen(!checksOpen())} />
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

function failedNames(pull: PullRequest): string {
  return pull.checks
    .filter((check) => check.state === "failed")
    .map((check) => `"${check.name}"`)
    .join(", ");
}

/** The bot, one sentence, and the one thing to do next. */
function Verdict(props: DetailProps & { onShowChecks: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const verdict = createMemo(() => pullRequestVerdict(props.pull));
  const key = () => pullRequestKey(props.pull);
  const bot = () => props.agent?.name ?? "your bot";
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
              {busy() ? "Merging…" : "Merge"}
            </Button>
            <DropdownMenu.Root placement="bottom-end" gutter={4}>
              <DropdownMenu.Trigger
                class={buttonVariants({ class: "pull-split-more" })}
                aria-label="Other ways to merge"
                disabled={busy()}
              >
                <ChevronDown aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content>
                  <For each={["squash", "merge", "rebase"] as const}>
                    {(method) => (
                      <DropdownMenu.Item onSelect={() => merge(method)}>{METHODS[method]}</DropdownMenu.Item>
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
            onClick={() => props.onAsk(`Review ${props.pull.url} and tell me in plain words what could break.`)}
          >
            Ask {bot()} to review
          </Button>
        </div>
      </Show>
      <Show when={verdict().next === "fix"}>
        <div class="pull-actions">
          <Button
            type="button"
            class="pull-main-action"
            onClick={() =>
              props.onAsk(`${props.pull.url} has failed checks: ${failedNames(props.pull)}. Find the cause and fix it.`)
            }
          >
            Ask {bot()} to fix it
          </Button>
          <Button type="button" variant="ghost" class="pull-second" onClick={() => props.onShowChecks()}>
            See what failed
          </Button>
        </div>
      </Show>
      <Show when={verdict().next === "conflicts"}>
        <div class="pull-actions">
          <Button
            type="button"
            class="pull-main-action"
            onClick={() => props.onAsk(`Update ${props.pull.url} with ${props.pull.base} and resolve the conflicts.`)}
          >
            Ask {bot()} to untangle it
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
            {props.pull.autoMerge ? "Cancel auto-merge" : "Merge when they pass"}
          </Button>
        </div>
      </Show>
    </section>
  );
}

function Overview(props: DetailProps & { checksOpen: boolean; onChecks: () => void }) {
  const [full, setFull] = createSignal(false);
  const summary = createMemo(() => pullRequestSummary(props.pull.body));
  const media = createMemo(() => pullRequestMedia(props.pull.body));
  return (
    <div class="pull-page">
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
            {checksLine(props.pull)}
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
          Full description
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
  void props.source.files?.(pullRequestKey(props.pull));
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
        <span class="pull-branch" title={`${props.pull.head} into ${props.pull.base}`}>
          {props.pull.head}
        </span>
        <LineCount additions={props.pull.additions} deletions={props.pull.deletions} />
        <span class="pull-progress-track" title={`${seen().size} of ${props.pull.changedFiles} files seen`}>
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
              {FILE_GROUPS[group.id]} <span class="pull-count">{group.items.length}</span>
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
          aria-label={`Seen ${name()}`}
          title={props.seen ? "Seen" : "Mark as seen"}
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
  const lines = createMemo(() => diffLines(props.file.patch));
  return (
    <Show when={props.file.patch} fallback={<p class="pull-empty">GitHub gives no diff for this file.</p>}>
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
                  title="Ask about this line"
                  aria-label="Ask about this line"
                  onClick={() =>
                    props.onAsk(
                      `In ${props.pull.url}, ${props.file.path} line ${line.number}:\n\n\`${line.text.trim()}\`\n\nWhy this?`,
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
const CHECK_NEWS: Partial<Record<PullRequestCheck["state"], string>> = {
  failed: "Failed",
  running: "Running",
  cancelled: "Stopped",
};

function checkTime(check: PullRequestCheck): string {
  if (!check.startedAt || !check.completedAt || check.state === "skipped") return "";
  const seconds = Math.round((Date.parse(check.completedAt) - Date.parse(check.startedAt)) / 1000);
  if (seconds < 0) return "";
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** Each check in one row, the worst first. A row opens its log. Only a check with news has a word. */
function Checks(props: DetailProps) {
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
            title="Open the log"
            disabled={!check.url}
            onClick={() => props.onOpenLink(check.url)}
          >
            <span class="pull-check-name">{check.name}</span>
            <span class="pull-check-time" data-state={check.state}>
              {CHECK_NEWS[check.state] ?? checkTime(check)}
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
  const age = useAge();
  const [draft, setDraft] = createSignal("");
  const events = createMemo((): ActivityEvent[] =>
    [
      { at: props.pull.createdAt, kind: "opened" as const, title: `${props.pull.author} opened it` },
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
              title: `${props.pull.mergedBy ?? "Someone"} merged it into ${props.pull.base}`,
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
          <input
            value={draft()}
            placeholder="Comment on GitHub"
            aria-label="Comment on GitHub"
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
          <Button type="submit" size="icon-sm" aria-label="Send comment" disabled={!draft().trim()}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </form>
      </Show>
    </div>
  );
}
