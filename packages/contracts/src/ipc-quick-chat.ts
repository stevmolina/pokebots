// The limits of the parts of the screen that go with a message.

export const QUICK_CHAT_LIMITS = {
  /** The parts of the screen on one message. Below the attachment limit of a message. */
  picks: 6,
  appName: 200,
  windowTitle: 500,
  pageTitle: 500,
  pageUrl: 2048,
  /** The highlighted text of one pick. */
  selectedText: 4000,
} as const;
