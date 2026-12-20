import type { AgentTask } from "@pokebots/contracts/ipc";
import { Typography } from "heroui-native";
import { memo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { BloubAvatar } from "@/features/agents/components/bloub-avatar";
import { chatStatus, chatStopped } from "@/features/servers/model/agent-task-text";
import type { TaskChat } from "@/features/workspace/model/chats";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { type MenuAction, type MenuComponentRef, MenuView } from "@/shared/components/menu-view";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid, longPressDelay } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

const AVATAR_SIZE = 36;
/** Marks the place of the status in the translated line, so the status can have its own color. */
const STATUS_MARK = "⁣";

function rowMetaLine(
  t: ReturnType<typeof useText>["t"],
  quiet: boolean,
  agent: MobileAgent | undefined,
  serverName: string | undefined,
  when: string,
): string {
  if (!agent) {
    return quiet
      ? t("mobile.server.threads.rowMetaQuietOnly", { when })
      : t("mobile.server.threads.rowMetaTimeOnly", { status: STATUS_MARK, when });
  }
  const name = agent.name;
  if (quiet) {
    return serverName
      ? t("mobile.server.threads.rowMetaQuietServer", { agent: name, server: serverName, when })
      : t("mobile.server.threads.rowMetaQuiet", { agent: name, when });
  }
  return serverName
    ? t("mobile.server.threads.rowMetaTimeServer", { agent: name, server: serverName, status: STATUS_MARK, when })
    : t("mobile.server.threads.rowMetaTime", { agent: name, status: STATUS_MARK, when });
}

interface TaskListRowProps {
  /** A side thread, with its state from the shared rule. */
  chat: TaskChat;
  agent?: MobileAgent;
  /** The server name, when the list shows threads of more than one server. */
  serverName?: string;
  onPress: (task: AgentTask) => void;
  /** The thread's actions, which a long press on the row opens. */
  menu?: { actions: MenuAction[]; onAction: (task: AgentTask, id: string) => void };
  /**
   * The width of the row's slot, when the list knows it. Then the row does not measure its slot
   * and does not render a second time before it shows the menu.
   */
  slotWidth?: number;
}

/**
 * One side thread as the Tasks screen and the search show it: the agent, the title, and a line with the
 * agent, the state of the shared rule and the time. Without `agent`, the screen of one agent, the row
 * leaves out the avatar and the name. A thread that works shows what it does now, one that waits says
 * for what, and a failure that the person did not see is bold red with a dot in the same color. An
 * answered thread and a settled one stay quiet: the agent and the time, with a dot only while unread.
 *
 * The row renders again only when its data changes. The menu actions are new arrays on each render
 * of the screen, so the row compares their content.
 */
export const TaskListRow = memo(
  TaskListRowContent,
  (previous, next) =>
    previous.chat.task === next.chat.task &&
    previous.chat.phase === next.chat.phase &&
    previous.chat.state === next.chat.state &&
    previous.chat.wait === next.chat.wait &&
    previous.agent === next.agent &&
    previous.serverName === next.serverName &&
    previous.onPress === next.onPress &&
    previous.slotWidth === next.slotWidth &&
    sameMenu(previous.menu, next.menu),
);

