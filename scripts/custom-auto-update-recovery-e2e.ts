// Replays the 2026-12-19 auto-update failure on temporary Git repositories, never the real job.
//
// On that day the build of c6d5c2132 failed on `getaddrinfo ENOTFOUND github.com`. The job marked the
// commit failed until main moved, and an offer of that commit with no app bundle stayed behind. Every
// run then stopped at the offer, the app showed "Ready", and Restart found no app to install. This
// test runs the real job script (`scripts/custom-auto-update.sh`) with a fake build, a local remote
// and a recorded install, and checks each part of the fix:
//
//   1. An offer with no complete build is dropped and the commit is built again (the stuck state).
//   2. A network failure is built again on its own after a wait, also for the same commit.
//   3. The automatic retries stop after the last wait; the commit then waits for main or Retry.
//   4. A code failure is not built again on its own; Retry in the app builds it again.
//   5. A build with no complete, signed app is not offered.
//   6. Offline: the run ends quietly and keeps the installed app and the offer.
//   7. An approved offer whose bundle is gone is never installed; a valid one installs once.
//   8. An offer stays installable while a newer commit builds, also when that build fails.
//   9. The job takes its own script from origin/main, and refuses a copy that bash cannot parse.
//  10. A commit title with a backslash, a quote and a control character stays valid JSON.
//  11. An approval that arrives while the next build becomes the offer is kept.
//  12. A commit that changes no app file on top of the installed or offered build starts no build.
//  13. The signature is verified once for each offer, not on each run.
//
// Each step also reads the state with the app's job reader (`createPokebotsUpdateJob`): a stale
// offer never reads as "Ready", Restart refuses it, and a failure reads as an error with Retry.
//
// Linux and macOS. `bun scripts/custom-auto-update-recovery-e2e.ts`.
// Writes .openbot-build/custom-auto-update-recovery-e2e/report.json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sourceText } from "@pokebots/i18n/source";
import { createPokebotsUpdateJob } from "../src/main/pokebots-update-job";

const repo = resolve(import.meta.dirname, "..");
const out = join(repo, ".openbot-build", "custom-auto-update-recovery-e2e");
const jobScript = join(repo, "scripts", "custom-auto-update.sh");

const root = mkdtempSync(join(tmpdir(), "pokebots-autoupdate-recovery-"));
const remote = join(root, "remote");
const source = join(root, "source");
const state = join(root, "state");
const control = join(root, "control");
mkdirSync(control, { recursive: true });
// The app's reader of the same state. Its launchd calls fail here, which it reads as a job that runs.
const reader = createPokebotsUpdateJob({
  label: "app.pokebots.autoupdate-recovery-e2e",
  stateDirectory: state,
  plist: join(root, "none.plist"),
});
const appStatus = () => reader.status("1.0.0");

