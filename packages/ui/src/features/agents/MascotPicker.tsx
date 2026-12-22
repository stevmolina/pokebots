import type { AvatarColor, AvatarHue } from "@pokebots/contracts/ipc";
import { Button } from "@pokebots/ui";
import { For, Show } from "solid-js";
import { AVATAR_COLOR_CHOICES, isAvatarColorChoice } from "../../bloub-avatar";
import { useText } from "../../text";
import { avatarColorChoiceLabel } from "./avatar-hue-label";
import { DEFAULT_MASCOT, mascotForSeed, POKEBOTS_MASCOTS } from "./pokebots-mascots";

export interface MascotChoice {
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarColor: AvatarColor | null;
}
export function MascotPicker(props: {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  photo?: boolean;
  disabled: boolean;
  onChange: (choice: MascotChoice) => void;
}) {
  const { t } = useText();
  const selected = () => mascotForSeed(props.seed);
  const choice = () => AVATAR_COLOR_CHOICES.find((option) => isAvatarColorChoice(option, props.hue, props.color));
  return (
    <>
      <fieldset class="mascot-grid" disabled={props.disabled}>
        <legend>{t("agentSettings.avatar.mascots")}</legend>
        <For each={POKEBOTS_MASCOTS}>
          {(item, index) => (
            <Button
              variant="ghost"
              type="button"
              aria-label={t("agentSettings.avatar.mascotOption", { number: index() + 1 })}
              aria-pressed={!props.photo && item.seed === props.seed ? "true" : "false"}
              onClick={() => props.onChange({ avatarSeed: item.seed, avatarHue: props.hue, avatarColor: props.color })}
            >
              <img src={item.src} alt="" draggable={false} />
            </Button>
          )}
        </For>
      </fieldset>
      <Show when={!props.photo}>
        <fieldset class="mascot-colors" disabled={props.disabled}>
          <legend>
            {t("agentSettings.avatar.color")}
            <Show when={choice()}>{(option) => <span>{t(avatarColorChoiceLabel(option()))}</span>}</Show>
          </legend>
          <Button
            variant="ghost"
            type="button"
            aria-label={t("agentSettings.avatar.autoColor")}
            aria-pressed={props.hue === null && !props.color ? "true" : "false"}
            onClick={() =>
              props.onChange({ avatarSeed: selected()?.seed ?? DEFAULT_MASCOT, avatarHue: null, avatarColor: null })
            }
          >
            ↺
          </Button>
          <For each={AVATAR_COLOR_CHOICES}>
            {(option) => (
              <Button
                type="button"
                variant="ghost"
                aria-label={t("agentSettings.avatar.hueColor", { hue: t(avatarColorChoiceLabel(option)) })}
                aria-pressed={choice() === option ? "true" : "false"}
                style={{ background: option.swatch }}
                onClick={() =>
                  props.onChange({
                    avatarSeed: selected()?.seed ?? DEFAULT_MASCOT,
                    avatarHue: option.hue,
                    avatarColor: option.color,
                  })
                }
              />
            )}
          </For>
        </fieldset>
      </Show>
    </>
  );
}
