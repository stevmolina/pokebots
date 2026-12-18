import { createHash, timingSafeEqual } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { registerSecretValue } from "@pokebots/logging";
import { z } from "zod";
import { resolveHomeUrl } from "../headless-runner-transport";

const origin = z.string().refine((value) => {
  try {
    return resolveHomeUrl(value) === value && new URL(value).origin === value;
  } catch {
    return false;
  }
});
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const machine = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/u);
const config = z.strictObject({
  machineId: machine,
  url: origin,
  port: z.number().int().min(1024).max(65535),
  ownerMemberId: z.string().min(1),
  ownerHash: digest,
  webOrigins: z.array(origin).max(8).default([]),
  publishAgents: z.array(machine).max(32).default([]),
  peer: z
    .strictObject({
      id: machine,
      url: origin,
      inboundHash: digest,
      outboundToken: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/u),
    })
    .nullable(),
});

export type PeerConfig = z.infer<typeof config>;

export function matches(token: string, hash: string): boolean {
  return timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(hash, "hex"));
}

// The operator provisions two different directions. Revocation is a local file replacement.
// Re-read on every request and before each outbound exchange. A missing file closes both gates.
export function readConfig(root: string): PeerConfig {
  const path = join(root, "pair.json");
  const file = lstatSync(path);
  if (!file.isFile() || (file.mode & 0o077) !== 0 || file.size > 8192) throw new Error("Invalid peer file");
  const result = config.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!result.success) throw new Error("Invalid peer configuration");
  const { peer, machineId, url, ownerHash } = result.data;
  if (peer) {
    if (
      peer.id === machineId ||
      peer.url === url ||
      peer.inboundHash === ownerHash ||
      matches(peer.outboundToken, ownerHash) ||
      matches(peer.outboundToken, peer.inboundHash)
    )
      throw new Error("Invalid peer pair");
    registerSecretValue(peer.outboundToken);
  }
  return result.data;
}
