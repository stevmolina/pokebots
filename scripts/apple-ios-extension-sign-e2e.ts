// Loads the direct iPhone config and checks the sign step against fixture apps.
// A good notification extension, with or without the widget, writes a sign plan.
// A missing profile, the wrong app group, or an unexpected extension stops the sign step.
//
// Run: bun scripts/apple-ios-extension-sign-e2e.ts
// Writes .openbot-build/apple-ios-extension-sign-e2e/report.json.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const EXPO_STUB = join(import.meta.dirname, "..", "apps", "mobile", "node_modules", "expo");

function installExpoStub(): void {
  mkdirSync(EXPO_STUB, { recursive: true });
  writeFileSync(join(EXPO_STUB, "package.json"), `${JSON.stringify({ name: "expo", version: "0.0.0" })}\n`);
  writeFileSync(
    join(EXPO_STUB, "config-plugins.js"),
    "function withEntitlementsPlist(config) { return config; }\nmodule.exports = { withEntitlementsPlist };\n",
  );
}

function removeExpoStub(): void {
  rmSync(EXPO_STUB, { recursive: true, force: true });
  const modules = join(EXPO_STUB, "..");
  try {
    if (readdirSync(modules).length === 0) rmSync(modules, { recursive: true, force: true });
  } catch {
    // Leave node_modules when this worktree already has other packages.
  }
}

installExpoStub();
process.on("exit", removeExpoStub);

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "apple-ios-extension-sign-e2e");
const CHECKER = join(ROOT, "scripts/apple-ios-extension-sign.ts");
const APP_PRODUCT = "Pokebots";
const WIDGET_PRODUCT = "ExpoWidgetsTarget";
const TEAM = "XH364AH8HH";

interface PluginProps {
  bundleIdentifier?: string;
  groupIdentifier?: string;
  mode?: string;
  targetName?: string;
  ios?: { enabled?: boolean };
}

interface LoadedConfig {
  expo?: unknown;
  name?: string;
  scheme?: string | string[];
  version?: string;
  ios?: {
    bundleIdentifier?: string;
    buildNumber?: string;
    associatedDomains?: string[];
    entitlements?: {
      "aps-environment"?: string;
      "com.apple.security.application-groups"?: string[];
      "com.apple.developer.usernotifications.communication"?: boolean;
    };
  };
  plugins?: unknown[];
  extra?: {
    brand?: string;
    personalBuild?: boolean;
    testFlight?: boolean;
    iosAppGroup?: string;
  };
}

interface SignTarget {
  kind: string;
  bundleId: string;
  entitlements: string;
}

interface SignPlan {
  app: SignTarget;
  extensions: SignTarget[];
}

interface BuiltApp {
  app: string;
  project: string;
  appProfile: string;
  nseProfile: string;
  widgetProfile: string;
}

interface FixtureChoice {
  appBundle: string;
  nseBundle: string;
  widgetBundle: string;
  group: string;
  version: string;
  build: string;
  includeNotification?: boolean;
  includeWidget?: boolean;
  includeShare?: boolean;
  notificationGroup?: string;
  notificationVersion?: string;
  push?: string;
  debuggerProfile?: boolean;
}

const checks: { name: string; passed: boolean; detail?: string }[] = [];

