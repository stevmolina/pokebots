/**
 * The signed update manifest: its format and the rules that a manifest, a path and a file must pass.
 * The app and `scripts/publish-update-manifest.ts` share this module. It has no Electron import.
 */
import { createHash, createPublicKey, type KeyObject, verify } from "node:crypto";
import { z } from "zod";

export const MANIFEST_LIMITS = {
  envelopeBytes: 2 * 1024 * 1024,
  files: 4_000,
  fileBytes: 32 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
  pathLength: 300,
} as const;

/** A relative path with `/` only. No empty, `.` or `..` segment, so it cannot leave the bundle. */
export function isBundlePath(path: string): boolean {
  return (
    path.length <= MANIFEST_LIMITS.pathLength &&
    path.split("/").every((segment) => /^[A-Za-z0-9._@+() -]+$/u.test(segment) && !/^\.+$/u.test(segment))
  );
}

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/u);

const payloadSchema = z.object({
  schema: z.literal(1),
  commit: z.string().regex(/^[0-9a-f]{40}$/u),
  createdAt: z.string().max(64),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  ipcContractVersion: sha256Schema,
  renderer: z.object({
    files: z
      .array(
        z.object({
          path: z.string().refine(isBundlePath),
          sha256: sha256Schema,
          size: z.number().int().nonnegative().max(MANIFEST_LIMITS.fileBytes),
        }),
      )
      .min(1)
      .max(MANIFEST_LIMITS.files)
      .refine((files) => new Set(files.map((file) => file.path)).size === files.length)
      .refine((files) => files.some((file) => file.path === "index.html"))
      .refine((files) => files.reduce((total, file) => total + file.size, 0) <= MANIFEST_LIMITS.totalBytes),
  }),
});

export type ManifestPayload = z.infer<typeof payloadSchema>;

const envelopeSchema = z.object({
  keyId: z.string().max(64),
  payload: z.base64(),
  signature: z.base64().max(128),
});

export function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The name of a public key in a manifest: made from its base64 text, as in `update-signing-keys.ts`. */
export function signingKeyId(publicKey: KeyObject): string {
  return sha256(publicKey.export({ type: "spki", format: "der" }).toString("base64")).slice(0, 16);
}

/** The payload of a manifest that one of `publicKeys` signed. Throws for any other input. */
export function verifyManifest(envelopeText: string, publicKeys: readonly string[]): ManifestPayload {
  if (envelopeText.length > MANIFEST_LIMITS.envelopeBytes) throw new Error("The manifest is too large.");
  const envelope = envelopeSchema.parse(JSON.parse(envelopeText));
  const key = publicKeys
    .map((value) => createPublicKey({ key: Buffer.from(value, "base64"), format: "der", type: "spki" }))
    .find((candidate) => candidate.asymmetricKeyType === "ed25519" && signingKeyId(candidate) === envelope.keyId);
  if (!key) throw new Error("The manifest is signed with an unknown key.");
  const payload = Buffer.from(envelope.payload, "base64");
  if (!verify(null, payload, key, Buffer.from(envelope.signature, "base64"))) {
    throw new Error("The manifest signature is not valid.");
  }
  return payloadSchema.parse(JSON.parse(payload.toString("utf8")));
}

/** True when `bytes` are the file that the signed manifest names. */
export function matchesFile(bytes: Uint8Array, file: { sha256: string; size: number }): boolean {
  return bytes.byteLength === file.size && sha256(bytes) === file.sha256;
}

/** Why the app must not install a manifest, or null when it can. */
export function refusalReason(
  payload: ManifestPayload,
  app: { ipcContractVersion: string; sequence: number; highestSequence: number },
) {
  if (payload.ipcContractVersion !== app.ipcContractVersion) return "it needs another IPC contract version";
  if (payload.sequence <= app.sequence) return "it is not newer than this build";
  if (payload.sequence < app.highestSequence) return "it is older than an update that was active before";
  return null;
}
