import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isBundlePath,
  matchesFile,
  refusalReason,
  sha256,
  signingKeyId,
  verifyManifest,
} from "./renderer-bundle-manifest";

const signing = generateKeyPairSync("ed25519");
const publicKeyOf = (key: KeyObject) => key.export({ type: "spki", format: "der" }).toString("base64");
const file = { path: "index.html", sha256: sha256("page"), size: 4 };
const payload = {
  schema: 1,
  commit: "a".repeat(40),
  createdAt: "2026-12-29T00:00:00.000Z",
  sequence: 10,
  ipcContractVersion: "b".repeat(64),
  renderer: { files: [file] },
};

function manifest(value: typeof payload & { mac?: { files: never[] } }, keys = signing): string {
  const bytes = Buffer.from(JSON.stringify(value));
  return JSON.stringify({
    keyId: signingKeyId(keys.publicKey),
    payload: bytes.toString("base64"),
    signature: sign(null, bytes, keys.privateKey).toString("base64"),
  });
}

const read = (text: string) => verifyManifest(text, [publicKeyOf(signing.publicKey)]);

describe("signed UI update manifest", () => {
  it("accepts a signed manifest and ignores keys that it does not know", () => {
    expect(read(manifest({ ...payload, mac: { files: [] } }))).toEqual(payload);
  });

  it("refuses an unknown key, a wrong signature, a changed payload and an empty key list", () => {
    expect(() => read(manifest(payload, generateKeyPairSync("ed25519")))).toThrow("unknown key");
    const other = JSON.parse(manifest({ ...payload, sequence: 11 }));
    expect(() => read(JSON.stringify({ ...JSON.parse(manifest(payload)), signature: other.signature }))).toThrow(
      "signature",
    );
    expect(() => read(JSON.stringify({ ...JSON.parse(manifest(payload)), payload: other.payload }))).toThrow(
      "signature",
    );
    expect(() => verifyManifest(manifest(payload), [])).toThrow("unknown key");
  });

  it("refuses each path that can leave the bundle", () => {
    for (const path of ["../x", "a/../x", "/etc/passwd", "a//b", "a\\b", ".", "..", "a/", "C:x", "a\0b", "%2e%2e/x"]) {
      expect(isBundlePath(path), path).toBe(false);
      expect(() => read(manifest({ ...payload, renderer: { files: [file, { ...file, path }] } })), path).toThrow();
    }
    expect(isBundlePath("assets/index-Ab_1.js")).toBe(true);
  });

  it("refuses a file list that is too large, twice the same path or no page", () => {
    const refused = [
      [],
      [file, file],
      [{ ...file, path: "a.js" }],
      [{ ...file, size: 33 * 1024 * 1024 }],
      Array.from({ length: 9 }, (_, index) => ({ ...file, path: `${index}.js`, size: 32 * 1024 * 1024 })).concat(file),
    ];
    for (const files of refused) expect(() => read(manifest({ ...payload, renderer: { files } }))).toThrow();
  });

  it("matches a file by size and hash", () => {
    expect(matchesFile(Buffer.from("page"), file)).toBe(true);
    expect(matchesFile(Buffer.from("pagE"), file)).toBe(false);
    expect(matchesFile(Buffer.from("page "), file)).toBe(false);
  });

  it("takes only a newer manifest of the same IPC contract", () => {
    const app = { ipcContractVersion: payload.ipcContractVersion, sequence: 9, highestSequence: 0 };
    const parsed = read(manifest(payload));
    expect(refusalReason(parsed, app)).toBeNull();
    expect(refusalReason(parsed, { ...app, ipcContractVersion: "c".repeat(64) })).not.toBeNull();
    expect(refusalReason(parsed, { ...app, sequence: 10 })).not.toBeNull();
    expect(refusalReason(parsed, { ...app, highestSequence: 11 })).not.toBeNull();
  });
});
