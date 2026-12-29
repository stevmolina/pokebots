import { checkoutCommand, failedRuns } from "@pokebots/team-client/pull-request-model";
import type { PullRequest, PullRequestMergeMethod } from "@pokebots/team-client/pull-request-types";
import * as Clipboard from "expo-clipboard";
import { router, Stack } from "expo-router";
import EllipsisVertical from "lucide-react-native/icons/ellipsis-vertical";
import { useLayoutEffect, useMemo, useRef } from "react";
import { AccessibilityInfo, Alert, View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { openMessageLink } from "@/features/chat/components/chat-markdown";
import { AndroidBarIcon } from "@/features/workflows/components/workflow-header-actions";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import { toolbarMenuItems } from "@/shared/components/toolbar-menu-items";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { confirmMerge, MERGE_LABELS } from "../model/confirm-merge";
import { OTHER_MERGES, type PullRequestMenuItem, pullRequestMenu } from "../model/pull-request-actions";

const ITEMS = {
  edit: { label: "common.edit", image: "pencil" },
  request: { label: "pulls.reviewers", image: "person.badge.plus" },
  label: { label: "pulls.labels", image: "tag" },
  assign: { label: "pulls.assignees", image: "person.crop.circle" },
  approve: { label: "pulls.approve", image: "checkmark" },
  changes: { label: "pulls.requestChanges", image: "pencil" },
  note: { label: "pulls.reviewComment", image: "text.bubble" },
  methods: { label: "pulls.methods", image: "arrow.triangle.pull" },
  draft: { label: "pulls.markDraft", image: "pencil" },
  ready: { label: "pulls.markReady", image: "checkmark" },
  close: { label: "pulls.close", image: "xmark" },
  reopen: { label: "pulls.reopen", image: "arrow.uturn.backward" },
  update: { label: "pulls.updateBranch", image: "arrow.triangle.pull" },
  rerun: { label: "pulls.rerun", image: "arrow.clockwise" },
  review: { label: "pulls.review", image: "questionmark.bubble" },
  seeFailure: { label: "pulls.seeFailure", image: "exclamationmark.triangle" },
  cancel: { label: "pulls.cancel", image: "xmark" },
  checkout: { label: "pulls.checkout", image: "doc.on.doc" },
  link: { label: "pulls.copyLink", image: "link" },
  github: { label: "pulls.github", image: "globe" },
} as const satisfies Record<PullRequestMenuItem, { label: string; image: string }>;

function isForm(id: string): id is "edit" | "request" | "label" | "assign" {
  return id === "edit" || id === "request" || id === "label" || id === "assign";
}

/** Every edit starts in this one menu, so the page itself stays plain text. */
export function PullRequestHeader({
  pull,
  write,
  params,
  onMerge,
  onAction,
}: {
  pull: PullRequest;
  write: boolean;
  params: { serverId: string; pull: string };
  onMerge: (method: PullRequestMergeMethod) => void;
  onAction: (id: string) => void;
}) {
  const { t } = useText();
  const { theme } = useUniwind();
  const foreground = String(useCSSVariable("--pokebots-text-primary"));
  const actions = useMemo(
    () =>
      pullRequestMenu(pull, write).map(
        (id): MenuAction => ({
          id,
          title: t(ITEMS[id].label),
          image: ITEMS[id].image,
          ...(id === "methods"
            ? { subactions: OTHER_MERGES.map((method) => ({ id: method, title: t(MERGE_LABELS[method]) })) }
            : id === "rerun" && failedRuns(pull).length > 1
              ? {
                  subactions: failedRuns(pull).map((run) => ({
                    id: `rerun:${run}`,
                    title: `${t("pulls.rerun")} ${run}`,
                  })),
                }
              : {}),
        }),
      ),
    [pull, write, t],
  );
  async function copy(text: string, title: string) {
    try {
      await Clipboard.setStringAsync(text);
      void haptics.notification("success");
      AccessibilityInfo.announceForAccessibility(t("common.copied"));
    } catch {
      void haptics.notification("error");
      // The person can still read it.
      Alert.alert(title, text);
    }
  }
  const run = (id: string) => {
    const method = OTHER_MERGES.find((candidate) => candidate === id);
    if (method) confirmMerge(t, pull.title, method, () => onMerge(method));
    else if (id === "checkout") void copy(checkoutCommand(pull), t("pulls.checkout"));
    else if (id === "link") void copy(pull.url, t("pulls.copyLink"));
    else if (id === "github") openMessageLink(pull.url);
    else if (isForm(id)) {
      void haptics.impact("soft");
      router.push({ pathname: "/pull-request-edit", params: { ...params, form: id } });
    } else onAction(id);
  };
  // The header options stay the same while the pull request updates: new ones rebuild the Android bar.
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  const label = t("mobile.chat.header.more");
  const androidOptions = useMemo(
    () => ({
      headerRight: () => (
        <MenuView
          colorScheme={theme === "dark" ? "dark" : "light"}
          actions={actions}
          onPressAction={(event) => latest.current(event.nativeEvent.event)}
        >
          <View accessible accessibilityRole="button" accessibilityLabel={label}>
            <AndroidBarIcon>
              <EllipsisVertical color={foreground} size={22} strokeWidth={2} />
            </AndroidBarIcon>
          </View>
        </MenuView>
      ),
    }),
    [actions, theme, foreground, label],
  );
  if (isAndroid) return <Stack.Screen options={androidOptions} />;
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel={label}>
        {toolbarMenuItems(actions, run)}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  );
}
