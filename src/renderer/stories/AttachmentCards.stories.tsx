import { AttachmentCards, type AttachmentDownloadState } from "@pokebots/ui/features/conversation/AttachmentCards";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { AUDIO_PREVIEW } from "./file-previews";
import { STORY_ATTACHMENTS } from "./fixtures";

const compactFile = {
  id: "attachment-index",
  name: "index.html",
  size: 65 * 1024,
  kind: "file" as const,
  mimeType: "text/html",
  previewKind: "text" as const,
  previewUrl: null,
};

const longNamedFiles = [
  {
    ...compactFile,
    id: "attachment-long-typescript",
    name: "customer-import-validation-pipeline.final.review.ts",
    mimeType: "text/typescript",
  },
  {
    ...compactFile,
    id: "attachment-long-spreadsheet",
    name: "quarterly-operating-plan-with-regional-breakdown.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    previewKind: "none" as const,
  },
];

const args: Parameters<typeof AttachmentCards>[0] = {
  attachments: STORY_ATTACHMENTS,
  onPreview: fn(),
  onAction: fn(),
};

const meta = {
  title: "Conversation/AttachmentCards",
  component: AttachmentCards,
  args,
  parameters: { layout: "centered" },
} satisfies Meta<typeof AttachmentCards>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Files: Story = {};

export const SingleCompactFile: Story = {
  name: "Single compact file",
  args: { attachments: [compactFile] },
};

export const NarrowLongNames: Story = {
  name: "Narrow layout with long names",
  args: { attachments: longNamedFiles },
  render: (storyArgs) => (
    <div style={{ width: "220px" }}>
      <AttachmentCards {...storyArgs} />
    </div>
  ),
};

export const Empty: Story = {
  args: { attachments: [] },
};

export const AudioTakes: Story = {
  name: "Inline audio takes",
  args: {
    attachments: [1, 2, 3].map((take) => ({
      id: `audio-take-${take}`,
      name: `voice-over-${take}.mp3`,
      size: AUDIO_PREVIEW.size,
      kind: "file",
      mimeType: AUDIO_PREVIEW.mimeType,
      previewKind: "none",
      previewUrl: `data:audio/mpeg;base64,${btoa(String.fromCharCode(...(AUDIO_PREVIEW.bytes ?? [])))}`,
    })),
  },
};

export const NarrowAudioTakes: Story = {
  ...AudioTakes,
  name: "Inline audio in a narrow layout",
  render: (storyArgs) => (
    <div style={{ width: "220px" }}>
      <AttachmentCards {...storyArgs} />
    </div>
  ),
};

const videoClip = new URL("../../../packages/ui/src/assets/plush/fishing.webm", import.meta.url).href;

/** A video file plays in the same player as a generated video. */
export const VideoFile: Story = {
  name: "Inline video",
  args: {
    attachments: [
      {
        id: "video-episode-report",
        name: "episode-report-720p.webm",
        size: 9.8 * 1024 * 1024,
        kind: "file",
        mimeType: "video/webm",
        previewKind: "video",
        previewUrl: videoClip,
      },
    ],
  },
};

/** The web client loads the file on Play. The player shows that it waits for the host. */
export const VideoFromHost: Story = {
  name: "Inline video that loads from a host",
  args: {
    attachments: [
      {
        id: "video-host-report",
        name: "episode-report-720p.mp4",
        size: 9.8 * 1024 * 1024,
        kind: "file",
        mimeType: "video/mp4",
        previewKind: "video",
        previewUrl: null,
      },
    ],
    mediaSource: {
      url: () => undefined,
      // Never settles, so the story keeps the waiting state after a click on Play.
      load: () => new Promise<boolean>(() => undefined),
      thumbnailLimit: 2 * 1024 * 1024,
      mediaLimit: 25 * 1024 * 1024,
    },
  },
};

const remoteArchive = {
  ...compactFile,
  id: "attachment-release-archive",
  name: "release-assets-2026-11.zip",
  size: 412 * 1024 * 1024,
  mimeType: "application/zip",
  previewKind: "none" as const,
};

function downloadsOf(state: AttachmentDownloadState) {
  return { state: () => state, stop: fn(), retry: fn() };
}

/** A file from a joined server downloads; a click on the ring stops it. */
export const Downloading: Story = {
  name: "Download from a joined server",
  args: {
    attachments: [remoteArchive],
    downloads: downloadsOf({ phase: "downloading", received: 148 * 1024 * 1024, total: remoteArchive.size }),
  },
};

export const DownloadFailed: Story = {
  name: "Failed download",
  args: { attachments: [remoteArchive], downloads: downloadsOf({ phase: "failed" }) },
};

const SYNTHETIC_TIMELINE_HTML = `<!doctype html>
<html lang="en">
<head>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #18181b; }
  .sheet { background: #fbfaf7; border: 1px solid #e4e4e7; border-radius: 14px; padding: 18px 20px; }
  .tag { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #0f766e; margin: 0 0 6px; }
  h2 { margin: 0 0 12px; font-size: 18px; }
  .steps { display: grid; gap: 8px; }
  .step { display: flex; justify-content: space-between; align-items: center; background: #ffffff; border: 1px solid #eceae4; border-radius: 10px; padding: 10px 12px; font-size: 13px; }
  .pill { font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 999px; background: #ccfbf1; color: #115e59; }
</style>
</head>
<body>
  <section class="sheet">
    <p class="tag">Sprint 14 / Timeline</p>
    <h2>Launch Milestones</h2>
    <div class="steps">
      <div class="step"><span>1. Schema migration verified</span><span class="pill">Done</span></div>
      <div class="step"><span>2. Desktop and web preview parity</span><span class="pill">Ready</span></div>
      <div class="step"><span>3. Staged rollout to team workspaces</span><span class="pill">Next</span></div>
    </div>
  </section>
</body>
</html>`;

/** An attached HTML file auto-previews inline with compact hover/focus/tap controls and no file footer. */
export const HtmlAttachmentInline: Story = {
  name: "Inline HTML attachment",
  args: {
    attachments: [
      {
        id: "attachment-timeline-html",
        name: "launch-milestones.html",
        size: SYNTHETIC_TIMELINE_HTML.length,
        kind: "file",
        mimeType: "text/html",
        previewKind: "text",
        previewUrl: `data:text/html;charset=utf-8,${encodeURIComponent(SYNTHETIC_TIMELINE_HTML)}`,
      },
    ],
  },
  render: (storyArgs) => (
    <div style={{ width: "620px", "max-width": "calc(100vw - 32px)" }}>
      <AttachmentCards {...storyArgs} />
    </div>
  ),
};

/** An oversized or unreadable HTML attachment falls back cleanly to the file card. */
export const HtmlAttachmentFallback: Story = {
  name: "HTML attachment fallback to file card",
  args: {
    attachments: [
      {
        ...compactFile,
        id: "attachment-oversized-html",
        name: "full-archive-export.html",
        size: 3 * 1024 * 1024,
        previewUrl: null,
      },
    ],
  },
};
