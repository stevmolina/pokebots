import type { AppTextKey } from "@pokebots/i18n";
import { type SourceMessages, sourceText } from "@pokebots/i18n/source-english";

/**
 * A Second Brain or Rooms step, read back from the host's progress line. The host writes the line
 * from a source key, such as "Searching the brain for “pricing”…"; the chat draws it as a chip.
 */
export type IntegrationStep =
  | { app: "brain"; action: "search"; query?: string | undefined }
  | { app: "brain"; action: "read" | "save" }
  | { app: "rooms"; action: "read" | "post" | "listen"; room?: string | undefined }
  | { app: "rooms"; action: "work" };

type IntegrationKey = Extract<
  keyof SourceMessages,
  | "status.agent.brainSearching"
  | "status.agent.brainSearchingUnnamed"
  | "status.agent.brainReading"
  | "status.agent.brainSaving"
  | "status.agent.roomReading"
  | "status.agent.roomsReading"
  | "status.agent.roomPosting"
  | "status.agent.roomListening"
  | "status.agent.roomsWorking"
>;

/** A value that no host text holds, so the English of a key splits at its placeholder. */
const MARK = "\u0000";

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** The anchored pattern of a key's English, with one group for its placeholder when it has one. */
function pattern(english: string): RegExp {
  return new RegExp(`^${english.split(MARK).map(escape).join("([^\\n]+?)")}$`, "u");
}

interface Template {
  pattern: RegExp;
  step: (value: string | undefined) => IntegrationStep;
}

let templates: readonly Template[] | undefined;

/** Built on first use, from the same English that the host writes. */
function integrationTemplates(): readonly Template[] {
  if (templates) return templates;
  const fixed = (key: IntegrationKey, step: IntegrationStep): Template => ({
    pattern: pattern(sourceText(key)),
    step: () => step,
  });
  templates = [
    {
      pattern: pattern(sourceText("status.agent.brainSearching", { query: MARK })),
      step: (query) => ({ app: "brain", action: "search", query }),
    },
    fixed("status.agent.brainSearchingUnnamed", { app: "brain", action: "search" }),
    fixed("status.agent.brainReading", { app: "brain", action: "read" }),
    fixed("status.agent.brainSaving", { app: "brain", action: "save" }),
    {
      pattern: pattern(sourceText("status.agent.roomReading", { room: MARK })),
      step: (room) => ({ app: "rooms", action: "read", room }),
    },
    fixed("status.agent.roomsReading", { app: "rooms", action: "read" }),
    {
      pattern: pattern(sourceText("status.agent.roomPosting", { room: MARK })),
      step: (room) => ({ app: "rooms", action: "post", room }),
    },
    {
      pattern: pattern(sourceText("status.agent.roomListening", { room: MARK })),
      step: (room) => ({ app: "rooms", action: "listen", room }),
    },
    fixed("status.agent.roomsWorking", { app: "rooms", action: "work" }),
  ];
  return templates;
}

/** The Second Brain or Rooms step that a progress line names, or null for any other line. */
export function integrationStep(text: string): IntegrationStep | null {
  for (const template of integrationTemplates()) {
    const match = template.pattern.exec(text);
    if (match) return template.step(match[1]);
  }
  return null;
}

/** The chip's words: the action, in the past after the step and in the present while it runs. */
export function integrationStepLabel(step: IntegrationStep, running: boolean): AppTextKey {
  if (step.app === "brain") {
    if (step.action === "search") return running ? "chat.integration.brainSearching" : "chat.integration.brainSearched";
    if (step.action === "save") return running ? "chat.integration.brainSaving" : "chat.integration.brainSaved";
    return running ? "chat.integration.brainReading" : "chat.integration.brainRead";
  }
  if (step.action === "post") return running ? "chat.integration.roomPosting" : "chat.integration.roomPosted";
  if (step.action === "listen") return running ? "chat.integration.roomListening" : "chat.integration.roomListened";
  if (step.action === "read") {
    if (step.room) return running ? "chat.integration.roomReading" : "chat.integration.roomRead";
    return running ? "chat.integration.roomsReading" : "chat.integration.roomsRead";
  }
  return running ? "chat.integration.roomsUsing" : "chat.integration.roomsUsed";
}

/** What the chip names after its action: the brain query or the room. */
export function integrationStepDetail(step: IntegrationStep): string | undefined {
  if (step.app === "brain") return step.action === "search" ? step.query : undefined;
  return step.action === "work" ? undefined : step.room;
}

/** One chip per different step, in order: a turn that searches the same words twice shows one chip. */
export function distinctIntegrationSteps(texts: readonly string[]): IntegrationStep[] {
  const seen = new Set<string>();
  const steps: IntegrationStep[] = [];
  for (const text of texts) {
    const step = integrationStep(text);
    if (!step) continue;
    const key = `${step.app}:${step.action}:${integrationStepDetail(step) ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    steps.push(step);
  }
  return steps;
}
