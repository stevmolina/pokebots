import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import { pullRequestKey } from "@pokebots/team-client/pull-request-model";
import type { PullRequestStore } from "@pokebots/team-client/pull-request-store";
import type { PullRequest, PullRequestMergeMethod } from "@pokebots/team-client/pull-request-types";
import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import { useRef, useState } from "react";
import { Alert, View } from "react-native";
import { useUniwind } from "uniwind";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { pullRequestActions, requestText } from "../model/pull-request-actions";
import { usePullRequestState } from "../model/pull-request-stores";
import { HostStatus } from "./host-status";
import { PullRequestFace } from "./pull-request-face";
import { PullRequestStatusLine } from "./pull-request-status";

const METHODS = ["squash", "merge", "rebase"] as const satisfies readonly PullRequestMergeMethod[];
const methodLabel = (method: PullRequestMergeMethod) => pullLabels[method === "merge" ? "mergeAll" : method];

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
  const { theme } = useUniwind();
  const onAccent = String(useThemeColor("accent-foreground"));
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
  const merge = (method: PullRequestMergeMethod) => void run(() => store.merge(key, method));
  // A merge cannot be taken back and a phone is easy to touch by accident, so the main button asks once.
  const confirmMerge = () =>
    Alert.alert(t("pulls.merge"), pull.title, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("pulls.squash"), onPress: () => merge("squash") },
    ]);
  const press = {
    merge: confirmMerge,
    enable: () => void run(() => store.setAutoMerge(key, true)),
    fix: () => onAsk(requestText(pull, "fix", t("pulls.fix"))),
    resolve: () => onAsk(requestText(pull, "resolve", t("pulls.resolve"))),
    review: () => onAsk(requestText(pull, "review", t("pulls.review"))),
    seeFailure: onShowChecks,
    cancel: () => void run(() => store.setAutoMerge(key, false)),
  };
  const methods: MenuAction[] = METHODS.map((method) => ({ id: method, title: t(methodLabel(method)) }));

  return (
    <View className="items-center gap-1 px-5 pb-3">
      <View
        className="items-center gap-3 pt-2 pb-1"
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
            <View className="flex-row items-center gap-1.5">
              <Button variant="primary" className="min-h-12 px-6" isDisabled={busy} onPress={press[main]}>
                <Button.Label>{busy ? t("pulls.loading") : t(ACTION_LABELS[main])}</Button.Label>
              </Button>
              {main === "merge" && !busy ? (
                <MenuView
                  colorScheme={theme === "dark" ? "dark" : "light"}
                  actions={methods}
                  onPressAction={({ nativeEvent }) => {
                    const method = METHODS.find((candidate) => candidate === nativeEvent.event);
                    if (method) merge(method);
                  }}
                >
                  <View
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={t("pulls.methods")}
                    className="size-12 items-center justify-center rounded-full bg-accent"
                  >
                    <ChevronDown size={18} color={onAccent} strokeWidth={2} />
                  </View>
                </MenuView>
              ) : null}
            </View>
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
