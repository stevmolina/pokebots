import type { JSX } from "@solidjs/web";
import { createSignal, onCleanup, Show } from "solid-js";
import { Button, IconButton } from "../../button";
import { X } from "../../icons";
import { useText } from "../../text";
import { ShortcutKeys } from "./ShortcutHint";
import type { ShortcutPlatform } from "./shortcut-registry";

/** The keys that have a name and not a character, as Electron accelerators write them. */
const NAMED_KEYS: Readonly<Record<string, string>> = {
  Space: "Space",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Insert: "Insert",
  Delete: "Delete",
};

const PUNCTUATION: Readonly<Record<string, string>> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Equal: "=",
  Minus: "-",
  Backquote: "`",
};

const KEY_CAPS: Readonly<Record<string, string>> = { Up: "↑", Down: "↓", Left: "←", Right: "→" };

/** The order in which each system writes its modifiers. */
const MODIFIER_CAPS: Readonly<Record<ShortcutPlatform, readonly (readonly [string, string])[]>> = {
  mac: [
    ["Control", "⌃"],
    ["Alt", "⌥"],
    ["Shift", "⇧"],
    ["Command", "⌘"],
  ],
  pc: [
    ["Super", "Super"],
    ["Control", "Ctrl"],
    ["Alt", "Alt"],
    ["Shift", "Shift"],
  ],
};

/** The key caps of an accelerator, such as `Control+Alt+Space`. */
function acceleratorKeys(accelerator: string, platform: ShortcutPlatform): string[] {
  const parts = accelerator.split("+");
  const caps = MODIFIER_CAPS[platform].flatMap(([name, cap]) => (parts.includes(name) ? [cap] : []));
  const key = parts.at(-1) ?? "";
  if (!MODIFIER_CAPS[platform].some(([name]) => name === key)) caps.push(KEY_CAPS[key] ?? key);
  return caps;
}

function heldModifiers(event: KeyboardEvent, platform: ShortcutPlatform): string[] {
  return [
    ...(event.metaKey ? [platform === "mac" ? "Command" : "Super"] : []),
    ...(event.ctrlKey ? ["Control"] : []),
    ...(event.altKey ? ["Alt"] : []),
    ...(event.shiftKey ? ["Shift"] : []),
  ];
}

/**
 * The key of an accelerator, or null for a modifier or a key that cannot be in one. The character counts
 * first, because an accelerator names a character and not a place on the keyboard. Option and Shift change
 * the character, so then the place counts.
 */
function acceleratorKey(event: KeyboardEvent): string | null {
  const { code, key } = event;
  if (/^[a-z0-9]$/iu.test(key)) return key.toUpperCase();
  const place = /^(?:Key([A-Z])|Digit(\d))$/u.exec(code);
  if (place) return place[1] ?? place[2] ?? null;
  if (/^F(?:[1-9]|1\d|2[0-4])$/u.test(code)) return code;
  return NAMED_KEYS[code] ?? PUNCTUATION[code] ?? null;
}

/**
 * Records a shortcut that works in the whole system: the user chooses the control and presses the keys.
 * Escape cancels, and Backspace removes the shortcut. A shortcut needs a modifier that is not Shift, or
 * it would take a key that the user types in other apps.
 */
export function ShortcutRecorder(props: {
  /** An Electron accelerator, such as `Control+Alt+Space`. Null: no shortcut. */
  value: string | null;
  platform: ShortcutPlatform;
  /** What the shortcut does. */
  label: string;
  disabled?: boolean | undefined;
  onChange: (accelerator: string | null) => void;
}): JSX.Element {
  const { t } = useText();
  const [recording, setRecording] = createSignal(false);
  /** The modifiers that the user holds now. */
  const [held, setHeld] = createSignal<string[]>([]);
  const [needsModifier, setNeedsModifier] = createSignal(false);
  /* Plain: a signal write shows in a read only after the next flush, and a key can come before that. */
  let active = false;

  function setActive(next: boolean): void {
    active = next;
    setRecording(next);
    setHeld([]);
    setNeedsModifier(false);
  }
  function finish(accelerator: string | null): void {
    setActive(false);
    if (accelerator !== props.value) props.onChange(accelerator);
  }
  function onKeyDown(event: KeyboardEvent): void {
    if (!active) return;
    const modifiers = heldModifiers(event, props.platform);
    // Tab leaves the control, as everywhere.
    if (event.key === "Tab" && modifiers.every((name) => name === "Shift")) return;
    // The dialog around the control must not close, and no shortcut of the app must run.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setActive(false);
      return;
    }
    if (event.key === "Backspace" && modifiers.length === 0) {
      finish(null);
      return;
    }
    setHeld(modifiers);
    const key = acceleratorKey(event);
    if (key === null) return;
    if (!modifiers.some((name) => name !== "Shift")) {
      setNeedsModifier(true);
      return;
    }
    finish([...modifiers, key].join("+"));
  }
  function onKeyUp(event: KeyboardEvent): void {
    if (!active) return;
    event.preventDefault();
    event.stopPropagation();
    setHeld(heldModifiers(event, props.platform));
  }

  let stop: (() => void) | undefined;
  /* Listeners on the element itself: the shared handlers of the page run later, after those of the dialog. */
  const bind = (element: HTMLElement) => {
    element.addEventListener("keydown", onKeyDown);
    element.addEventListener("keyup", onKeyUp);
    stop = () => {
      element.removeEventListener("keydown", onKeyDown);
      element.removeEventListener("keyup", onKeyUp);
    };
  };
  onCleanup(() => stop?.());

  const keys = () => (props.value ? acceleratorKeys(props.value, props.platform) : []);
  const spoken = () => (props.value ? keys().join(" ") : t("settings.shortcutRecorder.empty"));
  const hint = () => {
    if (!needsModifier()) return t("settings.shortcutRecorder.hint");
    return t("settings.shortcutRecorder.needsModifier", {
      keys: props.platform === "mac" ? "⌘ / ⌥ / ⌃" : "Ctrl / Alt",
    });
  };

  return (
    <span class="shortcut-recorder" data-recording={recording() ? "" : undefined}>
      <span class="shortcut-recorder-row">
        <Button
          ref={bind}
          type="button"
          variant="outline"
          size="sm"
          class="shortcut-recorder-field"
          disabled={props.disabled ?? false}
          aria-pressed={recording() ? "true" : "false"}
          aria-label={`${props.label}: ${recording() ? t("settings.shortcutRecorder.record") : spoken()}`}
          onClick={() => {
            if (!active) setActive(true);
          }}
          onBlur={() => {
            if (active) setActive(false);
          }}
        >
          <Show
            when={!recording()}
            fallback={
              <Show when={held().length > 0} fallback={<span>{t("settings.shortcutRecorder.record")}</span>}>
                <ShortcutKeys keys={acceleratorKeys(held().join("+"), props.platform)} />
              </Show>
            }
          >
            <Show when={props.value} fallback={<span>{t("settings.shortcutRecorder.empty")}</span>}>
              <ShortcutKeys keys={keys()} />
            </Show>
          </Show>
        </Button>
        <Show when={props.value !== null && !recording()}>
          <IconButton
            type="button"
            variant="ghost"
            label={t("common.remove")}
            disabled={props.disabled ?? false}
            onClick={() => props.onChange(null)}
          >
            <X aria-hidden="true" />
          </IconButton>
        </Show>
      </span>
      <Show when={recording()}>
        <span class="shortcut-recorder-hint" role="status">
          {hint()}
        </span>
      </Show>
    </span>
  );
}
