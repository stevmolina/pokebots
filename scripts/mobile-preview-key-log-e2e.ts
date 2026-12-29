/**
 * Runs the iOS key save of the phone app against a fake preview module and a fake App Group, and
 * checks what the support log keeps. It does not run the React hook or a device.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

const phone: { module: boolean; stores: boolean; directory?: string | undefined; files: Map<string, string> } = {
  module: true,
  stores: true,
  directory: "/group",
  files: new Map(),
};

Bun.plugin({
  name: "fake-phone",
  setup(build) {
    const stub = (path: string, exports: () => Bun.OnLoadResultObject["exports"]) =>
      build.module(path, () => ({ exports: exports(), loader: "object" }));
    stub("expo", () => ({
      requireOptionalNativeModule: () => ({
        get supported() {
          return phone.module;
        },
        replace: () => phone.stores,
      }),
    }));
    stub("expo-notifications", () => ({}));
    stub("expo-file-system", () => ({
      Paths: {
        get appleSharedContainers() {
          return phone.directory ? { "group.xyz.pokebots.mobile": phone.directory } : {};
        },
      },
      File: class {
        private readonly path: string;
        constructor(directory: string, name: string) {
          this.path = `${directory}/${name}`;
        }
        get exists() {
          return phone.files.has(this.path);
        }
        textSync() {
          return phone.files.get(this.path);
        }
        writeSync(text: string) {
          phone.files.set(this.path, text);
        }
      },
    }));
    stub("@/shared/lib/native-application", () => ({
      nativeApplication: { applicationId: "xyz.pokebots.mobile" },
    }));
  },
});

// A path in a variable: the adapter uses the import aliases of the app, which the script types do not know.
const adapter: string = "../apps/mobile/src/features/push-notifications/push-notifications-native.ios";
const {
  pushNotificationsNative: native,
}: {
  pushNotificationsNative: {
    writeKeys(servers: readonly object[]): "saved" | "saved-without-module" | "native-unavailable";
  } | null;
} = await import(adapter);
const { logPreviewKeys } = await import("../apps/mobile/src/features/push-notifications/preview-key-log");
const { supportLog } = await import("../apps/mobile/src/features/support/model/support-log");
assert.ok(native);

const secretValues = { serverId: "server-private", name: "Private name", seal: "private-seal", tag: "private-tag" };
const write = () => native.writeKeys([secretValues]);

logPreviewKeys("waiting-secret");
logPreviewKeys("waiting-secret");
logPreviewKeys("waiting-server-list");
logPreviewKeys(write());
logPreviewKeys(write());
phone.module = false;
logPreviewKeys(write());
assert.equal(phone.files.size, 1);
phone.directory = undefined;
logPreviewKeys(write());
phone.module = true;
phone.stores = false;
assert.throws(write);
logPreviewKeys("failed");
logPreviewKeys("failed");

const lines = supportLog.entries().map(({ level, message }) => `${level} ${message}`);
assert.deepEqual(lines, [
  "info Notifications: preview keys waiting-secret",
  "info Notifications: preview keys waiting-server-list",
  "info Notifications: preview keys saved",
  "info Notifications: preview keys saved-without-module",
  "warn Notifications: preview keys native-unavailable",
  "warn Notifications: preview keys failed",
]);
assert.doesNotMatch(lines.join("\n"), /private|group|\d/iu);

mkdirSync(".openbot-build", { recursive: true });
writeFileSync(".openbot-build/mobile-preview-key-log-e2e.json", `${JSON.stringify({ ok: true, lines }, null, 2)}\n`);
process.stdout.write("mobile preview key log: ok\n");
