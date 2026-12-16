import { type ChatPreviewKind, chatHtmlPreviewDocument } from "@pokebots/contracts/chat-preview";
import { Button, Code, Dialog, Download, Maximize2, SlidingTabs } from "@pokebots/ui";
import { prefersReducedMotion } from "@pokebots/ui/utils";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { documentColorScheme } from "../../document-color-scheme";
import { useText } from "../../text";
import { CodeBlock } from "./CodeBlock";
import { CloseIcon } from "./ConversationIcons";
import { createSmoothHeightResize } from "./createSmoothHeightResize";
import type { MessageCodeBlock } from "./DataTable";
import { DiagramCanvas } from "./DiagramCanvas";
import { BACKDROP_IN, BACKDROP_OUT, IMAGE_FADE_IN, ZOOM_IN, ZOOM_OUT, ZOOM_OUT_DURATION } from "./lightbox-motion";
import { type MermaidDiagram, mermaidDiagram } from "./mermaid-diagram";
import { safeBrowserUrl } from "./RichMessageText";

type DiagramState = { status: "drawing" } | MermaidDiagram;
type PreviewView = "preview" | "code";
/** Maximum pointer travel in pixels that still counts as a touch tap rather than a scroll or drag. */
const TOUCH_TAP_SLOP_PX = 10;

/**
 * A fenced ```html or ```mermaid block, or an inline HTML attachment preview: renders the page or
 * diagram with a switch to its code and a larger view. For HTML, the rendered document shows
 * directly with no app-added frame, background, or padding, and compact controls appear on hover,
 * keyboard focus, or touch tap. While a block streams, it shows the code, because half a page or
 * diagram is not worth drawing. A diagram that Mermaid cannot draw stays code, with the reason
 * above it.
 */
