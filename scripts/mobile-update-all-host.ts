// One joined server of `scripts/mobile-update-all-e2e.ts`, in its own process. It answers the host
// update routes of the Team API over HTTP and keeps the calls that changed something. The test moves it
// with `/control`, so no case waits for a time.

import type { HostUpdateProgress, HostUpdateStatus } from "@pokebots/contracts/ipc";
import { HOST_MEMBER_UPDATE_ROUTES } from "@pokebots/contracts/team-protocol/host-member-update-v1";
import { HOST_UPDATE_PROGRESS_ROUTES } from "@pokebots/contracts/team-protocol/host-update-progress-v1";
import { HOST_UPDATE_TIMED_ROUTES } from "@pokebots/contracts/team-protocol/host-update-timed-v1";
import { HOST_UPDATE_ROUTES } from "@pokebots/contracts/team-protocol/host-update-v1";
import { sourceText } from "@pokebots/i18n/source";

const NEW = "0.81.0";
const behavior = process.argv[2] ?? "new";

const status: HostUpdateStatus = {
  phase: "available",
  currentVersion: "0.80.0",
  availableVersion: NEW,
  progress: null,
  errorCode: null,
  remoteUpdates: behavior === "refuses" ? "disabled" : "allowed",
  autoDownload: true,
  autoInstall: true,
  restart: null,
};
let progress: HostUpdateProgress = { step: null, percent: null, restartSeconds: null };
const calls: string[] = [];

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    if (path === "/control") {
      Object.assign(status, body.status ?? {});
      if (body.progress) progress = { ...progress, ...body.progress };
      return Response.json({ calls, status });
    }
    if (behavior === "broken") return new Response("The host failed.", { status: 500 });
    if (path === HOST_UPDATE_PROGRESS_ROUTES.progress)
      return behavior === "old" ? new Response("Not found.", { status: 404 }) : Response.json(progress);
    if (path === HOST_UPDATE_ROUTES.status || path === HOST_MEMBER_UPDATE_ROUTES.status) return Response.json(status);
    if (path === HOST_UPDATE_ROUTES.check || path === HOST_MEMBER_UPDATE_ROUTES.check) {
      calls.push("check");
      return Response.json(status);
    }
    const timed = path === HOST_UPDATE_TIMED_ROUTES.start;
    if (timed || path === HOST_UPDATE_ROUTES.start || path === HOST_MEMBER_UPDATE_ROUTES.start) {
      const mode = timed ? "timed" : body.restart === "now" ? "now" : "when-idle";
      calls.push(`start:${mode}`);
      if (behavior === "denied") return new Response(sourceText("error.team.adminRequired"), { status: 403 });
      Object.assign(status, {
        phase: "downloading",
        restart: { mode: mode === "timed" ? "now" : mode, requestedBy: "Sam", waitingFor: [] },
      });
      return Response.json(status);
    }
    return new Response("Not found.", { status: 404 });
  },
});

process.stdout.write(`${JSON.stringify({ port: server.port })}\n`);
