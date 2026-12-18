// @vitest-environment node

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2Frame,
} from "@pokebots/contracts/team-protocol/v2";
import { createRemoteFileSender } from "../../packages/team-client/src/file-upload";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { AttachmentFiles } from "../backend/attachment-files";
import { RemoteAttachmentCache } from "./remote-attachment-cache";
import type { TeamWebRtcBridge } from "./team-webrtc-bridge";
import { TeamWebRtcFileTransfer } from "./team-webrtc-file-transfer";

type BridgeEvents = TeamWebRtcBridge extends EventEmitter<infer Events> ? Events : never;

class LoopbackBridge extends EventEmitter<BridgeEvents> {
  readonly sent: Array<{ peerId: string; channel: string; data: string | ArrayBuffer }> = [];
  partner: LoopbackBridge | null = null;
  readonly send: TeamWebRtcBridge["send"] = (peerId, channel, data) =>
    Effect.sync(() => {
      this.sent.push({ peerId, channel, data });
      queueMicrotask(() => {
        this.partner?.emit("data", peerId, channel, data);
      });
    });
  readonly disconnectPeer: TeamWebRtcBridge["disconnectPeer"] = () => Effect.void;
}

describe("image and file management optimizations", () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("AttachmentFiles caches verified hashes by file stat and still rejects modified files", async () => {
    const root = await mkdtemp(join(tmpdir(), "openbot-attach-hash-"));
    roots.push(root);
    const files = new AttachmentFiles({ userDataPath: join(root, "user"), sharedRoot: join(root, "shared") });
    await Effect.runPromise(files.initialize());

    const payload = new Uint8Array(64 * 1024).fill(0x42);
    const [draft] = await Effect.runPromise(
      files.prepareDrafts([], [{ name: "shot.png", mimeType: "image/png", bytes: payload }]),
    );
    expect(draft).toBeDefined();
    if (!draft) return;

    const first = await Effect.runPromise(files.resolveDraft(draft));
    const second = await Effect.runPromise(files.resolveDraft(draft));
    expect(first?.path).toBe(second?.path);
    expect(first?.mimeType).toBe("image/png");

    // Tamper with the file on disk (same byte length, different content). A later timestamp
    // makes the saved check miss even when the filesystem clock is coarse.
    const tampered = new Uint8Array(payload.byteLength).fill(0x99);
    await writeFile(draft.path, tampered);
    const later = new Date(Date.now() + 10_000);
    await utimes(draft.path, later, later);
    const afterTamper = await Effect.runPromise(files.resolveDraft(draft));
    expect(afterTamper).toBeNull();
  });

  it("TeamWebRtcFileTransfer sends small streams without spilling to disk and delivers exact bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "openbot-webrtc-mem-"));
    roots.push(root);
    const senderDir = join(root, "sender");
    const receiverDir = join(root, "receiver");
    const senderBridge = new LoopbackBridge();
    const receiverBridge = new LoopbackBridge();
    senderBridge.partner = receiverBridge;
    receiverBridge.partner = senderBridge;

    const sender = new TeamWebRtcFileTransfer(senderBridge, senderDir, 10_000);
    const receiver = new TeamWebRtcFileTransfer(receiverBridge, receiverDir, 10_000);
    sender.setPeerAuthenticated("peer-1", true);
    receiver.setPeerAuthenticated("peer-1", true);

    const payload = new Uint8Array(150 * 1024);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;

    try {
      const { transferId, size } = await Effect.runPromise(
        sender.sendStream("peer-1", {
          name: "preview.jpg",
          mimeType: "image/jpeg",
          body: [payload.subarray(0, 70_000), payload.subarray(70_000)],
        }),
      );
      expect(size).toBe(payload.byteLength);
      // Sender never created the transfer directory for a <4 MB stream.
      await expect(readdir(senderDir)).rejects.toThrow();

      const consumed = await Effect.runPromise(receiver.consume("peer-1", transferId));
      expect(consumed.name).toBe("preview.jpg");
      expect(consumed.mimeType).toBe("image/jpeg");
      expect(consumed.bytes).toEqual(payload);
    } finally {
      await Effect.runPromise(sender.stop());
      await Effect.runPromise(receiver.stop());
    }
  });

  it("RemoteAttachmentCache.peek hits in O(1), honors TTL expiry, and clears on forget", async () => {
    let now = 1_000;
    const cache = new RemoteAttachmentCache(() => now, { bytes: 1024, ttlMs: 5_000, previewsPerServer: 4 });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const hold = cache.holdUpload("srv-1");
    hold("att-1", { bytes, name: "a.png", mimeType: "image/png" });

    expect(cache.peek("srv-1", "att-1")?.bytes).toBe(bytes);
    now += 6_000;
    expect(cache.peek("srv-1", "att-1")).toBeNull();

    hold("att-2", { bytes, name: "b.png", mimeType: "image/png" });
    expect(cache.peek("srv-1", "att-2")?.name).toBe("b.png");
    cache.forget("srv-1");
    expect(cache.peek("srv-1", "att-2")).toBeNull();
  });

  it("createRemoteFileSender uploads raw Uint8Array bytes without base64 round-trip", async () => {
    const raw = new Uint8Array(130 * 1024);
    for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 7) % 256;
    const expectedSha = createHash("sha256").update(raw).digest("hex");
    const receivedChunks: Uint8Array[] = [];
    let openedSha = "";

    const sender = createRemoteFileSender(
      (data) =>
        Effect.sync(() => {
          if (typeof data === "string") {
            const frame = decodeTeamProtocolV2FileControlFrame(data);
            if (frame.type === "file-open") {
              openedSha = frame.sha256;
              queueMicrotask(() =>
                sender.receive(
                  encodeTeamProtocolV2Frame({
                    version: 2,
                    type: "file-ack",
                    transferId: frame.transferId,
                    receivedThrough: 0,
                  }),
                ),
              );
            }
          } else {
            const chunk = decodeTeamProtocolV2FileChunk(data);
            receivedChunks.push(chunk.bytes);
          }
        }),
      () => "tr-raw-1",
    );

    const transferId = await Effect.runPromise(
      sender.upload({
        name: "screenshot.png",
        mimeType: "image/png",
        base64: "",
        bytes: raw,
        maxBytes: 1024 * 1024,
      }),
    );

    expect(transferId).toBe("tr-raw-1");
    expect(openedSha).toBe(expectedSha);
    const combined = Buffer.concat(receivedChunks);
    expect(new Uint8Array(combined)).toEqual(raw);
  });
});
