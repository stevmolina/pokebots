// The digest that a runner sends for the account of a CLI, and that the home compares with its own
// accounts. The key is the hash of the runner token: the home stores that hash and the runner has the
// token, so nobody outside the pair can guess an account from a digest.

import { createHash, createHmac } from "node:crypto";

export function runnerAccountKey(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function accountDigest(key: string, provider: string, identity: string): string {
  return createHmac("sha256", key).update(`pokebots-account-identity-v1\0${provider}\0${identity}`).digest("hex");
}
