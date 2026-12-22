import type { SharedRoomContact, SharedRoomInvitee, SharedRoomInviteFailure } from "@pokebots/contracts/shared-rooms";
import type { AppTextKey } from "@pokebots/i18n";
import { Button, Field, IconButton, Input, Listbox, UserAvatar, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

export interface PersonChip {
  key: string;
  label: string;
  invitee: SharedRoomInvitee;
  /** Why this person got no invitation. */
  failure?: SharedRoomInviteFailure;
}

const FAILURE_KEYS = {
  "not-found": "sharedRooms.failure.notFound",
  "already-member": "sharedRooms.failure.alreadyMember",
  self: "sharedRooms.failure.self",
  limit: "sharedRooms.failure.limit",
  failed: "sharedRooms.failure.failed",
} as const satisfies Record<SharedRoomInviteFailure, AppTextKey>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const ALIAS = /^@[a-z0-9][a-z0-9_-]{2,23}$/iu;
const CODE = /^[a-z0-9]{4}-[a-z0-9]{4}$/iu;
/** What separates two addresses in pasted text. */
const SEPARATORS = /[\s,;]+/u;

/** Whether a typed text can name a person: an email, or with `handles` an @alias or an ID. */
function validAddress(text: string, handles: boolean): boolean {
  return EMAIL.test(text) || (handles && (ALIAS.test(text) || CODE.test(text)));
}

export function addressChip(address: string): PersonChip {
  return { key: address.toLowerCase(), label: address, invitee: { address } };
}

export interface PeopleFieldProps {
  people: PersonChip[];
  onChange: (people: PersonChip[]) => void;
  /** Known people that match what is typed. */
  contacts: SharedRoomContact[];
  onQuery: (query: string) => void;
  /** The service takes aliases and IDs, not only email. */
  handles: boolean;
  text: string;
  onText: (text: string) => void;
  ref?: (element: HTMLInputElement) => void;
}

/**
 * Who to invite, as chips. A person types an @alias, an ID or an email, or takes a contact from the
 * list. Enter, a comma and leaving the field add what is typed; Backspace in an empty field removes
 * the last chip.
 */
export function PeopleField(props: PeopleFieldProps) {
  const { t } = useText();
  const listId = createUniqueId();
  const [focused, setFocused] = createSignal(false);
  const [active, setActive] = createSignal(-1);
  const [invalid, setInvalid] = createSignal(false);
  let input: HTMLInputElement | undefined;

  const suggestions = () => {
    const chosen = new Set(props.people.map((person) => person.key));
    return props.contacts.filter((contact) => !chosen.has(contact.id)).slice(0, 5);
  };
  /** A list that opens on focus alone would cover the fields below, so it waits for typed text. */
  const listOpen = () => focused() && props.text.trim() !== "" && suggestions().length > 0;

  /** The highlighted contact is the selected option, so the list marks it for a screen reader. */
  const activeValue = createMemo(() => {
    const contact = suggestions()[active()];
    return new Set(contact ? [contact.id] : []);
  });

  createEffect(
    () => props.text,
    () => {
      setActive(-1);
    },
  );

  function add(chips: PersonChip[]) {
    const next = [...props.people];
    for (const chip of chips) if (!next.some((person) => person.key === chip.key)) next.push(chip);
    props.onChange(next);
  }

  /** Makes chips from typed text. False when a part cannot name a person; that part stays. */
  function commit(text: string): boolean {
    const parts = text.split(SEPARATORS).filter(Boolean);
    const good = parts.filter((part) => validAddress(part, props.handles));
    const bad = parts.filter((part) => !validAddress(part, props.handles));
    if (good.length) add(good.map(addressChip));
    props.onText(bad.join(" "));
    setInvalid(bad.length > 0);
    return bad.length === 0;
  }

  function choose(contact: SharedRoomContact) {
    add([
      {
        key: contact.id,
        label: contact.handle ? `@${contact.handle}` : contact.name,
        invitee: { contactId: contact.id },
      },
    ]);
    props.onText("");
    setInvalid(false);
    input?.focus();
  }

  function keyDown(event: KeyboardEvent) {
    if (event.isComposing) return;
    const list = suggestions();
    if (listOpen() && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) =>
        current < 0 && step < 0 ? list.length - 1 : (current + step + list.length) % list.length,
      );
    } else if (event.key === "Enter" || event.key === ",") {
      const picked = listOpen() ? list[active()] : undefined;
      if (picked) {
        event.preventDefault();
        choose(picked);
      } else if (props.text.trim()) {
        event.preventDefault();
        commit(props.text);
      } else if (event.key === ",") event.preventDefault();
    } else if (event.key === "Backspace" && !props.text && props.people.length) {
      event.preventDefault();
      props.onChange(props.people.slice(0, -1));
    } else if (event.key === "Escape" && listOpen()) {
      event.preventDefault();
      event.stopPropagation();
      setFocused(false);
    }
  }

  const failures = () => props.people.filter((person) => person.failure);
  const error = () => {
    if (invalid()) return t(props.handles ? "sharedRooms.invalidPerson" : "sharedRooms.invalidEmail");
    if (!failures().length) return undefined;
    return (
      <For each={failures()}>
        {(person) => (
          <span class="shared-people-failure">
            <bdi>{person.label}</bdi>: {t(FAILURE_KEYS[person.failure ?? "failed"])}
          </span>
        )}
      </For>
    );
  };

  return (
    <Field label={t("sharedRooms.people")} error={error()}>
      <div
        class="shared-people"
        data-invalid={invalid() || failures().length ? "" : undefined}
        onPointerDown={(event) => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          input?.focus();
        }}
      >
        <For each={props.people}>
          {(person) => (
            <span class="shared-chip" data-invalid={person.failure ? "" : undefined}>
              <bdi class="shared-chip-label">{person.label}</bdi>
              <IconButton
                size="icon-xs"
                variant="ghost"
                type="button"
                label={t("sharedRooms.removePerson", { name: person.label })}
                onClick={() => {
                  props.onChange(props.people.filter((other) => other.key !== person.key));
                  input?.focus();
                }}
              >
                <X />
              </IconButton>
            </span>
          )}
        </For>
        <Input
          ref={(element: HTMLInputElement) => {
            input = element;
            props.ref?.(element);
          }}
          class="shared-people-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listOpen() ? "true" : "false"}
          aria-controls={listId}
          aria-activedescendant={listOpen() && active() >= 0 ? `${listId}-${active()}` : undefined}
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          dir="auto"
          placeholder={
            props.people.length
              ? ""
              : t(props.handles ? "sharedRooms.peoplePlaceholder" : "sharedRooms.peoplePlaceholderEmail")
          }
          value={props.text}
          onValueChange={(text) => {
            setInvalid(false);
            props.onText(text);
            props.onQuery(text.trim().replace(/^@/u, ""));
          }}
          onKeyDown={keyDown}
          onPaste={(event: ClipboardEvent) => {
            const pasted = event.clipboardData?.getData("text") ?? "";
            if (pasted.split(SEPARATORS).filter(Boolean).length < 2) return;
            event.preventDefault();
            commit(`${props.text} ${pasted}`);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (props.text.trim()) commit(props.text);
          }}
        />
      </div>
      <Listbox.Root<SharedRoomContact>
        as="div"
        id={listId}
        class="shared-suggestions"
        aria-label={t("sharedRooms.suggestions")}
        hidden={!listOpen()}
        options={listOpen() ? suggestions() : []}
        optionValue={(contact) => contact.id}
        optionTextValue={(contact) => contact.name}
        selectionMode="single"
        disallowEmptySelection={true}
        allowDuplicateSelectionEvents={true}
        // The input keeps the focus and owns the keys; the list is a part of the combobox.
        shouldUseVirtualFocus={true}
        shouldSelectOnPressUp={true}
        value={activeValue()}
        onChange={(keys) => {
          const contact = suggestions().find((candidate) => keys.has(candidate.id));
          if (contact) choose(contact);
        }}
        renderItem={(item) => {
          const contact = item.rawValue;
          const index = () => suggestions().findIndex((candidate) => candidate.id === item.key);
          return (
            <Listbox.Item
              as={Button}
              item={item}
              variant="ghost"
              type="button"
              id={`${listId}-${index()}`}
              class="shared-suggestion"
              tabindex={-1}
              // The input must keep focus, or leaving it would add the typed text first.
              onPointerDown={(event: PointerEvent) => event.preventDefault()}
              // A move, not an enter: a list that opens under a resting pointer must not take over Enter.
              onPointerMove={() => setActive(index())}
            >
              <UserAvatar class="shared-avatar" user={{ name: contact.name, email: "", avatarUrl: null }} decorative />
              <bdi class="shared-suggestion-name">{contact.name}</bdi>
              <Show when={contact.handle}>
                <span class="shared-suggestion-handle" dir="ltr">
                  @{contact.handle}
                </span>
              </Show>
            </Listbox.Item>
          );
        }}
      />
    </Field>
  );
}
