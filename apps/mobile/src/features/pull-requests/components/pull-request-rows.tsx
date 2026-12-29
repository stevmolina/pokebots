import { pullLabels } from "@pokebots/team-client/pull-request-labels";
import { checkSeconds } from "@pokebots/team-client/pull-request-model";
import type { PullRequest, PullRequestCheck, PullReview } from "@pokebots/team-client/pull-request-types";
import { Image } from "expo-image";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Check from "lucide-react-native/icons/check";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import GitMerge from "lucide-react-native/icons/git-merge";
import GitPullRequest from "lucide-react-native/icons/git-pull-request";
import MessageSquare from "lucide-react-native/icons/message-square";
import Play from "lucide-react-native/icons/play";
import { memo, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { ChatMarkdown, openMessageLink } from "@/features/chat/components/chat-markdown";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { isIOS } from "@/shared/lib/platform";
import { type MobileText, useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";
import type { ActivityRow, ChangeRow, OverviewRow } from "../model/pull-request-rows";
import { checksLine, LineCount } from "./pull-request-status";

const CODE = { fontFamily: isIOS ? "Menlo" : "monospace", fontSize: 12.5, lineHeight: 18 } as const;

/** Opens and closes the rows under it. */
function Disclosure({
  open,
  label,
  count,
  onPress,
}: {
  open: boolean;
  label: string;
  count?: number;
  onPress: () => void;
}) {
  const muted = String(useThemeColor("muted"));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      className="min-h-12 flex-row items-center gap-2 px-5 active:bg-control"
      onPress={onPress}
    >
      <Turn open={open}>
        <ChevronRight size={16} color={muted} strokeWidth={2} style={MIRROR_IN_RTL} />
      </Turn>
      <Typography.Paragraph className="font-medium" style={typeScale.body}>
        {label}
      </Typography.Paragraph>
      {count === undefined ? null : (
        <Typography.Paragraph className="text-muted tabular-nums" style={typeScale.caption}>
          {count}
        </Typography.Paragraph>
      )}
    </Pressable>
  );
}

function Turn({ open, children }: { open: boolean; children: ReactNode }) {
  return <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>{children}</View>;
}

export const OverviewItem = memo(function OverviewItem({
  row,
  pull,
  onToggle,
  onRerun,
}: {
  row: OverviewRow;
  pull: PullRequest;
  onToggle: (key: "checks" | "description") => void;
  onRerun?: (run: number) => void;
}) {
  const { t } = useText();
  if (row.kind === "people") return <People pull={pull} />;
  if (row.kind === "media") return <Media media={row.media} />;
  if (row.kind === "check") return <CheckRow check={row.check} onRerun={onRerun} />;
  if (row.kind === "disclosure")
    return (
      <Disclosure
        open={row.open}
        label={row.key === "checks" ? checksLine(pull, t) : t("pulls.description")}
        onPress={() => onToggle(row.key)}
      />
    );
  return (
    <View className="px-5 py-2">
      <ChatMarkdown body={row.body} color={undefined} finished selectable animationEnabled={false} />
    </View>
  );
});

/** Who reviews and which labels: plain text, with no edit here. */
function People({ pull }: { pull: PullRequest }) {
  const { t } = useText();
  const line = (label: string, value: string) => (
    <View className="flex-row gap-3">
      <Typography.Paragraph className="w-24 text-muted" style={typeScale.preview}>
        {label}
      </Typography.Paragraph>
      <Typography.Paragraph className="min-w-0 flex-1" style={typeScale.preview}>
        {value}
      </Typography.Paragraph>
    </View>
  );
  return (
    <View className="gap-1.5 px-5 py-2">
      {pull.reviewers?.length
        ? line(
            t("pulls.reviewers"),
            pull.reviewers
              .map((reviewer) => `${reviewer.name} · ${t(pullLabels.reviewers[reviewer.state])}`)
              .join("\n"),
          )
        : null}
      {pull.labels.length ? line(t("pulls.labels"), pull.labels.join(", ")) : null}
      {pull.assignees !== undefined
        ? line(t("pulls.assignees"), pull.assignees.length ? pull.assignees.join(", ") : t("pulls.none"))
        : null}
    </View>
  );
}

function Media({ media }: { media: Extract<OverviewRow, { kind: "media" }>["media"] }) {
  const foreground = String(useThemeColor("foreground"));
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="py-2"
      contentContainerClassName="gap-2.5 px-5"
    >
      {media.map((item) => (
        <Pressable
          key={item.url}
          accessibilityRole={item.kind === "image" ? "imagebutton" : "button"}
          accessibilityLabel={item.label}
          className="h-32 w-48 items-center justify-center overflow-hidden rounded-2xl bg-control active:opacity-70"
          onPress={() => openMessageLink(item.url)}
        >
          {item.kind === "image" ? (
            <Image source={item.url} contentFit="cover" style={{ width: "100%", height: "100%" }} />
          ) : (
            <Play size={30} color={foreground} strokeWidth={1.8} />
          )}
        </Pressable>
      ))}
    </ScrollView>
  );
}

