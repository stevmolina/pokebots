import { attachmentMimeTypeForName, playableMediaKind } from "@pokebots/contracts/attachment-files";
import { CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT } from "@pokebots/contracts/chat-preview";
import { isHtmlPageFile } from "@pokebots/contracts/chat-visual";
import { type AttachmentSummary, canPreviewAttachment } from "@pokebots/contracts/ipc";
import {
  AudioLines,
  Button,
  Download,
  ExternalLink,
  Film,
  LabelTooltip,
  LabelTooltipTrigger,
  Play,
  RadialProgress,
  RefreshCw,
  Square,
} from "@pokebots/ui";
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { attachmentReferenceTone } from "./AttachmentReference";
import { attachmentThumbnailUrl } from "./attachment-preview-url";
import { CodePreview } from "./CodePreview";
import { MediaFilePreview } from "./MediaFilePreview";
import type { VideoStageMenu } from "./VideoStage";
import { isRemoteVideoUrl, type VideoPoster, videoPosterLoader } from "./video-poster";

/**
 * Reads attachments that have no `previewUrl`: the browser client gets none. Absent (desktop), a card
 * shows only what its `previewUrl` gives.
 */
export interface AttachmentMediaSource {
  /** The loaded URL of an attachment. Reactive. */
  url(attachmentId: string): string | undefined;
  /**
   * Loads the file for inline display. Resolves false when it cannot show inline. An image loads up to
   * `thumbnailLimit`, or up to `generatedImageLimit` with `"generated"`: the image that the user asked an
   * agent to make.
   */
  load(attachment: AttachmentSummary, limit?: "thumbnail" | "generated"): Promise<boolean>;
  /**
   * After an error of a player whose file plays while it arrives: loads the whole file. Resolves false when
   * the player already had the whole file, or when the file is too large.
   */
  loadWhole?(attachment: AttachmentSummary): Promise<boolean>;
  /**
   * Reads the UTF-8 HTML source of an HTML attachment for isolated static inline preview (`srcdoc`
   * with no scripts or network loads), without creating a same-origin blob URL. Resolves null when
   * the file cannot be read or exceeds the inline preview limit.
   */
  readHtml?(attachment: AttachmentSummary): Promise<string | null>;
  /** The small picture of a video, with its shape and length. Null when the host gives none. */
  loadPoster?(attachment: AttachmentSummary): Promise<VideoPoster | null>;
  /** An image up to this size loads when its card shows. */
  thumbnailLimit: number;
  /** A generated image up to this size loads when its message shows. */
  generatedImageLimit: number;
  /** Audio or video up to this size loads on a click. Above it, the card offers only the download. */
  mediaLimit: number;
}

/** In-memory LRU cache of decoded HTML attachment sources so virtualized chat scrolling stays instant. */
const HTML_CACHE_MAX_ENTRIES = 24;
const HTML_CACHE_MAX_CHARS = 4_000_000;
const htmlPreviewCache = new Map<string, string>();
let htmlPreviewCacheChars = 0;

function readCachedHtml(key: string): string | undefined {
  const cached = htmlPreviewCache.get(key);
  if (cached === undefined) return undefined;
  htmlPreviewCache.delete(key);
  htmlPreviewCache.set(key, cached);
  return cached;
}

function storeCachedHtml(key: string, html: string): void {
  const previous = htmlPreviewCache.get(key);
  if (previous !== undefined) {
    htmlPreviewCacheChars -= previous.length;
    htmlPreviewCache.delete(key);
  }
  htmlPreviewCache.set(key, html);
  htmlPreviewCacheChars += html.length;
  for (const [oldKey, oldHtml] of htmlPreviewCache) {
    if (htmlPreviewCache.size <= HTML_CACHE_MAX_ENTRIES && htmlPreviewCacheChars <= HTML_CACHE_MAX_CHARS) break;
    if (oldKey === key) break;
    htmlPreviewCache.delete(oldKey);
    htmlPreviewCacheChars -= oldHtml.length;
  }
}

function htmlCacheKey(attachment: AttachmentSummary): string {
  return attachment.previewUrl ? `url:${attachment.previewUrl}` : `id:${attachment.id}:${attachment.size}`;
}

