import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionWorkFetched, SessionWorkPushed } from "@pokebots/contracts/team-protocol/session-runner-v1";
import { redactText } from "@pokebots/logging";

// Moves the work folder of a session through git: a snapshot commit pushed to a branch, and a fetch of one.
// No shell, no prompt, and the user's own index, working tree and branch stay as they are.

const GIT_TIMEOUT_MS = 60_000;
const BRANCH_PATTERN = /^pokebots\/session-[A-Za-z0-9_-]{1,100}$/u;
const MESSAGE_LIMIT = 300;

/** Git may use only HTTPS and SSH here, so a remote address cannot name a local path or another transport. */
const NETWORK_ONLY = [
  "-c",
  "protocol.allow=never",
  "-c",
  "protocol.https.allow=always",
  "-c",
  "protocol.ssh.allow=always",
];
const SCP_REMOTE = /^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9._~/-]+$/u;

/** An HTTPS or SSH remote address, including a locally configured origin with credentials. */
function isNetworkOrigin(remoteUrl: unknown): remoteUrl is string {
  if (typeof remoteUrl !== "string" || remoteUrl.length > 2_048 || /[\s\0]/u.test(remoteUrl)) return false;
  if (SCP_REMOTE.test(remoteUrl)) return true;
  try {
    const url = new URL(remoteUrl);
    // No host that git could read as an option, and no query or fragment that could carry a token.
    return (
      (url.protocol === "https:" || url.protocol === "ssh:") &&
      url.hostname !== "" &&
      !url.hostname.startsWith("-") &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

/** A remote address suitable for transfer between machines. SSH login names are allowed. */
export function isNetworkRemote(remoteUrl: unknown): remoteUrl is string {
  if (!isNetworkOrigin(remoteUrl)) return false;
  if (SCP_REMOTE.test(remoteUrl)) return true;
  const url = new URL(remoteUrl);
  return !url.password && (url.protocol === "ssh:" || !url.username);
}

/** The remote address without a user name or password, or null when it is not an HTTPS or SSH remote. */
function withoutCredentials(remoteUrl: string): string | null {
  if (!isNetworkOrigin(remoteUrl)) return null;
  if (SCP_REMOTE.test(remoteUrl)) return remoteUrl;
  const url = new URL(remoteUrl);
  if (url.protocol === "https:") {
    url.username = "";
    url.password = "";
  } else url.password = "";
  return url.toString();
}

/** A folder name for an id: readable, and with a short hash, so two ids never share a folder. */
function safe(part: string): string {
  const readable = part.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 60) || "_";
  return `${readable}-${createHash("sha256").update(part).digest("hex").slice(0, 8)}`;
}

/** The work folder of one session: `<root>/<server>/<agent>/<thread>`. */
export function sessionWorkFolder(root: string, serverId: string, agentId: string, threadId: string): string {
  return join(root, safe(serverId), safe(agentId), safe(threadId));
}

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

function git(args: string[], cwd: string, env: Record<string, string> = {}): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: "0" },
      },
      (error, stdout, stderr) =>
        resolve({
          ok: !error,
          stdout: String(stdout).trim(),
          stderr: String(stderr || error?.message || "").trim(),
        }),
    );
  });
}

