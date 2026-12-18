import { CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT } from "@pokebots/contracts/chat-preview";
import type { AttachmentSummary } from "@pokebots/contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import { createWebAttachmentMedia } from "./web-attachment-media";

function encodeBase64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

function htmlAttachment(overrides: Partial<AttachmentSummary> = {}): AttachmentSummary {
  return {
    id: "att-1",
    name: "summary.html",
    size: 128,
    kind: "file",
    mimeType: "text/html",
    previewKind: "text",
    previewUrl: null,
    ...overrides,
  };
}

describe("createWebAttachmentMedia.readHtml", () => {
  it("downloads and caches UTF-8 HTML without creating a same-origin blob URL", async () => {
    const html = "<section><h1>Release Brief</h1></section>";
    const download = vi.fn().mockResolvedValue({
      name: "summary.html",
      mimeType: "text/html",
      base64: encodeBase64(html),
    });
    const createUrl = vi.fn(() => "blob:should-never-be-called");
    const revokeUrl = vi.fn();
    const media = createWebAttachmentMedia({ download }, () => "host-1", {
      create: createUrl,
      revoke: revokeUrl,
    });

    const attachment = htmlAttachment({ size: html.length });
    const first = await media.readHtml?.(attachment);
    const second = await media.readHtml?.(attachment);

    expect(first).toBe(html);
    expect(second).toBe(html);
    expect(download).toHaveBeenCalledTimes(1);
    expect(createUrl).not.toHaveBeenCalled();

    const held = await media.file(attachment.id);
    expect(held?.name).toBe("summary.html");
    expect(await held?.blob.text()).toBe(html);

    media.dispose();
  });

  it("returns null for non-HTML or oversized attachments without downloading", async () => {
    const download = vi.fn();
    const media = createWebAttachmentMedia({ download }, () => "host-1");

    expect(
      await media.readHtml?.(htmlAttachment({ id: "att-big", size: CHAT_HTML_ATTACHMENT_PREVIEW_LIMIT + 1 })),
    ).toBeNull();
    expect(
      await media.readHtml?.(htmlAttachment({ id: "att-pdf", name: "doc.pdf", mimeType: "application/pdf" })),
    ).toBeNull();
    expect(download).not.toHaveBeenCalled();

    media.dispose();
  });
});

describe("createWebAttachmentMedia preview fast path", () => {
  it("uses downloadPreview for large raster thumbnails while keeping file() for full downloads only", async () => {
    const previewBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const fullBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const download = vi.fn().mockResolvedValue({
      name: "retina.png",
      mimeType: "image/png",
      base64: Buffer.from(fullBytes).toString("base64"),
    });
    const downloadPreview = vi.fn().mockResolvedValue({
      name: "retina.jpg",
      mimeType: "image/jpeg",
      base64: Buffer.from(previewBytes).toString("base64"),
    });
    let urlIndex = 0;
    const createUrl = vi.fn(() => `blob:preview-${++urlIndex}`);
    const revokeUrl = vi.fn();
    const media = createWebAttachmentMedia(
      { download, downloadPreview },
      () => "host-1",
      { create: createUrl, revoke: revokeUrl },
      () => true,
    );

    const largeScreenshot: AttachmentSummary = {
      id: "att-retina",
      name: "retina.png",
      size: 6 * 1024 * 1024, // > 2 MB old web thumbnail limit, still loads via preview!
      kind: "image",
      mimeType: "image/png",
      previewKind: "image",
      previewUrl: null,
    };

    const loaded = await media.load(largeScreenshot, "thumbnail");
    expect(loaded).toBe(true);
    expect(downloadPreview).toHaveBeenCalledWith("att-retina");
    expect(download).not.toHaveBeenCalled();
    expect(media.url("att-retina")).toBe("blob:preview-1");

    // Preview-only entries must NOT be returned as the full file for Download / Save.
    expect(await media.file("att-retina")).toBeNull();

    // Keeping the full bytes upgrades the cached entry and makes file() return the original.
    media.keep(largeScreenshot, fullBytes);
    const held = await media.file("att-retina");
    expect(held?.name).toBe("retina.png");
    expect(new Uint8Array(await (held?.blob.arrayBuffer() ?? Promise.resolve(new ArrayBuffer(0))))).toEqual(fullBytes);
    expect(revokeUrl).toHaveBeenCalledWith("blob:preview-1");

    media.dispose();
  });

  it("keeps animated GIFs on full download instead of static preview", async () => {
    const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const download = vi.fn().mockResolvedValue({
      name: "demo.gif",
      mimeType: "image/gif",
      base64: Buffer.from(gifBytes).toString("base64"),
    });
    const downloadPreview = vi.fn();
    const media = createWebAttachmentMedia(
      { download, downloadPreview },
      () => "host-1",
      { create: () => "blob:gif", revoke: vi.fn() },
      () => true,
    );

    const loaded = await media.load(
      {
        id: "att-gif",
        name: "demo.gif",
        size: 50_000,
        kind: "image",
        mimeType: "image/gif",
        previewKind: "image",
        previewUrl: null,
      },
      "thumbnail",
    );
    expect(loaded).toBe(true);
    expect(downloadPreview).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith("att-gif");

    media.dispose();
  });
});
