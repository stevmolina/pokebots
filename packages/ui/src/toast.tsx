import { classifyFailure, type FailureProperties, type NotificationMetadata } from "@pokebots/telemetry";
import { errorReference } from "@pokebots/user-errors";
import type { ComponentProps, JSX } from "@solidjs/web";
import { createEffect, createSignal, omit, onSettled } from "solid-js";
import {
  Toaster as Sonner,
  type ExternalToast as SonnerExternalToast,
  toast as sonnerToast,
  useSonner,
} from "solid-sonner";
import { documentColorScheme } from "./document-color-scheme";
import { ErrorReference } from "./error-reference";
import { CircleCheck, Info, LoaderCircle, OctagonX, TriangleAlert } from "./icons";
import { currentText } from "./text";
import { cx } from "./utils";

export type ToasterProps = ComponentProps<typeof Sonner> & {
  onToastShown?: (metadata: FailureProperties) => void;
  /** Hides the toasts but keeps them, for example while a native view covers their place. */
  hidden?: boolean;
};
export type ExternalToast = SonnerExternalToast & {
  report?: NotificationMetadata;
  /**
   * The failure the toast reports. The toast shows its code under the description, so a user can
   * copy it. Without a `description`, the toast shows `errorMessage(error, fallback)`.
   */
  error?: unknown;
  /** The translated sentence for an `error` with no readable message of its own. */
  fallback?: string;
};
const reports = new Map<string | number, NotificationMetadata>();
const shown = new Set<string | number>();
let promiseId = 0;
function rememberReport(id: string | number, report: NotificationMetadata): void {
  reports.set(id, report);
  while (reports.size > 1_000) {
    const oldest = reports.keys().next();
    if (oldest.done) break;
    reports.delete(oldest.value);
  }
}
/**
 * Every toast closes by itself. A toast that asks for a longer time, or for no end, gets the longest
 * time, so toasts do not pile up. The update of a toast by its id keeps this limit too.
 *
 * Sonner calls `onDismiss` only for a close by the user. A toast that asked for no end was written
 * for that close only, so its end of time runs the same cleanup.
 */
function timed(data: SonnerExternalToast | undefined): SonnerExternalToast | undefined {
  if (data?.duration === undefined || data.duration <= TOAST_MAX_DURATION) return data;
  const onAutoClose = data.onAutoClose ?? data.onDismiss;
  return { ...data, duration: TOAST_MAX_DURATION, ...(onAutoClose === undefined ? {} : { onAutoClose }) };
}
type ToastContent = Parameters<typeof sonnerToast>[0];
function timedToast(show: (message: ToastContent, data?: SonnerExternalToast) => string | number) {
  return (message: ToastContent, data?: SonnerExternalToast) => show(message, timed(data));
}
/** The action an error toast offers for its words, such as "Reload". Undefined offers none. */
export type ToastErrorAction = (words: string) => SonnerExternalToast["action"] | undefined;
let errorAction: ToastErrorAction | undefined;
/**
 * An app sets one resolver, for errors whose words say to reload. It runs for the title and the
 * description of an error toast that has no action of its own. Returns the way to remove it.
 */
export function setToastErrorAction(resolver: ToastErrorAction): () => void {
  errorAction = resolver;
  return () => {
    if (errorAction === resolver) errorAction = undefined;
  };
}
/** Says whether an error toast with these words shows nothing. */
export type ToastErrorMute = (words: string) => boolean;
let errorMute: ToastErrorMute | undefined;
/**
 * An app sets one predicate, for error words that it does not show, such as connection noise that
 * its own status already shows. It runs for the title and the description. Returns the way to remove it.
 */
export function setToastErrorMute(predicate: ToastErrorMute): () => void {
  errorMute = predicate;
  return () => {
    if (errorMute === predicate) errorMute = undefined;
  };
}
function mutedError(
  message: Parameters<typeof sonnerToast>[0],
  description: SonnerExternalToast["description"],
): boolean {
  if (!errorMute) return false;
  return [message, description].some((words) => typeof words === "string" && errorMute?.(words) === true);
}
function actionForError(
  message: Parameters<typeof sonnerToast>[0],
  description: SonnerExternalToast["description"],
): SonnerExternalToast["action"] | undefined {
  if (!errorAction) return undefined;
  for (const words of [message, description]) {
    if (typeof words !== "string") continue;
    const action = errorAction(words);
    if (action) return action;
  }
  return undefined;
}
/**
 * The same failure again within this time does not show a second toast: a background request that
 * fails on every retry, or a click repeated on a broken action, says it once.
 */
