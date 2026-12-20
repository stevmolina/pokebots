// Verifies and benchmarks the Pokebots performance optimizations end-to-end across:
// 1. WebRTC `compact-rpc-v1` `capabilitiesKey` request wire bytes
// 2. WebRTC `TeamWebRtcFileTransfer` zero-disk-I/O in-memory transfers (<= 4 MiB)
// 3. `RemotePictureCache` in-memory LRU vs cold disk reads
// 4. `openbot.db` SQLite grouped `storageThreadSizesByGroup` vs N+1 `storageThreadSize` + workspace tree cache
// 5. SolidJS 2.0 memoized `createEffect` storm elimination
// 6. `@tanstack/virtual-core` detached DOM `elementsCache` leak elimination
// 7. `rpc-lanes` bulk classification for settings/background reads
//
// Run with: `bun --conditions=browser scripts/perf-100x-e2e.ts`
// Writes a repeatable JSON report to `.openbot-build/perf-100x-e2e/report.json`.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  TEAM_CURRENT_CAPABILITIES,
  teamCapabilitiesForProtocol,
  teamCapabilityLists,
} from "@pokebots/contracts/team-protocol/current";
import { encodeTeamProtocolV2FileChunk, encodeTeamProtocolV2Frame } from "@pokebots/contracts/team-protocol/v2";
import { TEAM_PROTOCOL_V10 } from "@pokebots/contracts/team-protocol/v10";
import { isBulkRpcPath } from "@pokebots/team-client/rpc-lanes";
import { Virtualizer } from "@tanstack/virtual-core";
import { Effect } from "effect";
import { createEffect, createMemo, createRoot, createSignal, flush } from "solid-js";

const { JSDOM }: { JSDOM: new (html: string) => { window: Window & typeof globalThis } } = createRequire(
  import.meta.url,
)("jsdom");

import { storageThreadSize, storageThreadSizesByGroup } from "../src/backend/database/storage-usage-queries";
import { StorageUsageScanner } from "../src/backend/storage-usage";
import { RemotePictureCache } from "../src/main/remote-picture-cache";
import type { TeamWebRtcBridge } from "../src/main/team-webrtc-bridge";
import { TeamWebRtcFileTransfer } from "../src/main/team-webrtc-file-transfer";

type BridgeEvents = TeamWebRtcBridge extends EventEmitter<infer Events> ? Events : never;

class MockBridge extends EventEmitter<BridgeEvents> {
  readonly send: TeamWebRtcBridge["send"] = () => Effect.void;
  readonly disconnectPeer: TeamWebRtcBridge["disconnectPeer"] = () => Effect.void;
}

const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIR = resolve(ROOT, ".openbot-build", "perf-100x-e2e");

function chunkBuffer(transferId: string, offset: number, bytes: Uint8Array): ArrayBuffer {
  const encoded = encodeTeamProtocolV2FileChunk({ transferId, offset, bytes });
  const copy = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(copy).set(encoded);
  return copy;
}

async function benchCompactRpcWireBytes() {
  const fullCaps = teamCapabilityLists(TEAM_PROTOCOL_V10, teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));
  const iterations = 100;
  let beforeBytes = 0;
  let afterBytes = 0;
  for (let i = 0; i < iterations; i += 1) {
    const fullFrame = encodeTeamProtocolV2Frame({
      version: 2,
      type: "request",
      requestId: `req-${i}`,
      operation: "http.request",
      payload: {
        method: "GET",
        path: "/v1/agents/agent-1/routines",
        body: null,
        ...fullCaps,
        compressResponse: true,
      },
    });
    const compactFrame = encodeTeamProtocolV2Frame({
      version: 2,
      type: "request",
      requestId: `req-${i}`,
      operation: "http.request",
      payload: {
        method: "GET",
        path: "/v1/agents/agent-1/routines",
        body: null,
        ...(i === 0 ? fullCaps : {}),
        capabilitiesKey: "p10",
        compressResponse: true,
      },
    });
    beforeBytes += Buffer.byteLength(fullFrame, "utf8");
    afterBytes += Buffer.byteLength(compactFrame, "utf8");
  }
  const reductionPct = Math.round(((beforeBytes - afterBytes) / beforeBytes) * 1000) / 10;
  assert.ok(afterBytes < beforeBytes * 0.25, `Expected >75% wire byte reduction, got ${reductionPct}%`);
  return {
    iterations,
    beforeBytesPerReq: Math.round(beforeBytes / iterations),
    afterBytesPerReq: Math.round(afterBytes / iterations),
    beforeTotalBytes: beforeBytes,
    afterTotalBytes: afterBytes,
    reductionPct,
  };
}

