import {
  type AgentWait,
  CUSTOM_PROVIDER_DEFAULT_INPUTS,
  CUSTOM_PROVIDER_INPUT_KINDS,
  type CustomProviderModel,
  type CustomProviderSummary,
  composedCustomModelId,
  customProviderOfModel,
  type DraftAttachment,
  type QueueSnapshot,
} from "@pokebots/contracts/ipc";
import { Button, toast } from "@pokebots/ui";
import type { AgentProfile } from "@pokebots/ui/data";
import { ComposerNotice } from "@pokebots/ui/features/conversation/ComposerNotice";
import { ComposerStackCard } from "@pokebots/ui/features/conversation/ComposerStackCard";
import { type OpenWaitItem, OpenWaits } from "@pokebots/ui/features/conversation/OpenWaits";
import { SpeakingBar } from "@pokebots/ui/features/conversation/SpeakingBar";
import { useText } from "@pokebots/ui/text";
import { createMemo, createSignal, Show } from "solid-js";
import { customProviderRestartMessage } from "../custom-providers/custom-provider-restart";
import { speechReading } from "../speech/speech-playback";
import { stopSpokenReply } from "../speech/speech-replies";
import type { ConversationProps } from "./conversation-types";

// The parts of the stack above the message box that the agent's own chat and each side thread share.
// A new notice that belongs to every chat goes here, so that it reaches the threads too.

/** The reply of this agent that is read aloud, with Stop. The voice pill shows its own, so `hidden` hides it. */
export function ConversationSpeakingBar(props: { agent: AgentProfile | undefined; serverId: string; hidden: boolean }) {
  const speaking = () => {
    const reading = speechReading();
    return reading && reading.agentId === props.agent?.id && reading.serverId === props.serverId && !props.hidden
      ? reading
      : null;
  };
  return (
    <Show when={speaking() && props.agent}>
      {(agent) => (
        <SpeakingBar
          agent={agent()}
          caption={speaking()?.part ?? ""}
          levels={speaking()?.levels ?? []}
          onStop={stopSpokenReply}
        />
      )}
    </Show>
  );
}

/**
 * A wait is resuming while the run that woke it waits in the queue or runs. A woken wait whose run
 * ended is open only because the agent did not close it.
 */
export function openWaitItems(waits: readonly AgentWait[], queue: QueueSnapshot | undefined): OpenWaitItem[] {
  const pending = new Set(
    queue?.deliveries
      .filter(
        (delivery) => delivery.status === "queued" || delivery.status === "starting" || delivery.status === "running",
      )
      .map((delivery) => delivery.id),
  );
  return waits.map((wait) => ({
    id: wait.id,
    note: wait.note,
    request: wait.requestText,
    openedAt: wait.createdAt,
    state: wait.wakeDeliveryId && pending.has(wait.wakeDeliveryId) ? "resuming" : wait.wokenAt ? "woken" : "waiting",
  }));
}

/** The open waits of the chat, with Cancel and a link to the request that each one serves. */
export function OpenWaitsCard(props: {
  items: readonly OpenWaitItem[];
  onCancel: ((waitId: string) => void) | undefined;
  onShowRequest: ((waitId: string) => void) | undefined;
}) {
  return (
    <ComposerStackCard when={props.items.length > 0 && props.onCancel ? props.items : undefined}>
      {(items) => (
        <OpenWaits
          items={[...items()]}
          onCancel={(waitId) => props.onCancel?.(waitId)}
          onShowRequest={props.onShowRequest}
        />
      )}
    </ComposerStackCard>
  );
}

/** Why the running turn has no reply: the computer is offline, or the provider sends nothing. */
export function ProviderWaitCard(props: {
  provider: string | undefined;
  silentMinutes: number | null;
  offline: boolean;
}) {
  const { t, format } = useText();
  const notice = createMemo(() => {
    const provider = props.provider;
    if (!provider) return null;
    if (props.offline)
      return { title: t("composer.providerWait.offlineTitle"), body: t("composer.providerWait.offline", { provider }) };
    const minutes = props.silentMinutes;
    if (minutes === null) return null;
    const duration = format.number(minutes, { style: "unit", unit: "minute", unitDisplay: "long" });
    return { title: undefined, body: t("composer.providerWait.silent", { provider, duration }) };
  });
  return (
    <ComposerStackCard when={notice()}>
      {(shown) => <ComposerNotice title={shown().title} body={shown().body} />}
    </ComposerStackCard>
  );
}

/**
 * The agent's Pi custom model while it takes text only and the draft has an image. Pi sends a note
 * in place of each image, so the model does not see it, and nothing else tells the user (#9850).
 * "Allow images" selects Images for the model, as its Accepts menu in Edit endpoints does.
 */
export function ImageInputCard(props: {
  agent: AgentProfile | undefined;
  attachments: readonly DraftAttachment[];
  customProviders: ConversationProps["customProviders"];
  onUpdateCustomProvider: ConversationProps["onUpdateCustomProvider"];
}) {
  const { t, errorMessage } = useText();
  const textOnly = createMemo(() => {
    const agent = props.agent;
    if (agent?.provider !== "pi" || !props.onUpdateCustomProvider) return undefined;
    if (!props.attachments.some((attachment) => attachment.kind === "image")) return undefined;
    const endpoint = customProviderOfModel(agent.model, props.customProviders ?? []);
    if (endpoint?.harness !== "pi") return undefined;
    const model = endpoint.models.find((item) => composedCustomModelId(endpoint.id, item.id) === agent.model);
    if (!model || (model.inputs ?? CUSTOM_PROVIDER_DEFAULT_INPUTS.pi).includes("image")) return undefined;
    return { endpoint, model };
  });
  const [allowing, setAllowing] = createSignal(false);
  const allowImages = async (endpoint: CustomProviderSummary, model: CustomProviderModel) => {
    const update = props.onUpdateCustomProvider;
    if (!update || allowing()) return;
    setAllowing(true);
    try {
      // With no key and no headers, the update keeps the saved ones.
      const restart = await update({
        id: endpoint.id,
        name: endpoint.name,
        baseUrl: endpoint.baseUrl,
        models: endpoint.models.map((item) =>
          item.id === model.id
            ? {
                ...item,
                inputs: CUSTOM_PROVIDER_INPUT_KINDS.filter((kind) => kind === "image" || item.inputs?.includes(kind)),
              }
            : item,
        ),
      });
      toast.success(customProviderRestartMessage("Saved", restart, t));
    } catch (error) {
      toast.error(errorMessage(error, t("customProvider.saveFailed")));
    } finally {
      setAllowing(false);
    }
  };
  return (
    <ComposerStackCard when={textOnly()}>
      {(shown) => (
        <ComposerNotice
          body={t("composer.imageInput.body", { model: shown().model.name })}
          action={
            <Button
              variant="outline"
              size="sm"
              type="button"
              loading={allowing()}
              loadingLabel={t("composer.imageInput.pending")}
              aria-label={t("composer.imageInput.label", { model: shown().model.name })}
              onClick={() => void allowImages(shown().endpoint, shown().model)}
            >
              {t("composer.imageInput.action")}
            </Button>
          }
        />
      )}
    </ComposerStackCard>
  );
}
