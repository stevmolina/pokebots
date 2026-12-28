import { pullRequestKey } from "@pokebots/team-client/pull-request-model";
import type { PullRequestStore } from "@pokebots/team-client/pull-request-store";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { Button, Typography } from "heroui-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { confirmMerge } from "../model/confirm-merge";
import { pullRequestActions, requestText } from "../model/pull-request-actions";
import { usePullRequestState } from "../model/pull-request-stores";
import { HostStatus } from "./host-status";
import { PullRequestFace } from "./pull-request-face";
import { PullRequestStatusLine } from "./pull-request-status";

/** The bot, one sentence, and the one thing to do next. */
export function PullRequestVerdict({
  store,
  pull,
  agent,
  onAsk,
  onShowChecks,
  onTitleLayout,
}: {
  store: PullRequestStore;
  pull: PullRequest;
  agent: MobileAgent | undefined;
  onAsk: (text: string) => void;
  onShowChecks: () => void;
  onTitleLayout: (height: number) => void;
}) {
  const { t } = useText();
  const write = usePullRequestState(store, (state) => state.write);
  const status = usePullRequestState(store, (state) => state.status);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const key = pullRequestKey(pull);
  // The host takes one change at a time, and the store turns `write` off for that time. The buttons stay.
  const { main, second } = pullRequestActions(pull, write || busy);

  const run = async (work: () => Promise<boolean>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      void haptics.notification((await work()) ? "success" : "error");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const press = {
    merge: () => confirmMerge(t, pull.title, "squash", () => void run(() => store.merge(key, "squash"))),
    enable: () => void run(() => store.setAutoMerge(key, true)),
    fix: () => onAsk(requestText(pull, "fix", t("pulls.fix"))),
    resolve: () => onAsk(requestText(pull, "resolve", t("pulls.resolve"))),
    review: () => onAsk(requestText(pull, "review", t("pulls.review"))),
    seeFailure: onShowChecks,
    cancel: () => void run(() => store.setAutoMerge(key, false)),
  };

  return (
    <View className="items-center gap-1 px-5 pb-3">
      <View
        // The Android bar fades out below itself, so the bot starts lower there.
        className={`items-center gap-3 pb-1 ${isAndroid ? "pt-6" : "pt-2"}`}
        onLayout={(event) => onTitleLayout(event.nativeEvent.layout.height)}
      >
        <PullRequestFace pull={pull} agent={agent} size={84} />
        <Typography.Heading
          accessibilityRole="header"
          className="text-center font-semibold"
          style={typeScale.taskHeading}
        >
          {pull.title}
        </Typography.Heading>
      </View>
      <View accessibilityLiveRegion="polite">
        <PullRequestStatusLine pull={pull} />
      </View>
      {status && status !== "loading" ? <HostStatus status={status} onRetry={() => void store.refresh(key)} /> : null}
      {main || second ? (
        <View className="items-center gap-1 pt-3">
          {main ? (
            <Button variant="primary" className="min-h-12 px-6" isDisabled={busy} onPress={press[main]}>
              <Button.Label>{busy ? t("pulls.loading") : t(ACTION_LABELS[main])}</Button.Label>
            </Button>
          ) : null}
          {second ? (
            <Button variant="ghost" className="min-h-11" isDisabled={busy} onPress={press[second]}>
              <Button.Label className="text-text-secondary">{t(ACTION_LABELS[second])}</Button.Label>
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const ACTION_LABELS = {
  merge: "pulls.merge",
  enable: "pulls.enable",
  fix: "pulls.fix",
  resolve: "pulls.resolve",
  review: "pulls.review",
  seeFailure: "pulls.seeFailure",
  cancel: "pulls.cancel",
} as const;