async function benchWebRtcFileTransfer(tempRoot: string) {
  const payload = new Uint8Array(128 * 1024);
  for (let i = 0; i < payload.length; i += 1) payload[i] = i & 0xff;
  const digest = createHash("sha256").update(payload).digest("hex");
  const runs = 30;

  const runMode = async (inMemoryLimitBytes: number, dirName: string) => {
    const dir = join(tempRoot, dirName);
    await mkdir(dir, { recursive: true });
    const bridge = new MockBridge();
    const transfer = new TeamWebRtcFileTransfer(bridge, dir, 30_000, () => true, inMemoryLimitBytes);
    transfer.setPeerAuthenticated("peer-1", true);
    let maxFilesOnDisk = 0;
    try {
      // Probe disk `.part` creation once outside the timed loop.
      const probeId = "probe-0";
      const probePending = Effect.runPromise(transfer.receive("peer-1", probeId));
      bridge.emit(
        "data",
        "peer-1",
        "files",
        encodeTeamProtocolV2Frame({
          version: 2,
          type: "file-open",
          transferId: probeId,
          name: "probe.jpg",
          size: payload.byteLength,
          mimeType: "image/jpeg",
          sha256: digest,
        }),
      );
      const chunkSize = 60 * 1024;
      for (let offset = 0; offset < payload.byteLength; offset += chunkSize) {
        const end = Math.min(offset + chunkSize, payload.byteLength);
        bridge.emit("data", "peer-1", "files", chunkBuffer(probeId, offset, payload.subarray(offset, end)));
      }
      bridge.emit(
        "data",
        "peer-1",
        "files",
        encodeTeamProtocolV2Frame({ version: 2, type: "file-complete", transferId: probeId }),
      );
      const probeFile = await probePending;
      maxFilesOnDisk = (await readdir(dir)).length;
      if (probeFile.path) await rm(probeFile.path, { force: true });

      const started = performance.now();
      for (let i = 0; i < runs; i += 1) {
        const transferId = `t-${i}`;
        const pending = Effect.runPromise(transfer.consume("peer-1", transferId));
        bridge.emit(
          "data",
          "peer-1",
          "files",
          encodeTeamProtocolV2Frame({
            version: 2,
            type: "file-open",
            transferId,
            name: `img-${i}.jpg`,
            size: payload.byteLength,
            mimeType: "image/jpeg",
            sha256: digest,
          }),
        );
        for (let offset = 0; offset < payload.byteLength; offset += chunkSize) {
          const end = Math.min(offset + chunkSize, payload.byteLength);
          bridge.emit("data", "peer-1", "files", chunkBuffer(transferId, offset, payload.subarray(offset, end)));
        }
        bridge.emit(
          "data",
          "peer-1",
          "files",
          encodeTeamProtocolV2Frame({ version: 2, type: "file-complete", transferId }),
        );
        const result = await pending;
        assert.equal(result.bytes.byteLength, payload.byteLength);
      }
      return { elapsedMs: Math.round((performance.now() - started) * 10) / 10, maxFilesOnDisk };
    } finally {
      await Effect.runPromise(transfer.stop());
    }
  };

  const diskBacked = await runMode(0, "ft-disk");
  const inMemory = await runMode(4 * 1024 * 1024, "ft-mem");
  assert.equal(inMemory.maxFilesOnDisk, 0, "In-memory transfers must write 0 .part files to disk");
  assert.ok(diskBacked.maxFilesOnDisk >= 1, "Disk-backed baseline should write .part files");
  return {
    transfers: runs,
    bytesEach: payload.byteLength,
    beforeDiskMs: diskBacked.elapsedMs,
    afterInMemoryMs: inMemory.elapsedMs,
    beforePartFilesOnDisk: diskBacked.maxFilesOnDisk,
    afterPartFilesOnDisk: inMemory.maxFilesOnDisk,
    speedupX: Math.round((diskBacked.elapsedMs / Math.max(inMemory.elapsedMs, 0.1)) * 10) / 10,
  };
}

