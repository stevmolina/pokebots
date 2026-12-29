const { withEntitlementsPlist } = require("expo/config-plugins");
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { isUpstreamUpdateCertificate } = require("./update-certificate");

// Android notifications come through Firebase Cloud Messaging, which needs the Firebase file of the
// app. The file is optional, so the app builds before the Firebase project exists, and such a build
// gets no notifications on Android. The file has public identifiers only; the account service has the
// key that sends.
const GOOGLE_SERVICES_FILE = "./google-services.json";

// A personal iOS build is signed by a free Apple Account ("Personal Team") for one's own iPhone.
// `scripts/mobile-ios-personal.ts` turns it on. A free account cannot sign push notifications, App
// Groups or associated domains, so this build drops the parts that need them: the widgets, the
// share extension, the notification service extension, the shortcuts and the push entitlement.
// It also turns off over-the-air updates, because the update server sends the official app's code.
const PERSONAL_ENV = "OPENBOT_IOS_PERSONAL";
const PERSONAL_BUNDLE_ID_ENV = "OPENBOT_IOS_PERSONAL_BUNDLE_ID";
const PERSONAL_NAME_ENV = "OPENBOT_IOS_PERSONAL_NAME";
const PERSONAL_DROPPED_PLUGINS = new Set([
  "expo-notifications",
  "expo-widgets",
  "./plugins/with-notification-service",
  "./plugins/with-shortcuts",
]);

// Expo applies `expo-notifications` even when the plugin list leaves it out, so its push entitlement
// is removed after the other plugins have run.
/** @type {import('expo/config-plugins').ConfigPlugin} */
const withoutPushEntitlement = (config) =>
  withEntitlementsPlist(config, (mod) => {
    delete mod.modResults["aps-environment"];
    return mod;
  });

// Personal builds can still select the original artwork with OPENBOT_BRAND_NAME.
const BRAND_NAME_ENV = "OPENBOT_BRAND_NAME";
const POKEBOTS_ICON = "./assets/pokebots/app-icon.png";
const POKEBOTS_SPLASH = {
  backgroundColor: "#D5E5FD",
  image: "./assets/pokebots/mark.png",
  imageWidth: 150,
  resizeMode: "contain",
  // The dark block is the light one mixed half with the dark canvas, as `bloub-look.ts` draws it.
  dark: { backgroundColor: "#757D89", image: "./assets/pokebots/mark.png" },
};

/** @param {import('expo/config').ExpoConfig} config */
function pokebotsConfig(config) {
  return {
    ...config,
    icon: POKEBOTS_ICON,
    ios: { ...config.ios, icon: POKEBOTS_ICON },
    android: {
      ...config.android,
      icon: POKEBOTS_ICON,
      adaptiveIcon: {
        foregroundImage: "./assets/pokebots/android-adaptive-foreground.png",
        backgroundColor: POKEBOTS_SPLASH.backgroundColor,
        monochromeImage: config.android?.adaptiveIcon?.monochromeImage,
      },
    },
    plugins: config.plugins?.map((plugin) => {
      if (Array.isArray(plugin) && plugin[0] === "expo-splash-screen") {
        return [plugin[0], { ...POKEBOTS_SPLASH, android: { imageWidth: 150 } }];
      }
      return plugin;
    }),
    extra: { ...config.extra, brand: "pokebots" },
  };
}

/** The share target without its iOS extension, which needs an App Group. @param {any[] | undefined} plugins */
function withoutIosShareTarget(plugins) {
  return plugins?.map((plugin) =>
    Array.isArray(plugin) && plugin[0] === "./plugins/with-share-target"
      ? [plugin[0], { ...plugin[1], ios: { ...plugin[1].ios, enabled: false } }]
      : plugin,
  );
}

const POKEBOTS_BUNDLE_ID = "xyz.pokebots.mobile";
const POKEBOTS_APP_GROUP = "group.xyz.pokebots.mobile";
const POKEBOTS_WIDGET_BUNDLE = "xyz.pokebots.mobile.widgets";
const POKEBOTS_NOTIFICATION_BUNDLE = "xyz.pokebots.mobile.NotificationService";