function sh(command: string, cwd = root): string {
  const result = spawnSync("bash", ["-c", command], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command}\n${result.stdout}${result.stderr}`);
  return result.stdout.trim();
}

/** A commit that changes an app file, so the job builds it. */
function commitApp(name: string): string {
  writeFileSync(join(remote, "src", `${name}.ts`), `export const ${name} = 1;\n`);
  sh(`git add -A && git commit -qm ${JSON.stringify(`Change ${name}`)}`, remote);
  return sh("git rev-parse HEAD", remote);
}

// The driver: the real script, with the network, the build and the install replaced.
const driver = join(root, "driver.sh");
writeFileSync(
  driver,
  `#!/bin/bash
source "${jobScript}"
fetch_main() {
  [[ -f "${control}/offline" ]] && return 1
  git -C "$source_repo" fetch -q "${remote}" '+refs/heads/main:refs/remotes/origin/main'
}
codesign() { echo x >>"${control}/verified"; [[ -f "\${@: -1}/Contents/.signed" ]]; }
# A click in the app while the offer is swapped: it approves what it read just before.
mv() {
  if [[ "\${2:-}" == "$state/offer" && -f "${control}/late-approval" ]]; then
    command cp "${control}/late-approval" "$state/approved-commit"
  fi
  command mv "$@"
}
build() {
  local commit="$1"
  [[ -e "$worktree/.git" ]] || git -C "$source_repo" worktree add -q --detach "$worktree" "$commit"
  git -C "$worktree" checkout -q --detach -f "$commit"
  echo "$commit" >>"${control}/builds"
  rm -rf "$worktree/dist-custom"
  # A slow build: it waits until the test, or the install that it watches for, lets it end.
  if [[ -f "${control}/hold" ]]; then
    cp "$state/staged-commit" "${control}/offer-during-build" 2>/dev/null
    [[ ! -f "${control}/approve" ]] || cp "$state/staged-commit" "$state/approved-commit"
    for _ in $(seq 100); do
      [[ -f "${control}/installs" ]] && break
      [[ -f "${control}/busy" && "$(status_field status)" == waiting ]] && break
      [[ -f "${control}/approve" ]] || break
      sleep 0.1
    done
    echo "$commit" >"${control}/build-ended"
  fi
  case "$(cat "${control}/mode")" in
    ok | unsigned)
      mkdir -p "$worktree/dist-custom/mac-arm64/Pokebots.app/Contents/MacOS"
      echo '<plist/>' >"$worktree/dist-custom/mac-arm64/Pokebots.app/Contents/Info.plist"
      printf '#!/bin/sh\\n' >"$worktree/dist-custom/mac-arm64/Pokebots.app/Contents/MacOS/Pokebots"
      chmod +x "$worktree/dist-custom/mac-arm64/Pokebots.app/Contents/MacOS/Pokebots"
      [[ "$(cat "${control}/mode")" == ok ]] && touch "$worktree/dist-custom/mac-arm64/Pokebots.app/Contents/.signed"
      return 0 ;;
    network) echo "  ⨯ getaddrinfo ENOTFOUND github.com  failedTask=build"; return 1 ;;
    code) echo "src/main/index.ts(1,1): error TS2322: Type 'string' is not assignable."; return 1 ;;
    empty) mkdir -p "$worktree/dist-custom"; return 0 ;;
  esac
}
ask_app() { [[ ! -f "${control}/busy" ]]; }
install_app() {
  [[ -f "${control}/build-ended" ]] || touch "${control}/installed-during-build"
  rm -f "$state/staged-commit" "$state/approved-commit"
  echo "$1" >>"${control}/installs"
  echo "$1" >"$state/installed-commit"
  rm -f "$state/failed-commit" "$state/retry" "$state/built-commit"
  write_status installed "$1" "Installed $1."
}
main "$@"
`,
);

function run(...args: string[]): { code: number | null; log: string } {
  const before = existsSync(join(state, "update.log")) ? readFileSync(join(state, "update.log"), "utf8").length : 0;
  const result = spawnSync("bash", [driver, ...args], {
    encoding: "utf8",
    env: { ...process.env, POKEBOTS_REPO: source, POKEBOTS_AUTOUPDATE_STATE: state, HOME: root },
  });
  const log = existsSync(join(state, "update.log"))
    ? readFileSync(join(state, "update.log"), "utf8").slice(before)
    : "";
  return { code: result.status, log };
}

const read = (name: string) => (existsSync(join(state, name)) ? readFileSync(join(state, name), "utf8").trim() : "");
const status = (): { status?: string; commit?: string; message?: string } => {
  try {
    return JSON.parse(read("status.json"));
  } catch {
    return {};
  }
};
const lines = (name: string) => {
  const path = join(control, name);
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean) : [];
};
const setMode = (mode: string) => writeFileSync(join(control, "mode"), mode);
/** Moves the wait of a network retry into the past, as if the time passed. */
const expireRetry = () => {
  const [commit, attempts] = read("retry").split(" ");
  writeFileSync(join(state, "retry"), `${commit} ${attempts} 0\n`);
};
const resetState = () => {
  for (const name of ["staged-commit", "approved-commit", "failed-commit", "retry", "built-commit", "retry-requested"])
    rmSync(join(state, name), { force: true });
  rmSync(join(control, "builds"), { force: true });
  rmSync(join(control, "installs"), { force: true });
};

interface Step {
  name: string;
  passed: boolean;
  detail: object;
}
const steps: Step[] = [];
let failure: string | null = null;

function step(name: string, body: () => object): void {
  try {
    const detail = body();
    steps.push({ name, passed: true, detail });
    process.stdout.write(`ok  ${name}\n`);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    steps.push({ name, passed: false, detail: { error: message } });
    failure ??= `${name}: ${message}`;
    process.stdout.write(`FAIL ${name}\n${message}\n`);
  }
}

try {
  mkdirSync(join(remote, "src"), { recursive: true });
  mkdirSync(join(remote, "scripts"), { recursive: true });
  sh("git init -q -b main && git config user.email e2e@example.com && git config user.name e2e", remote);
  writeFileSync(join(remote, "scripts", "custom-auto-update.sh"), readFileSync(jobScript));
  const installed = commitApp("installed");
  sh(`git clone -q ${remote} ${source}`);
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, "installed-commit"), `${installed}\n`);

  step("1. an offer with no complete build is dropped and built again", () => {
    const broken = commitApp("brokenOffer");
    // The state on the Mac: the commit failed, its offer stayed, and no app was built.
    writeFileSync(join(state, "failed-commit"), `${broken}\n`);
    writeFileSync(join(state, "staged-commit"), `${broken}\n`);
    writeFileSync(
      join(state, "status.json"),
      `{"status":"build_failed","commit":"${broken}","message":"The build failed.","at":"2026-12-19T03:01:55Z"}\n`,
    );
    writeFileSync(join(state, "manual-updates"), "");
    writeFileSync(join(state, "last-check"), "");
    const stuck = appStatus();
    assert.equal(stuck.phase, "error", "a stale offer is not Ready");
    assert.equal(stuck.message, sourceText("error.update.buildFailed"));
    assert.throws(() => reader.approve(), new RegExp(sourceText("error.update.notReady").replace(".", "\\.")));
    assert.equal(read("approved-commit"), "", "Restart refuses a stale offer");
    setMode("ok");
    const result = run();
    assert.equal(result.code, 0, result.log);
    assert.match(result.log, /is not complete\. Building it again\./);
    assert.equal(appStatus().phase, "ready");
    assert.deepEqual(lines("builds"), [broken]);
    assert.equal(read("staged-commit"), broken);
    assert.equal(read("built-commit"), broken);
    assert.equal(read("failed-commit"), "");
    assert.equal(status().status, "ready");
    assert.deepEqual(lines("installs"), []);
    return { commit: broken, status: status() };
  });

  step("2. a network failure is built again after its wait, for the same commit", () => {
    resetState();
    const commit = commitApp("networkRetry");
    setMode("network");
    const first = run();
    assert.equal(first.code, 1, first.log);
    assert.equal(read("failed-commit"), commit);
    assert.match(read("retry"), new RegExp(`^${commit} 1 \\d+$`));
    assert.match(status().message ?? "", /could not reach the network\. Pokebots tries again in 5 minutes\./);
    assert.equal(appStatus().phase, "error");
    assert.equal(appStatus().errorCode, "download_failed");
    assert.equal(appStatus().message, sourceText("error.update.buildRetrying"));
    assert.equal(appStatus().retryScheduled, true);
    const waiting = run();
    assert.equal(waiting.code, 0, waiting.log);
    assert.match(waiting.log, /failed before\. Trying again after/);
    assert.equal(lines("builds").length, 1, "no build before the wait ends");
    expireRetry();
    setMode("ok");
    const retried = run();
    assert.equal(retried.code, 0, retried.log);
    assert.match(retried.log, /again after a network failure \(attempt 1 of 6\)/);
    assert.deepEqual(lines("builds"), [commit, commit]);
    assert.equal(read("staged-commit"), commit);
    assert.equal(read("retry"), "");
    assert.equal(status().status, "ready");
    return { commit, firstStatus: "build_failed", afterRetry: status() };
  });

  step("3. automatic retries stop after the last wait", () => {
    resetState();
    const commit = commitApp("networkGiveUp");
    setMode("network");
    run();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expireRetry();
      run();
    }
    assert.equal(lines("builds").length, 7, "1 build and 6 retries");
    assert.equal(read("retry"), "");
    assert.equal(read("failed-commit"), commit);
    assert.match(status().message ?? "", /failed\. See /);
    const after = run();
    assert.match(after.log, /Waiting for a new commit or Retry in the app\./);
    assert.equal(lines("builds").length, 7, "no build after the last retry");
    return { commit, builds: lines("builds").length, status: status() };
  });

  step("4. a code failure waits; Retry from the app builds it again", () => {
    resetState();
    const commit = commitApp("codeFailure");
    setMode("code");
    run();
    assert.equal(read("retry"), "", "no automatic retry for a code failure");
    assert.equal(appStatus().message, sourceText("error.update.buildFailed"));
    run();
    assert.equal(lines("builds").length, 1);
    writeFileSync(join(state, "retry-requested"), "");
    assert.equal(appStatus().phase, "downloading", "Retry shows the preparation at once");
    setMode("ok");
    writeFileSync(join(control, "offline"), "");
    run();
    assert.ok(existsSync(join(state, "retry-requested")), "offline fetch keeps the manual retry");
    rmSync(join(control, "offline"));
    const retried = run();
    assert.match(retried.log, /Retry requested from the app\./);
    assert.equal(lines("builds").length, 2);
    assert.equal(read("staged-commit"), commit);
    assert.equal(existsSync(join(state, "retry-requested")), false);
    return { commit, status: status() };
  });

  step("5. a build with no complete, signed app is not offered", () => {
    for (const mode of ["empty", "unsigned"]) {
      resetState();
      const commit = commitApp(`bundle_${mode}`);
      setMode(mode);
      const result = run();
      assert.equal(result.code, 1, result.log);
      assert.match(result.log, /made no complete, signed app/);
      assert.equal(read("staged-commit"), "");
      assert.equal(read("built-commit"), "");
      assert.equal(status().status, "build_failed");
      assert.equal(read("failed-commit"), commit);
    }
    return { modes: ["empty", "unsigned"] };
  });

  step("6. offline: the run ends quietly and keeps the offer", () => {
    resetState();
    const commit = commitApp("offline");
    setMode("ok");
    run();
    assert.equal(read("staged-commit"), commit);
    const before = status();
    writeFileSync(join(control, "offline"), "");
    commitApp("whileOffline");
    const result = run();
    rmSync(join(control, "offline"));
    assert.equal(result.code, 0, result.log);
    assert.match(result.log, /Could not reach GitHub\. The next check tries again\./);
    assert.equal(read("staged-commit"), commit);
    assert.deepEqual(status(), before);
    return { commit, status: status() };
  });

  step("7. an approved offer installs only with its bundle, and only once", () => {
    resetState();
    const commit = commitApp("approved");
    setMode("ok");
    run();
    assert.equal(read("staged-commit"), commit);
    // The bundle disappears after the offer, as on the Mac.
    rmSync(join(state, "offer"), { recursive: true, force: true });
    rmSync(join(state, "repo", "dist-custom"), { recursive: true, force: true });
    assert.notEqual(appStatus().phase, "ready");
    assert.throws(() => reader.approve());
    writeFileSync(join(state, "approved-commit"), `${commit}\n`);
    setMode("code");
    const missing = run();
    assert.match(missing.log, /is not complete\. Building it again\./);
    assert.deepEqual(lines("installs"), [], "no install without a bundle");
    assert.equal(read("approved-commit"), "", "the approval goes with the broken offer");
    writeFileSync(join(state, "retry-requested"), "");
    setMode("ok");
    run();
    assert.equal(read("staged-commit"), commit);
    writeFileSync(join(state, "approved-commit"), `${commit}\n`);
    writeFileSync(join(control, "busy"), "");
    run();
    rmSync(join(control, "busy"));
    assert.deepEqual(lines("installs"), [], "an active app defers the installation");
    assert.equal(read("approved-commit"), commit);
    assert.equal(status().status, "waiting");
    run();
    run();
    assert.deepEqual(lines("installs"), [commit], "one install, no repeated restart");
    assert.equal(read("installed-commit"), commit);
    return { commit, installs: lines("installs") };
  });

  step("8. an offer stays installable while a newer commit builds", () => {
    const flags = ["hold", "approve", "busy", "build-ended", "installed-during-build", "offer-during-build"];
    const reset = () => {
      resetState();
      for (const name of flags) rmSync(join(control, name), { force: true });
    };
    const offer = (name: string) => {
      reset();
      const commit = commitApp(name);
      setMode("ok");
      run();
      assert.equal(read("staged-commit"), commit);
      return commit;
    };

    // No approval: the old offer is there during the build, and the new one takes its place.
    offer("offerOne");
    const second = commitApp("offerTwo");
    writeFileSync(join(control, "hold"), "");
    run();
    assert.notDeepEqual(lines("offer-during-build"), [], "the offer stays during the build");
    assert.equal(read("staged-commit"), second);
    assert.equal(appStatus().phase, "ready");
    assert.deepEqual(lines("installs"), []);

    // An approval during the build installs the offer before the build ends.
    const third = offer("offerThree");
    const fourth = commitApp("offerFour");
    writeFileSync(join(control, "hold"), "");
    writeFileSync(join(control, "approve"), "");
    const approved = run();
    assert.deepEqual(lines("installs"), [third], approved.log);
    assert.ok(existsSync(join(control, "installed-during-build")), "installed before the build ended");
    assert.equal(read("staged-commit"), fourth, "the newer build is the next offer");
    assert.equal(read("approved-commit"), "", "the newer build needs its own approval");

    // A failed build keeps the offer.
    const fifth = offer("offerFive");
    commitApp("offerSix");
    setMode("code");
    run();
    assert.equal(read("staged-commit"), fifth);
    assert.equal(appStatus().phase, "ready");

    // An app with work during the build: the approval moves to the newer build.
    offer("offerSeven");
    const eighth = commitApp("offerEight");
    for (const name of ["hold", "approve", "busy"]) writeFileSync(join(control, name), "");
    run();
    assert.deepEqual(lines("installs"), []);
    assert.equal(read("staged-commit"), eighth);
    assert.equal(read("approved-commit"), eighth);
    for (const name of ["hold", "approve", "busy"]) rmSync(join(control, name));
    run();
    assert.deepEqual(lines("installs"), [eighth]);
    reset();
    return { installedDuringBuild: third, installedAfterWork: eighth };
  });

  step("9. the job takes its own script from origin/main", () => {
    resetState();
    mkdirSync(join(state, "bin"), { recursive: true });
    const copy = join(state, "bin", "custom-auto-update.sh");
    writeFileSync(copy, "#!/bin/bash\n# an old copy that is stuck\n");
    setMode("ok");
    const result = run();
    assert.match(result.log, /Updated the job script from main\./);
    assert.equal(readFileSync(copy, "utf8"), readFileSync(jobScript, "utf8"));
    // A copy on main that bash cannot parse is not taken.
    writeFileSync(join(remote, "scripts", "custom-auto-update.sh"), "#!/bin/bash\nif then fi (\n");
    sh("git add -A && git commit -qm 'Break the job script'", remote);
    run();
    assert.equal(readFileSync(copy, "utf8"), readFileSync(jobScript, "utf8"));
    return { copy: "refreshed, broken copy refused" };
  });
  step("10. a title with a backslash and a quote stays valid JSON", () => {
    resetState();
    const title = 'Fix "C:\\temp"\tand \\n';
    writeFileSync(join(remote, "src", "quoted.ts"), "export const quoted = 1;\n");
    writeFileSync(join(control, "title"), title);
    sh(`git add -A && git commit -qF ${join(control, "title")}`, remote);
    setMode("ok");
    run();
    const commit = sh("git rev-parse HEAD", remote);
    assert.equal(status().commit, commit);
    assert.match(status().message ?? "", /^Ready to install [0-9a-f]+ Fix /);
    assert.ok(status().message?.endsWith(`${title}.`), status().message);
    assert.equal(appStatus().phase, "ready");
    // The job reads its own status back through the same file.
    const field = sh(`source ${jobScript}; state=${state}; status_field status`);
    assert.equal(field, "ready");
    return { message: status().message };
  });

  step("11. an approval during the swap of the offer is kept", () => {
    resetState();
    const first = commitApp("swapOne");
    setMode("ok");
    run();
    assert.equal(read("staged-commit"), first);
    writeFileSync(join(control, "late-approval"), `${first}\n`);
    const second = commitApp("swapTwo");
    const result = run();
    rmSync(join(control, "late-approval"));
    assert.deepEqual(lines("installs"), [second], result.log);
    return { approved: first, installed: second };
  });

  step("12. a commit with no app change starts no build", () => {
    resetState();
    const commitDocs = (name: string) => {
      writeFileSync(join(remote, `${name}.md`), `${name}\n`);
      sh(`git add -A && git commit -qm ${name}`, remote);
    };
    const app = commitApp("beforeDocs");
    commitDocs("notes");
    setMode("ok");
    // Main is at a docs commit: the build of the app change under it is the one to take.
    run();
    assert.deepEqual(lines("builds"), [app]);
    assert.equal(read("staged-commit"), app);
    commitDocs("more");
    run();
    assert.deepEqual(lines("builds"), [app], "no build on top of the offer");
    writeFileSync(join(state, "approved-commit"), `${app}\n`);
    run();
    assert.deepEqual(lines("installs"), [app]);
    commitDocs("after");
    const result = run();
    assert.match(result.log, /Up to date|changes no app file/);
    assert.deepEqual(lines("builds"), [app], "no build on top of the installed app");
    assert.equal(read("installed-commit"), app);
    assert.equal(status().status, "installed");
    return { app, builds: lines("builds") };
  });

  step("13. the signature is verified once for each offer", () => {
    resetState();
    rmSync(join(control, "verified"), { force: true });
    commitApp("verifyOnce");
    setMode("ok");
    run();
    run();
    run();
    assert.equal(lines("verified").length, 1);
    return { runs: 3, verifies: lines("verified").length };
  });
} catch (cause) {
  failure ??= cause instanceof Error ? cause.message : String(cause);
} finally {
  mkdirSync(out, { recursive: true });
  const report = {
    test: "custom-auto-update-recovery-e2e",
    platform: process.platform,
    at: new Date().toISOString(),
    passed: failure === null && steps.every((entry) => entry.passed),
    failure,
    steps,
  };
  writeFileSync(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  rmSync(root, { recursive: true, force: true });
  process.stdout.write(`Report: ${join(out, "report.json")}\n`);
  if (!report.passed) process.exit(1);
}
