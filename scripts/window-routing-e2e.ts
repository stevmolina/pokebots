// Exercise the desktop preload in separate window worlds. Only Electron IPC is simulated.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { IPC_ENDPOINTS, type PokebotsDesktopApi } from "@pokebots/contracts/ipc";

const bundle = await Bun.build({
  entrypoints: ["src/preload/index.ts"],
  target: "node",
  format: "cjs",
  external: ["electron"],
});
assert.ok(bundle.success, bundle.logs.join("\n"));
const output = bundle.outputs[0];
assert.ok(output);
const source = await output.text();
function summaries(active: string, ids = ["local", "east", "west"], connectionSequence = 1) {
  return ids.map((id) => ({
    id,
    name: id,
    active: id === active,
    kind: id === "local" ? "local" : "remote",
    apiUrl: id === "local" ? null : "https://example.test",
    role: null,
    logoUrl: null,
    remoteDesktopAvailable: false,
    state: "online",
    connectionSequence,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
  }));
}

function desktop(search: string) {
  const events = new EventEmitter();
  const calls: { channel: string; input: unknown; reply: (value: unknown) => void }[] = [];
  const worlds = new Map<string, PokebotsDesktopApi>();
  const electron = {
    contextBridge: {
      exposeInMainWorld: (name: string, api: PokebotsDesktopApi) => worlds.set(name, api),
      executeInMainWorld: () => undefined,
    },
    ipcRenderer: Object.assign(events, {
      invoke: (channel: string, input: unknown) => new Promise((reply) => calls.push({ channel, input, reply })),
    }),
  };
  runInNewContext(source, {
    module: { exports: {} },
    require: (name: string) => {
      assert.equal(name, "electron");
      return electron;
    },
    window: { location: { search }, addEventListener: () => undefined },
    URL,
    URLSearchParams,
    crypto,
    structuredClone,
    console,
  });
  const api = worlds.get("pokebots");
  assert.ok(api);
  let selected: string | undefined;
  api.servers.onEvent((rows) => {
    selected = rows.find((row) => row.active)?.id;
  });
  function take(channel: string) {
    const call = calls.shift();
    assert.equal(call?.channel, channel);
    assert.ok(call);
    return call;
  }
  return {
    api,
    take,
    publish(rows: ReturnType<typeof summaries>) {
      events.emit(IPC_ENDPOINTS.servers.event.channel, {}, rows);
      return selected;
    },
  };
}

const main = desktop("");
const chat = desktop("?window=chat&server=east&agent=one");
assert.equal(main.publish(summaries("west")), "west");
assert.equal(chat.publish(summaries("west")), "east");
const pending = main.api.servers.list();
const earlier = main.take(IPC_ENDPOINTS.servers.list.channel);
const first = main.api.servers.select("local");
const stale = main.take(IPC_ENDPOINTS.servers.select.channel);
const last = main.api.servers.select("east");
main.take(IPC_ENDPOINTS.servers.select.channel).reply(summaries("east"));
await last;
stale.reply(summaries("local"));
await first;
earlier.reply(summaries("west"));
assert.equal((await pending).find((row) => row.active)?.id, "east");
void main.api.agent.listQueue("one");
assert.deepEqual(structuredClone(main.take(IPC_ENDPOINTS.agent.listQueue.channel).input), {
  serverId: "east",
  payload: "one",
});
assert.equal(chat.publish(summaries("local", ["local"])), undefined);
void chat.api.agent.listQueue("one");
assert.deepEqual(structuredClone(chat.take(IPC_ENDPOINTS.agent.listQueue.channel).input), {
  serverId: "east",
  payload: "one",
});
assert.equal(chat.publish(summaries("west", undefined, 2)), "east");
void chat.api.servers.listDirectThreads("east");
assert.deepEqual(structuredClone(chat.take(IPC_ENDPOINTS.servers.listDirectThreads.channel).input), {
  serverId: "east",
  payload: null,
});
// No request reaches a real server. Exercise explicit cross-server work after the window switched.
const page = { agentId: "two", limit: 1 };
void main.api.agent.readConversationPage(page, "west");
assert.deepEqual(structuredClone(main.take(IPC_ENDPOINTS.agent.readConversationPage.channel).input), {
  serverId: "west",
  payload: page,
});
const message = { agentId: "two", text: "synthetic" };
void main.api.agent.sendMessage(message, "west");
assert.deepEqual(structuredClone(main.take(IPC_ENDPOINTS.agent.sendMessage.channel).input), {
  serverId: "west",
  payload: message,
});
void main.api.agent.listInstalledSkills("two", "west");
assert.deepEqual(structuredClone(main.take(IPC_ENDPOINTS.agent.listInstalledSkills.channel).input), {
  serverId: "west",
  payload: "two",
});
const beforeReconnect = main.api.servers.list();
const delayed = main.take(IPC_ENDPOINTS.servers.list.channel);
main.publish(summaries("east", undefined, 3));
delayed.reply(summaries("east", undefined, 2));
assert.equal((await beforeReconnect).find((row) => row.active)?.connectionSequence, 3);
await mkdir(".openbot-build/window-routing", { recursive: true });
await writeFile(
  ".openbot-build/window-routing/report.json",
  JSON.stringify({ main: "east", chat: "east", reconnected: true }),
);