function checkNote(check: PullRequestCheck, { t, format }: MobileText): string {
  if (check.state !== "passed") return t(pullLabels[check.state]);
  const seconds = checkSeconds(check);
  return seconds === null ? "" : format.number(seconds, { style: "unit", unit: "second", unitDisplay: "narrow" });
}

function CheckRow({ check, onRerun }: { check: PullRequestCheck; onRerun?: (run: number) => void }) {
  const text = useText();
  const run = check.state === "failed" ? check.run : undefined;
  return (
    <View className="min-h-11 flex-row items-center gap-2 py-2 pr-5 pl-11">
      <Pressable
        accessibilityRole="button"
        accessibilityHint={text.t("pulls.log")}
        disabled={!check.url}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-3 active:bg-control"
        onPress={() => openMessageLink(check.url)}
      >
        <Typography.Paragraph className="min-w-0 flex-1" numberOfLines={2} style={typeScale.preview}>
          {check.name}
        </Typography.Paragraph>
        <Typography.Paragraph
          className={check.state === "failed" ? "text-danger-text" : "text-muted tabular-nums"}
          style={typeScale.caption}
        >
          {checkNote(check, text)}
        </Typography.Paragraph>
      </Pressable>
      {run && onRerun ? (
        <Pressable accessibilityRole="button" className="min-h-11 justify-center px-2" onPress={() => onRerun(run)}>
          <Typography.Paragraph className="text-muted" style={typeScale.caption}>
            {text.t("pulls.rerun")}
          </Typography.Paragraph>
        </Pressable>
      ) : null}
    </View>
  );
}

export interface ChangeHandlers {
  toggleGroup: (id: string) => void;
  toggleFile: (path: string) => void;
  toggleSeen: (path: string) => void;
  selectLine: (key: string) => void;
  ask: (row: Extract<ChangeRow, { kind: "ask" }>) => void;
  setQuery: (query: string) => void;
  toggleUnresolved: () => void;
  openNote: (key: string) => void;
  setDraft: (id: string, value: string, sent?: string) => void;
  review: (action: PullReview) => Promise<boolean>;
}

