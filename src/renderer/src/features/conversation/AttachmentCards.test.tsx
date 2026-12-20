import { CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT, CHAT_HTML_PREVIEW_POLICY } from "@pokebots/contracts/chat-preview";
import type { AttachmentSummary } from "@pokebots/contracts/ipc";
import { AttachmentCards, type AttachmentMediaSource } from "@pokebots/ui/features/conversation/AttachmentCards";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";

const SAMPLE_HTML =
  '<div style="padding:20px;background:#faf8f4;border-radius:14px"><h1>Weekly Launch Brief</h1></div>';

function htmlAttachment(overrides: Partial<AttachmentSummary> = {}): AttachmentSummary {
  return {
    id: "att-html-1",
    name: "launch-brief.html",
    size: SAMPLE_HTML.length,
    kind: "file",
    mimeType: "text/html",
    previewKind: "text",
    previewUrl: null,
    ...overrides,
  };
}

describe("AttachmentCards inline HTML auto-preview", () => {
  it("auto-previews HTML attachments from mediaSource.readHtml using the isolated static preview", async () => {
    const onPreview = vi.fn();
    const onAction = vi.fn();
    const mediaSource: AttachmentMediaSource = {
      url: () => undefined,
      load: vi.fn().mockResolvedValue(false),
      readHtml: vi.fn().mockResolvedValue(SAMPLE_HTML),
      thumbnailLimit: 2 * 1024 * 1024,
      generatedImageLimit: 20 * 1024 * 1024,
      mediaLimit: 25 * 1024 * 1024,
    };
    const attachment = htmlAttachment({ id: "att-web-html" });

    const { container } = render(() => (
      <AttachmentCards
        attachments={[attachment]}
        mediaSource={mediaSource}
        onPreview={onPreview}
        onAction={onAction}
        onOpenLink={vi.fn()}
      />
    ));

    const expandButton = await screen.findByRole("button", { name: "Expand" });
    const frame = container.querySelector<HTMLIFrameElement>('iframe[title="launch-brief.html"]');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame?.getAttribute("srcdoc")).toContain(CHAT_HTML_PREVIEW_POLICY);
    expect(frame?.getAttribute("srcdoc")).toContain("Weekly Launch Brief");
    expect(container.querySelector('[data-html-preview="true"]')).not.toBeNull();

    const downloadButton = screen.getAllByRole("button", { name: "Download launch-brief.html" })[0];
    expect(downloadButton).toBeDefined();
    if (downloadButton) fireEvent.click(downloadButton);
    expect(onAction).toHaveBeenCalledWith(attachment, "download");

    fireEvent.click(expandButton);
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onPreview.mock.calls[0]?.[0]).toEqual(attachment);
  });

  it("auto-previews HTML attachments from previewUrl (desktop path)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(SAMPLE_HTML, { status: 200, headers: { "content-type": "text/html" } }));

    const attachment = htmlAttachment({
      id: "att-desktop-html",
      mimeType: "text/plain",
      previewUrl: "openbot-attachment://att-desktop-html",
    });

    const { container } = render(() => (
      <AttachmentCards attachments={[attachment]} onPreview={vi.fn()} onAction={vi.fn()} onOpenLink={vi.fn()} />
    ));

    await screen.findByRole("button", { name: "Expand" });
    const frame = container.querySelector<HTMLIFrameElement>('iframe[title="launch-brief.html"]');
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame?.getAttribute("srcdoc")).toContain("Weekly Launch Brief");
    expect(container.querySelector('[data-html-preview="true"]')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("openbot-attachment://att-desktop-html");
  });

  it("falls back to the file card when HTML loading fails or exceeds the inline preview limit", async () => {
    const mediaSource: AttachmentMediaSource = {
      url: () => undefined,
      load: vi.fn().mockResolvedValue(false),
      readHtml: vi.fn().mockResolvedValue(null),
      thumbnailLimit: 2 * 1024 * 1024,
      generatedImageLimit: 20 * 1024 * 1024,
      mediaLimit: 25 * 1024 * 1024,
    };

    const failedAttachment = htmlAttachment({ id: "att-failed-html", name: "broken.html" });
    const oversizedAttachment = htmlAttachment({
      id: "att-huge-html",
      name: "archive.html",
      size: CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT + 1,
    });

    const { container } = render(() => (
      <AttachmentCards
        attachments={[failedAttachment, oversizedAttachment]}
        mediaSource={mediaSource}
        onPreview={vi.fn()}
        onAction={vi.fn()}
      />
    ));

    await waitFor(() => {
      expect(mediaSource.readHtml).toHaveBeenCalledWith(failedAttachment);
    });
    expect(mediaSource.readHtml).not.toHaveBeenCalledWith(oversizedAttachment);
    expect(container.querySelector('[data-html-preview="true"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Preview broken.html" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview archive.html" })).toBeInTheDocument();
  });

  it("uses ?preview=1 thumbnail URL for remote and local raster images while preserving GIFs", () => {
    const remotePng: AttachmentSummary = {
      id: "att-remote-png",
      name: "mockup.png",
      size: 4_500_000,
      kind: "image",
      mimeType: "image/png",
      previewKind: "image",
      previewUrl: "openbot-remote-attachment://srv-1/att-remote-png",
    };
    const remoteGif: AttachmentSummary = {
      id: "att-remote-gif",
      name: "anim.gif",
      size: 400_000,
      kind: "image",
      mimeType: "image/gif",
      previewKind: "image",
      previewUrl: "openbot-remote-attachment://srv-1/att-remote-gif",
    };
    const localPng: AttachmentSummary = {
      id: "att-local-png",
      name: "local.png",
      size: 2_000_000,
      kind: "image",
      mimeType: "image/png",
      previewKind: "image",
      previewUrl: "openbot-attachment://file/att-local-png",
    };

    const { container } = render(() => (
      <AttachmentCards attachments={[remotePng, remoteGif, localPng]} onPreview={vi.fn()} onAction={vi.fn()} />
    ));

    const imgs = [...container.querySelectorAll<HTMLImageElement>("img")].map((img) => img.getAttribute("src"));
    expect(imgs).toEqual([
      "openbot-remote-attachment://srv-1/att-remote-png?preview=1",
      "openbot-remote-attachment://srv-1/att-remote-gif",
      "openbot-attachment://file/att-local-png?preview=1",
    ]);
  });
});
