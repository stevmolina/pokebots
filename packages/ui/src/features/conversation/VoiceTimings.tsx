import type { AppTextKey } from "@pokebots/i18n";
import { useText } from "@pokebots/ui/text";
import { For, Show } from "solid-js";

/** One step of a voice call and how long after the caller stopped speaking it happened, or null before it. */
export interface VoiceTiming {
  key: VoiceTimingKey;
  ms: number | null;
}

export type VoiceTimingKey =
  | "turnDetect"
  | "firstAudio"
  | "toolFired"
  | "agentFirstToken"
  | "agentDone"
  | "finalAudio"
  | "bargeInStop";

const LABELS: Record<VoiceTimingKey, AppTextKey> = {
  turnDetect: "conversation.voice.timings.turnDetect",
  firstAudio: "conversation.voice.timings.firstAudio",
  toolFired: "conversation.voice.timings.toolFired",
  agentFirstToken: "conversation.voice.timings.agentFirstToken",
  agentDone: "conversation.voice.timings.agentDone",
  finalAudio: "conversation.voice.timings.finalAudio",
  bargeInStop: "conversation.voice.timings.bargeInStop",
};

export interface VoiceTimingsProps {
  timings: readonly VoiceTiming[];
  /** The list price of the call so far, in USD. */
  estimatedUsd: number;
  /** The price source and the day it was read. */
  priceSource: string;
  /** What the voice heard in the latest turn and what it said since. */
  heard: string;
  said: string;
  /** The language that the replies are pinned to. */
  language: string | null;
}

/** A small panel under the voice pill with the time of each step of the latest turn and the cost of the call. */
export function VoiceTimings(props: VoiceTimingsProps) {
  const { t, format } = useText();
  const milliseconds = (ms: number) => t("conversation.voice.timings.ms", { ms: format.number(ms) });
  return (
    <section class="voice-timings" aria-label={t("conversation.voice.timings.title")}>
      <dl>
        <For each={props.timings} keyed={(timing) => timing.key}>
          {(timing) => (
            <div>
              <dt>{t(LABELS[timing().key])}</dt>
              <dd>{timing().ms === null ? t("conversation.voice.timings.none") : milliseconds(timing().ms ?? 0)}</dd>
            </div>
          )}
        </For>
        <div>
          <dt>{t("conversation.voice.timings.cost")}</dt>
          <dd title={props.priceSource}>
            {t("conversation.voice.timings.costValue", {
              estimated: format.currencyUsd(props.estimatedUsd, { maximumFractionDigits: 4 }),
            })}
          </dd>
        </div>
        <Show when={props.language}>
          {(language) => (
            <div>
              <dt>{t("conversation.voice.timings.language")}</dt>
              <dd>{language()}</dd>
            </div>
          )}
        </Show>
      </dl>
      <Show when={props.heard}>
        <p>
          <span>{t("conversation.voice.timings.heard")}</span> {props.heard}
        </p>
      </Show>
      <Show when={props.said}>
        <p>
          <span>{t("conversation.voice.timings.said")}</span> {props.said}
        </p>
      </Show>
    </section>
  );
}
