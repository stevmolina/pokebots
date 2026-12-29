import { redactSecrets } from "@pokebots/logging";

/** The only log path of the broker. Each line is redacted, because it can quote a provider. */
export function runnerLog(line: string): void {
  process.stderr.write(`[pokebots-runner] ${redactSecrets(line)}\n`);
}