function check(name: string, passed: boolean, detail?: string): void {
  checks.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function isJsonObject(value: unknown): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pluginProps(plugins: unknown[] | undefined, name: string): PluginProps | undefined {
  for (const plugin of plugins ?? []) {
    if (!Array.isArray(plugin) || plugin[0] !== name || !isJsonObject(plugin[1])) continue;
    const props = plugin[1];
    const ios = isJsonObject(props.ios) ? props.ios : undefined;
    return {
      bundleIdentifier: typeof props.bundleIdentifier === "string" ? props.bundleIdentifier : undefined,
      groupIdentifier: typeof props.groupIdentifier === "string" ? props.groupIdentifier : undefined,
      mode: typeof props.mode === "string" ? props.mode : undefined,
      targetName: typeof props.targetName === "string" ? props.targetName : undefined,
      ios: ios && typeof ios.enabled === "boolean" ? { enabled: ios.enabled } : undefined,
    };
  }
  return undefined;
}

function hasPlugin(plugins: unknown[] | undefined, name: string): boolean {
  return (plugins ?? []).some((plugin) => (Array.isArray(plugin) ? plugin[0] === name : plugin === name));
}

function isLoadedConfig(value: unknown): value is LoadedConfig {
  return value !== null && typeof value !== "undefined" && typeof value === "object" && !Array.isArray(value);
}

function loadConfig(env: { testFlight?: boolean; personal?: boolean }): LoadedConfig {
  const keys = [
    "POKEBOTS_TESTFLIGHT",
    "POKEBOTS_BUILD_NUMBER",
    "OPENBOT_IOS_PERSONAL",
    "OPENBOT_BRAND_NAME",
    "POKEBOTS_ANDROID_APK",
  ] as const;
  const saved = keys.map((key) => [key, process.env[key]] as const);
  delete process.env.POKEBOTS_TESTFLIGHT;
  delete process.env.POKEBOTS_BUILD_NUMBER;
  delete process.env.OPENBOT_IOS_PERSONAL;
  delete process.env.OPENBOT_BRAND_NAME;
  delete process.env.POKEBOTS_ANDROID_APK;
  if (env.testFlight) {
    process.env.POKEBOTS_TESTFLIGHT = "1";
    process.env.POKEBOTS_BUILD_NUMBER = "42";
  }
  if (env.personal) process.env.OPENBOT_IOS_PERSONAL = "1";
  try {
    const appJson = JSON.parse(readFileSync(join(ROOT, "apps/mobile/app.json"), "utf8"));
    if (!isLoadedConfig(appJson) || !isLoadedConfig(appJson.expo)) {
      throw new Error("apps/mobile/app.json has no expo config.");
    }
    const require = createRequire(import.meta.url);
    const loaded = require(join(ROOT, "apps/mobile/app.config.js"))({ config: appJson.expo });
    if (!isLoadedConfig(loaded)) throw new Error("The app config did not load.");
    return loaded;
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

type FieldValue = string | boolean | readonly string[] | readonly Field[] | { readonly date: string };
type Field = readonly [string, FieldValue];

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function renderValue(value: FieldValue): string {
  if (typeof value === "string") return `<string>${escapeXml(value)}</string>`;
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if ("date" in value) return `<date>${escapeXml(value.date)}</date>`;
  if (value.every((item) => typeof item === "string")) {
    return `<array>${value.map((item) => `<string>${escapeXml(item)}</string>`).join("")}</array>`;
  }
  return `<dict>${value.map((field) => `<key>${escapeXml(field[0])}</key>${renderValue(field[1])}`).join("")}</dict>`;
}

function plist(fields: readonly Field[]): string {
  const body = fields.map((field) => `<key>${escapeXml(field[0])}</key>${renderValue(field[1])}`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${body}</dict></plist>
`;
}

function profilePlist(bundleId: string, extra: readonly Field[], allowDebugger: boolean): string {
  return plist([
    [
      "Entitlements",
      [
        ["application-identifier", `${TEAM}.${bundleId}`],
        ["com.apple.developer.team-identifier", TEAM],
        ["get-task-allow", allowDebugger],
        ["beta-reports-active", true],
        ...extra,
      ],
    ],
    ["ExpirationDate", { date: "2099-01-01T00:00:00Z" }],
  ]);
}

function bundlePlist(
  bundleId: string,
  executable: string,
  version: string,
  build: string,
  extra: readonly Field[],
): string {
  return plist([
    ["CFBundleIdentifier", bundleId],
    ["CFBundleExecutable", executable],
    ["CFBundleShortVersionString", version],
    ["CFBundleVersion", build],
    ...extra,
  ]);
}

function extensionPlist(
  point: string,
  principal: string | undefined,
  groupKey: string,
  group: string,
): readonly Field[] {
  const nested: Field[] = [["NSExtensionPointIdentifier", point]];
  if (principal) nested.push(["NSExtensionPrincipalClass", principal]);
  return [
    ["CFBundlePackageType", "XPC!"],
    ["NSExtension", nested],
    [groupKey, group],
  ];
}

function writeText(file: string, contents: string): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, contents);
}

function buildFixture(choice: FixtureChoice): BuiltApp {
  const root = mkdtempSync(join(tmpdir(), "pokebots-ios-sign-"));
  const app = join(root, "Pokebots.app");
  const project = join(root, "project");
  const includeNotification = choice.includeNotification !== false;
  writeText(join(app, "Info.plist"), bundlePlist(choice.appBundle, APP_PRODUCT, choice.version, choice.build, []));
  writeText(join(app, APP_PRODUCT), "");
  if (includeNotification) {
    const directory = join(app, "PlugIns", "OpenBotNotificationService.appex");
    writeText(
      join(directory, "Info.plist"),
      bundlePlist(
        choice.nseBundle,
        "OpenBotNotificationService",
        choice.notificationVersion ?? choice.version,
        choice.build,
        extensionPlist(
          "com.apple.usernotifications.service",
          "OpenBotNotificationService.NotificationService",
          "OpenBotAppGroup",
          choice.notificationGroup ?? choice.group,
        ),
      ),
    );
    writeText(join(directory, "OpenBotNotificationService"), "");
  }
  if (choice.includeWidget) {
    const directory = join(app, "PlugIns", `${WIDGET_PRODUCT}.appex`);
    writeText(
      join(directory, "Info.plist"),
      bundlePlist(
        choice.widgetBundle,
        WIDGET_PRODUCT,
        choice.version,
        choice.build,
        extensionPlist("com.apple.widgetkit-extension", undefined, "ExpoWidgetsAppGroupIdentifier", choice.group),
      ),
    );
    writeText(join(directory, WIDGET_PRODUCT), "");
  }
  if (choice.includeShare) {
    const directory = join(app, "PlugIns", "ShareExtension.appex");
    writeText(
      join(directory, "Info.plist"),
      bundlePlist("run.openbot.mobile.ShareExtension", "ShareExtension", choice.version, choice.build, []),
    );
    writeText(join(directory, "ShareExtension"), "");
  }
  const group: Field = ["com.apple.security.application-groups", [choice.group]];
  writeText(
    join(project, APP_PRODUCT, `${APP_PRODUCT}.entitlements`),
    plist([
      ["aps-environment", choice.push ?? "production"],
      group,
      ["com.apple.developer.usernotifications.communication", true],
    ]),
  );
  writeText(join(project, "OpenBotNotificationService", "OpenBotNotificationService.entitlements"), plist([group]));
  writeText(join(project, WIDGET_PRODUCT, `${WIDGET_PRODUCT}.entitlements`), plist([group]));
  const appProfile = join(root, "app.plist");
  const nseProfile = join(root, "nse.plist");
  const widgetProfile = join(root, "widget.plist");
  writeFileSync(
    appProfile,
    profilePlist(
      choice.appBundle,
      [
        ["aps-environment", "production"],
        ["com.apple.security.application-groups", [choice.group]],
        ["com.apple.developer.usernotifications.communication", true],
      ],
      false,
    ),
  );
  writeFileSync(
    nseProfile,
    profilePlist(
      choice.nseBundle,
      [["com.apple.security.application-groups", [choice.group]]],
      choice.debuggerProfile === true,
    ),
  );
  writeFileSync(
    widgetProfile,
    profilePlist(choice.widgetBundle, [["com.apple.security.application-groups", [choice.group]]], false),
  );
  return { app, project, appProfile, nseProfile, widgetProfile };
}

function runCheck(built: BuiltApp, profiles: readonly string[]): { status: number; stderr: string; plan: string } {
  const plan = join(built.app, "..", "plan.json");
  const args = [
    CHECKER,
    "check",
    "--app",
    built.app,
    "--project",
    built.project,
    "--profile",
    profiles[0] ?? "",
    "--out",
    plan,
  ];
  for (const profile of profiles.slice(1)) args.push("--extension-profile", profile);
  const result = spawnSync("bun", args, { encoding: "utf8" });
  return { status: result.status ?? 1, stderr: result.stderr, plan };
}

function expectFailure(name: string, built: BuiltApp, profiles: readonly string[], text: string): void {
  const result = runCheck(built, profiles);
  check(name, result.status !== 0 && result.stderr.includes(text), result.stderr.trim());
}

function signTarget(value: unknown): SignTarget | undefined {
  if (!isJsonObject(value)) return undefined;
  if (typeof value.kind !== "string" || typeof value.bundleId !== "string" || typeof value.entitlements !== "string") {
    return undefined;
  }
  return { kind: value.kind, bundleId: value.bundleId, entitlements: value.entitlements };
}

function signPlan(value: unknown): SignPlan | undefined {
  if (!isJsonObject(value) || !Array.isArray(value.extensions)) return undefined;
  const app = signTarget(value.app);
  if (!app) return undefined;
  const extensions: SignTarget[] = [];
  for (const item of value.extensions) {
    const target = signTarget(item);
    if (!target) return undefined;
    extensions.push(target);
  }
  return { app, extensions };
}

function expectSuccess(
  name: string,
  built: BuiltApp,
  profiles: readonly string[],
  bundles: readonly string[],
  group: string,
): void {
  const result = runCheck(built, profiles);
  if (result.status !== 0) {
    check(name, false, result.stderr.trim());
    return;
  }
  const plan = signPlan(JSON.parse(readFileSync(result.plan, "utf8")));
  if (!plan) {
    check(name, false, "The sign plan is missing.");
    return;
  }
  const signed = [plan.app, ...plan.extensions];
  const ids = plan.extensions.map((target) => target.bundleId).sort();
  const expected = [...bundles].sort();
  const entitlements = readFileSync(plan.app.entitlements, "utf8");
  const order = [...plan.extensions, plan.app];
  const passed =
    ids.join() === expected.join() &&
    plan.app.bundleId.endsWith("xyz.pokebots.mobile") &&
    order.at(-1)?.kind === "app" &&
    signed.every((target) => readFileSync(target.entitlements, "utf8").includes(group));
  check(name, passed && entitlements.includes(`${TEAM}.xyz.pokebots.mobile`), ids.join(","));
}

const direct = loadConfig({ testFlight: true });
const personal = loadConfig({ personal: true });
const upstream = loadConfig({});
const notification = pluginProps(direct.plugins, "./plugins/with-notification-service");
const widget = pluginProps(direct.plugins, "expo-widgets");
const share = pluginProps(direct.plugins, "./plugins/with-share-target");
const notifications = pluginProps(direct.plugins, "expo-notifications");
const appBundle = direct.ios?.bundleIdentifier ?? "";
const group = direct.extra?.iosAppGroup ?? "";
const nseBundle = notification?.bundleIdentifier ?? "";
const widgetBundle = widget?.bundleIdentifier ?? "";
const version = direct.version ?? "";
const build = direct.ios?.buildNumber ?? "";

check("direct bundle", appBundle === "xyz.pokebots.mobile");
check("direct group", group === "group.xyz.pokebots.mobile" && direct.extra?.testFlight === true);
check(
  "direct schemes",
  Array.isArray(direct.scheme) && direct.scheme.includes("pokebots") && direct.scheme.includes("openbot"),
);
check(
  "direct notification",
  nseBundle === "xyz.pokebots.mobile.NotificationService" && notification?.groupIdentifier === group,
);
check("direct widget", widgetBundle === "xyz.pokebots.mobile.widgets" && widget?.groupIdentifier === group);
check(
  "direct push",
  direct.ios?.entitlements?.["aps-environment"] === "production" && notifications?.mode === "production",
);
check(
  "direct communication",
  direct.ios?.entitlements?.["com.apple.developer.usernotifications.communication"] === true &&
    direct.ios.associatedDomains === undefined &&
    share?.ios?.enabled === false &&
    !hasPlugin(direct.plugins, "./plugins/with-shortcuts"),
);
check(
  "personal drops extensions",
  personal.extra?.personalBuild === true &&
    !hasPlugin(personal.plugins, "./plugins/with-notification-service") &&
    !hasPlugin(personal.plugins, "expo-widgets"),
);
const upstreamNotification = pluginProps(upstream.plugins, "./plugins/with-notification-service");
check(
  "upstream stays on OpenBot",
  upstream.scheme === "openbot" &&
    upstreamNotification?.bundleIdentifier === "run.openbot.mobile.NotificationService" &&
    upstreamNotification.groupIdentifier === "group.run.openbot.mobile" &&
    upstream.extra?.iosAppGroup === undefined &&
    pluginProps(upstream.plugins, "expo-notifications")?.mode === undefined,
);

const base: FixtureChoice = { appBundle, nseBundle, widgetBundle, group, version, build };
const notificationOnly = buildFixture(base);
expectSuccess(
  "notification only",
  notificationOnly,
  [notificationOnly.appProfile, notificationOnly.nseProfile],
  [nseBundle],
  group,
);
const withWidget = buildFixture({ ...base, includeWidget: true });
expectSuccess(
  "notification and widget",
  withWidget,
  [withWidget.appProfile, withWidget.nseProfile, withWidget.widgetProfile],
  [nseBundle, widgetBundle],
  group,
);
const missingNotification = buildFixture({ ...base, includeNotification: false });
expectFailure(
  "missing notification",
  missingNotification,
  [missingNotification.appProfile, missingNotification.nseProfile],
  "not embedded",
);
const missingProfile = buildFixture(base);
expectFailure("missing profile", missingProfile, [missingProfile.appProfile], "needs its own profile");
const widgetWithoutProfile = buildFixture({ ...base, includeWidget: true });
expectFailure(
  "widget without profile",
  widgetWithoutProfile,
  [widgetWithoutProfile.appProfile, widgetWithoutProfile.nseProfile],
  "widget extension needs its own profile",
);
const widgetProfileOnly = buildFixture(base);
expectFailure(
  "widget profile without widget",
  widgetProfileOnly,
  [widgetProfileOnly.appProfile, widgetProfileOnly.nseProfile, widgetProfileOnly.widgetProfile],
  "no widget extension",
);
const wrongGroup = buildFixture({ ...base, notificationGroup: "group.run.openbot.mobile" });
expectFailure("wrong group", wrongGroup, [wrongGroup.appProfile, wrongGroup.nseProfile], "different app group");
const shareExtension = buildFixture({ ...base, includeShare: true });
expectFailure(
  "share extension",
  shareExtension,
  [shareExtension.appProfile, shareExtension.nseProfile],
  "Unexpected extension",
);
const debuggerProfile = buildFixture({ ...base, debuggerProfile: true });
expectFailure(
  "debugger profile",
  debuggerProfile,
  [debuggerProfile.appProfile, debuggerProfile.nseProfile],
  "allows a debugger",
);
const developmentPush = buildFixture({ ...base, push: "development" });
expectFailure(
  "development push",
  developmentPush,
  [developmentPush.appProfile, developmentPush.nseProfile],
  "does not request production push",
);
const versionMismatch = buildFixture({ ...base, notificationVersion: "9.9.9" });
expectFailure(
  "version mismatch",
  versionMismatch,
  [versionMismatch.appProfile, versionMismatch.nseProfile],
  "does not use the app version",
);
const wrongApp = buildFixture({ ...base, appBundle: "run.openbot.mobile" });
expectFailure("wrong app id", wrongApp, [wrongApp.appProfile, wrongApp.nseProfile], "must stay");

const passed = checks.every((item) => item.passed);
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
process.stdout.write(`${passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
if (!passed) process.exit(1);
