import type { HostUpdateStatus } from "@pokebots/contracts/ipc";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { Spinner, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Circle from "lucide-react-native/icons/circle";
import CircleCheck from "lucide-react-native/icons/circle-check";
import CircleX from "lucide-react-native/icons/circle-x";
import { Fragment } from "react";
import { View } from "react-native";
import { useText } from "@/shared/lib/text";

/** One step of the update row, as the hosted setup steps name their state. */
export type UpdateStepState = "pending" | "active" | "done" | "failed";

/** The three steps of a finished update, which the page shows for a moment before it settles. */
export const FINISHED_UPDATE_STEPS = ["done", "done", "done"] as const satisfies readonly [
  UpdateStepState,
  UpdateStepState,
  UpdateStepState,
];

/** The state of a step, for a screen reader after the name of the step. */
const STATE_KEYS = {
  done: "mobile.server.hosted.stepDone",
  active: "mobile.server.hosted.stepActive",
  pending: "mobile.server.hosted.stepPending",
  failed: "mobile.server.hosted.stepFailed",
} as const satisfies Record<UpdateStepState, MobileTextKey>;

/**
 * True while the host works on an update that someone asked for: it downloads, the restart is
 * scheduled, or it installs. A release check alone does not count; its result only says which
 * version would install.
 */
export function updateInstallRunning(status: HostUpdateStatus): boolean {
  return status.restart !== null || status.phase === "downloading" || status.phase === "installing";
}

/**
 * The state of each step: the host downloads the update, restarts into it, and comes back online.
 * `online` is the connection that the workspace reports. A host that went down for the restart
 * cannot answer, so the page reads the last status it sent: the download is done then, and the
 * restart runs until the host answers again with the new version.
 */
export function updateStepStates(
  status: HostUpdateStatus,
  online: boolean,
): [UpdateStepState, UpdateStepState, UpdateStepState] {
  const restart = status.restart !== null;
  const installing = status.phase === "installing";
  const download: UpdateStepState =
    status.phase === "error" && status.errorCode === "download_failed"
      ? "failed"
      : status.phase === "downloading" || ((status.phase === "checking" || status.phase === "available") && restart)
        ? "active"
        : status.phase === "ready" || installing || !online
          ? "done"
          : "pending";
  const restartStep: UpdateStepState =
    status.phase === "error" && status.errorCode === "install_failed"
      ? "failed"
      : installing || !online || (status.phase === "ready" && restart)
        ? "active"
        : "pending";
  // As on the desktop, the last step goes from pending straight to done: the page confirms the new
  // version, and the finished row shows the three steps done before the page settles.
  const backOnline: UpdateStepState = "pending";
  return [download, restartStep, backOnline];
}

/** The node size of a step, as the hosted setup steps draw theirs. */
const NODE_SIZE = 22;

/**
 * The update of a joined server as three short steps — Download, Restart, Back online — with the
 * live state of each, as the desktop update window shows them. The footer text of the Updates page
 * keeps the detail, such as the download percentage and the work the restart waits for.
 */
export function ServerUpdateSteps({
  states,
}: {
  states: readonly [UpdateStepState, UpdateStepState, UpdateStepState];
}) {
  const { t } = useText();
  const [accent, success, danger, muted] = useThemeColor(["accent", "success", "danger", "muted"]);
  const labels = [
    states[0] === "done" ? t("mobile.server.update.step.downloaded") : t("mobile.server.update.step.download"),
    t("mobile.server.update.step.restart"),
    t("mobile.server.update.step.online"),
  ];
  return (
    <View className="flex-row items-start px-2">
      {labels.map((label, index) => {
        const state = states[index] ?? "pending";
        return (
          <Fragment key={label}>
            {index === 0 ? null : (
              // The line between two nodes, at the height of the node centers.
              <View
                accessibilityElementsHidden
                className="mt-[11px] h-0.5 w-6 shrink-0 rounded-full bg-grouped-border"
              />
            )}
            <View
              accessible
              accessibilityLabel={`${label}, ${t(STATE_KEYS[state])}`}
              className="flex-1 items-center gap-2"
            >
              <View className="size-6 items-center justify-center">
                {state === "done" ? (
                  <CircleCheck size={NODE_SIZE} strokeWidth={2} color={success} />
                ) : state === "active" ? (
                  <Spinner size="sm" color={String(accent)} />
                ) : state === "failed" ? (
                  <CircleX size={NODE_SIZE} strokeWidth={2} color={danger} />
                ) : (
                  <Circle size={NODE_SIZE} strokeWidth={1.5} color={muted} />
                )}
              </View>
              <Typography.Paragraph
                type="body-xs"
                align="center"
                weight={state === "active" ? "semibold" : "normal"}
                numberOfLines={2}
                className={stateClassName(state)}
              >
                {label}
              </Typography.Paragraph>
            </View>
          </Fragment>
        );
      })}
    </View>
  );
}

/** The color of a step label: a step that waits is muted, a failed one says why in danger. */
function stateClassName(state: UpdateStepState): string | undefined {
  if (state === "pending") return "text-text-secondary";
  if (state === "failed") return "text-danger-text";
  return undefined;
}
