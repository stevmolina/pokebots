// Measures how fast a chat shows and plays its videos on a joined server, and what that costs the chat.
//
// Seed the dev host with test videos, start this worktree's stack, then run the script:
//   OPENBOT_DEV_INSTANCE_ID=<id> bun run dev:seed --scale=agents:1,messages:20,videos:20
//   OPENBOT_DEV_CLIENT_TRANSPORT=webrtc OPENBOT_DEV_RTT_MS=40 OPENBOT_DEV_DOWNLINK_KBPS=50000 bun run dev:test-client
//   bun scripts/video-playback-perf-e2e.ts --allow-mutations [--label=<name>] [--clips=6] [--from=30] [--long=1]
// The instance id is `wt-` and the SHA-256 of the worktree path. The two link settings add a round trip
// and a speed limit, so the same script measures a healthy and a slow connection.
//
// Each clip of the seed is its own attachment, so each one is a cold read once for each start of the
// stack: give another `--from` and `--long` for a second run. For each clip (300 KB, 15 s):
// - poster: from the moment the player is on screen to the picture of the video in it.
// - play: from the click on Play to the first frame of the video.
// - warm: the same two after the user opened another chat and came back.
// For one long video (20 MB, 60 s): play, and a seek to 80% of it. While it plays, the script reads the
// chat over the same connection every 250 ms, as a sync does, and compares it with the same reads at
// rest. It also gives the CPU time and the memory of the two apps, and the bytes that the kernel sent on
// the loopback interface, which hold the traffic of both apps.
// Writes .openbot-build/video-playback-perf/<label>/report.json and screenshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPokebotsLogger } from "@pokebots/logging";
import type { Locator, Page } from "playwright-core";
import { argument } from "./channel-e2e-support";
import { assertMutationAllowed, connectToDevApp } from "./dev-automation/cdp-client";
import { collectDescendants, PROCESS_TABLE_PS_ARGS, parseProcessTable } from "./dev-automation/cpu-sampling";
import { type DevInstanceRecord, readDevInstanceRecords } from "./dev-automation/instance-registry";

const NAME = "video-playback-perf";
const ROOT = resolve(import.meta.dirname, "..");
const CHAT = "Scale 1";
const OTHER_CHAT = "Chief";
/** A chat with no poster support never shows one, so the wait is short. */
const POSTER_WAIT_MS = 2_500;
const FRAME_WAIT_MS = 45_000;
const PROBE_INTERVAL_MS = 250;
const label = argument("label") ?? "run";
assert.match(label, /^\w[\w.-]*$/, "--label takes a folder name, not a path.");
const clips = Number(argument("clips") ?? "6");
const from = Number(argument("from") ?? "30");
const long = Number(argument("long") ?? "1");
const OUT = resolve(ROOT, ".openbot-build", NAME, label);
const logger = createPokebotsLogger(NAME);

interface ClipTimes {
  posterMs: number | null;
  playMs: number | null;
}

function instance(service: DevInstanceRecord["service"]): DevInstanceRecord {
  const [record, ...others] = readDevInstanceRecords().filter(
    (item) => item.service === service && resolve(item.projectRoot) === ROOT,
  );
  assert.ok(record && others.length === 0, `Expected one ${service} instance of this worktree. Start dev:test-client.`);
  return record;
}

function percentile(values: readonly number[], share: number): number | null {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? null;
}

const median = (values: readonly (number | null)[]) =>
  percentile(
    values.filter((value) => value !== null),
    0.5,
  );

/** The CPU seconds and the resident memory of an app and its children. The build tools are not counted. */
function usage(record: DevInstanceRecord) {
  const rows = parseProcessTable(execFileSync("ps", [...PROCESS_TABLE_PS_ARGS], { encoding: "utf8" }));
  const own = collectDescendants(rows, record.pid).filter((row) => row.command.includes("/electron/dist/"));
  return {
    cpuSeconds: own.reduce((sum, row) => sum + row.cpuSeconds, 0),
    memoryMb: Math.round(own.reduce((sum, row) => sum + row.rssKb, 0) / 1024),
  };
}

function loopbackBytes(): number {
  const line = readFileSync("/proc/net/dev", "utf8")
    .split("\n")
    .find((item) => item.trim().startsWith("lo:"));
  return Number(line?.trim().split(/\s+/u)[1] ?? 0);
}