export const ChangeItem = memo(function ChangeItem({
  row,
  pull,
  seen,
  query,
  unresolved,
  draftId,
  draft,
  reviewEvent,
  onReviewEvent,
  canReview,
  handlers,
}: {
  row: ChangeRow;
  pull: PullRequest;
  seen: number;
  query: string;
  unresolved: boolean;
  draftId: string;
  draft: string;
  reviewEvent: "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
  onReviewEvent: (event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT") => void;
  canReview: boolean;
  handlers: ChangeHandlers;
}) {
  const { t } = useText();
  if (row.kind === "progress") return <Progress pull={pull} seen={seen} />;
  if (row.kind === "tools")
    return (
      <Tools
        pull={pull}
        query={query}
        unresolved={unresolved}
        onQuery={handlers.setQuery}
        onUnresolved={handlers.toggleUnresolved}
      />
    );
  const input = {
    body: draft,
    setBody: (text: string) => handlers.setDraft(draftId, text),
    clearSent: () => handlers.setDraft(draftId, "", draft),
  };
  if (row.kind === "thread")
    return <ThreadRow thread={row.thread} {...input} onReview={handlers.review} canReview={canReview} />;
  if (row.kind === "note") return <NoteRow row={row} {...input} onReview={handlers.review} />;
  if (row.kind === "review")
    return <ReviewRow event={reviewEvent} onEvent={onReviewEvent} {...input} onReview={handlers.review} />;
  if (row.kind === "group")
    return (
      <Disclosure
        open={row.open}
        label={t(pullLabels[row.id])}
        count={row.count}
        onPress={() => handlers.toggleGroup(row.id)}
      />
    );
  if (row.kind === "file") return <FileRow row={row} handlers={handlers} />;
  if (row.kind === "line") return <LineRow row={row} onPress={handlers.selectLine} />;
  if (row.kind === "ask")
    return (
      <View className="flex-row bg-control">
        <Pressable
          accessibilityRole="button"
          className="min-h-11 flex-1 flex-row items-center gap-2 px-5 active:bg-control-active"
          onPress={() => handlers.ask(row)}
        >
          <Typography.Paragraph className="font-medium" style={typeScale.preview}>
            {t("pulls.ask")}
          </Typography.Paragraph>
        </Pressable>
        {canReview && pull.state === "open" && row.line.number && row.line.side ? (
          <Pressable
            accessibilityRole="button"
            className="min-h-11 justify-center px-5 active:bg-control-active"
            onPress={() => handlers.openNote(row.key.slice("ask:".length))}
          >
            <Typography.Paragraph className="font-medium" style={typeScale.preview}>
              {t("pulls.lineComment")}
            </Typography.Paragraph>
          </Pressable>
        ) : null}
      </View>
    );
  return (
    <Typography.Paragraph className="py-2 pr-5 pl-11 text-muted" style={typeScale.caption}>
      {t("pulls.diff")}
    </Typography.Paragraph>
  );
});

function Progress({ pull, seen }: { pull: PullRequest; seen: number }) {
  const { t } = useText();
  const share = seen / Math.max(1, pull.changedFiles);
  return (
    <View className="px-5 py-2">
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t("pulls.seen")}
        accessibilityValue={{ min: 0, max: pull.changedFiles, now: seen }}
        className="h-1 overflow-hidden rounded-full bg-control"
      >
        <View className="h-full rounded-full bg-muted" style={{ width: `${Math.min(1, share) * 100}%` }} />
      </View>
    </View>
  );
}

function FileRow({ row, handlers }: { row: Extract<ChangeRow, { kind: "file" }>; handlers: ChangeHandlers }) {
  const { t } = useText();
  const [muted, foreground] = useThemeColor(["muted", "foreground"]).map(String);
  const { file, open, seen } = row;
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  return (
    <View className="flex-row items-center">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={file.path}
        className="min-h-12 min-w-0 flex-1 flex-row items-center gap-2 pl-5 active:bg-control"
        onPress={() => handlers.toggleFile(file.path)}
      >
        <Turn open={open}>
          <ChevronRight size={16} color={muted} strokeWidth={2} style={MIRROR_IN_RTL} />
        </Turn>
        <Typography.Paragraph
          className={seen ? "min-w-0 shrink text-muted" : "min-w-0 shrink"}
          numberOfLines={1}
          ellipsizeMode="middle"
          style={typeScale.body}
        >
          {name}
        </Typography.Paragraph>
        <LineCount additions={file.additions} deletions={file.deletions} quiet />
      </Pressable>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: seen }}
        accessibilityLabel={`${t("pulls.mark")} ${name}`}
        className="h-12 w-14 items-center justify-center active:opacity-60"
        onPress={() => handlers.toggleSeen(file.path)}
      >
        <Check size={18} color={seen ? foreground : muted} strokeWidth={2} style={{ opacity: seen ? 1 : 0.4 }} />
      </Pressable>
    </View>
  );
}

const SIGNS = { add: "+", remove: "−", same: " ", hunk: " " } as const;

/** One line of code. It wraps, so the page never scrolls sideways. A touch shows the question about it. */
function LineRow({ row, onPress }: { row: Extract<ChangeRow, { kind: "line" }>; onPress: (key: string) => void }) {
  const { t } = useText();
  const [added, removed, foreground, dim] = useCSSVariable([
    "--pokebots-success-soft",
    "--pokebots-danger-soft",
    "--pokebots-text-primary",
    "--pokebots-text-dim",
  ]).map(String);
  const { line } = row;
  const hunk = line.kind === "hunk";
  return (
    <Pressable
      accessibilityRole={hunk ? "text" : "button"}
      accessibilityHint={hunk ? undefined : t("pulls.ask")}
      disabled={hunk}
      // Code reads from left to right in every language.
      style={{
        direction: "ltr",
        flexDirection: "row",
        paddingRight: 12,
        paddingVertical: hunk ? 4 : 0,
        backgroundColor: line.kind === "add" ? added : line.kind === "remove" ? removed : "transparent",
      }}
      onPress={() => onPress(row.key)}
    >
      <Text style={{ ...CODE, width: 44, paddingRight: 8, textAlign: "right", color: dim }}>{line.number ?? ""}</Text>
      <Text style={{ ...CODE, width: 14, color: dim }}>{SIGNS[line.kind]}</Text>
      <Text style={{ ...CODE, flex: 1, color: hunk ? dim : foreground }}>{line.text || " "}</Text>
    </Pressable>
  );
}

