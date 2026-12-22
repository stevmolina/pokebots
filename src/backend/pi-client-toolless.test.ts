import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { PiAgentClient } from "./pi-client";
import { decodeRecordResponse } from "./protocol";

test.skipIf(process.platform === "win32")("a turn without tools starts Pi without the user's files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pi-toolless-"));
  const log = join(directory, "args");
  const executable = join(directory, "pi");
  await writeFile(executable, `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\n`);
  await chmod(executable, 0o755);
  const client = new PiAgentClient(
    { executable, version: "1.11.0" },
    { profileGeneration: true, providerStateDirectory: directory, requestTimeoutMs: 5_000 },
  );
  client.start();
  try {
    // The fake Pi ends at once, so the thread does not start. Its arguments are what counts.
    await Effect.runPromise(
      Effect.result(
        client.request("thread/start", { cwd: directory, developerInstructions: "Text" }, decodeRecordResponse),
      ),
    );
    const args = (await readFile(log, "utf8")).split("\n");
    expect(args).toEqual(
      expect.arrayContaining([
        "--no-tools",
        "--no-context-files",
        "--no-skills",
        "--no-prompt-templates",
        "--system-prompt",
      ]),
    );
  } finally {
    await Effect.runPromise(client.stop());
    await rm(directory, { recursive: true, force: true });
  }
});
