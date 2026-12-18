// Create a new pair offline. The operator keeps both owner login files private and
// installs only the matching pair.json on each machine. Never print any key.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readConfig } from "../src/main/independent/config";

const [output, homeUrl, homeMember, peerUrl, peerMember, ...publishAgents] = process.argv.slice(2);
if (!output || !homeUrl || !homeMember || !peerUrl || !peerMember || !publishAgents.length) {
  throw new Error(
    "Usage: bun scripts/pair-independent-threads.ts NEW_DIR HOME_ORIGIN HOME_OWNER_ID PEER_ORIGIN PEER_OWNER_ID AGENT_ID ...",
  );
}
function secret() {
  return randomBytes(32).toString("base64url");
}
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function machine(url: string, ownerMemberId: string) {
  const origin = new URL(url);
  if (url !== origin.origin || origin.protocol !== "https:")
    throw new Error("Use a dedicated HTTPS origin without a trailing slash.");
  return { url, ownerMemberId, machineId: origin.hostname.replaceAll(".", "-"), inbound: secret() };
}
const home = machine(homeUrl, homeMember);
const peer = machine(peerUrl, peerMember);
if (home.machineId === peer.machineId) throw new Error("Choose distinct hostnames.");
mkdirSync(output, { mode: 0o700 });
for (const [local, remote] of [
  [home, peer],
  [peer, home],
] as const) {
  const directory = join(output, local.machineId);
  mkdirSync(directory, { mode: 0o700 });
  const login = secret();
  const file = {
    machineId: local.machineId,
    url: local.url,
    ownerMemberId: local.ownerMemberId,
    port: 7843,
    ownerHash: digest(login),
    publishAgents: local === home ? publishAgents : [],
    peer: { id: remote.machineId, url: remote.url, inboundHash: digest(local.inbound), outboundToken: remote.inbound },
  };
  writeFileSync(join(directory, "pair.json"), JSON.stringify(file), { mode: 0o600, flag: "wx" });
  readConfig(directory);
  writeFileSync(join(directory, "owner-login"), login, { mode: 0o600, flag: "wx" });
}
