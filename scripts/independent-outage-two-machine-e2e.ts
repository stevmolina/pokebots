// Local by default. With --remote the parent copies only the generated OVH
// fixture, starts its listener and forwards the two loopback ports over SSH.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { IndependentClient } from "@pokebots/team-client/independent";
import { writeReport } from "./channel-e2e-support";
import { Machine } from "./independent-threads-e2e";

async function until(test: () => Promise<boolean>, label: string) {
  const limit = Date.now() + 180000;
  while (Date.now() < limit) {
    if (await test()) return;
    await delay(250);
  }
  throw new Error("Timeout waiting for " + label);
}

async function main() {
  const facts: string[] = [];
  const agentId = "atlas";
  const remote = process.argv.includes("--remote");
  const base = resolve(".openbot-build", "independent-pair-" + randomUUID());
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const first = new Machine(base, "Contabo", 17843);
  const second = new Machine(base, "OVH", 17844);
  first.pair(second);
  second.pair(first);
  const home = first.client();
  const peer = second.client();
  try {
    await first.start();
    if (remote) {
      // Machine-readable: the parent takes only the path and the phase.
      process.stdout.write(JSON.stringify({ phase: "start-peer", directory: second.root }) + "\n");
    } else await second.start();
    await until(
      async () =>
        peer.state().then(
          (state) => state.agents.some((agent) => agent.id === agentId),
          () => false,
        ),
      "peer and initial sync",
    );
    const homeState = await home.state();
    const peerState = await peer.state();
    assert.notEqual(homeState.machineId, peerState.machineId);
    assert(homeState.peers.some((entry) => entry.id === peerState.machineId));
    assert(peerState.peers.some((entry) => entry.id === homeState.machineId));
    facts.push("cold access on both tunnel origins with explicit owner logins");

    const wrong = new IndependentClient(first.url, second.token);
    await assert.rejects(() => wrong.state());
    facts.push("cross login refused");

    const title = "Synthetic outage check " + randomUUID();
    const thread = await home.create(agentId, title);
    assert.equal(thread.status, "idle");
    const requestId = randomUUID();
    await home.send(thread.id, "Synthetic turn for the outage check.", requestId);
    await home.send(thread.id, "Synthetic turn for the outage check.", requestId);
    await until(
      async () => (await home.state()).threads.some((entry) => entry.id === thread.id && entry.status === "idle"),
      "idle on home",
    );
    assert.equal((await home.history(thread.id)).length, 2);
    facts.push("synthetic turn with deduplicated retry on home");

    await assert.rejects(() => home.transfer(thread.id, "no-such-peer"));
    await home.transfer(thread.id, peerState.machineId);
    await until(
      async () =>
        (await peer.state()).threads.some((entry) => entry.id === thread.id && entry.owner === peerState.machineId),
      "synthetic thread on peer",
    );
    facts.push("synthetic transfer home to peer");

    const offlineId = randomUUID();
    await peer.send(thread.id, "Hold until home stops.", offlineId);
    await until(
      async () => (await peer.state()).threads.some((t) => t.id === thread.id && t.status === "busy"),
      "active turn",
    );
    await first.stop();
    await assert.rejects(home.state());
    if (remote) {
      // Machine-readable: only the parent creates the remote release file.
      process.stdout.write(JSON.stringify({ phase: "release-peer" }) + "\n");
    } else writeFileSync(join(second.root, "release"), "ok");
    const cold = new IndependentClient(second.url, second.token);
    await until(async () => (await cold.history(thread.id)).length === 4, "offline completion");
    await cold.send(thread.id, "Hold until home stops.", offlineId);
    await cold.send(thread.id, "Read the workspace.", randomUUID());
    await until(async () => (await cold.history(thread.id)).length === 6, "cold local execution");
    assert.equal((await cold.history(thread.id)).at(-1)?.text, "Local workspace on OVH\nContabo\nOVH\nOVH");
    facts.push("home process stopped during a peer turn, cold client read and local tool ran once per request");
    await first.start();
    await until(
      async () => (await home.state()).threads.some((t) => t.id === thread.id && t.owner === second.name),
      "home catch-up",
    );
    await peer.transfer(thread.id, homeState.machineId);
    await until(
      async () =>
        (await home.state()).threads.some((entry) => entry.id === thread.id && entry.owner === homeState.machineId),
      "synthetic thread back on home",
    );
    assert.equal((await home.history(thread.id)).length, 6);
    facts.push("synthetic transfer back, history intact");

    await assert.rejects(() => peer.migrate(agentId, null));
    facts.push("migration outside home refused");

    writeReport("independent-outage-two-machine", { passed: true, remote, facts });
  } finally {
    if (!remote) {
      writeFileSync(join(second.root, "release"), "ok");
      await second.stop();
    }
    await first.stop();
  }
}

await main();