const TOAST_REPEAT_WINDOW = 15_000;
const recentOutcomes = new Map<string, { id: string | number; at: number }>();
/** The words a reader sees, for a toast whose words are plain text; else no key, and it always shows. */
function repeatKey(kind: string, message: ToastContent, data: SonnerExternalToast, error: unknown): string | undefined {
  if (
    typeof message !== "string" ||
    data.id !== undefined ||
    data.action ||
    data.cancel ||
    data.onDismiss ||
    data.onAutoClose ||
    (data.description !== undefined && typeof data.description !== "string")
  )
    return undefined;
  const description = typeof data.description === "string" ? data.description : "";
  const cause = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const reference = errorReference(error) ?? "";
  return `${data.toasterId ?? ""}\u0000${kind}\u0000${message}\u0000${description}\u0000${cause}\u0000${reference}`;
}
function outcomeToast(kind: "error" | "warning") {
  return (message: Parameters<typeof sonnerToast>[0], options?: ExternalToast) => {
    const { report, error, fallback, ...data } = options ?? {};
    const given = data.description;
    // The words of `error` count too, for a toast that shows them under its own title.
    const errorWords =
      error !== undefined && given === undefined && fallback !== undefined
        ? currentText().errorMessage(error, fallback)
        : undefined;
    if (kind === "error" && mutedError(message, given ?? errorWords)) return data.id ?? "muted-error";
    if (kind === "error" && data.action === undefined) {
      const action = actionForError(message, given);
      if (action) data.action = action;
    }
    const key = repeatKey(kind, message, data, error);
    const now = Date.now();
    const recent = key === undefined ? undefined : recentOutcomes.get(key);
    if (recent && now - recent.at < TOAST_REPEAT_WINDOW) return recent.id;
    if (error !== undefined) data.description = withReference(error, data.description, fallback);
    const id = sonnerToast[kind](message, timed(data));
    if (report) rememberReport(id, report);
    if (key !== undefined) {
      recentOutcomes.set(key, { id, at: now });
      for (const [old, entry] of recentOutcomes) if (now - entry.at >= TOAST_REPEAT_WINDOW) recentOutcomes.delete(old);
    }
    return id;
  };
}
function withReference(
  error: unknown,
  description: SonnerExternalToast["description"],
  fallback: string | undefined,
): SonnerExternalToast["description"] {
  const reference = errorReference(error);
  const text = description ?? (fallback === undefined ? undefined : currentText().errorMessage(error, fallback));
  if (!reference) return text;
  return () => (
    <>
      {typeof text === "function" ? text() : text}
      <ErrorReference reference={reference} />
    </>
  );
}

function promiseToast<T>(
  promise: Parameters<typeof sonnerToast.promise<T>>[0],
  data?: Parameters<typeof sonnerToast.promise<T>>[1] & { report?: NotificationMetadata },
) {
  if (!data) return sonnerToast.promise(promise, data);
  const { report, ...options } = data;
  const id = options.id ?? `openbot-promise-${++promiseId}`;
  const failed = (error: unknown): never => {
    rememberReport(id, {
      operation: report?.operation ?? "other",
      source: report?.source ?? "action",
      cause_code: classifyFailure(error),
    });
    throw error;
  };
  return sonnerToast.promise(typeof promise === "function" ? () => promise().catch(failed) : promise.catch(failed), {
    ...options,
    id,
  });
}
export const toast = Object.assign(
  (message: ToastContent, data?: SonnerExternalToast) => sonnerToast(message, timed(data)),
  sonnerToast,
  {
    success: timedToast(sonnerToast.success),
    info: timedToast(sonnerToast.info),
    message: timedToast(sonnerToast.message),
    custom: (...[content, data]: Parameters<typeof sonnerToast.custom>) => sonnerToast.custom(content, timed(data)),
    error: outcomeToast("error"),
    warning: outcomeToast("warning"),
    promise: promiseToast,
  },
);

/** Toast lifetime; exported so manual timers settle on the same count. */
export const TOAST_DURATION = 3_000;
/** The longest time a toast shows, for every toast, an important one too. */
export const TOAST_MAX_DURATION = 3_000;

/** At the phone width the toasts leave the top, where the header is, for the bottom, above the search
 * pill or the message box and the home indicator. */
