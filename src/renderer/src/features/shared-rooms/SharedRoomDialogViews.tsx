import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type {
  SharedRoomGuests,
  SharedRoomInvitee,
  SharedRoomMe,
  SharedRoomsResult,
} from "@pokebots/contracts/shared-rooms";
import {
  Alert,
  AlertDescription,
  Button,
  CopyButton,
  Dialog,
  Field,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  X,
} from "@pokebots/ui";
import { RoomsIdentity } from "@pokebots/ui/features/shared-rooms/RoomsIdentity";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, createUniqueId, Show } from "solid-js";
import { addressChip, PeopleField, type PeopleFieldProps, type PersonChip } from "./PeopleField";
import { type RoomBot, RoomBotPicker } from "./RoomBotPicker";

export interface RoomServer {
  id: string;
  name: string;
}

/** The server that takes the new chat. Shows only with more than one of my own servers. */
export interface RoomServerChoice {
  servers: RoomServer[];
  serverId: string;
  onChange: (serverId: string) => void;
}

/** What the sign-in notice stands on: shown instead of an action that cannot work yet. */
export type SignInNotice = (() => JSX.Element) | undefined;

interface DialogFrameProps {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  error: string;
  signIn?: SignInNotice;
  children: JSX.Element;
}

function RoomDialog(props: DialogFrameProps) {
  const { t } = useText();
  let content: HTMLElement | undefined;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="channel-dialog-backdrop">
          <Dialog.Content
            class="channel-create-dialog"
            // The first field takes the focus, not the close button.
            onOpenAutoFocus={(event) => {
              const field = content?.querySelector<HTMLInputElement>(".shared-dialog-form input:not([type=checkbox])");
              if (!field) return;
              event.preventDefault();
              field.focus();
            }}
            ref={(element: HTMLElement) => {
              content = element;
            }}
          >
            <header class="channel-dialog-header">
              <Dialog.Title class="shared-dialog-title">
                <bdi>{props.title}</bdi>
              </Dialog.Title>
              <IconButton label={t("common.close")} variant="ghost" onClick={props.onClose}>
                <X />
              </IconButton>
            </header>
            <form
              class="channel-create-form shared-dialog-form"
              novalidate
              onSubmit={(event) => {
                event.preventDefault();
                props.onSubmit();
              }}
            >
              <Show when={props.signIn} keyed>
                {(signIn) => <div class="shared-block">{signIn()}</div>}
              </Show>
              <Show when={props.error}>
                <Alert tone="danger" role="alert">
                  <AlertDescription>{props.error}</AlertDescription>
                </Alert>
              </Show>
              {props.children}
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** One request at a time, with the words of the host when it fails. */
function createRequest() {
  const { t, errorMessage } = useText();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  async function run(action: () => Promise<void>) {
    if (busy()) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause, t("sharedRooms.failed")));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function ServerField(props: RoomServerChoice) {
  const { t } = useText();
  const labelId = createUniqueId();
  const name = (id: string) => props.servers.find((server) => server.id === id)?.name ?? "";
  return (
    <Show when={props.servers.length > 1}>
      <div class="shared-block shared-row">
        <span id={labelId} class="shared-row-label">
          {t("sharedRooms.server")}
        </span>
        <Select<string>
          options={props.servers.map((server) => server.id)}
          value={props.serverId}
          onChange={(value) => {
            if (value && value !== props.serverId) props.onChange(value);
          }}
          itemComponent={(item) => <SelectItem item={item.item}>{name(item.item.rawValue)}</SelectItem>}
        >
          <SelectTrigger size="sm" aria-labelledby={labelId}>
            <SelectValue<string>>{(state) => name(state.selectedOption() ?? "")}</SelectValue>
          </SelectTrigger>
          <SelectContent />
        </Select>
      </div>
    </Show>
  );
}

/** My bots for the room and what others may ask of them. */
function createBots(initial: () => string[]) {
  const [chosen, setChosen] = createSignal(initial());
  const [guests, setGuests] = createSignal<SharedRoomGuests>("answer");
  return { chosen, setChosen, guests, setGuests };
}

/** The people field's own state: chips, what is typed, and what is typed but not yet a chip. */
function createPeople(initial: () => PersonChip[]) {
  const [people, setPeople] = createSignal(initial());
  const [text, setText] = createSignal("");
  let input: HTMLInputElement | undefined;
  /** Adds what is still typed, as leaving the field does. Null when it names nobody. */
  function invitees(): SharedRoomInvitee[] | null {
    if (text().trim()) input?.blur();
    return text().trim() ? null : people().map((person) => person.invitee);
  }
  return {
    people,
    setPeople,
    text,
    setText,
    invitees,
    ref: (element: HTMLInputElement) => {
      input = element;
    },
  };
}

type ContactsProps = Pick<PeopleFieldProps, "contacts" | "onQuery" | "handles">;

interface BotProps {
  bots: RoomBot[];
  server: RoomServerChoice;
}

export function CreateRoomDialogView(
  props: ContactsProps &
    BotProps & {
      initialAgentIds: string[];
      signIn?: SignInNotice;
      onCreate: (
        name: string,
        people: SharedRoomInvitee[],
        agentIds: string[],
        guests: SharedRoomGuests,
      ) => Promise<void>;
      onJoinLink: (link: string, agentIds: string[], guests: SharedRoomGuests) => Promise<void>;
      onClose: () => void;
    },
) {
  const { t } = useText();
  const [name, setName] = createSignal("");
  const [link, setLink] = createSignal("");
  const [joining, setJoining] = createSignal(false);
  const request = createRequest();
  const bots = createBots(() => props.initialAgentIds);
  const people = createPeople(() => []);
  createEffect(
    () => props.server.serverId,
    (_serverId, previous) => {
      // Another server has other bots.
      if (previous !== undefined) bots.setChosen([]);
    },
  );
  const ready = () => !props.signIn && !request.busy() && (joining() ? link().trim() : name().trim()) !== "";

  function submit() {
    if (!ready()) return;
    if (joining()) {
      void request.run(() => props.onJoinLink(link().trim(), bots.chosen(), bots.guests()));
      return;
    }
    const invitees = people.invitees();
    if (invitees) void request.run(() => props.onCreate(name().trim(), invitees, bots.chosen(), bots.guests()));
  }

  return (
    <RoomDialog
      title={t(joining() ? "sharedRooms.joinWithLink" : "sharedRooms.new")}
      onClose={props.onClose}
      onSubmit={submit}
      error={request.error()}
      signIn={props.signIn}
    >
      <Show
        when={joining()}
        fallback={
          <>
            <Field label={t("sharedRooms.name")}>
              <Input size="lg" dir="auto" maxlength={INPUT_LIMITS.agentName} value={name()} onValueChange={setName} />
            </Field>
            <PeopleField
              people={people.people()}
              onChange={people.setPeople}
              text={people.text()}
              onText={people.setText}
              ref={people.ref}
              contacts={props.contacts}
              onQuery={props.onQuery}
              handles={props.handles}
            />
          </>
        }
      >
        <Field label={t("sharedRooms.link")}>
          <Input size="lg" dir="ltr" autocomplete="off" value={link()} onValueChange={setLink} />
        </Field>
      </Show>
      <RoomBotPicker
        bots={props.bots}
        chosen={bots.chosen()}
        onChange={bots.setChosen}
        guests={bots.guests()}
        onGuests={bots.setGuests}
      />
      <ServerField {...props.server} />
      <footer class="channel-editor-footer">
        <Button variant="ghost" size="sm" type="button" onClick={() => setJoining((value) => !value)}>
          {t(joining() ? "common.back" : "sharedRooms.joinWithLink")}
        </Button>
        <Button type="submit" disabled={!ready()}>
          {t(joining() ? "sharedRooms.join" : "sharedRooms.create")}
        </Button>
      </footer>
    </RoomDialog>
  );
}

/** Accepting an invitation, or bringing a room of my account to this server. */
export function JoinRoomDialogView(
  props: BotProps & {
    roomName: string;
    /** Who invites. Absent for a room that is mine already. */
    from?: string | undefined;
    signIn?: SignInNotice;
    onJoin: (agentIds: string[], guests: SharedRoomGuests) => Promise<void>;
    onDecline?: (() => Promise<void>) | undefined;
    onClose: () => void;
  },
) {
  const { t } = useText();
  const request = createRequest();
  const bots = createBots(() => []);
  createEffect(
    () => props.server.serverId,
    (_serverId, previous) => {
      if (previous !== undefined) bots.setChosen([]);
    },
  );
  return (
    <RoomDialog
      title={props.roomName}
      onClose={props.onClose}
      onSubmit={() => {
        if (!props.signIn) void request.run(() => props.onJoin(bots.chosen(), bots.guests()));
      }}
      error={request.error()}
      signIn={props.signIn}
    >
      <Show when={props.from}>
        {(from) => (
          <Text class="shared-block shared-lead" variant="body-sm">
            {t("sharedRooms.invitedToRoom", { name: from() })}
          </Text>
        )}
      </Show>
      <RoomBotPicker
        bots={props.bots}
        chosen={bots.chosen()}
        onChange={bots.setChosen}
        guests={bots.guests()}
        onGuests={bots.setGuests}
      />
      <ServerField {...props.server} />
      <Text class="shared-block" tone="muted" variant="body-sm">
        {t("sharedRooms.privacy")}
      </Text>
      <footer class="channel-editor-footer shared-footer-actions">
        <Show when={props.onDecline}>
          {(decline) => (
            <Button variant="ghost" type="button" disabled={request.busy()} onClick={() => void request.run(decline())}>
              {t("sharedRooms.decline")}
            </Button>
          )}
        </Show>
        <Button type="submit" disabled={request.busy() || Boolean(props.signIn)}>
          {t("sharedRooms.join")}
        </Button>
      </footer>
    </RoomDialog>
  );
}

export function InvitePeopleDialogView(
  props: ContactsProps & {
    /** People who got no invitation when the room was made. */
    failed: NonNullable<SharedRoomsResult["failed"]>;
    me: SharedRoomMe | null;
    signIn?: SignInNotice;
    /** Who got no invitation. Nothing when the account signed out: the dialog then shows the sign-in. */
    onInvite: (people: SharedRoomInvitee[]) => Promise<SharedRoomsResult["failed"]>;
    /** A new invite link of the room. Nothing when the account signed out. */
    onLink: () => Promise<string | undefined>;
    onSaveAlias: (alias: string) => Promise<void>;
    onClose: () => void;
  },
) {
  const { t } = useText();
  const request = createRequest();
  const failedChips = (failed: NonNullable<SharedRoomsResult["failed"]>, previous: PersonChip[]) =>
    failed.map((entry) => {
      const known = previous.find((person) =>
        "contactId" in person.invitee
          ? person.invitee.contactId === entry.value
          : person.invitee.address === entry.value,
      );
      return { ...(known ?? addressChip(entry.value)), failure: entry.reason };
    });
  const people = createPeople(() => failedChips(props.failed, []));
  const [link, setLink] = createSignal("");
  const [linkWritten, setLinkWritten] = createSignal(false);

  function submit() {
    const invitees = people.invitees();
    if (!invitees?.length || props.signIn) return;
    void request.run(async () => {
      const sent = people.people();
      const failed = await props.onInvite(invitees);
      if (!failed) return;
      if (failed.length) people.setPeople(failedChips(failed, sent));
      else props.onClose();
    });
  }

  async function copyLink() {
    await request.run(async () => {
      const made = await props.onLink();
      if (!made) return;
      setLink(made);
      // A browser can refuse the clipboard after the wait. The link stays, and one press copies it.
      try {
        await navigator.clipboard.writeText(made);
        setLinkWritten(true);
      } catch {
        setLinkWritten(false);
      }
    });
  }

  return (
    <RoomDialog
      title={t("sharedRooms.addPeople")}
      onClose={props.onClose}
      onSubmit={submit}
      error={request.error()}
      signIn={props.signIn}
    >
      <PeopleField
        people={people.people()}
        onChange={people.setPeople}
        text={people.text()}
        onText={people.setText}
        ref={people.ref}
        contacts={props.contacts}
        onQuery={props.onQuery}
        handles={props.handles}
      />
      <Show when={props.me?.handle || props.me?.code ? props.me : undefined}>
        {(me) => (
          <div class="shared-block shared-identity">
            <span class="shared-row-label">{t("sharedRooms.yourId")}</span>
            <RoomsIdentity me={me()} onSaveAlias={props.onSaveAlias} />
          </div>
        )}
      </Show>
      <footer class="channel-editor-footer">
        <Show
          when={link()}
          fallback={
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={request.busy() || Boolean(props.signIn)}
              onClick={() => void copyLink()}
            >
              {t("sharedRooms.copyLink")}
            </Button>
          }
        >
          {(made) => (
            <CopyButton
              value={made()}
              label={t("sharedRooms.copyLink")}
              copiedLabel={t("sharedRooms.linkCopied")}
              written={linkWritten()}
            />
          )}
        </Show>
        <Button
          type="submit"
          disabled={request.busy() || Boolean(props.signIn) || (!people.people().length && !people.text().trim())}
        >
          {t("sharedRooms.invite")}
        </Button>
      </footer>
    </RoomDialog>
  );
}
