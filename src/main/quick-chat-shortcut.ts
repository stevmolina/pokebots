import type { QuickChatShortcutState } from "@pokebots/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@pokebots/logging";
import type { GlobalShortcut } from "electron";

const logger = createOpenBotLogger("quick-chat-shortcut");

/** The global shortcut of Quick Chat. A shortcut that another app holds stays the user's choice. */
export class QuickChatShortcut {
  readonly #globalShortcut: Pick<GlobalShortcut, "register" | "unregister">;
  readonly #onPress: () => void;
  readonly #registered: "active" | "limited";
  #accelerator: string | null = null;
  #state: QuickChatShortcutState = "off";

  /** `onXWayland`: a Wayland desktop gives the key to this app only while an X11 app has the focus. */
  constructor(
    globalShortcut: Pick<GlobalShortcut, "register" | "unregister">,
    onPress: () => void,
    onXWayland = false,
  ) {
    this.#globalShortcut = globalShortcut;
    this.#onPress = onPress;
    this.#registered = onXWayland ? "limited" : "active";
  }

  get state(): QuickChatShortcutState {
    return this.#state;
  }

  /**
   * Null: no shortcut. A shortcut that was taken is tried again at each call, because the other app can
   * have given it back.
   */
  set(accelerator: string | null): void {
    if (accelerator === this.#accelerator && this.#state === this.#registered) return;
    this.release();
    if (accelerator === null) return;
    this.#accelerator = accelerator;
    this.#state = this.#register(accelerator) ? this.#registered : "taken";
  }

  /** Electron throws for a key that this keyboard does not have. */
  #register(accelerator: string): boolean {
    try {
      return this.#globalShortcut.register(accelerator, this.#onPress);
    } catch (error) {
      logger.warn("The Quick Chat shortcut was not registered.", toLogValue(error));
      return false;
    }
  }

  release(): void {
    if (this.#accelerator !== null && this.#state === this.#registered)
      this.#globalShortcut.unregister(this.#accelerator);
    this.#accelerator = null;
    this.#state = "off";
  }
}
