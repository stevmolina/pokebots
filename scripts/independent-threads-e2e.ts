// bun scripts/independent-threads-e2e.ts [--video]
// Each process runs the server listener from application-services, under a synthetic HOME.
// A local provider fixture implements the codex exec boundary and uses a real workspace.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { IndependentClient } from "@pokebots/team-client/independent";
import { Effect } from "effect";
import { chromium } from "playwright-core";
import { z } from "zod";
import { IndependentServer } from "../src/main/independent/server";
import { writeReport } from "./channel-e2e-support";

const out = resolve(".openbot-build/independent-threads");
const secret = () => randomBytes(32).toString("base64url");
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
async function until(test: () => Promise<boolean>, label: string) {
  const limit = Date.now() + 20000;
  while (Date.now() < limit) {
    if (await test()) return;
    await delay(80);
  }
  throw new Error("Timeout waiting for " + label);
}
async function address() {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const bound = listener.address();
  assert(bound && typeof bound !== "string");
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return bound.port;
}

const stateSchema = z.object({
  machineId: z.string(),
  peers: z.array(z.object({ id: z.string(), url: z.string() })),
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      memory: z.record(z.string(), z.string()),
      skills: z.record(z.string(), z.string()),
    }),
  ),
  threads: z.array(z.object({ id: z.string(), owner: z.string(), status: z.string() })),
});
export class Machine {
  readonly token = secret();
  readonly inbound = secret();
  readonly url: string;
  readonly root: string;
  child?: ChildProcess;
  constructor(
    base: string,
    readonly name: string,
    readonly port: number,
  ) {
    this.root = join(base, name);
    this.url = "http://127.0.0.1:" + port;
    mkdirSync(this.root, { mode: 0o700 });
    writeFileSync(
      join(this.root, "codex"),
      `#!/bin/sh
set -eu
cat > "$HOME/latest"
echo "${name}" >> runs.txt
if [ "${name}" != "Contabo" ] && [ ! -e "$HOME/release" ]; then
  touch "$HOME/running"
  while [ ! -e "$HOME/release" ]; do sleep 0.05; done
fi
echo "Local workspace on ${name}"
cat runs.txt
`,
      { mode: 0o700 },
    );
  }
  pair(other: Machine | null, url = other?.url) {
    writeFileSync(
      join(this.root, "pair.json"),
      JSON.stringify({
        machineId: this.name,
        port: this.port,
        url: this.url,
        ownerMemberId: "owner",
        publishAgents: this.name === "Contabo" ? ["atlas"] : [],
        ownerHash: hash(this.token),
        peer: other ? { id: other.name, url, inboundHash: hash(this.inbound), outboundToken: other.inbound } : null,
      }),
      { mode: 0o600 },
    );
  }
  async start() {
    this.child = spawn(process.execPath, [import.meta.filename, "--serve", this.root], {
      env: { HOME: this.root, PATH: this.root + ":/usr/bin:/bin" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    await until(
      async () =>
        fetch(this.url).then(
          (r) => r.ok,
          () => false,
        ),
      "listener " + this.name,
    );
  }
  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGKILL");
    await exited;
  }
  post(route: string, body: unknown = {}, token = this.token) {
    return fetch(this.url + route, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  async call(route: string, body: unknown = {}): Promise<unknown> {
    const result = await this.post("/threads/" + route, body);
    assert.equal(result.status, 200, this.name + " " + route + " " + result.status);
    return result.json();
  }
  async state() {
    return stateSchema.parse(await this.call("state"));
  }
  /** Local execution through the shared owner client that native also uses. */
  client() {
    return new IndependentClient(this.url, this.token);
  }
  async history(id: string) {
    return (await this.client().history(id)).map(({ role, text }) => ({ role, text }));
  }
  async idle(id: string) {
    await until(
      async () =>
        (await this.client().state()).threads.some((t) => t.id === id && t.owner === this.name && t.status === "idle"),
      "idle on " + this.name,
    );
  }
}

async function capture(owner: Machine, id: string) {
  const browser = await chromium.launch(
    process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {},
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 840 } });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => process.stderr.write(error.message + "\n"));
    await page.goto(owner.url);
    await page.locator("#token").fill(owner.token);
    await page.locator("#connect").click();
    await page.locator("#create").waitFor();
    await page.screenshot({ path: join(out, "before.png"), fullPage: true });
    await page.screencast.start({ path: join(out, "demo.webm") });
    await page.getByRole("button", { name: /Research/ }).click();
    await page.getByText("Local workspace on OVH", { exact: false }).first().waitFor();
    await delay(950);

    await page.locator("#composer").fill("Use local tool");
    await delay(1000);
    await page.locator("#send").click();
    await page.locator("#messages .msg").nth(3).waitFor();
    assert.equal((await owner.history(id)).length, 4);
    await page.locator("#messages").evaluate((box) => {
      box.scrollTop = box.scrollHeight;
    });
    await page.locator("#send").scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(out, "after.png"), fullPage: true });
    await delay(2200);
    await page.screencast.stop();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(out, "phone.png"), fullPage: true });
  } finally {
    await browser.close();
  }
}