async function openChat(page: Page, name: string): Promise<void> {
  await page
    .getByRole("button", { name: new RegExp(`^${name}[.,]`) })
    .first()
    .click();
  await page.getByRole("textbox", { name: new RegExp(name) }).waitFor({ timeout: 30_000 });
}

/**
 * The player of a video of the seed, scrolled into the view. The chat mounts only the rows near the
 * view, and the script goes from the newest video to the oldest one, so it scrolls up until the row is there.
 */
async function playerOf(page: Page, file: string): Promise<Locator> {
  const row = page.locator("[data-chat-search-message]").filter({ hasText: file }).last();
  const view = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  await page.mouse.move(view.width * 0.6, view.height * 0.4);
  const deadline = Date.now() + 20_000;
  while ((await row.count()) === 0) {
    assert.ok(Date.now() < deadline, `The chat does not show ${file}.`);
    await page.mouse.wheel(0, -900);
    await page.waitForTimeout(60);
  }
  const player = row.locator(".media-generation-player").last();
  await player.waitFor({ timeout: 10_000 });
  await player.evaluate((element) => element.scrollIntoView({ block: "center" }));
  return player;
}

/** From now to a picture of the video in its player, in ms. Null when none comes. */
function poster(player: Locator): Promise<number | null> {
  return player.evaluate(
    (element, limit) =>
      new Promise<number | null>((done) => {
        const start = performance.now();
        const look = () => {
          const image = element.querySelector<HTMLImageElement>("img.media-generation-poster");
          const video = element.querySelector("video");
          const now = performance.now() - start;
          if ((image?.complete && image.naturalWidth > 0) || (video && video.readyState >= 2)) done(Math.round(now));
          else if (now > limit) done(null);
          else requestAnimationFrame(look);
        };
        look();
      }),
    POSTER_WAIT_MS,
  );
}

/** Clicks Play, or moves the video to `seekTo` of its length, and answers the ms to the next new frame. */
function frame(player: Locator, seekTo: number | null = null): Promise<number | null> {
  return player.evaluate(
    (element, { seekTo, limit }) =>
      new Promise<number | null>((done) => {
        const start = performance.now();
        const video = element.querySelector("video");
        if (!video) return done(null);
        const timer = setTimeout(() => done(null), limit);
        const shown = () => {
          clearTimeout(timer);
          done(Math.round(performance.now() - start));
        };
        if (seekTo === null) {
          video.requestVideoFrameCallback(shown);
          element.querySelector<HTMLButtonElement>(".media-generation-play")?.click();
          return;
        }
        const target = video.duration * seekTo;
        const next = () =>
          video.requestVideoFrameCallback((_now, metadata) => (metadata.mediaTime >= target - 1 ? shown() : next()));
        next();
        video.currentTime = target;
      }),
    { seekTo, limit: FRAME_WAIT_MS },
  );
}

const pause = (player: Locator) => player.evaluate((element) => element.querySelector("video")?.pause());

/** Reads the chat over the connection again and again until `stop`, and answers the ms of each read. */
function probeChat(page: Page, agentId: string, serverId: string) {
  let stopped = false;
  let failed = 0;
  const values: number[] = [];
  const run = (async () => {
    while (!stopped) {
      const read = await page.evaluate(
        async ({ agentId, serverId }) => {
          const start = performance.now();
          const done = await window.pokebots.agent.readConversationPage({ agentId, limit: 20 }, serverId).then(
            () => true,
            () => false,
          );
          return { ms: performance.now() - start, done };
        },
        { agentId, serverId },
      );
      // A video that fills a slow connection can make a read time out. That is a result, not an error.
      values.push(read.ms);
      if (!read.done) failed += 1;
      await page.waitForTimeout(PROBE_INTERVAL_MS);
    }
  })();
  return async () => {
    stopped = true;
    await run;
    return { reads: values.length, failed, p50: percentile(values, 0.5), p95: percentile(values, 0.95) };
  };
}

