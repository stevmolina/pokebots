import type { NotificationMetadata } from "@pokebots/telemetry";
import { toast } from "@pokebots/ui";
import { currentText } from "@pokebots/ui/text";

/**
 * One toast for the MCP servers that a provider could not start or use.
 *
 * A provider reports each server on its own, often several at one session start. Each report used
 * to be its own large error card, so three servers stacked three cards over the window. The reports
 * now go into one warning toast, which updates in place while more arrive: the provider still works,
 * only the tools of those servers are missing, so it is a warning and not an error.
 *
 * The user closes the toast to say "I know". The texts in it are then kept in this browser's storage
 * for a week, and the same text does not show again in that time, also after a restart. The main
 * process says each failure once for each run, so without this every restart showed the same cards.
 * A new failure, such as another server or another provider, still shows.
 */

const TOAST_ID = "mcp-server-not-started";
const DISMISSED_STORAGE_KEY = "openbot:mcp-failure-dismissed";
const DISMISS_FOR_MS = 7 * 24 * 60 * 60 * 1000;
/** The reports that the open toast shows. Cleared when the toast closes. */
let shownTexts: string[] = [];

type DismissedTexts = Record<string, number>;

function readDismissed(now: number): DismissedTexts {
  try {
    const parsed = Object(JSON.parse(window.localStorage.getItem(DISMISSED_STORAGE_KEY) ?? "{}"));
    const current: DismissedTexts = {};
    for (const [text, at] of Object.entries(parsed))
      if (typeof at === "number" && now - at < DISMISS_FOR_MS) current[text] = at;
    return current;
  } catch {
    return {};
  }
}

function rememberDismissed(texts: readonly string[]): void {
  const now = Date.now();
  const dismissed = readDismissed(now);
  for (const text of texts) dismissed[text] = now;
  try {
    window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(dismissed));
  } catch {
    // Blocked storage: the toast still closes, and the text can show again after a restart.
  }
}

/** The first sentence of a report: which provider and which server. The rest is the same advice each time. */
function firstSentence(text: string): string {
  const end = text.search(/[.!?](?:\s|$)/u);
  return end < 0 ? text : text.slice(0, end + 1);
}

export function showMcpFailureToast(options: {
  /** The readable report, already redacted. */
  text: string;
  /** Opens the Marketplace; undefined when the user cannot manage MCP servers. */
  openMarketplace: (() => void) | undefined;
  report: NotificationMetadata;
}): void {
  const { text } = options;
  if (shownTexts.includes(text) || text in readDismissed(Date.now())) return;
  shownTexts = [...shownTexts, text];
  latest = options;
  // A provider reports its servers one after another at a session start. Sonner does not merge
  // toasts with one id that are made in the same moment, so the reports gather first.
  if (pendingShow === undefined) pendingShow = setTimeout(showGathered, GATHER_MS);
}

/** How long reports gather before the toast shows or changes. */
const GATHER_MS = 250;
let pendingShow: ReturnType<typeof setTimeout> | undefined;
let latest: { openMarketplace: (() => void) | undefined; report: NotificationMetadata } | undefined;
let openToastId: string | undefined;
let toastSerial = 0;

function showGathered(): void {
  pendingShow = undefined;
  if (!latest || shownTexts.length === 0) return;
  const { openMarketplace, report } = latest;
  const texts = shownTexts;
  const several = texts.length > 1;
  const { t } = currentText();
  // A toast that is open gives its place to the new one with all the reports.
  if (openToastId !== undefined) toast.dismiss(openToastId);
  toastSerial += 1;
  const id = `${TOAST_ID}-${toastSerial}`;
  openToastId = id;
  const closed = () => {
    if (openToastId !== id) return;
    openToastId = undefined;
    shownTexts = [];
  };
  toast.warning(several ? t("agent.error.mcpNotStartedSeveral") : t("agent.error.mcpNotStarted"), {
    id,
    description: several ? texts.map(firstSentence).join("\n") : texts[0],
    ...(openMarketplace ? { action: { label: t("agent.error.openMarketplace"), onClick: openMarketplace } } : {}),
    onDismiss: () => {
      rememberDismissed(texts);
      closed();
    },
    onAutoClose: closed,
    report,
  });
}