const NARROW_QUERY = "(max-width: 720px) and (pointer: coarse)";
const NARROW_BOTTOM = "calc(env(safe-area-inset-bottom, 0px) + 84px)";
/** A phone shows few toasts at a time, so they never fill the screen. */
const NARROW_VISIBLE_TOASTS = 2;
type ToastOffset = ToasterProps["offset"];
function narrowOffset(offset: ToastOffset): NonNullable<ToastOffset> {
  if (offset === undefined) return { bottom: NARROW_BOTTOM };
  if (typeof offset === "object") return { bottom: NARROW_BOTTOM, ...offset };
  return offset;
}
function createNarrow() {
  const query = typeof window === "undefined" ? undefined : window.matchMedia?.(NARROW_QUERY);
  const [narrow, setNarrow] = createSignal(query?.matches ?? false);
  onSettled(() => {
    if (!query) return;
    const update = (event: MediaQueryListEvent) => setNarrow(event.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  });
  return narrow;
}

export function Toaster(props: ToasterProps): JSX.Element {
  // The desktop app mounts the Toaster outside its text provider, so it follows the active locale.
  const { t } = currentText();
  const notifications = useSonner();
  const sonnerProps = omit(props, "onToastShown", "hidden");
  const narrow = createNarrow();
  const position = () => props.position ?? (narrow() ? "bottom-center" : "top-right");
  const visibleToasts = () => props.visibleToasts ?? (narrow() ? NARROW_VISIBLE_TOASTS : 6);
  createEffect(
    // Tracks `hidden`, so a toast is reported when it shows, not while it is hidden.
    () => ({ toasts: notifications.toasts(), hidden: props.hidden, placement: position(), limit: visibleToasts() }),
    ({ toasts, hidden, placement, limit }) => {
      if (!props.onToastShown || hidden) return;
      const current = new Set(sonnerToast.getToasts().map((item) => item.id));
      for (const id of shown)
        if (!current.has(id)) {
          shown.delete(id);
          reports.delete(id);
        }
      const visibleCounts = new Map<string, number>();
      for (const item of toasts) {
        if (item.toasterId !== props.id) continue;
        const itemPosition = item.position ?? placement;
        const count = visibleCounts.get(itemPosition) ?? 0;
        visibleCounts.set(itemPosition, count + 1);
        if (count >= limit) continue;
        if (item.delete || (item.type !== "error" && item.type !== "warning") || shown.has(item.id)) continue;
        shown.add(item.id);
        props.onToastShown?.({
          ...(reports.get(item.id) ?? { operation: "other", source: "system", cause_code: "unknown" }),
          severity: item.type,
          presentation: "toast",
        });
      }
    },
  );
  let layer: HTMLDivElement | undefined;
  onSettled(() => {
    if (!layer) return;
    const markCloseButtons = () => {
      // solid-sonner renders the close button, so mark it here for the close cue.
      for (const button of layer?.querySelectorAll("[data-close-button]:not([data-cuelume-close])") ?? []) {
        button.setAttribute("data-cuelume-close", "");
        button.setAttribute("data-cuelume-emphasis", "subtle");
      }
    };
    const observer = new MutationObserver(markCloseButtons);
    observer.observe(layer, { childList: true, subtree: true });
    markCloseButtons();
    return () => {
      observer.disconnect();
    };
  });
  return (
    <div ref={layer} data-kb-top-layer="" class={cx("ui-toast-layer", props.hidden && "ui-toast-layer-hidden")}>
      <Sonner
        {...sonnerProps}
        class={cx("ui-toaster", (props.closeButton ?? true) && "ui-toaster-closeable", props.class)}
        theme={props.theme ?? documentColorScheme()}
        position={position()}
        {...(narrow() ? { offset: narrowOffset(props.offset), mobileOffset: narrowOffset(props.mobileOffset) } : {})}
        // A toast past the visible count stays hidden even when hover expands the stack, so an update
        // offer would wait behind another. Six providers can offer an update at once on a computer.
        visibleToasts={visibleToasts()}
        duration={Math.min(props.duration ?? TOAST_DURATION, TOAST_MAX_DURATION)}
        gap={props.gap ?? 8}
        richColors={props.richColors ?? false}
        closeButton={props.closeButton ?? true}
        pauseWhenPageIsHidden={props.pauseWhenPageIsHidden ?? true}
        containerAriaLabel={props.containerAriaLabel ?? t("notification.toast.region")}
        toastOptions={{ closeButtonAriaLabel: t("notification.toast.close"), ...props.toastOptions }}
        icons={{
          success: <CircleCheck class="ui-toast-icon" aria-hidden="true" />,
          info: <Info class="ui-toast-icon" aria-hidden="true" />,
          warning: <TriangleAlert class="ui-toast-icon" aria-hidden="true" />,
          error: <OctagonX class="ui-toast-icon" aria-hidden="true" />,
          loading: <LoaderCircle class="ui-toast-icon ui-toast-loading-icon" aria-hidden="true" />,
          ...props.icons,
        }}
      />
    </div>
  );
}

export type { ToastT } from "solid-sonner";
