import type { ConnectionLogRecord } from "@pokebots/team-client/connection-log";

/** Each load owns its measurements, including callbacks that outlive a foreground timeout. */
export class ConnectionAttempt {
  readonly stagesMs: ConnectionLogRecord["stagesMs"] = {};
  peer?: string;
  freshRetry = false;
  rescued = false;
  accountStartedAt?: number;

  readonly retry = (rescued: boolean) => {
    this.freshRetry = true;
    this.rescued ||= rescued;
  };

  snapshot(connectedAt?: number) {
    const stagesMs = { ...this.stagesMs };
    if (connectedAt !== undefined) stagesMs.reads ??= Date.now() - connectedAt;
    if (this.accountStartedAt !== undefined) stagesMs.account ??= Date.now() - this.accountStartedAt;
    return {
      stagesMs,
      ...(this.peer ? { peer: this.peer } : {}),
      ...(this.freshRetry ? { freshRetry: true, rescued: this.rescued } : {}),
    };
  }
}
