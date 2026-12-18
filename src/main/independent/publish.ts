import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { PeerStorage } from "./storage";
import type { PeerSync } from "./sync";

interface SourceAgent {
  name: string;
  model: string;
  instructions: string;
  workspace: string;
  memories: readonly { id: string; text: string }[];
}
export type AgentSource = (id: string) => Promise<SourceAgent | null>;

// Only workspace skill instructions. Home folders, scripts, lock files and credentials stay local.
function skills(workspace: string) {
  const result = new Map<string, string>();
  const root = join(workspace, ".agents", "skills");
  if (!existsSync(root)) return result;
  for (const dir of [workspace, join(workspace, ".agents"), root]) {
    if (!lstatSync(dir).isDirectory()) throw new Error("Unsafe skill directory");
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(root, entry.name, "SKILL.md");
    if (!existsSync(file)) continue;
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 20000) throw new Error("Unsupported skill");
    result.set(entry.name, readFileSync(file, "utf8"));
  }
  return result;
}

// Compare with the last native value, not with the merged value. Otherwise an unchanged
// source would revert the other owner's offline edits on every poll.
export function publishAgent(db: PeerStorage, sync: PeerSync, agentId: string, agent: SourceAgent | null) {
  const slot = "published:" + agentId;
  const last = z.record(z.string(), z.string()).parse(db.read(slot) ?? {});
  const next: Record<string, string> = {};
  function field(kind: "settings" | "memory" | "skill", key: string, value: unknown) {
    const name = kind + ":" + key;
    const digest = createHash("sha256").update(JSON.stringify(value)).digest("hex");
    if (last[name] !== digest) sync.edit({ agentId, kind, ...(key ? { key } : {}), value });
    next[name] = digest;
  }
  if (agent) {
    const { name, instructions, model } = agent;
    field("settings", "", { name, instructions, model });
    for (const entry of agent.memories) field("memory", entry.id, entry.text);
    for (const [key, value] of skills(agent.workspace)) field("skill", key, value);
  }
  for (const name of Object.keys(last)) {
    if (Object.hasOwn(next, name)) continue;
    const [kind, key] = name.split(":");
    sync.edit({ agentId, kind, ...(key ? { key } : {}), value: null });
  }
  if (JSON.stringify(next) !== JSON.stringify(last)) db.write(slot, next);
}
