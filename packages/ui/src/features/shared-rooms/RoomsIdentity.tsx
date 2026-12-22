import type { SharedRoomMe } from "@pokebots/contracts/shared-rooms";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { Button, CopyButton } from "../../button";
import { Input } from "../../form";
import { useText } from "../../text";

const ALIAS_RULE = /^[a-z0-9][a-z0-9_-]{2,23}$/u;

/**
 * My alias and ID, the two things a teammate types to invite me: both to copy, and the alias to
 * choose. The alias is saved in place, so a dialog that shows this never opens a second one.
 */
export function RoomsIdentity(props: {
  me: SharedRoomMe;
  /** Rejects with the words of the host, such as "This alias is taken". */
  onSaveAlias: (alias: string) => Promise<void>;
}): JSX.Element {
  const { t, errorMessage } = useText();
  const [editing, setEditing] = createSignal(false);
  const [alias, setAlias] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let trigger: HTMLButtonElement | undefined;

  const value = () => [props.me.handle ? `@${props.me.handle}` : null, props.me.code].filter(Boolean).join(" · ");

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
            <bdi class="rooms-identity-value" dir="ltr">
              {value()}
            </bdi>
            <CopyButton
              size="icon-sm"
              iconOnly
              label={t("sharedRooms.copyId")}
              value={props.me.handle ? `@${props.me.handle}` : props.me.code}
            />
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