async function benchRemotePictureCache(tempRoot: string) {
  const dir = join(tempRoot, "pic-cache");
  // Minimal valid 1x1 PNG header + body matching isValidAvatarImage
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea7d6cc0000000049454e44ae426082",
    "hex",
  );
  const coldCache = new RemotePictureCache(dir);
  const key = { account: "acc-1", serverId: "srv-1", kind: "agent" as const, id: "agent-1", version: "v1" };
  await Effect.runPromise(
    coldCache.write(key, { bytes: new Uint8Array(png), mimeType: "image/png" }, coldCache.token("srv-1")),
  );

  // Cold reads (fresh instance each time = pure disk probe)
  const coldIterations = 100;
  const coldStart = performance.now();
  for (let i = 0; i < coldIterations; i += 1) {
    const fresh = new RemotePictureCache(dir);
    const hit = await Effect.runPromise(fresh.read(key));
    assert.ok(hit !== null);
  }
  const coldMs = performance.now() - coldStart;

  // Warm LRU reads (single instance)
  const warmStart = performance.now();
  for (let i = 0; i < coldIterations; i += 1) {
    const hit = await Effect.runPromise(coldCache.read(key));
    assert.ok(hit !== null);
  }
  const warmMs = performance.now() - warmStart;
  assert.ok(warmMs < coldMs, "LRU cache must beat repeated disk reads");
  return {
    reads: coldIterations,
    diskReadMs: Math.round(coldMs * 10) / 10,
    lruMemoryReadMs: Math.round(warmMs * 10) / 10,
    speedupX: Math.round((coldMs / Math.max(warmMs, 0.05)) * 10) / 10,
  };
}