const EVENT_MARKS = {
  opened: GitPullRequest,
  comment: MessageSquare,
  merged: GitMerge,
  thread: MessageSquare,
} as const;

export const ActivityItem = memo(function ActivityItem({
  row,
  base,
  onOpen,
}: {
  row: ActivityRow;
  base: string;
  onOpen?: (id: string) => void;
}) {
  const { t, format } = useText();
  const muted = String(useThemeColor("muted"));
  const { event } = row;
  const Mark = event.kind === "commit" ? null : EVENT_MARKS[event.kind];
  const title =
    event.kind === "opened"
      ? `${event.who} · ${t("pulls.opened")}`
      : event.kind === "merged"
        ? `${event.who} · ${t("pulls.merged", { base })}`
        : event.kind === "thread"
          ? `${event.who} · ${t("pulls.thread")}`
          : event.who;
  const body = (
    <View className="flex-row gap-3 px-5 py-2">
      <View className="h-5 w-5 items-center justify-center">
        {Mark ? <Mark size={16} color={muted} strokeWidth={2} /> : <View className="size-1.5 rounded-full bg-muted" />}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row gap-3">
          <Typography.Paragraph className="min-w-0 flex-1" style={typeScale.preview}>
            {title}
          </Typography.Paragraph>
          <Typography.Paragraph className="text-text-dim tabular-nums" style={typeScale.caption}>
            {formatUpdatedAt(event.at, format)}
          </Typography.Paragraph>
        </View>
        {event.body ? (
          <ChatMarkdown body={event.body} color={undefined} compact finished selectable animationEnabled={false} />
        ) : null}
        {event.kind === "thread" && event.path ? (
          <Typography.Paragraph className="text-muted" style={typeScale.caption}>
            {event.path}
            {event.line ? `:${event.line}` : event.line === null ? ` · ${t("pulls.outdated")}` : ""}
          </Typography.Paragraph>
        ) : null}
      </View>
    </View>
  );
  if (event.kind === "thread" && event.id && onOpen)
    return (
      <Pressable accessibilityRole="button" onPress={() => event.id && onOpen(event.id)}>
        {body}
      </Pressable>
    );
  return body;
});

function Tools({
  pull,
  query,
  unresolved,
  onQuery,
  onUnresolved,
}: {
  pull: PullRequest;
  query: string;
  unresolved: boolean;
  onQuery: (query: string) => void;
  onUnresolved: () => void;
}) {
  const { t } = useText();
  const hasUnresolved = (pull.threads ?? []).some((thread) => !thread.resolved);
  return (
    <View className="gap-2 px-5 py-2">
      <SheetFormField
        label={t("pulls.search")}
        hideLabel
        placeholder={t("pulls.search")}
        appearance="soft"
        value={query}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={onQuery}
      />
      {hasUnresolved ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: unresolved }}
          className="min-h-11 justify-center"
          onPress={onUnresolved}
        >
          <Typography.Paragraph className={unresolved ? "font-medium" : "text-muted"} style={typeScale.preview}>
            {t("pulls.unresolved")}
          </Typography.Paragraph>
        </Pressable>
      ) : null}
    </View>
  );
}

type ReviewDraft = { body: string; setBody: (value: string) => void; clearSent: () => void };

