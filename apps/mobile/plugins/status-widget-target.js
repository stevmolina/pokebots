/** The gallery name must match STATUS_WIDGET_NAME in the app. */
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
