import { isSafeIndependentServerUrl } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { Schema } from "effect";

const thread = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  agentId: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["idle", "busy", "moving", "moved"]),
  epoch: Schema.Int,
});
const entry = Schema.Struct({
  requestId: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String,
});
const state = Schema.Struct({
  machineId: Schema.String,
  agents: Schema.mutable(Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }))),
  threads: Schema.mutable(Schema.Array(thread)),
  peers: Schema.mutable(Schema.Array(Schema.Struct({ id: Schema.String, url: Schema.String }))),
  origins: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, agentId: Schema.String, taskId: Schema.NullOr(Schema.String) })),
  ),
  canMigrate: Schema.optional(Schema.Boolean),
});
export type IndependentThread = typeof thread.Type;
export type IndependentEntry = typeof entry.Type;
export type IndependentState = typeof state.Type & { canMigrate: boolean };

type Request = {
  url: string;
  token: string;
  route: "state" | "history" | "create" | "send" | "transfer" | "migrate";
  body: string;
};
export type IndependentTransport = (input: Request) => Promise<string>;

function failure() {
  return new Error(sourceText("error.agent.independentRequest"));
}

// Native and browser fetch. A desktop renderer uses the trusted IPC adapter instead.
// Credentials stay bound to the exact origin the owner entered, even after a move.
export const requestIndependent: IndependentTransport = async ({ url, token, route, body }) => {
  if (!isSafeIndependentServerUrl(url) || !/^[A-Za-z0-9_-]{43,128}$/u.test(token)) throw failure();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const response = await fetch(url + "/threads/" + route, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      signal: controller.signal,
      body,
    });
    if (!response.ok || response.redirected) throw failure();
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
};

const ok = Schema.Struct({ ok: Schema.Literal(true) });
const history = Schema.Struct({ entries: Schema.mutable(Schema.Array(entry)) });

export class IndependentClient {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly transport: IndependentTransport = requestIndependent,
  ) {}

  async #post<S extends Schema.ConstraintDecoder<unknown>>(
    route: Request["route"],
    body: Record<string, string | null>,
    schema: S,
  ) {
    try {
      const result = await this.transport({ url: this.url, token: this.token, route, body: JSON.stringify(body) });
      return Schema.decodeUnknownSync(schema)(JSON.parse(result));
    } catch {
      // Neither parser diagnostics nor network errors may include a URL, owner data or history.
      throw failure();
    }
  }

  async state(): Promise<IndependentState> {
    const result = await this.#post("state", {}, state);
    return {
      ...result,
      peers: result.peers.filter((peer) => isSafeIndependentServerUrl(peer.url)),
      canMigrate: result.canMigrate === true,
    };
  }
  async history(id: string): Promise<IndependentEntry[]> {
    return (await this.#post("history", { id }, history)).entries;
  }
  async send(id: string, text: string, requestId: string) {
    await this.#post("send", { id, text, requestId }, ok);
  }
  async transfer(id: string, target: string) {
    await this.#post("transfer", { id, target }, ok);
  }
  create(agentId: string, title: string) {
    return this.#post("create", { agentId, title }, thread);
  }
  migrate(agentId: string, taskId: string | null) {
    return this.#post("migrate", { agentId, taskId }, thread);
  }
}

export interface IndependentView {
  directory?: IndependentState;
  thread?: IndependentThread | undefined;
  entries: IndependentEntry[];
  pending: boolean;
  offline: boolean;
  error?: "send" | "transfer" | "migrate" | "create" | "connect" | undefined;
}

// One instance per open view and origin. Closing the view releases the login.
// A slow poll must never replace a newer selection or a completed mutation.
export class IndependentSession {
  #view: IndependentView = { entries: [], pending: false, offline: false };
  #version = 0;
  #selected: string | undefined;
  #polling = false;
  #retry: { id: string; text: string; requestId: string } | undefined;
  #listeners = new Set<() => void>();
  constructor(private readonly client: IndependentClient) {}

  read = () => this.#view;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #update(change: Partial<IndependentView>) {
    this.#view = { ...this.#view, ...change };
    for (const listener of this.#listeners) listener();
  }

  async #refresh(version: number, id?: string) {
    const directory = await this.client.state();
    const thread = directory.threads.find((item) => item.id === id && item.owner === directory.machineId);
    const entries = thread ? await this.client.history(thread.id) : [];
    if (version === this.#version) this.#update({ directory, thread, entries, offline: false });
  }
  migrated(agentId?: string, taskId?: string | null) {
    return this.#view.directory?.origins?.find((source) => source.agentId === agentId && source.taskId === taskId);
  }
  async open(agentId?: string, taskId?: string | null) {
    await this.poll();
    const source = this.migrated(agentId, taskId);
    if (source) await this.select(source.id);
  }
  async poll() {
    if (this.#view.pending || this.#polling) return;
    this.#polling = true;
    const version = this.#version;
    try {
      await this.#refresh(version, this.#selected);
    } catch {
      if (version === this.#version) this.#update({ offline: true });
    } finally {
      this.#polling = false;
    }
  }
  async #run(action: NonNullable<IndependentView["error"]>, operation: () => Promise<string | undefined>) {
    if (this.#view.pending) return false;
    const version = ++this.#version;
    this.#update({ pending: true, error: undefined });
    try {
      const id = await operation();
      this.#selected = id;
      // A successful POST remains successful even if the following read fails.
      try {
        await this.#refresh(version, id);
      } catch {
        this.#update({ offline: true });
      }
      return true;
    } catch {
      this.#update({ error: action });
      return false;
    } finally {
      this.#update({ pending: false });
    }
  }
  select(id?: string) {
    return this.#run("connect", async () => id);
  }
  create(agentId: string, title: string) {
    return this.#run("create", async () => (await this.client.create(agentId, title)).id);
  }
  migrate(agentId: string, taskId: string | null) {
    return this.#run("migrate", async () => (await this.client.migrate(agentId, taskId)).id);
  }
  transfer(target: string) {
    const thread = this.#view.thread;
    if (!thread || thread.status === "busy") return Promise.resolve(false);
    return this.#run("transfer", async () => {
      await this.client.transfer(thread.id, target);
      return undefined;
    });
  }
  send(text: string, requestId: string) {
    const thread = this.#view.thread;
    if (thread?.status !== "idle" || !text.trim()) return Promise.resolve(false);
    return this.#run("send", async () => {
      const id = thread.id;
      // Reuse the identifier after an ambiguous failure, including a lost reply.
      if (this.#retry?.id !== id || this.#retry.text !== text) this.#retry = { id, text, requestId };
      await this.client.send(id, text, this.#retry.requestId);
      this.#retry = undefined;
      return id;
    });
  }
}
