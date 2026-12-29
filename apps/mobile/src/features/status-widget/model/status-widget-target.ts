/**
 * The widget extension the signing change must create. `app.config.js` stays with that change:
 * this module is the contract the widget code and the plugin file both follow.
 */
export const STATUS_WIDGET_NAME = "PokebotsStatus";

/** App Group shared by the Pokebots app and the widget extension. */
export const STATUS_WIDGET_GROUP = "group.xyz.pokebots.mobile";

/** Bundle id of the widget extension. */
export const STATUS_WIDGET_BUNDLE = "xyz.pokebots.mobile.widgets";

/**
 * Home Screen sizes for iPhone 14 and iPad Air 5, plus the iPad extra-large size, and the Lock
 * Screen sizes (circular, rectangular, inline). iPhone 14 ignores the extra-large size.
 */
export const STATUS_WIDGET_FAMILIES = [
  "systemSmall",
  "systemMedium",
  "systemLarge",
  "systemExtraLarge",
  "accessoryCircular",
  "accessoryRectangular",
  "accessoryInline",
] as const;
