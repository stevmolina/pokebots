import type { SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { addressChip, type PeopleChip } from "./shared-room";

export function roomInviteDraft(chips: readonly PeopleChip[], text: string): PeopleChip[] {
  const typed = addressChip(text);
  return typed && !chips.some((chip) => chip.key === typed.key) ? [...chips, typed] : [...chips];
}

/** Each failed recipient keeps its original display name and its contact or address. */
export function roomInviteFailures(people: readonly PeopleChip[], failures: NonNullable<SharedRoomsResult["failed"]>) {
  const byValue = new Map(
    people.map((chip) => ["contactId" in chip.invitee ? chip.invitee.contactId : chip.invitee.address, chip]),
  );
  return failures.map(({ value, reason }) => ({
    chip: byValue.get(value),
    label: byValue.get(value)?.label ?? value,
    reason,
  }));
}