/**
 * Points the existing widget and notification targets at the Pokebots app. It does not add a target.
 * The widget stays only when `expo-widgets` is already in the plugin list.
 *
 * @param {any[] | undefined} plugins
 */
function pokebotsStorePlugins(plugins) {
  return plugins
    ?.map((plugin) => {
      if (!Array.isArray(plugin)) return plugin;
      if (plugin[0] === "expo-widgets") {
        return [
          plugin[0],
          { ...plugin[1], bundleIdentifier: POKEBOTS_WIDGET_BUNDLE, groupIdentifier: POKEBOTS_APP_GROUP },
        ];
      }
      if (plugin[0] === "./plugins/with-notification-service") {
        return [
          plugin[0],
          { ...plugin[1], bundleIdentifier: POKEBOTS_NOTIFICATION_BUNDLE, groupIdentifier: POKEBOTS_APP_GROUP },
        ];
      }
      if (plugin[0] === "expo-notifications") return [plugin[0], { ...plugin[1], mode: "production" }];
      return plugin;
    })
    .filter((plugin) => {
      const name = Array.isArray(plugin) ? plugin[0] : plugin;
      return !["./plugins/with-shortcuts", "./plugins/with-app-icons", "./plugins/with-rocketsim"].includes(name);
    });
}

/**
 * The direct App Store build. It keeps the installed bundle identifier, so an update does not
 * replace the app or its sessions. Both URL schemes stay, so company sign-in and existing links open it.
 *
 * @param {import('expo/config').ExpoConfig} config
 * @param {string} buildNumber
 */
function directIosConfig(config, buildNumber) {
  const { owner: _owner, android: _android, ...pokebots } = pokebotsConfig(config);
  const { appleTeamId: _team, associatedDomains: _domains, ...ios } = pokebots.ios ?? {};
  return {
    ...pokebots,
    name: "Pokebots",
    slug: "pokebots",
    scheme: ["pokebots", "openbot"],
    platforms: ["ios"],
    version: "1.0.0",
    ios: {
      ...ios,
      appleTeamId: "XH364AH8HH",
      bundleIdentifier: POKEBOTS_BUNDLE_ID,
      buildNumber,
      entitlements: {
        ...ios.entitlements,
        "aps-environment": "production",
        "com.apple.security.application-groups": [POKEBOTS_APP_GROUP],
        "com.apple.developer.usernotifications.communication": true,
      },
    },
    plugins: pokebotsStorePlugins(withoutIosShareTarget(pokebots.plugins)),
    updates: pokebotsUpdates(config.updates),
    extra: {
      router: {},
      brand: "pokebots",
      personalBuild: false,
      testFlight: true,
      iosAppGroup: POKEBOTS_APP_GROUP,
    },
  };
}

/** @param {import('expo/config').ExpoConfig} config */
function singleTargetIosConfig(config, enablePush = false) {
  const pokebots = (process.env[BRAND_NAME_ENV] ?? "Pokebots") === "Pokebots";
  const branded = pokebots ? pokebotsConfig(config) : config;
  const plugins = (withoutIosShareTarget(branded.plugins) ?? [])
    .filter((plugin) => {
      const name = Array.isArray(plugin) ? plugin[0] : plugin;
      return (enablePush && name === "expo-notifications") || !PERSONAL_DROPPED_PLUGINS.has(name);
    })
    // The other app icons are the OpenBot logo colors, so the Pokebots build has its one icon.
    .filter((plugin) => !(pokebots && plugin === "./plugins/with-app-icons"));
  const { appleTeamId: _team, associatedDomains: _domains, ...ios } = branded.ios ?? {};
  const singleTarget = {
    ...branded,
    name: process.env[PERSONAL_NAME_ENV] || config.name,
    ios: {
      ...ios,
      bundleIdentifier: process.env[PERSONAL_BUNDLE_ID_ENV] || "xyz.pokebots.personal",
    },
    plugins,
    updates: { ...config.updates, enabled: false },
    extra: { ...branded.extra, personalBuild: true },
  };
  return enablePush ? singleTarget : withoutPushEntitlement(singleTarget);
}

