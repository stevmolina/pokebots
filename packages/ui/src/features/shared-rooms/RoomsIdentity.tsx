import type { SharedRoomMe } from "@pokebots/contracts/shared-rooms";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { Button, CopyButton } from "../../button";
import { DropdownMenu } from "../../complex";
import { Input } from "../../form";
import { Check, Copy } from "../../icons";
import { useText } from "../../text";

const ALIAS_RULE = /^[a-z0-9][a-z0-9_-]{2,23}$/u;

interface RoomsIdentityProps {
  me: SharedRoomMe;
  /** Rejects with the words of the host, such as "This alias is taken". */
  onSaveAlias: (alias: string) => Promise<void>;
}

function RoomsIdText(props: { code: string }): JSX.Element {
  const { t } = useText();
  return (
    <span class="rooms-identity-value">
      {t("sharedRooms.yourId")} <bdi dir="ltr">{props.code}</bdi>
    </span>
  );
}

export function RoomsCode(props: { code: string | null | undefined }): JSX.Element {
  const { t } = useText();
  return (
    <Show when={props.code}>
      {(code) => (
        <div class="rooms-identity-row">
          <RoomsIdText code={code()} />
          <CopyButton size="icon-sm" iconOnly label={t("sharedRooms.copyId")} value={code()} />
        </div>
      )}
    </Show>
  );
}

/** Copy is a menu item so the native menu keys reach it. Its parent keys it by the code. */
export function RoomsCodeMenuItem(props: { code: string }): JSX.Element {
  const { t } = useText();
  const [copied, setCopied] = createSignal(false);
  return (
    <DropdownMenu.Item
      closeOnSelect={false}
      aria-label={`${t("sharedRooms.copyId")} ${props.code}`}
      onSelect={() => {
        void navigator.clipboard?.writeText(props.code).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
    >
      <RoomsIdText code={props.code} />
      <span class="ui-menu-trailing">
        <Show when={copied()} fallback={<Copy class="size-4" aria-hidden="true" />}>
          <Check class="size-4" aria-hidden="true" />
        </Show>
      </span>
      <span class="sr-only" aria-live="polite">
        {copied() ? t("common.copied") : ""}
      </span>
    </DropdownMenu.Item>
  );
}

export function RoomsIdentity(props: RoomsIdentityProps): JSX.Element {
  return (
    <div class="rooms-identity">
      <RoomsCode code={props.me.code} />
      <RoomsAlias me={props.me} onSaveAlias={props.onSaveAlias} />
    </div>
  );
}

/** Save the alias in place, including when the editor is already in a dialog. */
export function RoomsAlias(props: RoomsIdentityProps): JSX.Element {
  const { t, errorMessage } = useText();
  const [editing, setEditing] = createSignal(false);
  const [alias, setAlias] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let trigger: HTMLButtonElement | undefined;

  function stop() {
    setEditing(false);
    setError("");
    requestAnimationFrame(() => trigger?.focus());
  }

  async function save() {
    const next = alias().trim().replace(/^@/u, "").toLowerCase();
    if (!ALIAS_RULE.test(next)) {
      setError(t("sharedRooms.aliasRule"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await props.onSaveAlias(next);
      stop();
    } catch (cause) {
      setError(errorMessage(cause, t("sharedRooms.failed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="rooms-identity">
      <Show
        when={editing()}
        fallback={
          <div class="rooms-identity-row">
            <Show when={props.me.handle}>
              {(handle) => (
                <bdi class="rooms-identity-value" dir="ltr">
                  @{handle()}
                </bdi>
              )}
            </Show>
            <Button
              ref={(element) => {
                if (element instanceof HTMLButtonElement) trigger = element;
              }}
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => {
                setAlias(props.me.handle ?? "");
                setEditing(true);
              }}
            >
              {t(props.me.handle ? "sharedRooms.changeAlias" : "sharedRooms.chooseAlias")}
            </Button>
          </div>
        }
      >
        <div class="rooms-identity-row">
          <Input
            size="sm"
            dir="ltr"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            maxlength={25}
            ref={(element: HTMLInputElement) => requestAnimationFrame(() => element.focus())}
            aria-label={t("sharedRooms.alias")}
            invalid={Boolean(error())}
            value={alias()}
            onValueChange={(next) => {
              setAlias(next);
              setError("");
            }}
            // Inside a dialog form, Enter and Escape belong to this field.
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                stop();
              }
            }}
          />
          <Button variant="secondary" size="sm" type="button" disabled={busy()} onClick={() => void save()}>
            {t("common.save")}
          </Button>
          <Button variant="ghost" size="sm" type="button" onClick={stop}>
            {t("common.cancel")}
          </Button>
        </div>
      </Show>
      <Show when={error()}>
        <p class="rooms-identity-error" role="alert">
          {error()}
        </p>
      </Show>
    </div>
  );
}
