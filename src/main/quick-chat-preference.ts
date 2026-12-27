import { isQuickChatShortcut, type QuickChatPreference } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

export const QUICK_CHAT_PREFERENCE_FILE = "pokebots-quick-chat-v1.json";

/** Off until the user turns it on. When another app has the shortcut, it keeps it, and the settings say so. */
function defaultQuickChatPreference(platform: NodeJS.Platform): QuickChatPreference {
  return {
    enabled: false,
    // On Windows and Linux, Alt+Shift changes the keyboard layout.
    shortcut: platform === "darwin" ? "Alt+Shift+Space" : "Control+Alt+Space",
    pointOnOpen: true,
  };
}

/** Quick Chat on this computer. Main reads it at the start, before a window can ask for it. */
export class QuickChatPreferenceStore extends PreferenceStore<QuickChatPreference> {
  constructor(path: string, platform: NodeJS.Platform, defaults: Partial<QuickChatPreference> = {}) {
    const defaultValue = { ...defaultQuickChatPreference(platform), ...defaults };
    super({
      path,
      defaultValue,
      decode: (parsed) =>
        isDynamicRecord(parsed) && parsed.version === 1
          ? {
              enabled: parsed.enabled === true,
              // Null is a choice: Quick Chat with no shortcut. A shortcut that is not valid is not.
              shortcut:
                parsed.shortcut === null || isQuickChatShortcut(parsed.shortcut)
                  ? parsed.shortcut
                  : defaultValue.shortcut,
              pointOnOpen: parsed.pointOnOpen !== false,
            }
          : null,
    });
  }
}