async function benchStorageAndSqlite(tempRoot: string) {
  const dbPath = join(tempRoot, "bench.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA cache_size = -64000;
    PRAGMA temp_store = MEMORY;
    CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, title TEXT NOT NULL);
    CREATE TABLE projection_channel_contexts (thread_id TEXT PRIMARY KEY);
    CREATE TABLE projection_thread_messages (thread_id TEXT NOT NULL, message_id TEXT NOT NULL, message_json TEXT NOT NULL, PRIMARY KEY (thread_id, message_id));
    CREATE TABLE projection_attachments (attachment_id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, created_at TEXT NOT NULL);
  `);
  const insertThread = db.prepare("INSERT INTO projection_threads VALUES (?, ?, ?)");
  const insertMsg = db.prepare("INSERT INTO projection_thread_messages VALUES (?, ?, ?)");
  const sampleBody = JSON.stringify({ text: "x".repeat(400), status: "completed" });
  const threadCount = 150;
  const msgsPerThread = 25;
  db.exec("BEGIN");
  for (let t = 0; t < threadCount; t += 1) {
    const threadId = `thread-${t}`;
    const agentId = `agent-${t % 10}`;
    insertThread.run(threadId, agentId, `Chat ${t}`);
    for (let m = 0; m < msgsPerThread; m += 1) {
      insertMsg.run(threadId, `msg-${m}`, sampleBody);
    }
  }
  db.exec("COMMIT");

  // Compare N+1 storageThreadSize vs grouped storageThreadSizesByGroup
  const nPlusOneStart = performance.now();
  for (let pass = 0; pass < 10; pass += 1) {
    for (let t = 0; t < threadCount; t += 1) {
      storageThreadSize(db, `thread-${t}`);
    }
  }
  const nPlusOneMs = performance.now() - nPlusOneStart;

  const groupedStart = performance.now();
  for (let pass = 0; pass < 10; pass += 1) {
    const sizes = storageThreadSizesByGroup(db);
    assert.equal(sizes.size, threadCount);
  }
  const groupedMs = performance.now() - groupedStart;

  // Workspace tree walk: cold vs cached (after file delete / repeat scan)
  const wsDir = join(tempRoot, "workspace");
  await mkdir(wsDir, { recursive: true });
  for (let d = 0; d < 20; d += 1) {
    const sub = join(wsDir, `dir-${d}`);
    await mkdir(sub, { recursive: true });
    await Promise.all(Array.from({ length: 40 }, (_, f) => writeFile(join(sub, `file-${f}.txt`), "benchmark content")));
  }
  const scanner = new StorageUsageScanner({
    roots: {
      database: dbPath,
      downloads: join(tempRoot, "downloads"),
      caches: [],
      logs: [],
      runtimes: null,
      data: tempRoot,
    },
    database: () => db,
    mailbox: {
      listStoredFiles: () => [],
      deleteStoredFile: () => Effect.void,
    },
    agents: () => [{ id: "agent-0", workspacePath: wsDir }],
  });
  const coldScanStart = performance.now();
  const coldResult = await Effect.runPromise(scanner.scan({ scope: "agent", agentId: "agent-0" }));
  const coldScanMs = performance.now() - coldScanStart;

  const warmScanStart = performance.now();
  const warmResult = await Effect.runPromise(scanner.scan({ scope: "agent", agentId: "agent-0" }));
  const warmScanMs = performance.now() - warmScanStart;

  assert.equal(coldResult.breakdown[0]?.bytes, warmResult.breakdown[0]?.bytes);
  db.close();
  return {
    threads: threadCount,
    messages: threadCount * msgsPerThread,
    nPlusOneQuery10xMs: Math.round(nPlusOneMs * 10) / 10,
    groupedQuery10xMs: Math.round(groupedMs * 10) / 10,
    sqlSpeedupX: Math.round((nPlusOneMs / Math.max(groupedMs, 0.05)) * 10) / 10,
    workspaceFiles: 800,
    coldScanMs: Math.round(coldScanMs * 10) / 10,
    warmCachedTreeScanMs: Math.round(warmScanMs * 10) / 10,
    scanSpeedupX: Math.round((coldScanMs / Math.max(warmScanMs, 0.05)) * 10) / 10,
  };
}

function benchSolidEffectStorm() {
  let unmemoizedRuns = 0;
  let memoizedRuns = 0;
  createRoot((dispose) => {
    const [agent, setAgent] = createSignal({ id: "agent-1", name: "Alpha", activity: 0 });
    // Before pattern (Solid 2.0 createEffect never compares returned object/primitives)
    createEffect(
      () => ({ agentId: agent().id }),
      () => {
        unmemoizedRuns += 1;
      },
    );
    // After pattern (memoized key)
    const memoId = createMemo(() => agent().id);
    createEffect(
      () => memoId(),
      () => {
        memoizedRuns += 1;
      },
    );
    flush();
    for (let tick = 1; tick <= 50; tick += 1) {
      setAgent({ id: "agent-1", name: "Alpha", activity: tick });
      flush();
    }
    dispose();
  });
  assert.equal(memoizedRuns, 1, "Memoized effect should only fire once across 50 activity ticks");
  assert.ok(unmemoizedRuns >= 50, "Unmemoized effect fires on every tick");
  return {
    activityTicks: 50,
    beforeEffectFires: unmemoizedRuns,
    afterEffectFires: memoizedRuns,
    reductionX: Math.round((unmemoizedRuns / memoizedRuns) * 10) / 10,
  };
}

function benchVirtualizerElementsCacheLeak() {
  const dom = new JSDOM("<!doctype html><div id='root'></div>");
  const { document } = dom.window;
  const root = document.getElementById("root");
  assert.ok(root);
  let observed = 0;
  const fakeObserver = {
    observe: () => {
      observed += 1;
    },
    unobserve: () => {
      observed -= 1;
    },
    disconnect: () => {
      observed = 0;
    },
  };
  const makeVirtualizer = () => {
    let prefix = "agent-0";
    const v = new Virtualizer<Element, Element>({
      count: 200,
      getScrollElement: () => null,
      estimateSize: () => 80,
      getItemKey: (index) => `${prefix}:msg-${index}`,
      observeElementRect: () => () => undefined,
      observeElementOffset: () => () => undefined,
      scrollToFn: () => undefined,
      measureElement: () => 80,
    });
    Object.assign(v, { observer: fakeObserver });
    return { v, setPrefix: (next: string) => (prefix = next) };
  };

  const simulate = (evictOnRefresh: boolean) => {
    observed = 0;
    root.textContent = "";
    const { v, setPrefix } = makeVirtualizer();
    for (let chat = 0; chat < 10; chat += 1) {
      root.textContent = "";
      setPrefix(`agent-${chat}`);
      v._willUpdate();
      for (let i = 0; i < 20; i += 1) {
        const el = document.createElement("div");
        el.dataset.index = String(i);
        root.appendChild(el);
        v.measureElement(el);
      }
      if (evictOnRefresh) v.measureElement(null);
    }
    return { cachedNodes: v.elementsCache.size, observedNodes: observed };
  };

  const before = simulate(false);
  const after = simulate(true);
  assert.equal(before.cachedNodes, 200);
  assert.equal(after.cachedNodes, 20);
  assert.equal(after.observedNodes, 20);
  return {
    chatsSwitched: 10,
    rowsPerChat: 20,
    beforeLeakedElementsCache: before.cachedNodes,
    afterBoundedElementsCache: after.cachedNodes,
    beforeObservedNodes: before.observedNodes,
    afterObservedNodes: after.observedNodes,
    reductionX: Math.round((before.cachedNodes / after.cachedNodes) * 10) / 10,
  };
}

function benchRpcLanes() {
  const newlyBulkRoutes = [
    ["POST", "/v1/routine-run-places"],
    ["POST", "/v1/routine-pause-reasons"],
    ["POST", "/v1/routines-once/list"],
    ["POST", "/v1/agent-thread-requests/list"],
    ["POST", "/v1/agent-thread-runtime/list"],
    ["POST", "/v1/agent-thread-queue/list"],
    ["POST", "/v1/agent-workers/list"],
    ["POST", "/v1/agent-thread-placement/machines"],
    ["POST", "/v1/agent-thread-placement/machines-v2"],
    ["POST", "/v1/agent-thread-placement/list"],
    ["POST", "/v1/admin/browser-profiles"],
    ["POST", "/v1/admin/agents/browser-profile"],
    ["POST", "/v1/admin/browser-proxies"],
  ] as const;
  for (const [method, path] of newlyBulkRoutes) {
    assert.equal(isBulkRpcPath(path, method), true, `Expected ${method} ${path} on rpc-bulk`);
  }
  return {
    offloadedRoutes: newlyBulkRoutes.length,
    totalCapabilitiesInV10: TEAM_CURRENT_CAPABILITIES.length,
  };
}

async function main() {
  const tempRoot = await mkdtemp(join(tmpdir(), "openbot-perf-100x-"));
  try {
    const report = {
      createdAt: new Date().toISOString(),
      benchmarks: {
        compactRpcWireBytes: await benchCompactRpcWireBytes(),
        webRtcFileTransfer: await benchWebRtcFileTransfer(tempRoot),
        remotePictureCache: await benchRemotePictureCache(tempRoot),
        storageAndSqlite: await benchStorageAndSqlite(tempRoot),
        solidEffectStorm: benchSolidEffectStorm(),
        virtualizerElementsCacheLeak: benchVirtualizerElementsCacheLeak(),
        rpcLanes: benchRpcLanes(),
      },
    };
    await mkdir(OUT_DIR, { recursive: true });
    const reportPath = join(OUT_DIR, "report.json");
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

await main();
