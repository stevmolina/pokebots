// The application updater, its preferences, and the restart an admin of a joined server asked for.

import type { UpdatePreference } from "@pokebots/contracts/ipc";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { AgentRunnerSupport } from "../agent-runner-support";
import type { IdleRestart } from "../idle-restart";
import { approvePokebotsUpdate, checkPokebotsUpdate, pokebotsUpdateStatus } from "../pokebots-update-job";
import type { RequestedUpdate } from "../requested-update";
import { readUpdatePreference } from "../update-preference-store";
import { installWithResumeMark } from "../update-readiness";
import type { UpdateService } from "../update-service";
import { parseIdleRestartTarget, parseUpdatePreference } from "./app-inputs";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface UpdateIpcDependencies {
  updater: UpdateService;
  updatePreferenceFile: string;
  usePokebotsUpdateJob?: boolean;
  requestedUpdate: Pick<RequestedUpdate, "cancel" | "setPreference">;
  agentRunner: Pick<AgentRunnerSupport, "available" | "prepare">;
  idleRestart: Pick<IdleRestart, "request" | "cancel">;
  resumeAgentsAfterRestart: (resume: boolean) => void;
}

export function updateIpcHandlers({
  updater,
  updatePreferenceFile,
  usePokebotsUpdateJob,
  requestedUpdate,
  idleRestart,
  resumeAgentsAfterRestart,
  agentRunner,
}: UpdateIpcDependencies): Pick<IpcGroupHandlers, "update"> {
  const getStatus = () => {
    const status = updater.getStatus();
    return usePokebotsUpdateJob ? pokebotsUpdateStatus(status.currentVersion) : status;
  };

  /** With no runner here, Settings offers no switch. */
  const offered = (preference: UpdatePreference): UpdatePreference =>
    agentRunner.available ? preference : { ...preference, keepAgentsRunning: null };

  return {
    update: {
      getStatus: handler(getStatus),
      check: handler(async () => {
        if (!usePokebotsUpdateJob) return runCauseEffect(updater.checkForUpdates());
        await checkPokebotsUpdate();
        return getStatus();
      }),
      download: handler(async () => {
        if (!usePokebotsUpdateJob) return runCauseEffect(updater.downloadUpdate());
        // The job has no download: Retry of a failed build starts a run that builds it again.
        await checkPokebotsUpdate();
        return getStatus();
      }),
      install: handler(() =>
        usePokebotsUpdateJob
          ? approvePokebotsUpdate()
          : runCauseEffect(installWithResumeMark(updater, resumeAgentsAfterRestart)),
      ),
      getPreference: handler(async () => offered(await runCauseEffect(readUpdatePreference(updatePreferenceFile)))),
      setPreference: payloadHandler(parseUpdatePreference, async (parsed) => {
        const saved = await runCauseEffect(requestedUpdate.setPreference(parsed));
        // So that the runner has its Bun at the next start.
        if (parsed.keepAgentsRunning) agentRunner.prepare();
        return offered(saved);
      }),
      cancelScheduledRestart: handler(() => {
        requestedUpdate.cancel();
        return updater.getStatus();
      }),
      restartWhenIdle: payloadHandler(parseIdleRestartTarget, (target) => idleRestart.request(target)),
      cancelIdleRestart: handler(() => idleRestart.cancel()),
    },
  };
}
