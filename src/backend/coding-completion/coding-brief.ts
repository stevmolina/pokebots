import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pullRequestName, pullRequestUrl, targetBranch } from "./coding-evaluation";
import type { CodingBlocker, CodingBlockerCode, CodingWork } from "./types";

const SHIP_SKILL_LIMIT = 24 * 1024;

/** The agent settles this alone: the person must not answer a question about the bookkeeping of the host. */
export const ALREADY_MERGED =
  "If the work was already merged before the request, compare the merged change with everything that the person asked for. If nothing is left to do, call `add_pull_request` with its URL and a `reason` that says how it completes the request, then report it. If something is left, do it in a new pull request. Do not ask the person.";

const BUILT_IN_SHIP_SKILL = `# Ship

1. Read the \`AGENTS.md\` or \`CLAUDE.md\` of the repository. Work on a branch, never directly on the target branch.
2. Read your diff. Commit only the intended changes. Run the checks that the repository asks for.
3. Push the branch and open one pull request against the target branch. Use the template of the repository.
4. Merge it when the required checks pass. If the repository allows it, turn on auto-merge: \`gh pr merge <pr> --squash --auto\`. Never use \`--admin\` or force-push to the target branch.
5. When a check fails, read its log, fix the cause and push. When GitHub reports a conflict, update the branch and resolve it.
6. Read \`gh pr view <pr> --json state,mergeCommit\`. The work is merged only when it says \`MERGED\`.
7. The work ends at the merge. Report the pull request, the merge commit and what you verified. Do not wait for builds, installs or device checks, unless the person asked for a release or deployment.`;

/** The first readable `<folder>/ship/SKILL.md`, or a short built-in text. Give the repository's folder first. */
export function loadShipSkill(folders: readonly string[]): string {
  for (const folder of folders) {
    const path = join(folder, "ship", "SKILL.md");
    try {
      const file = lstatSync(path);
      if (!file.isFile() || file.size > SHIP_SKILL_LIMIT) continue;
      const text = readFileSync(path, "utf8")
        .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/u, "")
        .trim();
      if (text) return text;
    } catch {
      // A missing or unreadable file: the next folder can have it.
    }
  }
  return BUILT_IN_SHIP_SKILL;
}

const RECOVERY =
  "Check existing jobs before retrying. Diagnose stalled checks, use an authorized alternate runner or an authorized worker, and verify the result. A disconnected session alone does not prove the computer is offline. Use available signed-in tools within the approved scope. Never disclose credentials or bypass permissions. Ask only for a required human action or decision, with the evidence and the smallest action needed.";

const ROLLOUT =
  "The person asked for a release or deployment, so you own it until it is proven. Check each requested feature on its target and report the build, test and result. If a release or device check is pending, say which one, open a wait with `pokebots.await_event` and end the turn. Do not hold a turn open to watch it. Continue when the wait ends.";

const ENDS_AT_MERGE =
  "The work ends at the merge that GitHub shows. Then report and end. Do not wait for app builds, TestFlight, server installs or device checks, and do not open a wait for them. Say in one line what is merged and what is not installed yet. This wins over a ship skill or a repository rule that waits after the merge. Only a person who asks for a release or deployment extends the work: then use `rescope`.";

/** Where the work ends, so that a merge alone never keeps a chat open for a rollout that nobody asked for. */
function ending({ criteria }: CodingWork): string[] {
  if (criteria.deployment) return [ROLLOUT];
  return criteria.finish === "merged" ? [ENDS_AT_MERGE] : [];
}

const DELIVERY =
  "Confirm the person requested a repository change. Never publish private files, examples or unrelated edits. If no repository change was requested, use release. A local edit or commit is not delivery. Push only the requested changes to a branch, open a PR, resolve conflicts and requested changes, and fix failing checks until they pass. Respect local-only, draft and review instructions. Only auto-merge low-risk changes, including small UI fixes. For risk to data, secrets, money or irreversible operations, never enable auto-merge. Bring a ready PR with passing checks and evidence to the person for approval with needs_user before merging. These limits override any ship skill.";

