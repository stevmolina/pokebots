/**
 * Home Screen and Lock Screen widget target for the Pokebots iPhone and iPad builds.
 *
 * The signing change owns `app.config.js`. It should merge `statusWidgetTarget` into the
 * `expo-widgets` plugin entry and keep push updates on. This file does not change the config.
 *
 * The extension id is `xyz.pokebots.mobile.widgets`. The App Group is `group.xyz.pokebots.mobile`.
 * The widget name `PokebotsStatus` must match `STATUS_WIDGET_NAME`.
 * Families cover iPhone 14 (small, medium, large, and the three Lock Screen sizes) and iPad Air 5
 * (those, plus the extra-large Home Screen size). A personal build still drops `expo-widgets`.
 */
const statusWidgetTarget = {
  bundleIdentifier: "xyz.pokebots.mobile.widgets",
  groupIdentifier: "group.xyz.pokebots.mobile",
  enablePushNotifications: true,
  frequentUpdates: true,
  widgets: [
    {
      name: "PokebotsStatus",
      displayName: "Pokebots",
      description: "Unread messages, agents at work, and approvals.",
      ios: {
        supportedFamilies: [
          "systemSmall",
          "systemMedium",
          "systemLarge",
          "systemExtraLarge",
          "accessoryCircular",
          "accessoryRectangular",
          "accessoryInline",
        ],
      },
    },
  ],
};

module.exports = { statusWidgetTarget };
