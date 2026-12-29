import { pullRequestKey } from "@pokebots/team-client/pull-request-model";
import type { PullRequestStore } from "@pokebots/team-client/pull-request-store";
import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { Button, Typography } from "heroui-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { confirmMerge } from "../model/confirm-merge";
import { pullRequestActions, requestText } from "../model/pull-request-actions";
import { usePullRequestState } from "../model/pull-request-stores";
import { HostStatus } from "./host-status";
import { PullRequestFace } from "./pull-request-face";
import { LineCount, PullRequestStatusLine } from "./pull-request-status";

/** The same header on every page: the repository, the bot, the title, and one next action. */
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
  const { t, format } = useText();
  const write = usePullRequestState(store, (state) => state.write);
  const status = usePullRequestState(store, (state) => state.status);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const key = pullRequestKey(pull);
  // The host takes one change at a time, and the store turns `write` off for that time. The buttons stay.
  const { main, second } = pullRequestActions(pull, write || busy);
  const primary = main ?? (second === "cancel" ? "cancel" : null);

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
    <View className={`gap-3 px-5 pb-4 ${isAndroid ? "pt-6" : "pt-2"}`}>
      <View className="flex-row items-center justify-between gap-3">
        <Typography.Paragraph className="min-w-0 flex-1 text-muted" numberOfLines={1} style={typeScale.preview}>
          {pull.repository} #{pull.number}
        </Typography.Paragraph>
        <View accessibilityLiveRegion="polite">
          <PullRequestStatusLine pull={pull} plain />
        </View>
      </View>
      <View
        className="flex-row items-center gap-3"
        onLayout={(event) => onTitleLayout(event.nativeEvent.layout.height)}
      >
        <PullRequestFace pull={pull} agent={agent} size={60} />
        <View className="min-w-0 flex-1 gap-1">
          <Typography.Heading accessibilityRole="header" className="font-semibold" style={typeScale.taskHeading}>
            {pull.title}
          </Typography.Heading>
          <Typography.Paragraph className="text-muted" numberOfLines={1} style={typeScale.preview}>
            {pull.author} · {formatUpdatedAt(pull.createdAt, format)}
          </Typography.Paragraph>
        </View>
      </View>
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <Typography.Paragraph className="text-muted" style={typeScale.preview}>
          {pull.base} ← {pull.head}
        </Typography.Paragraph>
        <Typography.Paragraph className="text-muted" style={typeScale.preview}>
          {t("mobile.agent.files.fileCount", { count: pull.changedFiles })}
        </Typography.Paragraph>
        <LineCount additions={pull.additions} deletions={pull.deletions} />
      </View>
      {status && status !== "loading" ? <HostStatus status={status} onRetry={() => void store.refresh(key)} /> : null}
      {primary ? (
        <Button variant="primary" className="min-h-12 self-start px-6" isDisabled={busy} onPress={press[primary]}>
          <Button.Label>{busy ? t("pulls.loading") : t(ACTION_LABELS[primary])}</Button.Label>
        </Button>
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