function criteriaLines(work: CodingWork): string[] {
  const { finish, base, deployment, draft } = work.criteria;
  const branch = base === null ? "the default branch of its repository" : `the branch \`${base}\``;
  const lines =
    finish === "merged"
      ? [`Every required pull request is merged into ${branch}.`]
      : [
          `The work is in ${draft ? "a" : "an open, ready"} pull request${base === null ? "" : ` against ${branch}`}. A person merges it. Do not merge it and do not turn on auto-merge.`,
        ];
  if (deployment) lines.push("The merged version is deployed, and there is proof of it.");
  lines.push("You report the final result to the person, with each pull request.");
  return lines;
}

const MISSING: Record<CodingBlockerCode, string> = {
  "no-pull-request":
    "There is no pull request for this work. If one exists, also a merged one, add it with `pokebots.coding_work` and do not ask the person.",
  "not-merged": "It is open and not merged. Merge it, or turn on auto-merge.",
  draft: "It is a draft. Finish it and mark it as ready.",
  "checks-failed": "Its checks fail. Read the log, fix the cause and push.",
  conflict: "It has merge conflicts. Update the branch and resolve them.",
  "changes-requested": "A reviewer asked for changes. Answer the review with a fix or with evidence.",
  closed:
    "It is closed without a merge. Reopen it, or open a new pull request and call `pokebots.coding_work` with `replace_pull_request` and this URL.",
  "wrong-base":
    "It does not go into the required branch. Retarget it when it is open. When it is already merged, open a pull request that brings the work into the required branch, then call `pokebots.coding_work` with `replace_pull_request` and this URL if it is not needed any more.",
  deployment:
    "Nothing proves the deployment of the merged commit. Follow the release or deployment rules of the repository. Then call `pokebots.coding_work` with `deployment` and the URL of the GitHub Actions run.",
  report: "The person did not get the final result.",
  "waiting-checks": "Its checks do not end. Look at the runs and start a stuck one again.",
  "waiting-review": "GitHub needs an approving review.",
  "github-unreadable": "The host cannot read it on GitHub now.",
};

function missingLine(work: CodingWork, blocker: CodingBlocker): string {
  const pull = work.pullRequests.find((candidate) => pullRequestName(candidate) === blocker.pullRequest);
  if (!pull) return `- ${MISSING[blocker.code]}`;
  const target = blocker.code === "wrong-base" ? ` Required branch: \`${targetBranch(work, pull.status)}\`.` : "";
  const blocked =
    blocker.code === "not-merged" && blocker.detail === "blocked"
      ? " GitHub blocks the merge now: read the branch rules and the open review threads."
      : "";
  return `- ${pullRequestUrl(pull)}: ${MISSING[blocker.code]}${target}${blocked}`;
}

function pullRequestLines(work: CodingWork): string[] {
  return work.pullRequests.map(
    (pull) =>
      `- ${pullRequestUrl(pull)} (${pull.status?.state ?? "not read yet"}${pull.status?.draft ? ", draft" : ""})`,
  );
}

const TOOL_USE = `Use the tool \`pokebots.coding_work\`:
- \`add_pull_request\`: a pull request of this work that is not in the list. The host finds most of the ones that you open with \`gh pr create\`. ${ALREADY_MERGED}
- \`replace_pull_request\`: a closed pull request that another one of this work replaces. When the person named it, ask the person first.
- \`deployment\`: the URL of the GitHub Actions run that deployed the merged commit.
- \`rescope\`: when the person changed where the work ends (merge or only a pull request, target branch, deployment). Quote the exact words of the person that say it. If no message says it clearly, use \`needs_user\`.
- \`needs_user\`: only when a person must decide or act, for example a missing permission or a product decision. Give one precise question. Never ask the person to link, count or confirm a pull request, or whether a merged one completes the request: check it and use \`add_pull_request\`.
- \`release\`: only when the request needs no code change and there is no pull request.`;

