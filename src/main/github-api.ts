import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { Effect } from "effect";

/** The `gh` command is not tried again for this time when it is missing or signed out. */
const GH_RETRY_MS = 60 * 60_000;
/** `gh` exits with this code when it needs a sign-in. */
const GH_SIGN_IN_CODE = 4;
const GITHUB_TIMEOUT_MS = 15_000;
const GH_OUTPUT_LIMIT = 64 * 1024;

export interface GitHubApiOptions {
  /** The token of the host's GitHub connection, or null when it has none. Never logged. */
  connectionToken: () => Effect.Effect<string | null>;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** The `gh` command, or null to look for it on `PATH`. */
  ghPath?: string | null;
  now?: () => number;
  timeoutMs?: number;
  /**
   * A refusal of one path stays the failure of that read: only a real rate limit empties a budget, and
   * a 404 from `gh` does not turn `gh` off. For readers of paths that the sign-in can lack access to.
   */
  keepAccessOnRefusal?: boolean;
  /** A failed request without a GitHub answer. Gets the error name only. */
  onError?: (error: string) => void;
}

export type GitHubApiAnswer =
  | { ok: true; body: unknown }
  /** `limited` when a budget or a rate limit stopped the read, so it says nothing about the path. */
  | { ok: false; status: number | null; limited: boolean };

