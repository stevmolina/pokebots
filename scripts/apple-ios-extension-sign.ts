// Checks a direct Pokebots iOS app before `scripts/apple-release.sh` signs it.
// Each embedded extension needs its own App Store profile. A missing profile, a mismatched
// entitlement, or an extension outside PlugIns stops the sign step and writes no IPA.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const TEAM = "XH364AH8HH";
const APP_BUNDLE = "xyz.pokebots.mobile";
const NOTIFICATION_BUNDLE = "xyz.pokebots.mobile.NotificationService";
const WIDGET_BUNDLE = "xyz.pokebots.mobile.widgets";
const APP_GROUP = "group.xyz.pokebots.mobile";
const DISTRIBUTION_KEYS = new Set([
  "application-identifier",
  "com.apple.developer.team-identifier",
  "get-task-allow",
  "beta-reports-active",
]);

type PlistValue = string | boolean | number | PlistValue[] | Plist;

interface Plist {
  [key: string]: PlistValue;
}

type Target = {
  kind: "app" | "notification" | "widget";
  path: string;
  bundleId: string;
  profile: string;
  entitlements: string;
};

function reject(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function isPlistValue(value: unknown): value is PlistValue {
  if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") return true;
  if (Array.isArray(value)) return value.every(isPlistValue);
  return isPlist(value);
}

function isPlist(value: unknown): value is Plist {
  return (
    value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(isPlistValue)
  );
}

function readPlist(file: string): Plist {
  const script = `
import json, plistlib, sys
from datetime import datetime
def norm(value):
    if isinstance(value, dict):
        return {str(key): norm(item) for key, item in value.items()}
    if isinstance(value, list):
        return [norm(item) for item in value]
    if isinstance(value, bytes):
        return {"hex": value.hex()}
    if isinstance(value, datetime):
        return value.isoformat()
    return value
with open(sys.argv[1], "rb") as handle:
    print(json.dumps(norm(plistlib.load(handle))))
`;
  const result = spawnSync("python3", ["-c", script, file], { encoding: "utf8" });
  if (result.status !== 0) reject(`Cannot read ${file}.`);
  const parsed = JSON.parse(result.stdout);
  if (!isPlist(parsed)) reject(`Cannot read ${file}.`);
  return parsed;
}

function decodeProfile(file: string, decoded: string): Plist {
  if (file.endsWith(".plist")) return readPlist(file);
  const result = spawnSync("security", ["cms", "-D", "-i", file, "-o", decoded], { encoding: "utf8" });
  if (result.status !== 0) reject(`Cannot decode the provisioning profile for signing.`);
  return readPlist(decoded);
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    const sorted = (values: unknown[]) => values.map((item) => JSON.stringify(item)).sort();
    return sorted(left).every((item, index) => item === sorted(right)[index]);
  }
  return left === right;
}