async function main() {
  mkdirSync(out, { recursive: true });
  const base = mkdtempSync(join(tmpdir(), "independent-"));
  const home = new Machine(base, "Contabo", await address());
  const owner = new Machine(base, "OVH", await address());
  const skill = join(home.root, ".agents", "skills", "inspect");
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, "SKILL.md"), "List files.");
  const facts: string[] = [];
  home.pair(owner);
  owner.pair(home);
  const proxy = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const reply = await home.post(req.url ?? "", JSON.parse(Buffer.concat(chunks).toString()), home.inbound);
    if (req.url === "/peer/accept" && reply.ok) {
      res.destroy();
      return;
    }
    res.writeHead(reply.status);
    res.end(await reply.text());
  });
  try {
    await home.start();
    await owner.start();
    assert.equal((await owner.post("/threads/state", {}, home.token)).status, 401);
    assert.equal((await owner.post("/peer/sync")).status, 401);
    assert.equal((await owner.post("/threads/state", {}, owner.inbound)).status, 401);
    assert.equal((await owner.post("/peer/accept", {}, secret())).status, 401);
    facts.push("cross-server and cross-role credentials refused");
    const agentId = "atlas";
    const settings = {
      agentId,
      kind: "settings",
      value: { name: "Atlas", model: "local", instructions: "Check the files." },
    };
    assert(
      !(await home.post("/threads/edit", { agentId, kind: "memory", key: "note", value: "Bearer " + secret() })).ok,
    );
    await until(async () => (await owner.state()).agents[0]?.memory.note === "Tuesday", "settings and memory");
    assert.equal((await owner.state()).agents[0]?.skills.inspect, "List files.");
    facts.push("published agent, workspace skill and native memory reached the peer");
    const created = await owner.client().create(agentId, "Research");
    assert.equal(created.status, "idle");
    const id = created.id;
    const first = { id, text: "Hold for failover", requestId: randomUUID() };
    await owner.client().send(first.id, first.text, first.requestId);
    await owner.client().send(first.id, first.text, first.requestId);
    await until(async () => existsSync(join(owner.root, "running")), "local tool during turn");
    const move = { id, target: home.name };
    assert(!(await owner.post("/threads/transfer", move)).ok);
    home.pair(null);
    await home.call("edit", { agentId, kind: "memory", key: "conflict", value: "First" });
    await home.stop();
    writeFileSync(join(owner.root, "release"), "ok");
    await owner.idle(id);
    assert.equal((await owner.history(id))[1]?.text, "Local workspace on OVH\nOVH");
    facts.push("busy move refused", "home killed during active turn", "turn completed on OVH");
    await owner.client().send(first.id, first.text, first.requestId);
    if (process.argv.includes("--video")) {
      await capture(owner, id);
      facts.push("fresh browser signed in, read the first reply and sent a local tool turn without home");
    } else await owner.client().send(id, "Use local tool", randomUUID());
    await owner.idle(id);
    const history = await owner.history(id);
    assert.equal(history.length, 4);
    assert.equal(history[3]?.text, "Local workspace on OVH\nOVH\nOVH");
    assert(readFileSync(join(owner.root, "latest"), "utf8").includes("List files."));
    await owner.call("edit", { agentId, kind: "memory", key: "note", value: null });
    await owner.call("edit", { agentId, kind: "memory", key: "conflict", value: "Second" });
    await owner.stop();
    await owner.start();
    assert.deepEqual(await owner.history(id), history);
    facts.push("offline history, direct send, tool, deduplication", "owner restart with home down");
    rmSync(join(owner.root, "release"), { force: true });
    rmSync(join(owner.root, "running"), { force: true });
    const outage = await owner.client().create(agentId, "Outage");
    await owner.client().send(outage.id, "Hold for outage", randomUUID());
    await until(async () => existsSync(join(owner.root, "running")), "local tool during outage");
    await owner.stop();
    await owner.start();
    const cold = new IndependentClient(owner.url, owner.token);
    await until(
      async () =>
        (await cold.state()).threads.some((t) => t.id === outage.id && t.owner === owner.name && t.status === "busy"),
      "busy fence after SIGKILL",
    );
    writeFileSync(join(owner.root, "release"), "ok");
    await owner.idle(outage.id);
    const outageHistory = await cold.history(outage.id);
    assert.equal(outageHistory.length, 2);
    assert.match(outageHistory[1]?.text ?? "", /restarted/);
    facts.push(
      "deterministic SIGKILL outage and restart with busy fence",
      "direct cold access with explicit owner origin and login",
    );
    assert(!(await owner.post("/threads/transfer", move)).ok);
    await owner.stop();
    await owner.start();
    assert(!(await owner.post("/threads/send", { ...first, requestId: randomUUID() })).ok);
    home.pair(owner);
    await home.start();
    await until(async () => {
      const state = await home.state();
      return (
        state.threads.some((t) => t.id === id && t.owner === owner.name) && state.agents[0]?.memory.note === undefined
      );
    }, "directory and deletion");
    await until(
      async () => (await home.state()).agents[0]?.memory.conflict === (await owner.state()).agents[0]?.memory.conflict,
      "conflict convergence",
    );
    assert(
      JSON.stringify(await home.call("conflicts")).includes("First") ||
        JSON.stringify(await owner.call("conflicts")).includes("First"),
    );
    facts.push("offline transfer frozen across restart", "directory, conflict and deletion catch-up");
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const bound = proxy.address();
    assert(bound && typeof bound !== "string");
    owner.pair(home, "http://127.0.0.1:" + bound.port);
    assert(!(await owner.post("/threads/transfer", move)).ok);
    await home.idle(id);
    assert.deepEqual(await home.history(id), history);
    // Let the sender receive the destination directory while its own row is still frozen.
    await home.call("edit", { agentId, kind: "memory", key: "receipt", value: "Received" });
    await until(async () => (await owner.state()).agents[0]?.memory.receipt === "Received", "destination snapshot");
    await owner.stop();
    owner.pair(home);
    await owner.start();
    await owner.client().transfer(move.id, move.target);
    assert(!(await owner.post("/threads/send", { ...first, requestId: randomUUID() })).ok);
    await until(
      async () => (await owner.state()).threads.some((t) => t.id === id && t.owner === home.name),
      "unchanged directory after lost acknowledgement",
    );
    facts.push("sender discovers destination after delayed transfer confirmation");
    await home.client().send(id, "Read workspace", randomUUID());
    await home.idle(id);
    assert.equal((await home.history(id))[5]?.text, "Local workspace on Contabo\nOVH\nOVH\nContabo");
    await home.client().transfer(id, owner.name);
    await owner.idle(id);
    assert.equal((await owner.history(id)).length, 6);
    facts.push("lost acknowledgement, restart, retry, fencing and return", "exact workspace and history");
    facts.push("thread traffic through the shared IndependentClient of native");
    const folder = join(owner.root, "threads");
    const { readdirSync } = await import("node:fs");
    for (const dir of readdirSync(folder)) writeFileSync(join(folder, dir, ".env"), "synthetic");
    assert(!(await owner.post("/threads/transfer", move)).ok);
    await owner.idle(id);
    facts.push("unsupported workspace file refused before fencing");
    home.pair(null);
    assert.equal((await home.post("/peer/sync", {}, home.inbound)).status, 401);
    facts.push("live peer revocation");
    writeFileSync(join(home.root, "disabled"), "1");
    assert(!(await home.post("/threads/state")).ok);
    facts.push("single owner access removed");
    const recovery = new Machine(base, "Recovery", await address());
    recovery.pair(null);
    try {
      await recovery.start();
      await recovery.call("edit", settings);
      const thread = await recovery.client().create(agentId, "Restart check");
      const request = { id: thread.id, text: "Pause on this machine", requestId: randomUUID() };
      await recovery.client().send(request.id, request.text, request.requestId);
      await until(async () => existsSync(join(recovery.root, "running")), "local workspace lock");
      await recovery.stop();
      await recovery.start();
      assert.equal((await recovery.state()).threads[0]?.status, "busy");
      writeFileSync(join(recovery.root, "release"), "ok");
      await recovery.idle(thread.id);
      await recovery.client().send(request.id, request.text, request.requestId);
      assert.equal((await recovery.history(thread.id)).length, 2);
      assert.match((await recovery.history(thread.id))[1]?.text ?? "", /restarted/);
      facts.push("separate process crash retains busy fence until local tool exits, no automatic replay");
    } finally {
      writeFileSync(join(recovery.root, "release"), "ok");
      await recovery.stop();
    }
    writeReport("independent-threads", { passed: true, facts });
  } finally {
    writeFileSync(join(owner.root, "release"), "ok");
    proxy.close();
    await owner.stop();
    await home.stop();
  }
}
if (process.argv[2] === "--serve" && process.argv[3]) {
  const root = resolve(process.argv[3]);
  assert(existsSync(join(root, "codex")));
  process.env.HOME = root;
  process.env.PATH = root + ":/usr/bin:/bin";
  delete process.env.CODEX_HOME;
  const server = new IndependentServer(
    root,
    () => (existsSync(join(root, "disabled")) ? null : "owner"),
    async (id) => {
      assert.equal(id, "atlas");
      return {
        name: "Atlas",
        model: "local",
        instructions: "Check the files.",
        workspace: root,
        memories: [{ id: "note", text: "Tuesday" }],
      };
    },
  );
  await Effect.runPromise(server.listen());
} else if (resolve(process.argv[1] ?? "") === import.meta.filename) await main();