const hostRecord = instance("app");
const clientRecord = instance("test-client");
assertMutationAllowed({
  command: NAME,
  allowMutations: process.argv.includes("--allow-mutations"),
  instanceNamed: true,
  target: clientRecord.instanceId,
});
mkdirSync(OUT, { recursive: true });
const session = await connectToDevApp(clientRecord.remoteDebuggingPort, logger, {
  expectedRendererPort: clientRecord.rendererPort,
  ownerPid: clientRecord.pid,
});
try {
  const { page } = session;
  const joined = async () =>
    (await page.evaluate(() => window.pokebots.servers.list())).find((item) => item.kind === "remote");
  let server = await joined();
  const onlineBy = Date.now() + 60_000;
  while (server?.state !== "online" && Date.now() < onlineBy) {
    await page.waitForTimeout(500);
    server = await joined();
  }
  assert.ok(server, "The test client has no joined server.");
  assert.equal(server.state, "online", "The joined server is not online.");
  if (!server.active) await page.evaluate((id) => window.pokebots.servers.select(id), server.id);
  const agents = await page.evaluate((id) => window.pokebots.agent.listAgents(id), server.id);
  const agent = agents.find((item) => item.name === CHAT);
  assert.ok(agent, `The host has no agent "${CHAT}". Seed it with videos first.`);
  // A second run starts with the chat open at an older message.
  await openChat(page, OTHER_CHAT);
  await openChat(page, CHAT);
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, 200_000);
  await page.waitForTimeout(500);

  const files = Array.from({ length: clips }, (_, index) => `clip-${from + index}.mp4`).reverse();
  const cold: Record<string, ClipTimes> = {};
  for (const file of files) {
    const player = await playerOf(page, file);
    const posterMs = await poster(player);
    if (file === files[0]) await page.screenshot({ path: resolve(OUT, "clip-before-play.png") });
    const playMs = await frame(player);
    await pause(player);
    cold[file] = { posterMs, playMs };
    logger.info(`${file}: poster ${posterMs} ms, first frame ${playMs} ms`);
  }
  const warm: Record<string, ClipTimes> = {};
  await openChat(page, OTHER_CHAT);
  await openChat(page, CHAT);
  for (const file of files.slice(0, 3)) {
    const player = await playerOf(page, file);
    warm[file] = { posterMs: await poster(player), playMs: await frame(player) };
    await pause(player);
  }

  const endRest = probeChat(page, agent.id, server.id);
  await page.waitForTimeout(5_000);
  const rest = await endRest();

  const longFile = `long${long % 2 === 0 ? "-tail" : ""}-${long}.mp4`;
  const player = await playerOf(page, longFile);
  const longPosterMs = await poster(player);
  const before = { host: usage(hostRecord), client: usage(clientRecord), network: loopbackBytes(), at: Date.now() };
  const endPlaying = probeChat(page, agent.id, server.id);
  const longPlayMs = await frame(player);
  await page.waitForTimeout(3_000);
  const seekMs = longPlayMs === null ? null : await frame(player, 0.8);
  await page.waitForTimeout(3_000);
  const playing = await endPlaying();
  const after = { host: usage(hostRecord), client: usage(clientRecord), network: loopbackBytes(), at: Date.now() };
  await page.screenshot({ path: resolve(OUT, "long-playing.png") });
  await pause(player);

  const report = {
    label,
    at: new Date().toISOString(),
    cold,
    warm,
    medians: {
      coldPosterMs: median(Object.values(cold).map((item) => item.posterMs)),
      coldPlayMs: median(Object.values(cold).map((item) => item.playMs)),
      warmPosterMs: median(Object.values(warm).map((item) => item.posterMs)),
      warmPlayMs: median(Object.values(warm).map((item) => item.playMs)),
    },
    long: { file: longFile, posterMs: longPosterMs, playMs: longPlayMs, seekMs },
    chatReadMs: { rest, playing },
    longVideoCost: {
      seconds: (after.at - before.at) / 1000,
      hostCpuSeconds: Number((after.host.cpuSeconds - before.host.cpuSeconds).toFixed(1)),
      clientCpuSeconds: Number((after.client.cpuSeconds - before.client.cpuSeconds).toFixed(1)),
      hostMemoryMb: after.host.memoryMb,
      clientMemoryMb: after.client.memoryMb,
      loopbackMb: Number(((after.network - before.network) / 1e6).toFixed(1)),
    },
  };
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await session.close();
}
