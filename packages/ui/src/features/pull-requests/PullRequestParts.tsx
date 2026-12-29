import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import { checkProgress, checkSummary, pullRequestVerdict } from "@pokebots/team-client/pull-request-model";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { createEffect, createSignal, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { GitMerge, GitPullRequest } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";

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
export function PullRequestStatus(props: { pull: PullRequest; words?: boolean }) {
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
      <Show when={!props.words}>
        <span class="pull-tag" title={`${props.pull.repository}#${props.pull.number}`}>
          <Show when={props.pull.state === "merged"} fallback={<GitPullRequest aria-hidden="true" />}>
            <GitMerge aria-hidden="true" />
          </Show>
          {props.pull.number}
        </span>
      </Show>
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
  const { state, count } = checkSummary(pull);
  return `${t(pullLabels[state])} · ${count}`;
}