function xmlEscape(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function plistXml(value: Plist): string {
  const lines: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    lines.push(`<key>${xmlEscape(key)}</key>`);
    if (typeof item === "boolean") lines.push(item ? "<true/>" : "<false/>");
    else if (typeof item === "string") lines.push(`<string>${xmlEscape(item)}</string>`);
    else if (Array.isArray(item) && item.every((entry) => typeof entry === "string")) {
      lines.push("<array>", ...item.map((entry) => `<string>${xmlEscape(entry)}</string>`), "</array>");
    } else reject(`Cannot write the signing entitlement ${key}.`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${lines.join("\n")}
</dict></plist>
`;
}

function stringValue(plist: Plist, key: string, label: string): string {
  const value = plist[key];
  if (typeof value !== "string" || value === "") reject(`${label} has no ${key}.`);
  return value;
}

function bundleKind(bundleId: string): Target["kind"] {
  if (bundleId === APP_BUNDLE) return "app";
  if (bundleId === NOTIFICATION_BUNDLE) return "notification";
  if (bundleId === WIDGET_BUNDLE) return "widget";
  reject(`Unexpected extension ${bundleId}. It needs its own profile, and this build does not sign it.`);
}

function entitlementsFile(project: string, product: string): string {
  const nested = join(project, product, `${product}.entitlements`);
  if (existsSync(nested)) return nested;
  const flat = join(project, `${product}.entitlements`);
  if (existsSync(flat)) return flat;
  reject(`Missing entitlements for ${product}.`);
}

function requireExecutable(directory: string, info: Plist, label: string): void {
  const executable = stringValue(info, "CFBundleExecutable", label);
  if (executable.includes("/") || executable.includes("\\") || !existsSync(join(directory, executable))) {
    reject(`${label} has no executable.`);
  }
}

function requireGroup(requested: Plist, label: string): void {
  if (!sameValue(requested["com.apple.security.application-groups"], [APP_GROUP])) {
    reject(`${label} must use the app group ${APP_GROUP}.`);
  }
}

function extensionInfo(info: Plist, kind: "notification" | "widget", label: string): void {
  const point = kind === "notification" ? "com.apple.usernotifications.service" : "com.apple.widgetkit-extension";
  const extension = info.NSExtension;
  if (!isPlist(extension) || extension.NSExtensionPointIdentifier !== point) {
    reject(`${label} is not embedded as a ${kind} extension.`);
  }
  if (kind === "notification") {
    const principal = extension.NSExtensionPrincipalClass;
    if (typeof principal !== "string" || !principal.endsWith(".NotificationService")) {
      reject(`${label} does not name the notification service.`);
    }
    if (info.OpenBotAppGroup !== APP_GROUP) reject(`${label} reads a different app group.`);
  } else if (info.ExpoWidgetsAppGroupIdentifier !== APP_GROUP) {
    reject(`${label} reads a different app group.`);
  }
}

type DecodedProfile = { file: string; bundleId: string; entitlements: Plist };

function loadProfile(file: string, index: number): DecodedProfile {
  const decoded = decodeProfile(file, `${file}.${index}.plist`);
  const entitlements = decoded.Entitlements;
  if (!isPlist(entitlements)) reject("A provisioning profile has no entitlements.");
  const identifier = entitlements["application-identifier"];
  if (typeof identifier !== "string" || !identifier.startsWith(`${TEAM}.`)) {
    reject("A provisioning profile is not for this Apple team.");
  }
  const bundleId = identifier.slice(TEAM.length + 1);
  if (entitlements["com.apple.developer.team-identifier"] !== TEAM) {
    reject(`The profile for ${bundleId} is not for this Apple team.`);
  }
  if (entitlements["get-task-allow"] !== false) reject(`The profile for ${bundleId} allows a debugger.`);
  if (entitlements["beta-reports-active"] !== true) reject(`The profile for ${bundleId} is not a TestFlight profile.`);
  if ("ProvisionedDevices" in decoded || decoded.ProvisionsAllDevices === true) {
    reject(`The profile for ${bundleId} is not an App Store profile.`);
  }
  const expiration = decoded.ExpirationDate;
  if (typeof expiration !== "string" || Number.isNaN(Date.parse(expiration)) || Date.parse(expiration) <= Date.now()) {
    reject(`The profile for ${bundleId} is expired or has no expiration.`);
  }
  return { file, bundleId, entitlements };
}

function signEntitlements(requested: Plist, profile: DecodedProfile): Plist {
  for (const [key, value] of Object.entries(requested)) {
    if (DISTRIBUTION_KEYS.has(key)) continue;
    const granted = profile.entitlements[key];
    // requireGroup already restricts the signed app to one group. Profiles can grant more.
    if (key === "com.apple.security.application-groups" && Array.isArray(granted) && granted.includes(APP_GROUP))
      continue;
    if (!sameValue(granted, value)) {
      reject(`The profile for ${profile.bundleId} does not grant ${key}.`);
    }
  }
  return {
    "application-identifier": `${TEAM}.${profile.bundleId}`,
    "com.apple.developer.team-identifier": TEAM,
    "get-task-allow": false,
    "beta-reports-active": true,
    ...Object.fromEntries(Object.entries(requested).filter(([key]) => !DISTRIBUTION_KEYS.has(key))),
  };
}

function check(options: {
  app: string;
  project: string;
  profile: string;
  extensionProfiles: string[];
  out: string;
}): void {
  if (options.app.includes("\t") || options.profile.includes("\t")) reject("A signing path contains a tab.");
  const info = readPlist(join(options.app, "Info.plist"));
  const bundleId = stringValue(info, "CFBundleIdentifier", "The app");
  if (bundleId !== APP_BUNDLE) reject(`The app identifier is ${bundleId}. It must stay ${APP_BUNDLE}.`);
  requireExecutable(options.app, info, "The app");
  const version = stringValue(info, "CFBundleShortVersionString", "The app");
  const build = stringValue(info, "CFBundleVersion", "The app");
  if (existsSync(join(options.app, "Extensions"))) {
    reject("An extension is outside PlugIns. Embed it in the app before signing.");
  }
  const plugins = join(options.app, "PlugIns");
  const entries = existsSync(plugins) ? readdirSync(plugins) : [];
  const extensions = entries.filter((name) => name.endsWith(".appex"));
  if (entries.length !== extensions.length) reject("PlugIns contains a file that is not an app extension.");
  const products: Array<{ kind: Target["kind"]; path: string; bundleId: string; info: Plist }> = [
    { kind: "app", path: options.app, bundleId, info },
  ];
  for (const name of extensions) {
    const path = join(plugins, name);
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory()) {
      reject(`${name} is not an embedded app extension.`);
    }
    const extensionInfoPlist = readPlist(join(path, "Info.plist"));
    const extensionBundle = stringValue(extensionInfoPlist, "CFBundleIdentifier", name);
    const kind = bundleKind(extensionBundle);
    if (kind === "app") reject("The app is embedded inside itself.");
    if (extensionInfoPlist.CFBundlePackageType !== "XPC!") reject(`${name} is not an app extension.`);
    if (extensionInfoPlist.CFBundleShortVersionString !== version || extensionInfoPlist.CFBundleVersion !== build) {
      reject(`${name} does not use the app version.`);
    }
    requireExecutable(path, extensionInfoPlist, name);
    extensionInfo(extensionInfoPlist, kind, name);
    products.push({ kind, path, bundleId: extensionBundle, info: extensionInfoPlist });
  }
  const notification = products.filter((product) => product.kind === "notification");
  const widgets = products.filter((product) => product.kind === "widget");
  if (notification.length !== 1) reject("The notification service extension is not embedded.");
  if (widgets.length !== 1) reject("The app must embed exactly one widget extension.");

  const profiles = [options.profile, ...options.extensionProfiles].map((file, index) => loadProfile(file, index));
  const byBundle = new Map<string, DecodedProfile>();
  for (const profile of profiles) {
    if (byBundle.has(profile.bundleId)) reject(`Two profiles sign ${profile.bundleId}.`);
    byBundle.set(profile.bundleId, profile);
  }
  if (!byBundle.has(NOTIFICATION_BUNDLE)) reject("The notification service extension needs its own profile.");
  if (!byBundle.has(WIDGET_BUNDLE)) reject("The widget extension needs its own profile.");
  for (const profile of profiles) {
    if (!products.some((product) => product.bundleId === profile.bundleId)) {
      reject(`The profile for ${profile.bundleId} does not match an embedded target.`);
    }
  }

  const directory = dirname(options.out);
  mkdirSync(directory, { recursive: true });
  const targets: Target[] = [];
  for (const product of products) {
    const profile = byBundle.get(product.bundleId);
    if (!profile) reject(`${product.bundleId} needs its own profile.`);
    const productName =
      product.kind === "app"
        ? "Pokebots"
        : product.path
            .split("/")
            .at(-1)
            ?.replace(/\.appex$/, "");
    if (!productName) reject("An embedded extension has no name.");
    const requested = readPlist(entitlementsFile(options.project, productName));
    requireGroup(requested, product.bundleId);
    if (product.kind === "app") {
      if (requested["aps-environment"] !== "production") reject("The app does not request production push.");
      if (requested["com.apple.developer.usernotifications.communication"] !== true) {
        reject("The app does not request communication notifications.");
      }
    }
    const signed = signEntitlements(requested, profile);
    const entitlements = join(directory, `${product.bundleId}.entitlements`);
    writeFileSync(entitlements, plistXml(signed));
    if (product.path.includes("\t") || profile.file.includes("\t") || entitlements.includes("\t")) {
      reject("A signing path contains a tab.");
    }
    targets.push({
      kind: product.kind,
      path: product.path,
      bundleId: product.bundleId,
      profile: profile.file,
      entitlements,
    });
  }
  const app = targets.find((target) => target.kind === "app");
  if (!app) reject("The app profile does not match the embedded app.");
  writeFileSync(
    options.out,
    `${JSON.stringify({ app, extensions: targets.filter((target) => target.kind !== "app") }, null, 2)}\n`,
  );
}

function option(argv: string[], name: string): string {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  if (!value || value.startsWith("--")) reject(`Set ${name}.`);
  return value;
}

function run(argv: string[]): void {
  if (argv[0] !== "check") reject("Use check.");
  const extensionProfiles: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--extension-profile") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) reject("Set --extension-profile.");
      extensionProfiles.push(value);
    }
  }
  check({
    app: option(argv, "--app"),
    project: option(argv, "--project"),
    profile: option(argv, "--profile"),
    extensionProfiles,
    out: option(argv, "--out"),
  });
}

if (import.meta.main) run(process.argv.slice(2));
