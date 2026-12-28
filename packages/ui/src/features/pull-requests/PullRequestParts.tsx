import { createEffect, createSignal, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { GitMerge, GitPullRequest } from "../../icons";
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
        <svg class="pull-ring" viewBox="0 0 100 100">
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
  const verdict = () => pullRequestVerdict(props.pull);
  return (
    <span class="pull-status" data-tone={verdict().tone}>
      <span class="pull-tag" title={`Pull request ${props.pull.number} in ${props.pull.repository}`}>
        <Show when={props.pull.state === "merged"} fallback={<GitPullRequest aria-hidden="true" />}>
          <GitMerge aria-hidden="true" />
        </Show>
        {props.pull.number}
      </span>
      <span class="pull-status-text">{verdict().title}</span>
    </span>
  );
}

export function LineCount(props: { additions: number; deletions: number }) {
  return (
    <span class="pull-lines">
      <Show when={props.additions > 0}>
        <span class="pull-lines-add">+{props.additions.toLocaleString("en")}</span>
      </Show>
      <Show when={props.deletions > 0}>
        <span class="pull-lines-remove">−{props.deletions.toLocaleString("en")}</span>
      </Show>
    </span>
  );
}

export function checksLine(pull: PullRequest): string {
  const failed = checkCount(pull, "failed");
  const running = checkCount(pull, "running");
  const passed = checkCount(pull, "passed");
  if (failed > 0) return `${failed} of ${failed + running + passed} checks failed`;
  if (running > 0) return `${running} checks running`;
  return `${passed} checks passed`;
}
