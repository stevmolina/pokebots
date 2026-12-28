import { createEffect, createSignal, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { GitMerge, GitPullRequest } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { checkCount, checkProgress, pullRequestVerdict } from "./pull-request-model";
import type { PullRequest } from "./pull-request-types";

/**
 * The bot carries the state of a pull request, so no icon, colour or badge repeats it. It stands when
 * all is well, slumps when a check fails, wears a ring while checks run, and hops once at a merge.
 */
export function PullRequestFace(props: { pull: PullRequest; agent: AgentProfile | undefined }) {
  const tone = () => pullRequestVerdict(props.pull).tone;
  const [hop, setHop] = createSignal(false);
  createEffect(tone, (now, before) => {
    if (before !== undefined && before !== now && now === "merged") setHop(true);
  });
  return (
    <span class="pull-face" data-tone={tone()} data-hop={hop() ? "" : undefined} aria-hidden="true">
      <Show when={tone() === "working"}>
        <svg aria-hidden="true" class="pull-ring" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="47" pathLength="100" />
          <circle cx="50" cy="50" r="47" pathLength="100" stroke-dasharray={`${100 * checkProgress(props.pull)} 100`} />
        </svg>
      </Show>
      <AgentAvatar class="pull-face-bot" agent={props.agent} mood="idle" motion="idle" />
    </span>
  );
}

/** The status line: the GitHub mark and number say what it is, the words say how it is. */
export function PullRequestStatus(props: { pull: PullRequest }) {
  const { t } = useText();
  const label = () => {
    const key = verdict().title;
    if (key === "merged" || key === "conflicts") return t(pullLabels[key], { base: props.pull.base });
    if (key === "running" || key === "failed") return checksLine(props.pull, t);
    return t(pullLabels[key]);
  };
  const verdict = () => pullRequestVerdict(props.pull);
  return (
    <span class="pull-status" data-tone={verdict().tone}>
      <span class="pull-tag" title={`${props.pull.repository}#${props.pull.number}`}>
        <Show when={props.pull.state === "merged"} fallback={<GitPullRequest aria-hidden="true" />}>
          <GitMerge aria-hidden="true" />
        </Show>
        {props.pull.number}
      </span>
      <span class="pull-status-text">{label()}</span>
    </span>
  );
}

export function LineCount(props: { additions: number; deletions: number }) {
  const { locale } = useText();
  return (
    <span class="pull-lines">
      <Show when={props.additions > 0}>
        <span class="pull-lines-add">+{props.additions.toLocaleString(locale())}</span>
      </Show>
      <Show when={props.deletions > 0}>
        <span class="pull-lines-remove">−{props.deletions.toLocaleString(locale())}</span>
      </Show>
    </span>
  );
}

export function checksLine(pull: PullRequest, t: ReturnType<typeof useText>["t"]): string {
  const failed = checkCount(pull, "failed");
  const running = checkCount(pull, "running");
  const passed = checkCount(pull, "passed");
  if (failed) return `${t("conversation.pulls.failed")} · ${failed}/${failed + running + passed}`;
  if (running) return `${t("conversation.pulls.running")} · ${running}`;
  return `${t("conversation.pulls.passed")} · ${passed}`;
}

export const pullLabels = {
  you: "conversation.pulls.you",
  working: "conversation.pulls.working",
  done: "conversation.pulls.done",
  code: "conversation.pulls.code",
  tests: "conversation.pulls.tests",
  docs: "conversation.pulls.docs",
  translations: "conversation.pulls.translations",
  squash: "conversation.pulls.squash",
  mergeAll: "conversation.pulls.mergeAll",
  rebase: "conversation.pulls.rebase",
  stopped: "conversation.pulls.stopped",
  closed: "conversation.pulls.closed",
  conflicts: "conversation.pulls.conflicts",
  draft: "conversation.pulls.draft",
  blocked: "conversation.pulls.blocked",
  ready: "conversation.pulls.ready",
  offline: "conversation.pulls.offline",
  limited: "conversation.pulls.limited",
  access: "conversation.pulls.access",
  signin: "conversation.pulls.signin",
  changed: "conversation.pulls.changed",
  refused: "conversation.pulls.refused",
  uncertain: "conversation.pulls.uncertain",
  auto: "conversation.pulls.auto",
  merged: "conversation.pulls.merged",
  failed: "conversation.pulls.failed",
  running: "conversation.pulls.running",
  loading: "conversation.pulls.loading",
} as const;