export type GitHubMutationBody =
  | { body: string; title?: string }
  | { labels: string[] }
  | { reviewers: string[] }
  | { assignees: string[] }
  | Record<string, never>
  | { sha: string; merge_method: string }
  | { state: "open" | "closed" }
  | { commit_id: string; body: string; event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT" }
  | { commit_id: string; path: string; line: number; side: "LEFT" | "RIGHT"; body: string }
  | { expected_head_sha: string }
  | {
      query: string;
      variables: {
        input: { pullRequestId?: string; expectedHeadOid?: string; mergeMethod?: string; threadId?: string };
      };
    };
interface Mutation {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  body: string;
}
interface GhRequest {
  jq?: string;
  maxBuffer?: number;
}

/**
 * GET requests to the GitHub REST API. It uses the host's GitHub connection when it has one, else the
 * `gh` command when it is installed and signed in, else GitHub's public API.
 */
export class GitHubApi {
  /** The caller counts its signed-in budget down. A rate limit empties it. */
  signedInBudget = 0;
  #anonymousBudget = 0;
  readonly #options: GitHubApiOptions;
  #ghPath: string | null | undefined;
  #ghMissingAt: number | null = null;
  /** Another failure, such as a timeout or an error of GitHub, stops `gh` only for this sweep. */
  #ghFailed = false;

  constructor(options: GitHubApiOptions) {
    this.#options = options;
    this.#ghPath = options.ghPath === undefined ? undefined : options.ghPath;
  }

  beginSweep(signedIn: number, anonymous: number): void {
    this.signedInBudget = signedIn;
    this.#anonymousBudget = anonymous;
    this.#ghFailed = false;
  }

  /** Reads `path`, such as `repos/o/r/pulls/1`. The caller encodes its parts. */
  readonly get = Effect.fn("GitHubApi.get")(function* (this: GitHubApi, path: string, gh: GhRequest = {}) {
    const token = yield* this.#options.connectionToken();
    if (token) return yield* this.#rest(path, token);
    const answer = yield* this.#gh(path, gh);
    if (answer !== null) return answer;
    if (this.#anonymousBudget <= 0) return LIMITED;
    this.#anonymousBudget -= 1;
    return yield* this.#rest(path, null);
  }).bind(this);

  /**
   * A GraphQL read. It follows the same credential order as `get`, so a public repository can be read
   * without a token. It is not a mutation: a missing answer may fall through.
   */
  readonly readPost = Effect.fn("GitHubApi.readPost")(function* (
    this: GitHubApi,
    path: string,
    payload: { query: string; variables: Record<string, string | number> },
    request: GhRequest = {},
  ) {
    const change = { method: "POST" as const, body: JSON.stringify(payload) };
    const token = yield* this.#options.connectionToken();
    if (token) return yield* this.#rest(path, token, change);
    const answer = yield* this.#gh(path, request, change);
    if (answer !== null) return answer;
    if (this.#anonymousBudget <= 0) return LIMITED;
    this.#anonymousBudget -= 1;
    return yield* this.#rest(path, null, change);
  }).bind(this);

  /** A mutation uses one credential path once. A missing reply never triggers a fallback write. */
  readonly mutate = Effect.fn("GitHubApi.mutate")(function* (
    this: GitHubApi,
    path: string,
    method: Mutation["method"],
    body: GitHubMutationBody,
  ) {
    const token = yield* this.#options.connectionToken();
    const change = { method, body: JSON.stringify(body) };
    if (token) return yield* this.#rest(path, token, change);
    const result = yield* this.#gh(path, {}, change);
    return result ?? (this.#ghFailed ? FAILED : { ok: false as const, status: 401, limited: false });
  }).bind(this);

  #rest(path: string, token: string | null, change?: Mutation): Effect.Effect<GitHubApiAnswer> {
    const fetcher = this.#options.fetch ?? fetch;
    return Effect.tryPromise({
      try: async (signal): Promise<GitHubApiAnswer> => {
        const response = await fetcher(`https://api.github.com/${path}`, {
          ...(change ? { ...change, redirect: "error" as const } : {}),
          headers: {
            ...(change ? { "Content-Type": "application/json" } : {}),
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(this.#options.timeoutMs ?? GITHUB_TIMEOUT_MS)]),
        });
        if (response.status === 429 || (response.status === 403 && (await this.#isRateLimit(response)))) {
          // Rate limited: no more calls in this sweep.
          if (token) this.signedInBudget = 0;
          else this.#anonymousBudget = 0;
          return { ok: false, status: response.status, limited: true };
        }
        if (!response.ok) return { ok: false, status: response.status, limited: false };
        const raw = await response.text();
        if (!raw) return { ok: true, body: {} };
        return { ok: true, body: JSON.parse(raw) };
      },
      catch: (cause) => cause,
    }).pipe(
      Effect.catch((cause) =>
        Effect.sync((): GitHubApiAnswer => {
          this.#options.onError?.(cause instanceof Error ? cause.name : "unknown");
          return FAILED;
        }),
      ),
    );
  }

  async #isRateLimit(response: Response): Promise<boolean> {
    if (!this.#options.keepAccessOnRefusal) return true;
    if (response.headers.get("x-ratelimit-remaining") === "0" || response.headers.has("retry-after")) return true;
    return /rate limit/i.test(await response.text());
  }

  /** The answer of the `gh` command, or null when `gh` cannot give one now. */
  #gh(path: string, request: GhRequest, change?: Mutation): Effect.Effect<GitHubApiAnswer | null> {
    return Effect.gen({ self: this }, function* () {
      if (this.#ghFailed || this.#ghPath === null) return null;
      if (this.#ghMissingAt !== null && this.#now() - this.#ghMissingAt < GH_RETRY_MS) return null;
      const ghPath = this.#ghPath ?? (yield* findGh());
      if (!ghPath) {
        this.#ghMissingAt = this.#now();
        return null;
      }
      this.#ghPath = ghPath;
      const output = yield* Effect.callback<{ stdout: string } | { stderr: string; off: boolean }>((resume) => {
        const child = execFile(
          ghPath,
          [
            "api",
            path,
            ...(change ? ["--method", change.method, "--input", "-"] : []),
            ...(request.jq ? ["--jq", request.jq] : []),
          ],
          {
            timeout: this.#options.timeoutMs ?? GITHUB_TIMEOUT_MS,
            windowsHide: true,
            maxBuffer: request.maxBuffer ?? GH_OUTPUT_LIMIT,
          },
          (error, stdout, stderr) =>
            resume(
              Effect.succeed(
                error
                  ? { stderr: String(stderr), off: isMissingOrSignedOut(error.code, String(stderr)) }
                  : { stdout: String(stdout) },
              ),
            ),
        );
        if (change) {
          child.stdin?.on("error", () => {});
          child.stdin?.end(change.body);
        }
        return Effect.sync(() => {
          child.kill();
        });
      });
      if ("stderr" in output) {
        if (this.#options.keepAccessOnRefusal) {
          if (/rate limit|\(HTTP 429\)/i.test(output.stderr)) {
            this.signedInBudget = 0;
            return LIMITED;
          }
          const refused = /\(HTTP (403|404|409|422)\)/.exec(output.stderr);
          if (refused) return { ok: false as const, status: Number(refused[1]), limited: false };
        }
        if (output.off) {
          this.#ghMissingAt = this.#now();
          // It can come back in another folder.
          this.#ghPath = this.#options.ghPath;
        } else this.#ghFailed = true;
        return null;
      }
      this.#ghMissingAt = null;
      try {
        return { ok: true as const, body: JSON.parse(output.stdout) };
      } catch {
        return FAILED;
      }
    });
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}

const FAILED: GitHubApiAnswer = { ok: false, status: null, limited: false };
const LIMITED: GitHubApiAnswer = { ok: false, status: null, limited: true };

function isMissingOrSignedOut(code: string | number | null | undefined, stderr: string): boolean {
  if (code === "ENOENT" || code === "EACCES" || code === GH_SIGN_IN_CODE) return true;
  return /\(HTTP 401\)|gh auth login|not logged in/i.test(stderr);
}

function findGh(): Effect.Effect<string | null> {
  return Effect.promise(async () => {
    const name = process.platform === "win32" ? "gh.exe" : "gh";
    const directories = [
      ...(process.env.PATH ?? "").split(delimiter),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
    ];
    for (const directory of directories) {
      if (!directory) continue;
      const candidate = join(directory, name);
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Not in this directory.
      }
    }
    return null;
  });
}