export function CodePreview(props: {
  block: MessageCodeBlock;
  kind: ChatPreviewKind;
  streaming?: boolean;
  onOpenLink: (url: string) => void;
  /** Optional custom expand handler, such as opening an HTML attachment in the full file preview panel. */
  onExpand?: ((origin: HTMLElement) => void) | undefined;
  /** Optional download action, shown only when applicable (for example, an HTML attachment). */
  onDownload?: (() => void) | undefined;
  /** Accessible label for the download button. Defaults to the generic download label. */
  downloadLabel?: string | undefined;
}) {
  const { t } = useText();
  const [view, setView] = createSignal<PreviewView>("preview");
  const [expanded, setExpanded] = createSignal(false);
  const [controlsOpen, setControlsOpen] = createSignal(false);
  const [diagram, setDiagram] = createSignal<DiagramState>({ status: "drawing" });
  const [diagramAttempt, setDiagramAttempt] = createSignal(0);
  let diagramRun = 0;
  let card: HTMLElement | undefined;
  let expandButton: HTMLButtonElement | undefined;
  let resize: HTMLDivElement | undefined;
  let views: HTMLDivElement | undefined;

  createEffect(
    () => {
      diagramAttempt();
      return props.kind === "mermaid" && !props.streaming
        ? { source: props.block.code, scheme: documentColorScheme() }
        : null;
    },
    (drawn) => {
      const run = ++diagramRun;
      if (drawn === null) return;
      setDiagram({ status: "drawing" });
      void mermaidDiagram(drawn.source, drawn.scheme).then((result) => {
        if (run === diagramRun) setDiagram(result);
      });
    },
  );
  onSettled(() => () => {
    diagramRun += 1;
  });
  // The block eases to the height of the view that the switch selects.
  createSmoothHeightResize({ container: () => resize, content: () => views });

  const diagramFailure = () => {
    const state = diagram();
    return props.kind === "mermaid" &&
      !props.streaming &&
      (state.status === "invalid" || state.status === "unavailable")
      ? state
      : undefined;
  };
  const invalidDiagramMessage = () => {
    const failure = diagramFailure();
    return failure?.status === "invalid" ? failure.message : "";
  };
  const previewable = () => !props.streaming && !diagramFailure();
  const isHtml = () => props.kind === "html";
  const floatingToolbar = () => previewable() && view() === "preview";
  const title = () =>
    props.kind === "html" ? (props.block.filename ?? t("chat.preview.htmlTitle")) : t("chat.preview.mermaidTitle");
  const downloadLabel = () => props.downloadLabel ?? t("common.download");

  // Dismiss touch-toggled controls when tapping outside the preview or pressing Escape.
  createEffect(
    () => isHtml() && floatingToolbar() && controlsOpen(),
    (active) => {
      if (!active) return;
      const onOutsidePointerDown = (event: PointerEvent) => {
        if (event.target instanceof Node && card?.contains(event.target)) return;
        setControlsOpen(false);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") setControlsOpen(false);
      };
      window.addEventListener("pointerdown", onOutsidePointerDown, true);
      window.addEventListener("keydown", onKeyDown);
      return () => {
        window.removeEventListener("pointerdown", onOutsidePointerDown, true);
        window.removeEventListener("keydown", onKeyDown);
      };
    },
  );

  const toggleTouchControls = () => {
    if (!isHtml() || !floatingToolbar()) return;
    setControlsOpen((open) => !open);
  };

  const handleExpand = () => {
    setControlsOpen(false);
    const origin = card ?? expandButton;
    if (props.onExpand && origin) {
      props.onExpand(origin);
      return;
    }
    setExpanded(true);
  };

  const content = (fill: boolean) => (
    <Switch>
      <Match when={props.kind === "html"}>
        <HtmlPreviewFrame
          html={props.block.code}
          title={title()}
          fill={fill}
          onOpenLink={props.onOpenLink}
          onTouchTap={fill ? undefined : toggleTouchControls}
        />
      </Match>
      <Match when={diagram().status === "drawing"}>
        <p class="message-preview-status" role="status">
          {t("chat.preview.drawing")}
        </p>
      </Match>
      <Match when={diagramUrl(diagram())}>
        {(url) =>
          fill ? (
            <DiagramCanvas url={url()} title={title()} />
          ) : (
            <img class="message-preview-diagram" src={url()} alt={title()} />
          )
        }
      </Match>
    </Switch>
  );

  const htmlPreviewViews = (code: JSX.Element) => (
    <div class="message-preview-resize" ref={(element) => (resize = element)}>
      <div class="ui-sliding-tabs-content-slot message-preview-views" ref={(element) => (views = element)}>
        <div
          class="ui-sliding-tabs-content message-preview-view"
          data-selected={view() === "preview" ? "" : undefined}
          aria-hidden={view() === "preview" ? undefined : "true"}
          inert={view() === "preview" ? undefined : true}
        >
          <div class="message-preview-body" data-preview-kind={props.kind}>
            {content(false)}
          </div>
        </div>
        <div
          class="ui-sliding-tabs-content message-preview-view"
          data-selected={view() === "code" ? "" : undefined}
          aria-hidden={view() === "code" ? undefined : "true"}
          inert={view() === "code" ? undefined : true}
        >
          {code}
        </div>
      </div>
    </div>
  );

  const mermaidPreviewViews = (code: JSX.Element) => (
    <div class="message-preview-resize" ref={(element) => (resize = element)}>
      <SlidingTabs.ContentSlot class="message-preview-views" ref={(element) => (views = element)}>
        <SlidingTabs.Content value="preview" class="message-preview-view">
          <div class="message-preview-body" data-preview-kind={props.kind}>
            {content(false)}
          </div>
        </SlidingTabs.Content>
        <SlidingTabs.Content value="code" class="message-preview-view">
          {code}
        </SlidingTabs.Content>
      </SlidingTabs.ContentSlot>
    </div>
  );

  const failedDiagram = (code: JSX.Element) => (
    <>
      <div class="message-preview-failure" role="status">
        <Show
          when={diagramFailure()?.status === "unavailable"}
          fallback={
            <>
              <span>{t("chat.preview.diagramInvalid")}</span>
              <Show when={invalidDiagramMessage()}>
                {(message) => (
                  <pre class="message-preview-failure-detail" dir="ltr">
                    {message()}
                  </pre>
                )}
              </Show>
            </>
          }
        >
          <span>{t("chat.preview.diagramUnavailable")}</span>
          <Button type="button" variant="ghost" size="xs" onClick={() => setDiagramAttempt((attempt) => attempt + 1)}>
            {t("common.retry")}
          </Button>
        </Show>
      </div>
      {code}
    </>
  );

  const trailingActions = (
    <Show when={previewable()}>
      <Show when={props.onDownload}>
        {(download) => (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            class="message-code-copy message-preview-action"
            aria-label={downloadLabel()}
            title={downloadLabel()}
            onClick={() => download()()}
          >
            <Download aria-hidden="true" />
            <span class="message-code-action-label">{t("common.download")}</span>
          </Button>
        )}
      </Show>
      <Button
        ref={expandButton}
        type="button"
        variant="ghost"
        size="xs"
        class="message-code-copy message-preview-expand"
        aria-label={t("chat.preview.expandLabel")}
        title={t("chat.preview.expandLabel")}
        data-cuelume-open=""
        onClick={handleExpand}
      >
        <Maximize2 aria-hidden="true" />
        <span class="message-code-action-label">{t("chat.preview.expandLabel")}</span>
      </Button>
    </Show>
  );

  const dialog = (
    <Show when={expanded() && previewable()}>
      <PreviewDialog
        title={title()}
        kind={props.kind}
        origin={() => card}
        onClosed={() => {
          setExpanded(false);
          if (expandButton?.isConnected) expandButton.focus({ preventScroll: true });
        }}
      >
        {content(true)}
      </PreviewDialog>
    </Show>
  );

  // Track touch taps on the outer container in case the user taps outside the iframe document.
  let containerTouch: { id: number; x: number; y: number } | undefined;
  const onContainerPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return;
    if (event.target instanceof Element && event.target.closest(".message-code-header")) return;
    containerTouch = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const onContainerPointerUp = (event: PointerEvent) => {
    if (!containerTouch || event.pointerId !== containerTouch.id) return;
    const distance = Math.hypot(event.clientX - containerTouch.x, event.clientY - containerTouch.y);
    containerTouch = undefined;
    if (distance < TOUCH_TAP_SLOP_PX) toggleTouchControls();
  };
  const onContainerPointerCancel = () => {
    containerTouch = undefined;
  };
  const onContainerPointerLeave = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && controlsOpen()) setControlsOpen(false);
  };

  return (
    <Show
      when={isHtml()}
      fallback={
        <SlidingTabs.Root
          ref={card}
          class="message-preview"
          data-preview-kind={props.kind}
          data-toolbar={floatingToolbar() ? "floating" : undefined}
          value={view()}
          onChange={(value: string) => setView(value === "code" ? "code" : "preview")}
        >
          <CodeBlock
            block={props.block}
            streaming={props.streaming}
            actions={
              <Show when={previewable()}>
                <SlidingTabs.List class="message-preview-switch" aria-label={t("chat.preview.switchLabel")}>
                  <SlidingTabs.Trigger value="preview">{t("chat.preview.preview")}</SlidingTabs.Trigger>
                  <SlidingTabs.Trigger value="code">{t("chat.preview.code")}</SlidingTabs.Trigger>
                </SlidingTabs.List>
              </Show>
            }
            trailingActions={trailingActions}
            body={previewable() ? mermaidPreviewViews : diagramFailure() ? failedDiagram : undefined}
          />
          {dialog}
        </SlidingTabs.Root>
      }
    >
      <div
        ref={(element) => (card = element)}
        class="message-preview"
        data-preview-kind="html"
        data-toolbar={floatingToolbar() ? "floating" : undefined}
        data-controls-open={floatingToolbar() && controlsOpen() ? "true" : undefined}
        onPointerDown={onContainerPointerDown}
        onPointerUp={onContainerPointerUp}
        onPointerCancel={onContainerPointerCancel}
        onPointerLeave={onContainerPointerLeave}
      >
        <CodeBlock
          block={props.block}
          streaming={props.streaming}
          actions={
            <Show when={previewable()}>
              <Show
                when={view() === "preview"}
                fallback={
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="message-code-copy message-preview-toggle"
                    aria-label={t("chat.preview.preview")}
                    title={t("chat.preview.preview")}
                    onClick={() => {
                      setControlsOpen(false);
                      setView("preview");
                    }}
                  >
                    {t("chat.preview.preview")}
                  </Button>
                }
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  class="message-code-copy message-preview-action"
                  aria-label={t("chat.preview.code")}
                  title={t("chat.preview.code")}
                  onClick={() => {
                    setControlsOpen(false);
                    setView("code");
                  }}
                >
                  <Code aria-hidden="true" />
                  <span class="message-code-action-label">{t("chat.preview.code")}</span>
                </Button>
              </Show>
            </Show>
          }
          trailingActions={trailingActions}
          body={previewable() ? htmlPreviewViews : undefined}
        />
        {dialog}
      </div>
    </Show>
  );
}

