# Development check design notes

These notes explain the checks referenced by [repository instructions](../AGENTS.md#checks).
Read the relevant section when changing CI, dependencies, or lint rules. Routine tasks use the
short command list in `AGENTS.md`.

## Check coverage

Full lint and typecheck read more than the changed files. A shared export can break desktop,
mobile, or a service outside the edited project. Lint uses
`biome check --max-diagnostics=none .`: the default diagnostic limit hides findings after the first
20 even though the reported total includes them. `bun run format` adds `--write` to the full scan;
this is why routine fixes target paths or use the staged-file hook.

Five rules make Biome read the whole repository before it checks a single file: the type-aware
`nursery` rules (`noFloatingPromises`, `noMisleadingReturnType`, `noUnsafeTypeAssertion`,
`useReduceTypeParameter`) and `suspicious/noImportCycles`. With them, `biome check` on one file
takes about 2 GB and 3 seconds, the same as the whole repository; without them it takes about 35 MB
and under 0.1 seconds (M4 Pro, 2026-11-16). On a small server, two agents checking files at once
exceeded the memory budget for development jobs, stalled, and froze the machine.
`biome check --skip=...` does not avoid the scan; only a configuration without the rules does.

`bun run check:paths <paths>` therefore uses `biome.agent.json`: the root configuration, which it
extends, with those five rules off. Formatting, import sorting, the other rules, the overrides and
the GritQL plugins still run. CI (`lint`) keeps all five rules and reports its findings on GitHub.
The file sits at the root because Biome resolves inherited plugin paths relative to that file.

The aggregate typecheck selects `typecheck:*`. Mobile was previously named only `mobile:typecheck`
and was omitted. It now has `typecheck:mobile`; the old name remains an alias for CI. Mobile uses
`@pokebots/brand`, `@pokebots/contracts`, and `@pokebots/team-client`. Its Expo and Uniwind generation
writes ignored files before TypeScript runs.

Each `typecheck` script starts `scripts/type-checker.ts`, not a bare `tsc`. The script runs tsrs, the
Rust port of TypeScript, when tsrs has a binary for the computer: macOS arm64 and Linux, so CI too.
On Windows and Intel Macs it runs `node_modules/typescript/bin/tsc`. tsrs checked the 14 projects in
about 2.6 seconds and 1 GB per large project; `tsc` took about 13 seconds and 2.5 GB (M4 Pro,
2026-10-20). tsrs follows a TypeScript 7.1 build and the catalog `typescript` is 7.0, so the two can
report different errors. CI uses tsrs; for this reason the Windows release job does not check types.
Editors still use the catalog `typescript`. The script calls
`tsc` by path because `storybook-solidjs-vite` installs typescript@6 as `@typescript/old`, and bun
links that package's `tsc` into `node_modules/.bin` in place of the TypeScript 7 one. A bare `tsc`
therefore checks with TypeScript 6 without a warning.

The `tsrs` version is exact and must be older than `minimumReleaseAge` in `bunfig.toml` (3 days).

Signal had a similar gap: `remote:check` was its only entry point and also required Compose
validation. `typecheck:remote` now runs in CI. `remote:check:compose` validates both
Compose files with the Docker CLI; it does not need a daemon. `remote:check` remains the combined
local command.

`remote/api/tsconfig.json` also covers `remote/scripts/*.ts`. These scripts use Bun, while root
`scripts/**` and Electron main use Node types. Keep Bun types within the remote project rather than
adding Bun globals at the root. `remote/scripts/update.ts` drains and recreates the live coturn
container, so its type coverage matters.

`tsconfig.node.json` and `tsconfig.web.json` set `verbatimModuleSyntax`: a file compiles alone the
same way under `tsc` and the bundler, because a type-only import must say `import type`. It had no
findings when it was turned on. `exactOptionalPropertyTypes` is not on yet: it had 481 errors in 226
files of the projects that extend `tsconfig.base.json` on 2026-09-26. The type ratchet holds it to
those counts.

The root `dependencies` are what electron-builder copies into `app.asar`, and what the main and
preload builds load from `node_modules` at run time. A package that the renderer uses, or that the
main build bundles (the `@pokebots/*` workspaces), goes in `devDependencies`: Vite puts its code in
`out/`, and a copy in `app.asar` only makes each download and hosted server wake larger.

The Signal Dockerfile installs from a pruned checkout with one manifest copy per workspace.
CI does not build that image. When you change workspace dependencies, make sure that the copied
manifests cover the workspace dependency graph.

`check:assets` reads `git ls-files` and fails on an image or video file outside the directories
listed in `scripts/check-image-assets.ts`. `AGENTS.md` does not permit pull request screenshots in
the repository, and a screenshot committed for a review stays in the history of `main`. The check
reads the whole tree, not only the pull request diff, so it gives the same result locally and in CI.

`check:doc-links` reads every tracked Markdown file. It fails on a relative link to a Markdown file
that does not exist, and on a `#anchor` that the target file has no heading or `<a id>` for. It makes
anchors the way GitHub does. It does not check web links or links to other file types. When you move
a section to another file, such as one in `docs/architecture/`, update each link to its anchor.

GitHub runs lint, UI checks, type checks and tests in CI. Commits and pushes run no repository
hooks. The desktop test suite includes the database schema parity test.

`apps/mobile` `typecheck` calls `scripts/mobile-codegen.ts`. It runs `codegen` only when a hash of
the codegen inputs and of the route file names differs from `.expo/codegen-inputs.sha256`, or when
an output is missing. File times do not decide: a checkout changes them, and Uniwind does not write a
file whose content is the same.

`check:desktop:static` checks the UI, runs lint and desktop type checks, builds the app,
and checks the preload. One project type check, such as `typecheck:node` or
`typecheck:renderer`, takes under 10 seconds and less than 1.5 GB of memory. The aggregate
`bun run typecheck` command starts all projects at once and can use about 8 GB.

The source of truth for CI is [.github/workflows/ci.yml](../.github/workflows/ci.yml).
Its main jobs are:

| Job | Runner | Commands |
| --- | --- | --- |
| Check | `ubuntu-latest` | `bun run check:assets`, `bun run check:doc-links`, `bun run check:migrations` when the database code changes, then lint, the UI and type checks, the build, `bun run knip:check` and the released schema check in parallel |
| Catalogs and ratchets | `ubuntu-latest` | `bun run i18n:check`, `bun run types:ratchet`, `bun run check:agent-context`, `bun scripts/whats-new-translations.ts` and `bun run check:app-minimum-version` in parallel, when code changes |
| Browser smoke (1/2, 2/2) | `ubuntu-latest` | Part 1: `xvfb-run -a bun run test:browser`. Part 2: `test:browser-agent-session` first, then `test:browser-steps`, `test:browser-dialogs`, `test:browser-fingerprint` and `test:browser-ambiguous-targets` |
| Tests (desktop) | `ubuntu-latest` | `bun run test:desktop` |
| Service E2E | `ubuntu-latest` | `bun run test:signal` when the `remote` lane runs; `bun run test:automation-cli`, `bun scripts/update-budget-e2e.ts`, `bun run test:team-api-routes` and the other Team API route checks when the `desktop` lane runs. One runner: each test is short, and on its own runner each spent as long on setup as on its test |
| Team API and reverse actions E2E (1/2, 2/2) | `ubuntu-latest` | `test:team-legacy-clients`, `test:team-protocol-v10`, `test:team-webrtc-wire-parity`, `test:remote-viewer-proxy`, `test:server-safe-mode`, `test:team-session-revoke`, `test:sign-in-relay-paste`, `test:server-mute`, `test:routine-pause-resume`, `test:agent-hide-restore`, `test:messaging-pause-resume`, `test:messaging-discord-access`, `test:messaging-discord-embeds`, `test:messaging-place-history`, `test:messaging-slack-ping-reply`, `test:turn-input`, `test:provider-update-busy`, `test:provider-update-after-app-upgrade`, `test:provider-automatic-update-retry`, `test:provider-runtime-remove`, `test:provider-exit-session`, `test:update-resume`, `test:acp-subagents`, `test:codex-subagent-steps`, `test:subagent-status`, `test:codex-hung-app-server`, `test:codex-missing-rollout`, `test:codex-idle-thread-release`, `test:zip-attachments`, `test:mp4-attachments`, `test:svg-attachments`, `test:any-file-attachments`, `test:channel-notifications`, `test:memory-review` and `test:skill-revision`, each with `bun run` in its own step, when the `desktop` lane runs. A matrix runs the steps on two runners: each step runs only on the shard that its `if` names, balanced by the measured step times |
| Provider fakes E2E (1/2, 2/2) | `ubuntu-latest` | `test:custom-agents`, `test:custom-agents:login-path`, `test:acp-directories`, `test:acp-flavors`, `test:acp-turn-stall`, `test:agent-database-host-start`, `test:acp-mcp-names`, `test:provider-conformance`, `test:opencode-expired-key`, `test:opencode-downgraded-session`, `test:cline-free-models`, `test:cline-plan-limit-failover` and `test:provider-transcript-replay`, each with `bun run` in its own step, on two matrix shards, when the `desktop` lane runs. The fake agents are in `scripts/provider-fakes/`; the replayed transcripts of released CLIs are in `scripts/provider-fakes/transcripts/`, and `bun scripts/record-provider-transcript.ts` records a new one |
| UI update E2E | `ubuntu-latest` | `scripts/renderer-bundle-e2e.ts` under `xvfb-run`, when the `desktop` lane runs. It builds the app and sends signed UI updates to it through a local fake of the publish Worker. Then `scripts/custom-app-delta-e2e.ts` runs the small Mac update of the update job |
| Surfaces | `ubuntu-latest` | Parallel groups described below, then `bun run remote:check:compose`, `bun run test:mobile-share-sender`, `bun run test:mobile-ota`, `test:mobile-ota-notes` and `test:mobile-release-announcement` |
| API | `ubuntu-latest` | `bun run check:api` (`check:api:core` and `test:smtp-stall` in parallel: the SMTP test waits for about 100 s on timeouts), including the local WorkOS provider and account-session E2E checks, then, for a pull request from this repository, upload `apps/auth-api/dist` |
| Storybook build | `ubuntu-latest` | `bun run build-storybook`, then the sidebar machine switch and Artifact composer browser checks |

A pull request runs `Check`, `Catalogs and ratchets`, `Tests (desktop)` and `Surfaces`. The other
jobs in the table are slow. They run before the merge only when
[needs-slow-tests.sh](../.github/scripts/needs-slow-tests.sh) finds a sensitive path: the database,
the account service, the Team API and its clients, Signal, the runner protocol, the dependencies, or
CI itself. For other pull requests they run on `main` after the merge. A draft never runs them, and
its last job is `Draft checks pass`, so a draft run cannot satisfy branch protection.
`gh workflow run ci.yml --ref <branch>` runs every job on a branch.

A pull request with no sensitive path and no change to a tool, its settings or a dependency is
`scoped`: lint reads only the changed files, and `Tests (desktop)` runs only the tests that import a
changed file, plus the IPC coverage test. A test that reads another source file as text, or a lint
error that a change causes in a file it does not touch, shows on `main`, which runs both in full.
A change of only `packages/ui` skips the released schema check and `Surfaces`: they do not read it.

A push to `main` runs each lane that a commit since the last green run of `main` can affect
([last-green-main.sh](../.github/scripts/last-green-main.sh)). It runs every lane when it cannot
read that run.

CI uses native GitHub Actions `parallel` groups. Each group waits for all its steps and fails
if a step fails. The steps have separate logs. The groups run in this order:

- `Check` runs the steps of `check:desktop:static`, knip and the released schema check together, and `Catalogs and
  ratchets` runs its five checks together. They retain the `CODE` condition, so Markdown-only changes run only the link check after setup.
  The desktop build still completes before `verify:preload`.
- Each `Browser smoke` part completes checkout, then runs `Set up Bun` and virtual-display installation
  together. The smoke test starts only after both succeed.
- `Surfaces` completes setup, then runs three groups: `mobile:typecheck` with
  `typecheck:team-client`; `typecheck:sites`, `typecheck:remote` and `typecheck:status`; and `typecheck:logging`,
  `typecheck:telemetry`, `typecheck:user-errors`, and `typecheck:i18n`. Each command uses `bun run`
  in its own step. Mobile generation stays inside `mobile:typecheck`. Compose validation starts
  after all groups succeed.

To add a test to a sharded job, give its step the shard with the least time in the last run.

The desktop test shards keep separate runners. The API checks, artifact uploads, and production
deployment dependencies keep their existing order. Local commands do not change. Compare job
times on GitHub before claiming a time reduction; parallel steps share the runner's resources.

The `Provider CLI canary` workflow is not a pull request check. It runs every six hours on the newest
upstream provider CLIs, which reach users without a Pokebots release; see
[Provider CLI updates](architecture/providers.md#provider-cli-updates).

The `Provider live E2E` workflow is not a pull request check either. It runs only when somebody
starts it; the release-upgrade-safety skill starts it before a release. On the Mac mini runner, it sends one real message to Codex, Claude and Gemini through the desktop app
(`bun run test:provider-live`). See [Live provider test](provider-live-e2e.md).

The `Release regression report` workflow is not a pull request check either. Once a day, it compares
the two newest releases from production analytics and posts the result to a private Discord channel
when a status changed, on Monday, or on a manual run. It runs only on `main`, with the secrets of the
`analytics` environment, and its log shows no data. A regression does not fail the run; only a broken
run fails. See the `openpanel` skill.

`check:api` ends with `api:build:check`, which is the preview build of the Worker, so the API job
uploads that build as the `cloudflare-preview` artifact. The job has no secrets. After the CI run completes, the trusted
[cloudflare-preview.yml](../.github/workflows/cloudflare-preview.yml) workflow runs its `main`
version with the preview deploy token. It skips a closed pull request, a newer commit, and a fork. It
builds the `main` Worker config, and `scripts/check-preview-worker-config.ts` stops the upload when
the pull request's generated `wrangler.json` differs from it in anything but the code entry and the
compatibility settings. Thus a pull request that changes the preview Worker name, bindings, vars, or
routes gets no preview. A change to `cloudflare-preview.yml` takes effect only after it merges.

All of these jobs gate Cloudflare production deployment on `main`. Surfaces was previously missing from
that dependency list, which allowed deployment despite a failed mobile or remote check.
These long suites belong in CI; local desktop runs can reach their time limits under load.

The `Detect changed areas` job lets a pull request skip the lanes it cannot affect. It compares the
merge commit with its first parent and first removes Markdown that no build or test reads: `docs/`,
`plans/` and `changelog.d/` Markdown, every `AGENTS.md`, and the root Markdown files except
`CHANGELOG.md`, which the API bundles, and `CLA.md`. Markdown under `resources/` is not removed either, because the
renderer bundles it. Then it selects the lanes:

| Lane | Jobs | Runs when a changed path is |
| --- | --- | --- |
| `code` | Check, Tests (desktop) | anything that is left |
| `docs` | Check, with only `check:doc-links` when `code` is off | any Markdown file, before the removal above, or `scripts/check-doc-links.ts` |
| `desktop` | Browser smoke, Service E2E, Team API and reverse actions E2E, Provider fakes E2E, UI update E2E | outside `apps/auth-api`, `apps/mobile`, `apps/mobile-updates`, `apps/site-router`, `apps/status`, `remote` and `docker` |
| `api` | API | in `apps/auth-api`, `apps/site-router`, `src/renderer` or `resources`, or a `CHANGELOG.md` |
| `remote` | Service E2E (the Signal step) | in `remote` or `scripts` |
| `storybook` | Storybook build | in `src`, `apps/auth-api`, `apps/status`, `.storybook`, `resources`, `marketplace` or `build`, or a `scripts/sidebar-machine-switch-*` file |
| `surfaces` | Surfaces (with the share extension page and mobile update server E2E tests), Mobile runtime version | in `apps/mobile`, `apps/mobile-updates`, `apps/site-router`, `apps/status`, `remote` or `scripts` |

A path every workspace reads (`package.json`, `bun.lock`, `bunfig.toml`, `.nvmrc`, `tsconfig*.json`, `biome.json`,
`.github/`, `packages/`, `tools/`, `patches/`, `vendor/`) runs every lane. `code` runs for a
mobile-only pull request: the desktop test run holds a mobile test, and lint and knip cover every
workspace. The API Worker bundles the
renderer preview and web client and imports `apps/site-router/src`, so `api` reads them. A push to
`main` and a manual run always run every lane, because a skipped need would skip
`deploy-production`. When a lane reads another directory, add it to that lane's pattern in the
`detect` job. When in doubt, let the lane run.

`All required checks pass` needs every other check job and fails when one of them failed or was
cancelled; a skipped lane counts as a pass. Add a new lane to its `needs` list. Branch protection on
`main` requires only `Check`, not this job. A skipped required check counts as passed, so `Check`
runs when `detect` did not succeed, and skips only when `detect` found no code change and no Markdown
change. A Markdown-only change runs only its link check. The list of
changed paths uses `git diff --no-renames`: a moved file then lists its old path as well, so a move
of a file that a lane reads into `docs/` still runs the lane.

`verify:preload` reads `out/preload` after the build. TypeScript checks the preload source, but
the renderer gets the bundle. The script runs each bundle in a `node:vm` context with a fake
Electron and checks that `window.pokebots` has exactly one function for each endpoint that
`IPC_ENDPOINTS` names, and that each function uses the channel of its endpoint. It also rejects
`import()` and a `require` of a module that a sandboxed preload cannot load. It takes less than one
second.

`bun run check:desktop` still runs everything: it is `check:desktop:static`, which holds the UI
check, the lint, the desktop typecheck, the build and `verify:preload`, followed by the browser
smoke test. CI is
the only caller that splits them. The smoke test starts the real Electron binary, so it runs under
xvfb on Ubuntu rather than on a macOS runner, and reads nothing the build writes, so the order
between the halves is free. `release.yml` keeps the whole of `check:desktop` on one macOS runner,
where it checks the machine that builds the release.

A pull request run cancels itself when `Check` or `Catalogs and ratchets` fails: a small job that
needs the failed job runs `gh run cancel` (only that job has `actions: write`; the workflow has
`contents: read`). The cancel is a separate job so the failed job keeps its `failure` result and
`gh run view --log-failed` shows its log. The other jobs stop, and the run ends in about 2 to 3
minutes instead of 4. `All required checks pass` runs
on `always()` and fails on a cancelled job, so a cancelled run cannot merge. A push to main never
cancels, because `deploy-production` needs every job.

### Update budgets

`scripts/update-budgets.json` holds the limits of an update, each with its last measured value, its
unit and `block` or `warn`. `scripts/update-budget.ts <group>` compares them with the JSON reports
that a CI job already makes, and writes one table to the job summary. Sizes and counts block. Times
warn, and fail only above ten times the last value (a hang). A `block` budget with no measurement
fails. On `main` the `build` group only warns: two pull requests that each fit can be too large together.

| Group | Runs in | Measures |
| --- | --- | --- |
| `build` | `Check`, after the desktop build | UI bundle and `out/`, each file compressed |
| `runner` | Team API and reverse actions E2E, each shard (one provider each) | runner size, lost turns, repeated events, database owners, restart gap (warn) |
| `restart` | Team API and reverse actions E2E (1/2) | lost and repeated turns of an update restart |
| `image` | Server image, after the push to `main` | app layer and server start (both warn) |
| `updater` | Server updater E2E | time that the app is unavailable in an install (warn) |

To raise a limit, change `limit` and `measured` in the pull request that needs it, and give the reason
in its description.

### Flaky E2E tests

The E2E lanes (Browser smoke, Service E2E, Signal E2E, Team API and reverse actions E2E,
Provider fakes E2E, and UI update E2E) run each test through `.github/scripts/ci-retry.sh`. A failure runs once
more in the same job. The job summary then shows `RETRIED: <lane>`, so a flake stays visible
and a test that needed the retry can be watched. A test that fails both runs still fails the
job and blocks the pull request.

Branch protection on `main` requires `All required checks pass` but does not require a pull
request to be up to date with `main` (`strict` is off), so merges do not restart CI on every
waiting pull request. Post-merge protection covers `main` instead: the
[Revert a red main merge](../.github/workflows/main-red-revert.yml) workflow reruns the failed
jobs of a red `main` run once. If the run fails again, it looks at the commits since the last green
run. With one possible cause, it opens a `Revert: <title>` pull request with auto-merge (squash) and
comments on the original pull request. With more, it reverts nothing: it opens a `Main is red` issue
that lists them and comments on each pull request.

A test that fails twice on `main` (both runs, after the retry and the rerun) is quarantined:
skip it with a `TODO` that names the failure and link an issue for the fix, so it does not
block other pull requests. Remove the skip in the pull request that fixes it. Do not
quarantine a test from a pull request branch alone: the two failures must be on `main`.

`bun run check:prepush` (`scripts/prepush-check.ts`) runs `knip:check` before a push, only when the
change adds, deletes or renames a non-Markdown file, changes the dependencies, catalog or scripts of
a package.json, or adds or removes an `export` line. It compares the working tree with the merge base
of `origin/main`. Otherwise it prints that it skipped knip and exits 0. It never runs `types:ratchet`,
which starts the type checker about 10 times.

`bun run knip:check` fails on unused files, unused exports and exported types, unused or unlisted
dependencies, unresolved imports and unlisted binaries in every workspace. It takes about 6 seconds. `knip.config.ts` names the entry
points that knip cannot find by itself: the Metro shims and stylesheet, and every command in
`scripts/`. Its electron-vite and wrangler plugins find the electron-vite inputs, the modules that
the renderer HTML pages load, and the Worker entries. Each ignore entry states its reason.
Stylesheets go through a small compiler so that `@import "<package>"` counts as a use. The frozen
Team API protocol files (`packages/contracts/src/team-protocol/v*.ts` and `*-v*.ts`) are exempt
from the export checks: a released codec keeps its full API. When knip names an unused export,
remove the `export` keyword, then delete the code if `tsc` or Biome reports it unused.
`bunx knip --fix --fix-type exports,types` removes the keywords; check its diff, because it can
break a destructured export.

`setup-bun` installs with the frozen lockfile without a GitHub Actions cache for the Bun package
store. In CI run 37915311865, restoring the 996 MB store took 23 seconds before installation.
The action keeps Bun binary caching and Node tool-cache support. Its `frozen`, `ignore-scripts`,
and `none` install modes do not change. Compare setup time and total job time when measuring this
change; removing the restore also requires fresh package downloads on a new runner.
The Electron download is
deliberately not cached: `install-electron` takes 2.6s on a runner, and a measured cache hit
restored 123 MB in 4.4s and left `bun install` at 29.9s against 29.0s with no cache at all.
`scripts/install-electron.ts` runs `install-electron` in the root `postinstall`. It tries again,
two times at most, only when the download fails with HTTP 429 or 5xx or a lost connection, because
`@electron/get` has no retry. Each attempt checks the archive against the package checksums.

## Focused tests

`bun run test:changed` is `vitest run --changed origin/main --maxWorkers=1`. First it runs
`git merge-base origin/main HEAD`, and stops with an error when `origin/main` or a common commit is
missing. Without this guard, Vitest ignores the failed `git diff`, finds no test files and exits
with code 0, so a broken test would pass. Vitest takes the files
in `git diff origin/main...HEAD`, the staged files, and the unstaged and untracked files. Then it
runs each test file whose import graph contains one of them. It uses the root `vitest.config.ts`,
so each file goes to its usual project (`node` or `renderer`) and environment. When
no test imports a changed file, it finds no test files and exits with code 0. Fetch `origin/main`
first if it is old: an old base selects tests for changes that are already on `main`.

`bun run test:related -- <source>...` is `vitest related --run --maxWorkers=1`. It runs the test
files that import the named source files, with no Git query.

A change to `vitest.config.ts`, a setup file or `package.json` selects no test. The root config
sets `forceRerunTriggers: []`. The Vitest default (`**/package.json/**`,
`**/{vitest,vite}.config.*/**`) selects every test for such a change, but only when the checkout
path has no dot directory: `**` does not match a dot directory such as `.t3` or `.claude`. A full
run on one worker is not a focused check. A setup file is not in a test's import graph. After such
a change, run the test files that it can affect with
`bun run test:desktop -- <path>`.

A shared module can have many dependents. Do a list first to see the set without a run:
`bun x vitest list --filesOnly --changed origin/main`.

## Test environment guard

`tools/vitest/hermetic-setup.ts` is the first setup file of the `node` and `renderer` projects, so it
runs before each test file imports anything. It deletes credential-shaped variables (`*_API_KEY`,
`*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `*_PRIVATE_KEY`, and `ANTHROPIC_*`, `OPENAI_*`, `OPENROUTER_*`,
`XAI_*`, `GEMINI_*`, `AWS_*`), the directory overrides `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`,
`XDG_STATE_HOME` and `XDG_CACHE_HOME`,
and `ELECTRON_RUN_AS_NODE`. It sets `TZ=UTC` and `LANG=C.UTF-8`, and points `HOME`, `USERPROFILE`,
`APPDATA` and `LOCALAPPDATA` at a temporary directory for the file, which it removes after the file. The `renderer` project runs
files in worker threads, and a thread's `process.env` does not reach the native `homedir()`, so
`tools/vitest/hermetic-global-setup.ts` also moves `HOME` in the main process before the threads
start.

A key in the developer's shell could otherwise let a fake-provider test reach a real provider, and
every profile path (`~/OpenBot`, the app data directory) comes from `homedir()`, so a path bug could
write into the developer's own conversations. A test that needs a token or a directory sets it
itself.

## Why the jsdom project uses `vmThreads`

The measurements in this section are from the suite before most unit tests were removed.

`test:desktop` is not slow because of test count. The 54 `renderer` files hold 732 of the 3401
tests and take three quarters of the run, and what cost the most was per-file setup rather than
anything in the tests: building a jsdom for each file was 61.8s of a 176.7s CI run. So the
`renderer` project uses `pool: "vmThreads"`: one jsdom per worker, and a module
registry per file inside a VM context. That took the full suite from 118.7s to 92.6s locally.

The mounts themselves are not the cost, which is worth recording because the file sizes suggest
otherwise. Measured on one worker: `installOpenbotStub()` is 0.4ms, `AppProviders` with a probe
under it is 4.3ms, and a full `<App />` is 21.8ms, of which the view tree is 17.4ms. Dividing a
file's total time by its render count attributes the whole test to the mount and overstates it by
more than twenty times. Two other theories also measured close to nothing: the 50ms `waitFor` poll
interval is worth 9% on the worst file, because `waitFor` runs its callback once before it polls
and the condition is usually already true.

Isolation is the reason that pool was chosen over the faster `isolate: false`. The renderer files
share module-level store state, so without a per-file registry they pass only in the order vitest
happens to pick: `--sequence.shuffle.files` fails eight files under `isolate: false` and passes
under both `vmThreads` and the previous `forks` default. Use that flag when changing pool settings;
a green run in the default order proves nothing here.

The `node` project stays on isolated `forks`. Its files register IPC handlers and read
per-process globals, so they fail on `threads` whether or not isolation is on, and on `vmForks`
they fail on the filesystem; it also spends its time in the tests themselves rather than in
environment setup, so it has little to gain.

The worker count is left to vitest. It uses one less than the machine reports, and the runner
reports four vCPUs, so it runs three. Asking for a fourth is slower, not faster - 125.7s against
100.6s - because the workers then contend with the main process.

Compare pool settings with the summed `tests` phase divided by the wall clock, not the wall clock
alone. The wall clock is not usable evidence on its own: five runs of one commit, with nothing
changed between them, took 106.7s, 131.8s, 134.0s, 134.1s and 141.5s, a spread of 33%. Two runs of
a config change will therefore agree with almost any conclusion, and reading one slow run as a
worker-count change cost a wrong commit here.

The ratio is stable where the wall clock is not, because it says how many workers were actually
busy: it held between 1.99 and 2.08 across all seven runs on three workers, at durations from 100.6s
to 141.5s, and reached 2.64 on four. Use it, or repeat the run, before believing a pool change.

`deps.optimizer` is not enabled: it left `import` unchanged, at 26.1s against 26.2s, because that
phase is this repository's own module graph re-executing per file rather than dependency resolution.

The development setup script checks Bun, migrates local D1, and creates missing local state in
`.openbot/dev-state.json`. The committed `apps/auth-api/.env.dev` is encrypted; a missing
development key does not block ordinary local setup. Existing state is reused. Values stored only
in the old generated `.env.dev` are reset on update.

## Lint and UI rules

Biome rejects these patterns in tests: `toHaveClass`, `toHaveStyle`, `getComputedStyle`,
`toContainElement`, `toHaveAttribute("title", …)`, `expect(x.innerHTML)`, DOM-tree walks,
`querySelector("svg" | "img")`, `document.activeElement`, snapshots, `*ByTestId` queries,
assertions reached through CSS classes, an awaited bare `setTimeout`, and `it.only`.
Use `toHaveFocus()` to name the element whose focus matters. Storybook stories are the place for
visual checks. Stories have no `play` functions: CI only builds Storybook, so a play function never
ran. `tools/ui-foundation/no-story-play.grit` rejects a new one in any `*.stories.tsx` file.

GritQL cannot connect a test query to the product's `data-testid` attribute. `check:ui` counts
renderer `data-testid` attributes separately, with a budget of zero.

`check:ui` also detects CSS classes that no component, story, or HTML entry point names. This found
about 1,400 lines of unused CSS. A dynamic `prefix-${value}` counts as a use only inside a class
attribute; the same template in an ID must not keep unrelated CSS alive.

Errors cover prohibited syntax. Warnings ask for judgment, such as an `object` parameter or a
module mock. Making correct boundary code worse to remove a warning defeats the check. A spy call
can synchronize an async test; the assertions after that wait must prove behavior.

Every GritQL rule has rejected examples marked `// flag` beside accepted examples. This matters
because a rule that matches nothing passes without enforcing anything. One rule failed to detect
`querySelector<HTMLElement>` until its fixture covered that spelling.

The UI fixtures have two trees. `renderer` breaks every check beside valid examples.
`renderer-clean` breaks none. Both are needed: a check that reports once per file can falsely reject
a valid example without changing the failure count in the first tree.

The shared UI Biome override also runs `tools/ui-foundation/no-desktop-preload.grit`.
It rejects direct `window.pokebots` and `globalThis.pokebots` access, including optional and
literal indexed forms. Browser APIs, comments, and string documentation remain valid.
Its positive and negative fixtures run in `scripts/ui-foundation-check.test.ts`.

### Promise rules

`nursery/noFloatingPromises` is an error in `biome.json`. Await a promise, or write `void` when the
call is fire-and-forget and the called function handles its own errors. Until 2026-10 a separate
`lint:ratchet` script held this rule to a per-file baseline. That cost a second full Biome pass in
CI, so the last findings were fixed and the script was removed.
`nursery/noMisusedPromises` was rejected: its 37 findings were all `if (cachedPromise)` presence
checks.

Biome reports every GritQL plugin under the one category `plugin`, so each plugin message starts
with `[<name>]`. A new GritQL rule must start with no findings.

### Type debt ratchet

`bun run types:ratchet` holds TypeScript options that are not on yet to a baseline. For each option
in `tools/typescript/type-baseline.json`, it runs `scripts/type-checker.ts` with the option on for
every project that extends `tsconfig.base.json` (listed in `scripts/type-ratchet.ts`), and compares
the errors of each file to the baseline. An error that two projects report counts once.
`apps/mobile` extends the Expo base config, so the ratchet does not check it. A higher count fails,
so an option stops new debt before the old debt is fixed. A lower count also fails until `--write`
lowers the baseline: this keeps the baseline tight. The script never raises a count; a higher count
is a hand edit that a reviewer sees. `--add=<option>` starts an option at its current counts.
`scripts/debt-ratchet.ts` holds these rules. The run takes about 2 seconds with tsrs and 4 with
`tsc`. When an option has no errors left, turn it on in `tsconfig.base.json` and remove it from the
baseline. Do not name the script `typecheck:*`:
`bun run typecheck` runs every script that matches that pattern.

### Agent context budget

`bun run check:agent-context` holds the text that Pokebots adds to an agent's context to the byte
counts in `tools/agent-context/budget.json`. It uses the same rules as the type debt ratchet
(`scripts/debt-ratchet.ts`): more bytes fail, and fewer bytes fail until `--write` lowers the
baseline. A raise is a hand edit that a reviewer sees. The fixture agent has no memories, teammates,
skills, or connected vault, so the counts measure only Pokebots's own text:

- `instructions.claude` and `instructions.codex`: `developerInstructions()` with the options of each
  provider.
- `visible-tools`: the visible tool definitions that Codex and the local MCP bridge receive.
- `catalog.schemas` and `catalog.descriptions`: all built-in catalog tools, which `tool_search` and
  `tool_describe` return.
- `guidance`: the distinct `agent/tool-guidance.ts` texts.
- `list-models.fixture`: the `list_models` result for a synthetic catalog of 200 models.

The script writes the counts to `.openbot-build/agent-context-budget/report.json`. It does not
measure the schemas that the Claude Agent SDK makes from the Zod shapes of Claude's visible tools.
CI runs it in the `check` job.

### Frozen migrations

`bun run check:migrations` compares `src/backend/migrations/` with the pinned commits in
`scripts/released-migration-sources.json` and each local stable `vMAJOR.MINOR.PATCH` tag. CI fetches
the history and tags from Pokebots origin before the check. `--tag <tag>` adds one local release ref
to the comparison. Commits from before the migration folder contribute no frozen files. On a pull
request, the check also freezes the migrations of the merge base with the base branch: CI reads
`GITHUB_BASE_REF`, and `--base <ref>` does the same locally. A push to `main` compares with the tip
before the push. Pokebots installs `main` commits with no
tag, so a migration on `main` can already be in a user's database.

The [database instructions](../src/backend/AGENTS.md#frozen-migrations) describe the rules and how to
fix a released migration. The rule fixtures are in `scripts/check-frozen-migrations.test.ts`.

### Plugin cost

Each GritQL plugin walks every file in its scope again. On 2026-10-06 the plugins used about 60 of
79 CPU-seconds of a full `biome lint .`. To measure one plugin, lint with a temporary config that
turns off the built-in rules and enables only that plugin, and subtract the time with no plugins.

- Check a cheap condition before a costly one. `no-hardcoded-ui-text` matched its long attribute
  regex on every JSX attribute: about 16 of its 23 CPU-seconds. It now checks the attribute name
  first.
- One snippet with a metavariable can cost less than one snippet per spelling.
  `Reflect.$method($args)` costs about half as much as two `Reflect.<method>($args)` snippets.
  `JsCallExpression(callee=...)` was faster still, but it also matched `Reflect.get?.()` and a call
  with type arguments, so it was rejected.
- Do not merge rules into one `or { ... }` file. A merged file of the 8 global rules cost 71
  CPU-seconds, against 24 for the separate files.
- Scope a plugin only to where its pattern can mean something. `no-collections-in-stores` and
  `no-cleanup-in-effect-callbacks` run on the SolidJS code only. The type rules stay global,
  because they apply to scripts and tests too.

Before you change a pattern for speed, show that the old and the new rule report the same
locations over the whole repository and on a file of edge cases.

### Removed rules and their limits

- `no-runtime-typeof` could not distinguish valid narrowing of `unknown` at a trust boundary from
  redundant checks of known values. All sixteen warnings were valid uses. The false positives
  made other warnings easier to overlook.
- `no-chained-type-assertions` repeated Biome's `noUnsafeTypeAssertion` and missed the
  unparenthesized `value as unknown as T` spelling. `noExplicitAny` already covers `any`.
- `no-shape-in-symbol-names` enforced a naming preference with a `const $name = $value` pattern.
  Each plugin traverses the files separately, and that common pattern cost more than the rest of
  the linter. Review can handle a naming decision without that cost.

A new rule must reject a specific syntax, leave valid neighboring code alone, and add coverage
that the existing checks do not provide.
