import { CHAT_HTML_PREVIEW_POLICY, chatHtmlPreviewDocument } from "@pokebots/contracts/chat-preview";
import { AttachmentCards } from "@pokebots/ui/features/conversation/AttachmentCards";
import { MarkdownMessageText } from "@pokebots/ui/features/conversation/MarkdownMessageText";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";

describe("CodePreview minimal HTML previews", () => {
  // Agent HTML, also from a teammate's host, renders inside the renderer that holds the IPC bridge.
  it("shows agent HTML in a frame that runs no scripts, loads nothing from a server, and adds no padding or white background", async () => {
    const body = ["```html", '<img src="https://example.com/pixel.png"><script>parent.openbot</script>', "```"].join(
      "\n",
    );
    render(() => <MarkdownMessageText body={body} agents={[]} onSelectAgent={vi.fn()} onOpenLink={vi.fn()} />);

    const frame = await screen.findByTitle("HTML preview");
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    const page = frame.getAttribute("srcdoc") ?? "";
    expect(page.indexOf(CHAT_HTML_PREVIEW_POLICY)).toBeGreaterThan(-1);
    expect(page.indexOf(CHAT_HTML_PREVIEW_POLICY)).toBeLessThan(page.indexOf("<script>"));
    expect(CHAT_HTML_PREVIEW_POLICY).toContain("default-src 'none'");
    expect(CHAT_HTML_PREVIEW_POLICY).not.toContain("script-src");
    expect(page).toContain("background:transparent");
    expect(page).toContain("padding:0");
    expect(page).not.toContain("padding:12px");
    expect(page).not.toContain("background:Canvas");
  });

  it("matches requested color scheme in chatHtmlPreviewDocument", () => {
    expect(chatHtmlPreviewDocument("<p>Dark</p>", { colorScheme: "dark" })).toContain("color-scheme:dark");
    expect(chatHtmlPreviewDocument("<p>Light</p>", { colorScheme: "light" })).toContain("color-scheme:light");
  });

  it("renders frameless HTML with compact Code, Copy, and Expand controls and toggles code view", async () => {
    const body = ["```html", '<div style="padding:16px">Release summary</div>', "```"].join("\n");
    const { container } = render(() => (
      <MarkdownMessageText body={body} agents={[]} onSelectAgent={vi.fn()} onOpenLink={vi.fn()} />
    ));

    const preview = container.querySelector<HTMLElement>('[data-preview-kind="html"]');
    expect(preview).not.toBeNull();
    expect(preview?.dataset.toolbar).toBe("floating");

    const codeButton = await screen.findByRole("button", { name: "Code" });
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download/i })).toBeNull();

    // Switching to code view restores the code block header and offers a Preview button.
    fireEvent.click(codeButton);
    await waitFor(() => expect(preview?.dataset.toolbar).toBeUndefined());
    const backToPreview = await screen.findByRole("button", { name: "Preview" });
    fireEvent.click(backToPreview);
    await waitFor(() => expect(preview?.dataset.toolbar).toBe("floating"));
  });

  it("toggles floating controls on touch tap and hides them on outside tap or Escape", async () => {
    const body = ["```html", "<div>Touch preview</div>", "```"].join("\n");
    const { container } = render(() => (
      <div>
        <button type="button">Outside</button>
        <MarkdownMessageText body={body} agents={[]} onSelectAgent={vi.fn()} onOpenLink={vi.fn()} />
      </div>
    ));

    const preview = container.querySelector<HTMLElement>('[data-preview-kind="html"]');
    expect(preview).not.toBeNull();
    if (!preview) return;
    expect(preview.dataset.controlsOpen).toBeUndefined();

    const tap = (pointerId: number) => {
      const down = new Event("pointerdown", { bubbles: true });
      Object.defineProperties(down, {
        pointerType: { value: "touch" },
        pointerId: { value: pointerId },
        clientX: { value: 40 },
        clientY: { value: 40 },
      });
      const up = new Event("pointerup", { bubbles: true });
      Object.defineProperties(up, {
        pointerType: { value: "touch" },
        pointerId: { value: pointerId },
        clientX: { value: 42 },
        clientY: { value: 41 },
      });
      preview.dispatchEvent(down);
      preview.dispatchEvent(up);
    };

    // Touch tap opens the controls.
    tap(1);
    await waitFor(() => expect(preview.dataset.controlsOpen).toBe("true"));

    // Pressing Escape dismisses them.
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(preview.dataset.controlsOpen).toBeUndefined());

    // Tap again to open, then tap outside to dismiss.
    tap(2);
    await waitFor(() => expect(preview.dataset.controlsOpen).toBe("true"));

    const outside = screen.getByRole("button", { name: "Outside" });
    const outsideDown = new Event("pointerdown", { bubbles: true });
    Object.defineProperties(outsideDown, { pointerType: { value: "touch" }, pointerId: { value: 3 } });
    outside.dispatchEvent(outsideDown);
    await waitFor(() => expect(preview.dataset.controlsOpen).toBeUndefined());
  });

  it("shows Download and calls onPreview on Expand for an HTML attachment", async () => {
    const onPreview = vi.fn();
    const onAction = vi.fn();
    const html = "<div>Attachment brief</div>";
    const attachment = {
      id: "att-code-preview-1",
      name: "brief.html",
      size: html.length,
      kind: "file" as const,
      mimeType: "text/html",
      previewKind: "text" as const,
      previewUrl: null,
    };

    render(() => (
      <AttachmentCards
        attachments={[attachment]}
        mediaSource={{
          url: () => undefined,
          load: vi.fn().mockResolvedValue(false),
          readHtml: vi.fn().mockResolvedValue(html),
          thumbnailLimit: 1024,
          generatedImageLimit: 1024,
          mediaLimit: 1024,
        }}
        onPreview={onPreview}
        onAction={onAction}
        onOpenLink={vi.fn()}
      />
    ));

    const expandButton = await screen.findByRole("button", { name: "Expand" });
    const downloadButton = screen.getAllByRole("button", { name: "Download brief.html" })[0];
    expect(downloadButton).toBeDefined();
    if (downloadButton) fireEvent.click(downloadButton);
    expect(onAction).toHaveBeenCalledWith(attachment, "download");
    fireEvent.click(expandButton);
    expect(onPreview).toHaveBeenCalledTimes(1);
  });
});