function diagramUrl(state: DiagramState): string | undefined {
  return state.status === "ready" ? state.url : undefined;
}

const CONTENT_FADE_IN: KeyframeAnimationOptions = { ...IMAGE_FADE_IN, delay: 90, fill: "backwards" };
const CONTENT_FADE_OUT: KeyframeAnimationOptions = { duration: 120, easing: "linear", fill: "forwards" };

/**
 * The larger view. It grows out of the block that opened it and goes back into it when it
 * closes, as the image viewer does with a thumbnail. With reduced motion, or when the block has
 * left the list, it only fades.
 */
function PreviewDialog(props: {
  title: string;
  kind: ChatPreviewKind;
  origin: () => HTMLElement | undefined;
  onClosed: () => void;
  children: JSX.Element;
}) {
  const { t } = useText();
  let backdrop: HTMLElement | undefined;
  let surface: HTMLElement | undefined;
  let body: HTMLDivElement | undefined;
  let frame: number | undefined;
  let closing = false;

  /** The transform that puts the dialog on the block, or undefined when it only fades. */
  const originTransform = (): string | undefined => {
    const origin = props.origin();
    if (!surface || !origin?.isConnected || prefersReducedMotion()) return undefined;
    const from = origin.getBoundingClientRect();
    const to = surface.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return undefined;
    const x = from.left - to.left;
    const y = from.top - to.top;
    return `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  };

  const open = () => {
    frame = undefined;
    // The portal can attach after this component settles; the dialog stays hidden until then.
    if (!surface?.isConnected || !backdrop) {
      frame = requestAnimationFrame(open);
      return;
    }
    const from = originTransform();
    surface.dataset.shown = "";
    backdrop.animate([{ opacity: 0 }, { opacity: 1 }], BACKDROP_IN);
    if (from) {
      surface.animate([{ transform: from }, { transform: "none" }], ZOOM_IN);
      body?.animate([{ opacity: 0 }, { opacity: 1 }], CONTENT_FADE_IN);
    } else {
      surface.animate([{ opacity: 0 }, { opacity: 1 }], IMAGE_FADE_IN);
    }
  };

  const close = () => {
    if (closing) return;
    closing = true;
    if (!surface || !backdrop) {
      props.onClosed();
      return;
    }
    const to = originTransform();
    const animations = [backdrop.animate([{ opacity: 1 }, { opacity: 0 }], BACKDROP_OUT)];
    if (to) {
      animations.push(
        surface.animate([{ transform: "none" }, { transform: to }], ZOOM_OUT),
        // The dialog fades at the end, so the block under it takes its place.
        surface.animate([{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }], {
          duration: ZOOM_OUT_DURATION,
          fill: "forwards",
        }),
      );
      if (body) animations.push(body.animate([{ opacity: 1 }, { opacity: 0 }], CONTENT_FADE_OUT));
    } else {
      animations.push(surface.animate([{ opacity: 1 }, { opacity: 0 }], CONTENT_FADE_OUT));
    }
    void Promise.all(animations.map((animation) => animation.finished))
      .catch(() => undefined)
      .then(props.onClosed);
  };

  onSettled(() => {
    open();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  });

  return (
    <Dialog.Root open onOpenChange={(isOpen) => !isOpen && close()}>
      <Dialog.Portal>
        <Dialog.Overlay ref={backdrop} class="message-preview-backdrop">
          <Dialog.Content ref={surface} class="message-preview-dialog" as="section">
            <header class="message-preview-dialog-header">
              <Dialog.Title class="message-preview-dialog-title">{props.title}</Dialog.Title>
              <Button
                variant="ghost"
                size="icon-sm"
                type="button"
                aria-label={t("common.close")}
                title={t("common.close")}
                data-cuelume-tap="close"
                onClick={close}
              >
                <CloseIcon />
              </Button>
            </header>
            <div ref={(element) => (body = element)} class="message-preview-dialog-body" data-preview-kind={props.kind}>
              {props.children}
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Agent HTML in a sandboxed frame. Without `allow-scripts` nothing in the page runs, and the page
 * policy blocks every request, so the page can only draw itself. `allow-same-origin` is safe
 * without scripts, and it lets the app read the page height, open its links in the browser, and
 * toggle floating controls on touch tap.
 */
function HtmlPreviewFrame(props: {
  html: string;
  title: string;
  fill: boolean;
  onOpenLink: (url: string) => void;
  onTouchTap?: (() => void) | undefined;
}) {
  const [height, setHeight] = createSignal<number>();
  let frame: HTMLIFrameElement | undefined;
  let bodyObserver: ResizeObserver | undefined;
  const measure = () => {
    const page = frame?.contentDocument;
    const root = page?.documentElement;
    if (!root) return;
    const bodyHeight = page.body?.getBoundingClientRect().height ?? 0;
    const contentHeight = Math.max(root.getBoundingClientRect().height, bodyHeight);
    const overflowHeight = root.scrollHeight > (frame?.clientHeight ?? 0) ? root.scrollHeight : 0;
    const next = Math.ceil(Math.max(contentHeight, overflowHeight));
    if (next > 0) setHeight(next);
  };
  const findLink = (event: Event): Element | undefined => {
    const page = frame?.contentDocument;
    if (!page) return undefined;
    const path = event.composedPath();
    return [...page.querySelectorAll("a, area")].find((anchor) => path.includes(anchor));
  };
  const openLink = (event: MouseEvent) => {
    const page = frame?.contentDocument;
    if (!page) return;
    const link = findLink(event);
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      page.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView();
      return;
    }
    const url = safeBrowserUrl(href);
    if (url) props.onOpenLink(url);
  };
  onSettled(() => {
    // The page reflows when the message gets narrower or wider.
    const observer = new ResizeObserver(measure);
    if (frame) observer.observe(frame);
    return () => {
      observer.disconnect();
      bodyObserver?.disconnect();
    };
  });
  return (
    <iframe
      ref={(element) => (frame = element)}
      class="message-preview-frame"
      title={props.title}
      sandbox="allow-same-origin"
      referrerpolicy="no-referrer"
      srcdoc={chatHtmlPreviewDocument(props.html, { colorScheme: documentColorScheme() })}
      style={props.fill || height() === undefined ? undefined : `--message-preview-height: ${height()}px`}
      onLoad={() => {
        measure();
        const page = frame?.contentDocument;
        if (!page) return;
        bodyObserver?.disconnect();
        if (page.body) {
          bodyObserver = new ResizeObserver(measure);
          bodyObserver.observe(page.body);
        }
        page.addEventListener("click", openLink);
        if (props.onTouchTap) {
          let touchStart: { id: number; x: number; y: number } | undefined;
          page.addEventListener("pointerdown", (event) => {
            if (event.pointerType !== "touch" || findLink(event)) return;
            touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
          });
          page.addEventListener("pointerup", (event) => {
            if (!touchStart || event.pointerId !== touchStart.id) return;
            const distance = Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y);
            touchStart = undefined;
            if (distance < TOUCH_TAP_SLOP_PX && !findLink(event)) props.onTouchTap?.();
          });
          page.addEventListener("pointercancel", () => {
            touchStart = undefined;
          });
        }
      }}
    />
  );
}