function ThreadRow({
  thread,
  body,
  setBody,
  clearSent,
  onReview,
  canReview,
}: ReviewDraft & {
  thread: Extract<ChangeRow, { kind: "thread" }>["thread"];
  onReview: (action: PullReview) => Promise<boolean>;
  canReview: boolean;
}) {
  const { t, format } = useText();
  const root = thread.comments[0]?.id;
  return (
    <View className="mx-5 mb-2 gap-2 rounded-2xl bg-control px-3 py-2">
      {thread.comments.map((comment) => (
        <View key={comment.id} className="gap-1">
          <Typography.Paragraph className="text-muted" style={typeScale.caption}>
            {comment.author} · {formatUpdatedAt(comment.at, format)}
          </Typography.Paragraph>
          <Typography.Paragraph style={typeScale.preview}>{comment.body}</Typography.Paragraph>
        </View>
      ))}
      {canReview ? (
        <>
          <Pressable
            accessibilityRole="button"
            className="min-h-11 justify-center"
            onPress={() => onReview({ action: thread.resolved ? "unresolve" : "resolve", id: thread.id })}
          >
            <Typography.Paragraph className="font-medium" style={typeScale.preview}>
              {thread.resolved ? t("pulls.reopenThread") : t("pulls.resolveThread")}
            </Typography.Paragraph>
          </Pressable>
          <SheetFormField
            label={t("pulls.reply")}
            hideLabel
            placeholder={t("pulls.reply")}
            appearance="soft"
            value={body}
            onChangeText={setBody}
            onSubmitEditing={async () => {
              const text = body.trim();
              if (!root || !text) return;
              if (await onReview({ action: "reply", id: root, body: text })) clearSent();
            }}
          />
        </>
      ) : null}
    </View>
  );
}

function NoteRow({
  row,
  body,
  setBody,
  clearSent,
  onReview,
}: ReviewDraft & {
  row: Extract<ChangeRow, { kind: "note" }>;
  onReview: (action: PullReview) => Promise<boolean>;
}) {
  const { t } = useText();
  const { line } = row;
  if (!line.number || !line.side) return null;
  return (
    <View className="px-5 py-2">
      <SheetFormField
        label={t("pulls.lineComment")}
        placeholder={t("pulls.lineComment")}
        appearance="soft"
        value={body}
        multiline
        onChangeText={setBody}
      />
      <Pressable
        accessibilityRole="button"
        disabled={!body.trim()}
        className="min-h-11 justify-center"
        onPress={async () => {
          const text = body.trim();
          if (!text || !line.number || !line.side) return;
          if (await onReview({ action: "line", path: row.file.path, line: line.number, side: line.side, body: text })) {
            clearSent();
          }
        }}
      >
        <Typography.Paragraph className="font-medium" style={typeScale.preview}>
          {t("pulls.send")}
        </Typography.Paragraph>
      </Pressable>
    </View>
  );
}

const REVIEW_KINDS = [
  ["APPROVE", "pulls.approve"],
  ["REQUEST_CHANGES", "pulls.requestChanges"],
  ["COMMENT", "pulls.reviewComment"],
] as const;

function ReviewRow({
  event,
  onEvent,
  body,
  setBody,
  clearSent,
  onReview,
}: ReviewDraft & {
  event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT";
  onEvent: (event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT") => void;
  onReview: (action: PullReview) => Promise<boolean>;
}) {
  const { t } = useText();
  const ready = event === "APPROVE" || body.trim().length > 0;
  return (
    <View className="gap-2 px-5 py-3">
      <View className="flex-row flex-wrap gap-2">
        {REVIEW_KINDS.map(([kind, label]) => (
          <Pressable
            key={kind}
            accessibilityRole="button"
            accessibilityState={{ selected: event === kind }}
            className="min-h-11 justify-center px-2"
            onPress={() => onEvent(kind)}
          >
            <Typography.Paragraph className={event === kind ? "font-medium" : "text-muted"} style={typeScale.preview}>
              {t(label)}
            </Typography.Paragraph>
          </Pressable>
        ))}
      </View>
      <SheetFormField
        label={t("pulls.reviewBody")}
        placeholder={t("pulls.reviewBody")}
        appearance="soft"
        value={body}
        multiline
        onChangeText={setBody}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !ready }}
        disabled={!ready}
        className="min-h-11 justify-center"
        onPress={async () => {
          if (!ready) return;
          if (await onReview({ action: "submit", event, body: body.trim() })) clearSent();
        }}
      >
        <Typography.Paragraph className="font-medium" style={typeScale.preview}>
          {t("pulls.send")}
        </Typography.Paragraph>
      </Pressable>
    </View>
  );
}
