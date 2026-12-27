import type { AppInfo, QuickChatPreference } from "@pokebots/contracts/ipc";
import {
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  SwitchField,
} from "@pokebots/ui";
import { ShortcutRecorder } from "@pokebots/ui/features/shortcuts/ShortcutRecorder";
import { Show } from "solid-js";
import { useI18n } from "../../i18n-context";
import { quickChatPort } from "../quick-chat/quick-chat-port";
import { createQuickChatSettings } from "../quick-chat/quick-chat-settings";

/** The switch, the shortcut and the start of Quick Chat. Main owns the settings, so each change goes there. */
export function SettingsQuickChatTab(props: { platform: AppInfo["platform"] | undefined }) {
  const i18n = useI18n();
  const settings = createQuickChatSettings();

  return (
    <SettingsSection title={i18n.t("settings.quickChat.title")}>
      <ItemGroup class="settings-modal-card">
        <Show when={settings()}>
          {(current) => {
            const preference = () => current().preference;
            const save = (change: Partial<QuickChatPreference>) =>
              void quickChatPort()
                .setPreference({ ...preference(), ...change })
                .catch(() => undefined);
            const off = () => !current().supported || !preference().enabled;
            return (
              <>
                {/* Native Wayland: no app can put a window above the others or take a key for the whole system. */}
                <Show when={!current().supported}>
                  <Item class="settings-modal-row">
                    <ItemContent>
                      <ItemTitle>{i18n.t("settings.quickChat.unsupported.title")}</ItemTitle>
                      <ItemDescription>{i18n.t("settings.quickChat.unsupported.description")}</ItemDescription>
                    </ItemContent>
                  </Item>
                </Show>
                <SwitchField
                  data-settings-row="settings.quickChat.show.title"
                  checked={current().supported && preference().enabled}
                  disabled={!current().supported}
                  onChange={(enabled) => save({ enabled })}
                  label={i18n.t("settings.quickChat.show.title")}
                  description={i18n.t("settings.quickChat.show.description")}
                />
                <Item data-settings-row="settings.quickChat.shortcut.title" class="settings-modal-row">
                  <ItemContent>
                    <ItemTitle>{i18n.t("settings.quickChat.shortcut.title")}</ItemTitle>
                    <Show
                      when={current().shortcutState === "taken" || current().shortcutState === "limited"}
                      fallback={<ItemDescription>{i18n.t("settings.quickChat.shortcut.description")}</ItemDescription>}
                    >
                      <ItemDescription class="settings-quick-chat-taken" role="status">
                        {i18n.t(
                          current().shortcutState === "taken"
                            ? "settings.quickChat.shortcut.taken"
                            : "settings.quickChat.shortcut.limited",
                        )}
                      </ItemDescription>
                    </Show>
                  </ItemContent>
                  <ItemActions>
                    <ShortcutRecorder
                      value={preference().shortcut}
                      platform={props.platform === "darwin" ? "mac" : "pc"}
                      label={i18n.t("settings.quickChat.shortcut.title")}
                      disabled={off()}
                      onChange={(shortcut) => save({ shortcut })}
                    />
                  </ItemActions>
                </Item>
                <Show when={current().picker !== "unsupported"}>
                  <SwitchField
                    data-settings-row="settings.quickChat.point.title"
                    checked={preference().pointOnOpen}
                    disabled={off()}
                    onChange={(pointOnOpen) => save({ pointOnOpen })}
                    label={i18n.t("settings.quickChat.point.title")}
                    description={i18n.t("settings.quickChat.point.description")}
                  />
                </Show>
                <Item class="settings-modal-row">
                  <ItemContent>
                    <ItemTitle>{i18n.t("settings.quickChat.open.title")}</ItemTitle>
                    <ItemDescription>{i18n.t("settings.quickChat.open.description")}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={off()}
                      onClick={() =>
                        void quickChatPort()
                          .open({})
                          .catch(() => undefined)
                      }
                    >
                      {i18n.t("quickChat.label")}
                    </Button>
                  </ItemActions>
                </Item>
              </>
            );
          }}
        </Show>
      </ItemGroup>
    </SettingsSection>
  );
}
