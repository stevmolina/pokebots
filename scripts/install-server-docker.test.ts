import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { containsServerInstallCommand, installServerCommand } from "@pokebots/contracts/hosted-servers";
import { describe, expect, it } from "vitest";

const DUMMY_CLAIM = "dummy-claim-for-installer-test";
const profile = resolve("docker/seccomp.json");
const profileChecksum = createHash("sha256").update(readFileSync(profile)).digest("hex");

const docker = `#!/bin/bash
set -eu
printf '%s\\n' "$*" >>"$TEST_DIR/docker.log"
case "$1" in
  info | start | update | logs | rm) ;;
  container) [ "$SCENARIO" = exists ] ;;
  create) echo test-container ;;
  inspect)
    if [ "$SCENARIO" = stopped ]; then echo false; else echo true; fi ;;
  exec)
    if [ "$2" = -i ]; then
      IFS= read -r claim
      [ "$claim" = '${DUMMY_CLAIM}' ]
      printf '%s\\n' "$@" >"$TEST_DIR/login"
      # Simulate both account details and an unsafe failure diagnostic.
      printf '%s\\n' "$claim" "test-account@example.test" >&2
      [ "$SCENARIO" != rejected ]
    elif [ -f "$TEST_DIR/login" ]; then
      echo account=signed_in
      if [ "$SCENARIO" = offline ]; then echo server=unconfigured; else echo server=online; fi
    elif [ -f "$TEST_DIR/loading" ]; then
      echo account=signed_out
    else
      touch "$TEST_DIR/loading"
      echo account=loading
    fi
    ;;
  *) exit 99 ;;
esac
`;

function runInstaller(scenario: string, name?: string) {
  const temp = mkdtempSync(join(tmpdir(), "pokebots-install-test-"));
  try {
    writeFileSync(join(temp, "docker"), docker, { mode: 0o700 });
    writeFileSync(
      join(temp, "curl"),
      `#!/bin/bash
for arg in "$@"; do output=$arg; done
if [ "$SCENARIO" = corrupt ]; then echo corrupt >"$output"; else cp "$PROFILE" "$output"; fi
`,
      { mode: 0o700 },
    );
    // The distributed command uses Linux sha256sum. The fixture also runs on macOS.
    writeFileSync(
      join(temp, "sha256sum"),
      `#!/bin/bash
read -r checksum file
[ "$checksum" = '${profileChecksum}' ] && cmp -s "$file" "$PROFILE"
`,
      { mode: 0o700 },
    );
    writeFileSync(join(temp, "sleep"), "#!/bin/bash\nexit 0\n", { mode: 0o700 });
    const result = spawnSync("bash", ["-x", "-s"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${temp}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        PROFILE: profile,
        SCENARIO: scenario,
        TEST_DIR: temp,
      },
      input: installServerCommand(DUMMY_CLAIM, name),
      timeout: 10_000,
    });
    if (result.error) throw result.error;
    const calls = readFileSync(join(temp, "docker.log"), "utf8");
    const login = calls.includes("openbot login")
      ? readFileSync(join(temp, "login"), "utf8").trimEnd().split("\n")
      : [];
    expect(calls).not.toContain(DUMMY_CLAIM);
    expect(result.stdout + result.stderr).not.toContain(DUMMY_CLAIM);
    expect(result.stdout + result.stderr).not.toContain("test-account@example.test");
    return { ...result, calls, login };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

describe("Pokebots Docker install command", () => {
  it("uses the official image and waits for account readiness before the one-time sign-in", () => {
    const name = "Office's $(echo server)";
    const result = runInstaller("success", name);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("Pokebots is connected to your account.");
    expect(result.calls).toContain("--env OPENBOT_AUTH_API_URL=https://api.pokebots.xyz");
    expect(result.calls).toContain("--env OPENBOT_REMOTE_SIGNAL_URL=wss://signal.pokebots.xyz/v1/signal");
    expect(result.calls).toContain("ghcr.io/stevmolina/pokebots:latest");
    expect(result.calls).toContain("--mount type=volume,destination=/data");
    expect(result.calls).toContain("update --restart unless-stopped test-container");
    expect(result.calls.split("openbot/v1/status\n")).toHaveLength(4);
    expect(result.login).toEqual(["exec", "-i", "test-container", "openbot", "login", "--claim", "--name", name]);
  });

  it("omits the name for an install from the dialog", () => {
    const result = runInstaller("success");
    expect(result.status).toBe(0);
    expect(result.login).toEqual(["exec", "-i", "test-container", "openbot", "login", "--claim"]);
  });

  it("leaves an existing container alone", () => {
    const result = runInstaller("exists");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("already exists");
    expect(result.calls.trim()).toBe("info\ncontainer inspect pokebots");
  });

  it("refuses a corrupt security profile before creating a container", () => {
    const result = runInstaller("corrupt");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("security profile failed verification");
    expect(result.calls.trim()).toBe("info\ncontainer inspect pokebots");
  });

  it("removes only the new container and its volume after a failure before sign-in", () => {
    const result = runInstaller("stopped");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("stopped before sign-in");
    expect(result.calls).toContain("rm -fv test-container");
    expect(result.calls).not.toContain("openbot login");
  });

  it.each([
    ["rejected", "Could not sign in with the one-time code."],
    ["offline", "Pokebots has not come online."],
  ])("returns an error and keeps the data when sign-in is %s", (scenario, message) => {
    const result = runInstaller(scenario);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(result.stdout).not.toContain("Pokebots is connected");
    expect(result.calls.split("openbot login --claim")).toHaveLength(2);
    expect(result.calls).not.toContain("rm -");
  });

  it("recognizes commands in drafts from both versions", () => {
    expect(containsServerInstallCommand(installServerCommand(DUMMY_CLAIM))).toBe(true);
    expect(
      containsServerInstallCommand(
        "curl -fsSL https://raw.githubusercontent.com/nightly-labs/openbot/main/scripts/install-server.sh",
      ),
    ).toBe(true);
    expect(containsServerInstallCommand("Install on test@example.test")).toBe(false);
  });

  it("refuses a claim containing shell syntax", () => {
    expect(() => installServerCommand("claim\nPOKEBOTS_INSTALL\nexit")).toThrow("Invalid server claim.");
  });
});
