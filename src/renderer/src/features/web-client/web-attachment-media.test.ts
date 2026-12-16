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