export function isInlineHtmlAttachment(attachment: Pick<AttachmentSummary, "name" | "mimeType" | "size">): boolean {
  const mimeType = attachment.mimeType || attachmentMimeTypeForName(attachment.name);
  return isHtmlPageFile({ name: attachment.name, mimeType }) && attachment.size <= CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT;
}

const noopOpenLink = () => undefined;

/** The download of an attachment from a joined server, from the click until the file arrives. */
export type AttachmentDownloadState = { phase: "downloading"; received: number; total: number } | { phase: "failed" };

/** Shows and controls the downloads of a joined server. Absent, a card shows no download state. */
export interface AttachmentDownloads {
  /** The download of an attachment. Reactive. Undefined when none runs and the last one did not fail. */
  state(attachmentId: string): AttachmentDownloadState | undefined;
  stop(attachment: AttachmentSummary): void;
  /** Repeats the action of the failed download. */
  retry(attachment: AttachmentSummary): void;
}

export function AttachmentCards(props: {
  attachments: AttachmentSummary[];
  mediaSource?: AttachmentMediaSource | undefined;
  downloads?: AttachmentDownloads | undefined;
  /** `origin` is the clicked card, for a viewer that zooms out of it. */
  onPreview: (attachment: AttachmentSummary, origin: HTMLElement) => void;
  onAction: (attachment: AttachmentSummary, action: "open" | "reveal" | "download") => void;
  /** Opens external links clicked inside an inline HTML attachment preview. */
  onOpenLink?: ((url: string) => void) | undefined;
}) {
  const { t, format } = useText();
  // An image whose preview does not load was deleted from the host, or never arrived. The card
  // keeps its place in the message and says so, instead of an empty frame.
  const [missing, setMissing] = createSignal<ReadonlySet<string>>(new Set());
  const mediaKind = (attachment: AttachmentSummary) =>
    playableMediaKind(attachment.mimeType || attachmentMimeTypeForName(attachment.name));
  const isMissing = (attachment: AttachmentSummary) => missing().has(attachment.id);
  const markMissing = (attachment: AttachmentSummary) => setMissing((current) => new Set(current).add(attachment.id));
  const [loadingMedia, setLoadingMedia] = createSignal<ReadonlySet<string>>(new Set());
  // Loaded HTML source for inline static preview, keyed by attachment id. Failed loads stay absent
  // so the attachment falls back cleanly to the file card.
  const [htmlSources, setHtmlSources] = createSignal<ReadonlyMap<string, string>>(new Map());
  const [htmlFailed, setHtmlFailed] = createSignal<ReadonlySet<string>>(new Set());
  const htmlLoading = new Set<string>();
  const canLoadHtml = (attachment: AttachmentSummary) =>
    !isMissing(attachment) &&
    !htmlFailed().has(attachment.id) &&
    isInlineHtmlAttachment(attachment) &&
    (Boolean(attachment.previewUrl) || Boolean(props.mediaSource?.readHtml));
  const htmlSourceFor = (attachment: AttachmentSummary) =>
    htmlSources().get(attachment.id) ??
    (canLoadHtml(attachment) ? readCachedHtml(htmlCacheKey(attachment)) : undefined);
  const showsHtmlPreview = (attachment: AttachmentSummary) =>
    !isMissing(attachment) && Boolean(htmlSourceFor(attachment));
  const markHtmlFailed = (attachment: AttachmentSummary) =>
    setHtmlFailed((current) => new Set(current).add(attachment.id));

  createEffect(
    () => ({ attachments: props.attachments, readHtml: props.mediaSource?.readHtml }),
    ({ attachments, readHtml }) => {
      let active = true;
      for (const attachment of attachments) {
        if (!isInlineHtmlAttachment(attachment)) continue;
        if (missing().has(attachment.id) || htmlFailed().has(attachment.id)) continue;
        const key = htmlCacheKey(attachment);
        const cached = readCachedHtml(key);
        if (cached !== undefined) {
          if (!htmlSources().has(attachment.id)) {
            setHtmlSources((current) => new Map(current).set(attachment.id, cached));
          }
          continue;
        }
        if (htmlLoading.has(key)) continue;
        const loader = attachment.previewUrl
          ? fetchHtmlPreviewUrl(attachment.previewUrl)
          : readHtml
            ? readHtml(attachment).then((html) =>
                html === null ? { status: "failed" as const } : { status: "ok" as const, html },
              )
            : null;
        if (!loader) continue;
        htmlLoading.add(key);
        void loader
          .then((result) => {
            if (!active) return;
            if (result.status === "missing") {
              markMissing(attachment);
              return;
            }
            if (result.status === "ok" && result.html.trim()) {
              storeCachedHtml(key, result.html);
              setHtmlSources((current) => new Map(current).set(attachment.id, result.html));
              return;
            }
            markHtmlFailed(attachment);
          })
          .catch(() => {
            if (active) markHtmlFailed(attachment);
          })
          .finally(() => {
            htmlLoading.delete(key);
          });
      }
      return () => {
        active = false;
      };
    },
  );
  // Set by the click that loads a file, until the file starts. A kept `autoplay` would start the file
  // again each time its player is made again, as when the host sends the message again.
  const [playRequested, setPlayRequested] = createSignal<ReadonlySet<string>>(new Set());
  const started = (attachment: AttachmentSummary) => {
    if (!playRequested().has(attachment.id)) return;
    setPlayRequested((current) => {
      const next = new Set(current);
      next.delete(attachment.id);
      return next;
    });
  };
  // A video that cannot play or load goes back to its card, which has its name and its buttons.
  const [unplayable, setUnplayable] = createSignal<ReadonlySet<string>>(new Set());
  const markUnplayable = (attachment: AttachmentSummary) =>
    setUnplayable((current) => new Set(current).add(attachment.id));
  const sourceUrl = (attachment: AttachmentSummary) =>
    attachment.previewUrl ? undefined : props.mediaSource?.url(attachment.id);
  const imageUrl = (attachment: AttachmentSummary) => attachment.previewUrl ?? sourceUrl(attachment);
  const canLoadMedia = (attachment: AttachmentSummary) =>
    !attachment.previewUrl &&
    Boolean(mediaKind(attachment)) &&
    props.mediaSource !== undefined &&
    attachment.size <= props.mediaSource.mediaLimit &&
    !sourceUrl(attachment);
  /** A video that can load shows its player before it has a file: Play in the player loads it. */
  const showsPlayer = (attachment: AttachmentSummary) =>
    !isMissing(attachment) &&
    (Boolean(imageUrl(attachment)) || (mediaKind(attachment) === "video" && canLoadMedia(attachment)));
  const showsVideo = (attachment: AttachmentSummary) =>
    mediaKind(attachment) === "video" && showsPlayer(attachment) && !unplayable().has(attachment.id);
  const download = (attachment: AttachmentSummary) => props.downloads?.state(attachment.id);
  const downloading = (attachment: AttachmentSummary) => {
    const state = download(attachment);
    return state?.phase === "downloading" ? state : undefined;
  };
  const percent = (state: { received: number; total: number }) =>
    state.total > 0 ? Math.min(100, Math.floor((state.received / state.total) * 100)) : 0;
  const status = (attachment: AttachmentSummary) => {
    if (isMissing(attachment)) return t("attachment.notFound");
    const state = download(attachment);
    if (state?.phase === "failed") return t("attachment.downloadFailed");
    if (state?.phase === "downloading")
      return t("attachment.downloadProgress", {
        received: format.fileSizeAmount(state.received, state.total),
        total: format.fileSize(state.total),
      });
    return format.fileSize(attachment.size);
  };
  // Sound keeps its old rule. A video shows its first frame, but not from a joined server: that file
  // arrives whole, so the player gets nothing before Play.
  const mediaPreload = (attachment: AttachmentSummary) => {
    if (mediaKind(attachment) === "video") return isRemoteVideoUrl(attachment.previewUrl) ? "none" : "metadata";
    return attachment.previewUrl ? "none" : "metadata";
  };
  const loadMedia = async (attachment: AttachmentSummary, whole = false) => {
    const source = props.mediaSource;
    if (loadingMedia().has(attachment.id)) return;
    if (!source || (whole && !source.loadWhole)) {
      if (whole) markUnplayable(attachment);
      return;
    }
    setLoadingMedia((current) => new Set(current).add(attachment.id));
    try {
      if (await (whole ? source.loadWhole?.(attachment) : source.load(attachment)))
        setPlayRequested((current) => new Set(current).add(attachment.id));
      else markUnplayable(attachment);
    } finally {
      setLoadingMedia((current) => {
        const next = new Set(current);
        next.delete(attachment.id);
        return next;
      });
    }
  };

  return (
    <div class="message-attachments">
      <For each={props.attachments}>
        {(attachment) => {
          const source = props.mediaSource;
          if (
            source &&
            !attachment.previewUrl &&
            attachment.previewKind === "image" &&
            attachment.size <= source.thumbnailLimit
          )
            void source.load(attachment);
          let card: HTMLDivElement | undefined;
          // A video shows only its player. Its name and size show on hover, and its actions on a right click.
          const videoMenu = (): VideoStageMenu => {
            const actions = [
              { label: t("common.download"), onSelect: () => props.onAction(attachment, "download") },
              { label: t("attachment.openFile"), onSelect: () => props.onAction(attachment, "open") },
            ];
            if (canPreviewAttachment(attachment) && card) {
              const origin = card;
              actions.unshift({
                label: t("chat.preview.preview"),
                onSelect: () => props.onPreview(attachment, origin),
              });
            }
            return {
              details: [attachment.name, status(attachment)],
              actions,
            };
          };
          const player = () => (
            <MediaFilePreview
              kind={mediaKind(attachment)}
              src={imageUrl(attachment)}
              name={attachment.name}
              class="attachment-media-player"
              preload={mediaPreload(attachment)}
              autoplay={playRequested().has(attachment.id)}
              attachmentId={attachment.id}
              loading={loadingMedia().has(attachment.id)}
              onLoad={() => void loadMedia(attachment)}
              onPlay={() => started(attachment)}
              onError={() => void loadMedia(attachment, true)}
              menu={videoMenu()}
              loadPoster={videoPosterLoader(attachment, props.mediaSource)}
            />
          );
          return (
            <div
              ref={card}
              class="message-attachment"
              data-media={mediaKind(attachment) ?? undefined}
              data-player={showsVideo(attachment) ? "video" : undefined}
              data-html-preview={showsHtmlPreview(attachment) ? "true" : undefined}
              data-status={isMissing(attachment) ? "missing" : undefined}
              data-download={download(attachment)?.phase}
            >
              {/* An HTML attachment renders directly in the isolated static preview, with no duplicate file card. */}
              <Show when={htmlSourceFor(attachment)}>
                {(html) => (
                  <div class="attachment-html-preview" data-attachment-id={attachment.id}>
                    <CodePreview
                      block={{ type: "code", code: html(), language: "html", filename: attachment.name }}
                      kind="html"
                      onOpenLink={props.onOpenLink ?? noopOpenLink}
                      onExpand={
                        canPreviewAttachment(attachment) ? (origin) => props.onPreview(attachment, origin) : undefined
                      }
                      onDownload={() => props.onAction(attachment, "download")}
                      downloadLabel={t("attachment.download", { name: attachment.name })}
                    />
                  </div>
                )}
              </Show>
              {/* A video shows as a generated video does: only the player. Its row shows during a download. */}
              <Show when={showsVideo(attachment)}>{player()}</Show>
              <Button
                variant="ghost"
                type="button"
                class="attachment-preview-button"
                disabled={isMissing(attachment) || !canPreviewAttachment(attachment)}
                aria-label={t("attachment.preview", { name: attachment.name })}
                data-attachment-id={attachment.id}
                data-cuelume-tap="open"
                onClick={(event) => props.onPreview(attachment, event.currentTarget)}
              >
                <Show
                  when={attachment.previewKind === "image" && imageUrl(attachment) && !isMissing(attachment)}
                  fallback={
                    <span
                      class="attachment-file-visual"
                      data-file-tone={attachmentReferenceTone(attachment.name)}
                      aria-hidden="true"
                    >
                      <Show when={mediaKind(attachment)} fallback={<AttachmentFileIcon />}>
                        <Show when={mediaKind(attachment) === "audio"} fallback={<Film />}>
                          <AudioLines />
                        </Show>
                      </Show>
                    </span>
                  }
                >
                  <span
                    class="attachment-file-visual attachment-file-image"
                    data-file-tone={attachmentReferenceTone(attachment.name)}
                  >
                    <img
                      src={attachmentThumbnailUrl({ ...attachment, previewUrl: imageUrl(attachment) ?? null }) ?? ""}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      // A loaded copy exists, so its error does not mean that the host lost the file.
                      onError={() => {
                        if (attachment.previewUrl) markMissing(attachment);
                      }}
                    />
                  </span>
                </Show>
                <span class="attachment-file-copy">
                  <strong title={attachment.name}>{attachment.name}</strong>
                  <small>{status(attachment)}</small>
                </span>
              </Button>
              <Show when={!isMissing(attachment)}>
                {/* A video loads from Play in its own player. */}
                <Show when={canLoadMedia(attachment) && mediaKind(attachment) === "audio"}>
                  <Button
                    variant="ghost"
                    type="button"
                    class="attachment-open-button"
                    aria-label={t("attachment.loadMedia", { name: attachment.name })}
                    disabled={loadingMedia().has(attachment.id)}
                    aria-busy={loadingMedia().has(attachment.id) ? "true" : undefined}
                    onClick={() => void loadMedia(attachment)}
                  >
                    <Play />
                  </Button>
                </Show>
                <Switch
                  fallback={
                    <Button
                      variant="ghost"
                      type="button"
                      class="attachment-open-button"
                      aria-label={t("attachment.download", { name: attachment.name })}
                      onClick={() => props.onAction(attachment, "download")}
                    >
                      <Download />
                    </Button>
                  }
                >
                  <Match when={downloading(attachment)}>
                    {(state) => (
                      <Button
                        variant="ghost"
                        type="button"
                        class="attachment-open-button attachment-download-stop"
                        aria-label={t("attachment.stopDownload", {
                          name: attachment.name,
                          percent: String(percent(state())),
                        })}
                        onClick={() => props.downloads?.stop(attachment)}
                      >
                        <RadialProgress class="attachment-download-ring" value={percent(state())} aria-hidden="true">
                          <Square />
                        </RadialProgress>
                      </Button>
                    )}
                  </Match>
                  <Match when={download(attachment)?.phase === "failed"}>
                    <Button
                      variant="ghost"
                      type="button"
                      class="attachment-open-button"
                      aria-label={t("attachment.retryDownload", { name: attachment.name })}
                      onClick={() => props.downloads?.retry(attachment)}
                    >
                      <RefreshCw />
                    </Button>
                  </Match>
                </Switch>
                <LabelTooltip content={t("attachment.openFile")}>
                  <LabelTooltipTrigger
                    as={Button}
                    variant="ghost"
                    type="button"
                    class="attachment-open-button"
                    aria-label={t("attachment.open", { name: attachment.name })}
                    disabled={downloading(attachment) !== undefined}
                    onClick={() => props.onAction(attachment, "open")}
                  >
                    <ExternalLink />
                  </LabelTooltipTrigger>
                </LabelTooltip>
              </Show>
              <Show when={showsPlayer(attachment) && !showsVideo(attachment)}>{player()}</Show>
            </div>
          );
        }}
      </For>
    </div>
  );
}

export function fileBadge(attachment: AttachmentSummary): string {
  if (attachment.previewKind === "pdf") return "PDF";
  if (attachment.previewKind === "text") return "TXT";
  return attachment.name.split(".").at(-1)?.slice(0, 4).toUpperCase() || "FILE";
}

async function fetchHtmlPreviewUrl(
  url: string,
): Promise<{ status: "ok"; html: string } | { status: "missing" } | { status: "failed" }> {
  const response = await fetch(url);
  if (response.status === 404) return { status: "missing" };
  if (!response.ok) return { status: "failed" };
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT) return { status: "failed" };
  return { status: "ok", html: new TextDecoder().decode(buffer) };
}

function AttachmentFileIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20">
      <path d="M5.5 2.75h5.75l3.25 3.5v11H5.5z" />
      <path d="M11.25 2.75v3.5h3.25M7.75 10h4.5M7.75 13h4.5" />
    </svg>
  );
}