// Metro signs the manifest for an app that has the update certificate, with a private key that only the
// release workflow has. So `scripts/dev-mobile.ts` leaves update signing out of a development build.
const UNSIGNED_DEV_ENV = "OPENBOT_MOBILE_UNSIGNED_DEV";

/** @param {import('expo/config').ExpoConfig} config */
function unsignedDevConfig(config) {
  const { codeSigningCertificate: _certificate, codeSigningMetadata: _metadata, ...updates } = config.updates ?? {};
  return { ...config, updates: { ...updates, enabled: false } };
}

// The APK that pokebots.xyz offers (`.github/workflows/pokebots-android-apk.yml`). It has its own ID, so
// it installs next to the OpenBot app. The Firebase file belongs to the OpenBot ID, so this build gets no
// push notifications.
/** @param {import('expo/config').ExpoConfig} config */
function androidApkConfig(config) {
  const versionCode = Number(process.env.POKEBOTS_BUILD_NUMBER);
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000)
    throw new Error("Set POKEBOTS_BUILD_NUMBER to the Android build number");
  if (process.env[PERSONAL_ENV] || process.env[BRAND_NAME_ENV]) throw new Error("Unexpected build overrides");
  const { owner: _owner, ios: _ios, ...base } = pokebotsConfig(config);
  return {
    ...base,
    slug: "pokebots",
    // The account service returns the company sign-in to `openbot://`, so the app needs both.
    scheme: ["pokebots", "openbot"],
    platforms: ["android"],
    android: { ...base.android, package: "xyz.pokebots.mobile", versionCode },
    extra: { router: {}, brand: "pokebots", personalBuild: false, androidApk: true },
    updates: pokebotsUpdates(base.updates),
    // The other app icons are the OpenBot logo colors, so this build has its one icon.
    plugins: withoutIosShareTarget(base.plugins)?.filter((plugin) => plugin !== "./plugins/with-app-icons"),
  };
}

// The store builds of Pokebots (TestFlight and the APK) ask the Pokebots update server only when the
// app has the Pokebots certificate. Until that certificate is in `certs/`, their updates stay off.
/** @param {import('expo/config').ExpoConfig['updates']} updates */
function pokebotsUpdates(updates) {
  const file = updates?.codeSigningCertificate && join(__dirname, updates.codeSigningCertificate);
  const ours = file && existsSync(file) && !isUpstreamUpdateCertificate(readFileSync(file, "utf8"));
  return ours ? updates : { enabled: false };
}

/** @param {{ config: import('expo/config').ExpoConfig }} context */
module.exports = ({ config }) => {
  const withFirebase = existsSync(join(__dirname, GOOGLE_SERVICES_FILE))
    ? { ...config, android: { ...config.android, googleServicesFile: GOOGLE_SERVICES_FILE } }
    : config;
  if (process.env.POKEBOTS_TESTFLIGHT === "1") {
    const buildNumber = process.env.POKEBOTS_BUILD_NUMBER;
    if (!buildNumber || !/^[1-9]\d{0,8}$/.test(buildNumber)) throw new Error("Invalid TestFlight build number");
    if (process.env[PERSONAL_ENV] || process.env[BRAND_NAME_ENV]) throw new Error("Unexpected build overrides");
    return directIosConfig(config, buildNumber);
  }
  if (process.env.POKEBOTS_ANDROID_APK === "1") return androidApkConfig(config);
  if (process.env[PERSONAL_ENV] === "1") return singleTargetIosConfig(withFirebase);
  const runtimeVersion = process.env.POKEBOTS_LIMRUN_IOS_RUNTIME_VERSION;
  // Match the installed iOS dev client without calculating a fingerprint for each manifest request.
  const ios = runtimeVersion ? { ...withFirebase.ios, runtimeVersion } : withFirebase.ios;
  const branded = pokebotsConfig({ ...withFirebase, ios, extra: { ...withFirebase.extra, personalBuild: false } });
  return process.env[UNSIGNED_DEV_ENV] === "1" ? unsignedDevConfig(branded) : branded;
};
