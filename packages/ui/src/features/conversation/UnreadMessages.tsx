import { Button, Check } from "@pokebots/ui";
import { untrack } from "solid-js";
import { useText } from "../../text";
import { newMessagesLabel, preferredMessageScrollBehavior } from "./MessageNavigation";

export interface UnreadMessagesChipProps {
  count: number;
  busy?: boolean | undefined;
  onJumpToUnread: () => void;
  onMarkRead: () => void;
}

/**
 * Compact header pill for unread messages above the fold: clicking the count jumps to the unread
 * divider, and the check button marks the conversation read.
 */
export function UnreadMessagesChip(props: UnreadMessagesChipProps) {
  const { t } = useText();
  const shortLabel = () => t("chat.newMessages.short", { count: props.count });
  const fullLabel = () => newMessagesLabel(props.count, t);
  const markReadLabel = () => (props.busy ? t("chat.unread.marking") : t("chat.unread.markRead"));
  return (
    <div class="unread-messages-chip" role="status" aria-label={fullLabel()}>
      <Button
        variant="ghost"
        size="sm"
        class="unread-messages-chip-jump"
        type="button"
        aria-label={t("chat.newMessages.jump", { count: props.count })}
        title={t("chat.newMessages.jump", { count: props.count })}
        data-cuelume-tap="navigate"
        onClick={props.onJumpToUnread}
      >
        {shortLabel()}
      </Button>
      <span class="unread-messages-chip-divider" aria-hidden="true" />
      <Button
        variant="ghost"
        size="icon-sm"
        class="unread-messages-chip-mark-read"
        type="button"
        aria-label={markReadLabel()}
        title={markReadLabel()}
        disabled={props.busy}
        onClick={props.onMarkRead}
      >
        <Check class="unread-messages-chip-icon" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function UnreadMessagesBanner(props: {
  count: number;
  busy?: boolean;
  onJumpToUnread: () => void;
  onMarkRead: () => void;
}) {
  const { t } = useText();
  const label = () => newMessagesLabel(props.count, t);
  return (
    <div class="unread-messages-banner" role="status" aria-label={label()}>
      <Button
        variant="ghost"
        class="unread-messages-jump"
        type="button"
        aria-label={t("chat.newMessages.jump", { count: props.count })}
        data-cuelume-tap="navigate"
        onClick={props.onJumpToUnread}
      >
        {label()}
      </Button>
      <Button
        variant="ghost"
        class="unread-messages-mark-read"
        type="button"
        disabled={props.busy}
        onClick={props.onMarkRead}
      >
        <span class="unread-messages-mark-read-label">
          {props.busy ? t("chat.unread.marking") : t("chat.unread.markRead")}
        </span>
      </Button>
    </div>
  );
}

export function UnreadMessagesDivider(props: {
  elementRef?: (element: HTMLDivElement) => void;
  /** Asked once, when the line shows: true when it marks a new place, and then it animates in. */
  animateIn?: (() => boolean) | undefined;
}) {
  const { t } = useText();
  const arrives = untrack(() => props.animateIn?.() === true);
  return (
    <div class="unread-messages-divider" data-arrive={arrives ? "" : undefined} ref={props.elementRef}>
      <hr aria-label={t("chat.unread.dividerLabel")} />
      <span>{t("chat.unread.dividerBadge")}</span>
      <hr />
    </div>
  );
}

export function scrollToUnreadBoundary(
  scrollElement: HTMLElement,
  boundary: HTMLElement,
  behavior: ScrollBehavior = preferredMessageScrollBehavior(),
): void {
  const top =
    boundary.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop;
  scrollElement.scrollTo({ top: Math.max(0, top), behavior });
}

export function unreadMessagesDividerIsVisible(scrollElement: HTMLElement, divider: HTMLElement): boolean {
  if (!divider.isConnected) return false;
  const scrollBounds = scrollElement.getBoundingClientRect();
  const dividerBounds = divider.getBoundingClientRect();
  return dividerBounds.bottom > scrollBounds.top && dividerBounds.top < scrollBounds.bottom;
}
