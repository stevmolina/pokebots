#!/usr/bin/env bun
// The start of the built `runner.js`. The parent process of a runner loads only this small part, so it
// needs little memory next to the runner itself. Everything else is the CLI in `pokebots-headless-runner.ts`.
import { readRunnerProgram } from "../src/main/runner-program-file";
import { isSupervised, superviseRunner } from "../src/main/runner-supervisor";

const args = process.argv.slice(2);
// Only a runner that can replace its own file needs a parent.
const program = args[0] === "run" && !isSupervised() ? readRunnerProgram(process.argv[1] ?? "") : null;
if (program?.kind === "file") {
  process.exit(await superviseRunner({ program: program.path, args }));
}
await import("./pokebots-headless-runner");
