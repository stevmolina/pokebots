import type { QuickChatPreference, QuickChatSettings } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import type { PreferenceFileFailure } from "./preference-file";
import type { QuickChatPreferenceStore } from "./quick-chat-preference";
import type { QuickChatShortcut } from "./quick-chat-shortcut";
import type { QuickChatWindowController } from "./quick-chat-window";
import type { ScreenPickerPort } from "./screen-picker/screen-picker-port";

/** Applies the saved choices to the window and the shortcut, and tells the settings and the menu. */
export class QuickChatSettingsService {
  readonly #store: QuickChatPreferenceStore;
  readonly #window: Pick<QuickChatWindowController, "supported" | "setEnabled" | "destroy">;
  readonly #shortcut: QuickChatShortcut;
  readonly #picker: ScreenPickerPort | null;
  readonly #listeners = new Set<(settings: QuickChatSettings) => void>();
  #started = false;

  constructor(input: {
    store: QuickChatPreferenceStore;
    window: Pick<QuickChatWindowController, "supported" | "setEnabled" | "destroy">;
    shortcut: QuickChatShortcut;
    picker: ScreenPickerPort | null;
  }) {
    this.#store = input.store;
    this.#window = input.window;
    this.#shortcut = input.shortcut;
    this.#picker = input.picker;
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return this.#store.load();
  }

  /** After the main window loaded. Before it, and on a server, no shortcut is taken. */
  start(): void {
    this.#started = true;
    this.#apply();
  }

  readonly current = (): QuickChatSettings => ({
    preference: this.#store.get(),
    shortcutState: this.#shortcut.state,
    supported: this.#window.supported,
    picker: this.#picker?.support ?? "unsupported",
  });

  readonly setPreference = (preference: QuickChatPreference): Effect.Effect<QuickChatSettings, PreferenceFileFailure> =>
    this.#store.set(preference).pipe(
      Effect.map(() => {
        this.#apply();
        return this.current();
      }),
    );

  #apply(): void {
    if (!this.#started) return;
    const { enabled, shortcut } = this.#store.get();
    const on = enabled && this.#window.supported;
    this.#window.setEnabled(on);
    this.#shortcut.set(on ? shortcut : null);
    const settings = this.current();
    for (const listener of this.#listeners) listener(settings);
  }

  subscribe(listener: (settings: QuickChatSettings) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  destroy(): void {
    this.#started = false;
    this.#shortcut.release();
    this.#window.destroy();
  }
}
