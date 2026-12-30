import * as Crypto from "expo-crypto";
import * as LockedKeychain from "@/shared/lib/locked-keychain";

const KEY_NAME = "openbot.mobile.workspace-cache-key.v1";

let keyLoad: Promise<Crypto.AESEncryptionKey | null> | null = null;

/**
 * The device key of the cache, in the keychain that a locked phone can read after the first unlock.
 * It stays on this device. A keychain that does not open gives no cache in this run; a new key is
 * made only when the keychain has none.
 */
export function cacheKey(): Promise<Crypto.AESEncryptionKey | null> {
  keyLoad ??= (async () => {
    let stored: string | null;
    try {
      stored = await LockedKeychain.getItemAsync(KEY_NAME);
    } catch {
      return null;
    }
    if (stored) return Crypto.AESEncryptionKey.import(stored, "base64");
    const key = await Crypto.AESEncryptionKey.generate(Crypto.AESKeySize.AES256);
    await LockedKeychain.setItemAsync(KEY_NAME, await key.encoded("base64"));
    return key;
  })().catch(() => null);
  const load = keyLoad;
  // A failed load tries again on the next use.
  void load.then((key) => {
    if (!key && keyLoad === load) keyLoad = null;
  });
  return load;
}

/**
 * JSON in ASCII only: each other UTF-16 unit is a `\u` escape, so the bytes are the characters. No
 * `u` flag: with it, a character outside the Basic Multilingual Plane would not match.
 */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export function asciiBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}

export function asciiText(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 8192)
    text += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return text;
}

export async function deleteCacheKey(): Promise<void> {
  keyLoad = null;
  await LockedKeychain.deleteItemAsync(KEY_NAME);
}