function shorten(text: string): string {
  const redacted = redactText(text.trim());
  return redacted.length > MESSAGE_LIMIT ? `${redacted.slice(0, MESSAGE_LIMIT - 1)}…` : redacted;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * True when `folder` is the top of a git work tree. A folder inside another repository, such as a home
 * folder kept in git, is not the session's own repository, and its work must not be pushed.
 */
async function isRepositoryRoot(folder: string): Promise<boolean> {
  const top = await git(["rev-parse", "--show-toplevel"], folder);
  if (!top.ok || !top.stdout) return false;
  try {
    return (await realpath(top.stdout)) === (await realpath(folder));
  } catch {
    return false;
  }
}

export async function pushSessionWork(folder: string, branch: string): Promise<SessionWorkPushed> {
  const base = { remoteUrl: null, branch: null, commit: null, message: null };
  if (!BRANCH_PATTERN.test(branch)) return { ...base, state: "failed", message: "The branch name is not allowed." };
  if (!(await isDirectory(folder))) return { ...base, state: "not-git" };
  if (!(await isRepositoryRoot(folder))) return { ...base, state: "not-git" };
  const remote = await git(["remote", "get-url", "origin"], folder);
  // Only an HTTPS or SSH remote can reach the other machine. A user name or token in it stays here.
  const remoteUrl = remote.ok ? withoutCredentials(remote.stdout) : null;
  if (!remoteUrl) return { ...base, state: "no-remote" };
  const failed = (message: string): SessionWorkPushed => ({
    state: "failed",
    remoteUrl,
    branch,
    commit: null,
    message: shorten(message),
  });
  const index = join(tmpdir(), `pokebots-session-index-${randomUUID()}`);
  try {
    const env: Record<string, string> = { GIT_INDEX_FILE: index };
    const head = await git(["rev-parse", "--verify", "HEAD"], folder);
    if (head.ok) {
      const read = await git(["read-tree", "HEAD"], folder, env);
      if (!read.ok) return failed(read.stderr);
    }
    const add = await git(["add", "-A"], folder, env);
    if (!add.ok) return failed(add.stderr);
    const tree = await git(["write-tree"], folder, env);
    if (!tree.ok || !tree.stdout) return failed(tree.stderr);
    const email = await git(["config", "user.email"], folder);
    const identity: Record<string, string> = email.stdout
      ? {}
      : {
          GIT_AUTHOR_NAME: "Pokebots",
          GIT_AUTHOR_EMAIL: "pokebots@localhost",
          GIT_COMMITTER_NAME: "Pokebots",
          GIT_COMMITTER_EMAIL: "pokebots@localhost",
        };
    const commitArgs = ["commit-tree", tree.stdout, ...(head.ok ? ["-p", "HEAD"] : []), "-m", "Pokebots: session work"];
    const commit = await git(commitArgs, folder, identity);
    if (!commit.ok || !commit.stdout) return failed(commit.stderr);
    const sha = commit.stdout;
    const push = await git([...NETWORK_ONLY, "push", "origin", `+${sha}:refs/heads/${branch}`], folder);
    if (!push.ok) return failed(push.stderr);
    return { state: "moved", remoteUrl, branch, commit: sha, message: null };
  } catch (error) {
    return failed(error instanceof Error ? error.message : "The work could not be saved.");
  } finally {
    await rm(index, { force: true }).catch(() => undefined);
  }
}

export async function fetchSessionWork(folder: string, remoteUrl: string, branch: string): Promise<SessionWorkFetched> {
  if (!BRANCH_PATTERN.test(branch)) return { state: "failed", message: "The branch name is not allowed." };
  if (!isNetworkRemote(remoteUrl)) return { state: "failed", message: "The remote address is not allowed." };
  const failed = (message: string): SessionWorkFetched => ({ state: "failed", message: shorten(message) });
  try {
    const exists = await isDirectory(folder);
    const empty = !exists || (await readdir(folder)).length === 0;
    if (empty) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const clone = await git([...NETWORK_ONLY, "clone", "--branch", branch, "--", remoteUrl, folder], folder);
      return clone.ok ? { state: "moved", message: null } : failed(clone.stderr);
    }
    if (!(await isRepositoryRoot(folder)))
      return failed("The work folder already has files that are not a git repository.");
    const fetch = await git([...NETWORK_ONLY, "fetch", "--", remoteUrl, branch], folder);
    if (!fetch.ok) return failed(fetch.stderr);
    const status = await git(["status", "--porcelain"], folder);
    if (!status.ok) return failed(status.stderr);
    if (status.stdout) return failed(`The work folder has changes; branch ${branch} was fetched but not checked out.`);
    const checkout = await git(["checkout", "-B", branch, "FETCH_HEAD"], folder);
    return checkout.ok ? { state: "moved", message: null } : failed(checkout.stderr);
  } catch (error) {
    return failed(error instanceof Error ? error.message : "The work could not be fetched.");
  }
}

/**
 * Fetches `branch` into the repository at `folder` as a branch of the same name, and changes nothing else:
 * no checkout, so the files that other sessions use stay as they are. For the home server, whose sessions
 * share the agent's workspace.
 */
export async function fetchSessionBranch(
  folder: string,
  remoteUrl: string,
  branch: string,
): Promise<SessionWorkFetched> {
  if (!BRANCH_PATTERN.test(branch)) return { state: "failed", message: "The branch name is not allowed." };
  if (!isNetworkRemote(remoteUrl)) return { state: "failed", message: "The remote address is not allowed." };
  try {
    if (!(await isDirectory(folder)) || !(await isRepositoryRoot(folder)))
      return { state: "failed", message: "The workspace is not a git repository." };
    const fetch = await git(
      [...NETWORK_ONLY, "fetch", "--", remoteUrl, `+refs/heads/${branch}:refs/heads/${branch}`],
      folder,
    );
    return fetch.ok ? { state: "moved", message: null } : { state: "failed", message: shorten(fetch.stderr) };
  } catch (error) {
    return {
      state: "failed",
      message: shorten(error instanceof Error ? error.message : "The work could not be fetched."),
    };
  }
}