/** The block for each turn of the owner of open work. Returns agent-facing English. */
export function codingBrief(work: CodingWork, shipSkill: string): string {
  const known = pullRequestLines(work);
  return [
    "<coding_work>",
    "The host holds this coding request open. A finished turn does not finish this work, and neither does a message that says it is done. The host reads GitHub and closes the request when all of this is true:",
    ...criteriaLines(work).map((line, index) => `${index + 1}. ${line}`),
    "",
    ...(known.length > 0 ? ["Pull requests of this work:", ...known, ""] : []),
    "You are the owner until then. You can give parts to workers, but you check their result, land it and report. Do not ask the person to merge, to confirm or to say continue when you can do the step yourself.",
    DELIVERY,
    RECOVERY,
    ...ending(work),
    TOOL_USE,
    "",
    "Follow this ship skill. If the repository has its own `.agents/skills/ship/SKILL.md`, that file wins.",
    "<ship_skill>",
    shipSkill,
    "</ship_skill>",
    "</coding_work>",
  ].join("\n");
}

/** The shorter block for a worker below open work. */
export function workerBrief(work: CodingWork): string {
  const known = pullRequestLines(work);
  return [
    "<coding_work>",
    "You are a worker on a coding request that another chat owns. Follow the brief of the owner. The owner keeps the responsibility for the merge and for the report to the person.",
    DELIVERY,
    RECOVERY,
    ...ending(work),
    "The request is complete only when:",
    ...criteriaLines(work)
      .slice(0, -1)
      .map((line) => `- ${line}`),
    ...(known.length > 0
      ? ["Pull requests that exist already. Do not open a second one for the same change:", ...known]
      : []),
    "End with the URL of your pull request, its state on GitHub, and the evidence of your checks. If you cannot finish, say exactly what is missing and what you tried.",
    "</coding_work>",
  ].join("\n");
}

/** The self-contained text of a wake. The chat can have lost its earlier context. */
export function codingWakeText(work: CodingWork, blockers: readonly CodingBlocker[]): string {
  if (blockers.length === 0) {
    const merged = work.pullRequests.some((pull) => pull.status?.state === "merged");
    return [
      work.criteria.finish === "merged"
        ? "GitHub confirms that each required pull request of your coding request is merged:"
        : merged
          ? "Your coding request had to end with an open pull request, but GitHub confirms that somebody merged it. Tell the person that it is merged:"
          : "GitHub confirms that the pull request of your coding request is open and ready for the person:",
      ...work.pullRequests.map((pull) => {
        const sha = pull.status?.state === "merged" ? pull.status.mergeSha : null;
        return `- ${pullRequestUrl(pull)}${sha ? ` (merge commit ${sha.slice(0, 12)})` : merged ? ` (${pull.status?.state})` : ""}`;
      }),
      ...(work.criteria.deployment ? ["The deployment is confirmed too."] : []),
      "",
      ...ending(work),
      work.criteria.deployment
        ? "Follow the after-merge rules of the repository, then report the final result to the person. Name each pull request and its state."
        : "Report the final result to the person now. Name each pull request and its state.",
    ].join("\n");
  }
  // The person sees this message too. The rest of the criteria, the tool and the ship skill are in the hidden block.
  return [
    "The host still holds your coding request open. Missing now:",
    ...blockers.map((blocker) => missingLine(work, blocker)),
    "",
    `It is complete when: ${criteriaLines(work).slice(0, -1).join(" ")}`,
    DELIVERY,
    RECOVERY,
    ...ending(work),
    "Follow the ship skill until then. Look first at the branch, the pull requests and the workers that exist. If only a person can decide, use `needs_user`.",
  ].join("\n");
}
