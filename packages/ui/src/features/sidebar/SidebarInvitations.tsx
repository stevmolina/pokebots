import { For, Show } from "solid-js";
import { Button } from "../../button";
import { useText } from "../../text";
import { ChannelAvatar } from "../channels/ChannelAvatar";
import { useSidebarScope } from "./sidebar-scope";

/** More invitations than this wait behind one "N more" row. */
const SHOWN = 3;

/** Invitations to shared rooms that wait for an answer: chat rows on top of the chat list. */
export function SidebarInvitations() {
  const { props } = useSidebarScope();
  const { t } = useText();
  const invitations = () => props.sharedRooms?.invitations ?? [];
  const next = () => invitations()[SHOWN];
  return (
    <Show when={invitations().length}>
      <div class="sidebar-invitations">
        <For each={invitations().slice(0, SHOWN)}>
          {(invitation) => (
            <Button
              variant="ghost"
              type="button"
              class="sidebar-chat-row"
              data-unread=""
              aria-label={`${invitation.roomName}. ${t("sharedRooms.invitedBy", { name: invitation.fromName })}`}
              onClick={() => props.sharedRooms?.onOpenInvitation(invitation.id)}
            >
              <span class="sidebar-chat-avatar">
                <ChannelAvatar members={[]} agents={props.agents} layout="cluster" />
              </span>
              <span class="sidebar-chat-copy" aria-hidden="true">
                <strong class="sidebar-chat-name">{invitation.roomName}</strong>
                <span class="sidebar-chat-preview">{t("sharedRooms.invitedBy", { name: invitation.fromName })}</span>
              </span>
              <span class="sidebar-chat-unread" aria-hidden="true" />
            </Button>
          )}
        </For>
        <Show when={next()}>
          {(invitation) => (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              class="sidebar-invitations-more"
              onClick={() => props.sharedRooms?.onOpenInvitation(invitation().id)}
            >
              {t("sharedRooms.moreInvitations", { count: invitations().length - SHOWN })}
            </Button>
          )}
        </Show>
      </div>
    </Show>
  );
}