function TaskListRowContent({ chat, agent, serverName, onPress, menu, slotWidth }: TaskListRowProps) {
  const { t, format } = useText();
  const { theme } = useUniwind();
  const menuRef = useRef<MenuComponentRef | null>(null);
  // The iOS menu host takes the size of its content, so the row gets the width of its slot.
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const width = slotWidth ?? measuredWidth;
  const { task, state } = chat;
  const status = chatStatus(chat, t) ?? t("mobile.server.threads.state.new");
  const when = formatUpdatedAt(task.closedAt ?? task.updatedAt, format);
  // An answer says nothing new: the dot or the group already says whether the person read it.
  const quiet = state === "settled" || chat.phase === "done";
  const line = rowMetaLine(t, quiet, agent, serverName, when);
  const [before = "", after = ""] = line.split(STATUS_MARK);
  const [danger, accent] = useCSSVariable(["--openbot-danger-text", "--openbot-accent"]);
  // Only a failure, a stop or a limit that the person did not see colors its state.
  const mark = chatStopped(chat) ? String(danger) : null;
  const dot = mark ?? (state === "doneUnread" || state === "working" || chat.wait ? String(accent) : null);
  const menuItems = menu ? leafActions(menu.actions) : [];
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("mobile.chat.threads.open", { title: task.title, status })}
      accessibilityActions={menuItems.map((action) => ({ name: action.id, label: action.title }))}
      onAccessibilityAction={(event) => menu?.onAction(task, event.nativeEvent.actionName)}
      className="flex-row items-center gap-3 px-5 py-2.5"
      style={({ pressed }) => ({ width: menu ? width : undefined, opacity: pressed ? 0.58 : 1 })}
      onPress={() => {
        void haptics.selection();
        onPress(task);
      }}
      // The native context menu does not cancel this touch. Without a long-press handler, lifting the
      // finger after the menu opens counts as a tap. Android opens its menu from the row.
      delayLongPress={longPressDelay}
      onLongPress={
        menu
          ? () => {
              void haptics.longPress();
              if (isAndroid) menuRef.current?.show();
            }
          : undefined
      }
    >
      {agent ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <BloubAvatar
            agentId={agent.id}
            serverId={agent.serverId}
            hue={agent.avatarHue}
            color={agent.avatarColor}
            seed={agent.avatarSeed}
            size={AVATAR_SIZE}
            animateIdle={false}
          />
        </View>
      ) : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <Typography.Paragraph
          className={state === "settled" ? "font-medium text-muted" : "font-medium"}
          numberOfLines={1}
          style={typeScale.body}
        >
          {task.title}
        </Typography.Paragraph>
        <Typography.Paragraph className="text-muted" numberOfLines={1} style={typeScale.caption}>
          {quiet ? (
            line
          ) : (
            <>
              {before}
              <Typography.Paragraph
                className={mark ? "font-semibold" : "text-muted"}
                style={[typeScale.caption, mark ? { color: mark } : null]}
              >
                {status}
              </Typography.Paragraph>
              {/* As the design: the time after the state has the color of the state too. */}
              {mark ? (
                <Typography.Paragraph style={[typeScale.caption, { color: mark }]}>{after}</Typography.Paragraph>
              ) : (
                after
              )}
            </>
          )}
        </Typography.Paragraph>
      </View>
      {dot ? (
        <View
          className="size-4 items-center justify-center"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View className="size-2 rounded-full" style={{ backgroundColor: dot }} />
        </View>
      ) : null}
    </Pressable>
  );
  if (!menu) return row;
  // The iOS menu host keeps the size of the content that it first measures. Until the slot has a
  // width, the row lays out without the menu, so a long title does not make the row wider than the slot.
  // When the list gives the width of the slot, the row does not measure it.
  return (
    <View onLayout={slotWidth === undefined ? (event) => setMeasuredWidth(event.nativeEvent.layout.width) : undefined}>
      {width === undefined ? (
        row
      ) : (
        <MenuView
          {...(isAndroid
            ? { ref: menuRef, colorScheme: theme === "dark" ? ("dark" as const) : ("light" as const) }
            : null)}
          shouldOpenOnLongPress
          actions={menu.actions}
          onPressAction={(event) => menu.onAction(task, event.nativeEvent.event)}
        >
          {row}
        </MenuView>
      )}
    </View>
  );
}

/** The same menu: the same handler and the same actions, also when the arrays are new. */
function sameMenu(previous: TaskListRowProps["menu"], next: TaskListRowProps["menu"]): boolean {
  if (!previous || !next) return previous === next;
  return previous.onAction === next.onAction && JSON.stringify(previous.actions) === JSON.stringify(next.actions);
}

/** The actions that run, with the actions of each inline group, for VoiceOver and TalkBack. */
function leafActions(actions: readonly MenuAction[]): { id: string; title: string }[] {
  return actions.flatMap((action) =>
    action.subactions
      ? leafActions(action.subactions)
      : action.attributes?.disabled || action.attributes?.hidden
        ? []
        : [{ id: action.id ?? action.title, title: action.title }],
  );
}
