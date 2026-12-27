import { defineMessages } from "../../message";

export const messages = defineMessages("quickChat", {
  // The Quick Chat bar above the other apps, and the parts of the screen that go with a message.
  "quickChat.label": "Quick Chat",
  "quickChat.agent.switch": "Change agent. Now: {name}",
  "quickChat.agent.search": "Search agents",
  "quickChat.agent.noMatch": "No agent named “{query}”",
  "quickChat.agent.none": "This server has no agents yet",
  "quickChat.agent.nonePlaceholder": "Message your agent",
  "quickChat.openInApp": "Open in Pokebots",
  "quickChat.point.start": "Point and Chat",
  "quickChat.point.stop": "Stop pointing",
  "quickChat.picks.label": "Picked from your screen",
  "quickChat.picks.remove": "Remove {name}",
  "quickChat.picks.region": "Part of the screen",
  "quickChat.picks.pending": "Taking the picture…",
  "quickChat.picks.sendsWith": "Goes with your message: {parts}",
  "quickChat.picks.picture": "a picture of this part",
  "quickChat.picks.appName": "the app name",
  "quickChat.picks.windowTitle": "the window title",
  "quickChat.picks.page": "the page title and address",
  "quickChat.picks.selectedText": "the selected text",
  "quickChat.pickError.failed": "Couldn't pick from your screen. Try again.",
  "quickChat.pickError.limit": {
    one: "You can pick {count} part of your screen.",
    other: "You can pick up to {count} parts of your screen.",
  },
  "quickChat.sendFailed": "Your message to {name} was not sent.",
  "quickChat.permission.screen": "Pokebots needs Screen Recording to take a picture of what you pick.",
  "quickChat.permission.accessibility":
    "Turn on Accessibility to pick a single button, picture or text. Without it, you pick whole windows.",
  "quickChat.permission.restart": "If it still does not work after you turn it on, restart Pokebots.",
  "quickChat.permission.open": "Open System Settings",
});
