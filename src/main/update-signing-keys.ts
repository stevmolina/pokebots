/**
 * The public keys that sign update manifests (`scripts/publish-update-manifest.ts`). Each entry is an
 * Ed25519 public key as base64 SPKI DER. To rotate, add the new key before the publisher uses it.
 * An empty list turns signed UI updates off.
 *
 * To get the entry of a private key:
 * `openssl pkey -in key.pem -pubout -outform DER | base64`
 */
export const UPDATE_SIGNING_PUBLIC_KEYS: readonly string[] = [
  "MCowBQYDK2VwAyEAFTEUiowNd0sIPx/7dirxnzbBIQa6RaVVuae1IKJ4pkU=",
];
