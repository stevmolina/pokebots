// Runs the real Quick Chat on a Linux X11 desktop and drives it with the real pointer and keyboard. Two
// Electron apps run: Pokebots, whose main window stays hidden, and another app with a text field.
// 1. A shortcut that the other app holds is "taken": it does nothing. The user's choice stays.
// 2. A new shortcut works at once, and the old one stops.
// 3. The shortcut opens the bar from the other app: above it, with the focus.
// 4. A click outside the bar goes to the app under it, and closes a bar that nobody used.
// 5. The agent menu changes the agent.
// 6. Text and Return send a message. The bar grows into a chat, and the answer streams in.
// 7. The chat stays on top and open after a click in the other app, and on another workspace. A click on it
//    takes the focus back.
// 8. The shortcut takes the focus back to an open chat, and closes a chat that has it.
// 9. Escape closes the bar, and the next keys go to the other app.
// 10. Picks show as chips. A failed message stays in the chat of its agent with its picks: the user sees it
//     from the chat of another agent and in the next opening, changes it, and sends it again.
// 11. A closed bar takes its menu along. A window that the system closes opens again. A sign-out takes the
//     draft, the picks and the chat away.
// 12. A server opens no bar.
//
// Build the app first (`bun run build`), then run on Linux: bun scripts/linux-quick-chat-e2e.ts
// `scripts/linux-above-apps-e2e.ts` starts the desktop and records the video (see there).
// It writes .openbot-build/linux-quick-chat-e2e/<desktop>/report.json, screenshots and video.mp4.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Schema } from "effect";
import {
  buildHarness,
  checkOtherWorkspace,
  closeSession,
  decodeBoolean,
  decodeBox,
  decodeNumber,
  decodePage,
  firstClick,
  fromPixels,
  type Harness,
  MOTION_DONE,
  openSession,
  type Rect,
  RectSchema,
  run,
  SCREEN,
  screenshot,
  startDesktopAndRecorder,
  startHarness,
  TWO_FRAMES,
  until,
  windowManagerProperties,
} from "./linux-above-apps-e2e";

const TAKEN = { accelerator: "Control+Alt+Space", keys: "ctrl+alt+space" };
const CHOSEN = { accelerator: "Control+Shift+K", keys: "ctrl+shift+k" };
/** The time in which a shortcut that does nothing could still open the bar. */
const NOTHING_MS = 700;
const EDITOR = ".quick-chat [contenteditable='true']";

const WindowSchema = Schema.NullOr(
  Schema.Struct({ bounds: RectSchema, xid: Schema.Number, visible: Schema.Boolean, focused: Schema.Boolean }),
);
const SettingsSchema = Schema.Struct({
  preference: Schema.Struct({
    enabled: Schema.Boolean,
    shortcut: Schema.NullOr(Schema.String),
    pointOnOpen: Schema.Boolean,
  }),
  shortcutState: Schema.String,
  supported: Schema.Boolean,
  picker: Schema.String,
});
const StatsSchema = Schema.Struct({
  open: Schema.Boolean,
  visibility: Schema.Array(Schema.String),
  published: Schema.Boolean,
  openCount: Schema.Number,
  agentId: Schema.String,
  sent: Schema.Array(
    Schema.Struct({ agentId: Schema.String, text: Schema.String, pickIds: Schema.Array(Schema.String) }),
  ),
  actions: Schema.Array(Schema.String),
  regions: Schema.Array(Schema.Struct({ at: Schema.Number, rects: Schema.Array(RectSchema) })),
  rendererErrors: Schema.Array(Schema.String),
  unhandled: Schema.Array(Schema.String),
  settings: SettingsSchema,
});
type Stats = typeof StatsSchema.Type;
const decodeWindow = Schema.decodeUnknownSync(WindowSchema);
const decodeSettings = Schema.decodeUnknownSync(SettingsSchema);
const decodeStats = Schema.decodeUnknownSync(StatsSchema);
const decodeString = Schema.decodeUnknownSync(Schema.String);
const nothing = () => undefined;

type Command =
  | { op: "window" }
  | { op: "stats" | "close-window" | "sign-in" | "sign-out" }
  | { op: "prefer"; enabled: boolean; shortcut: string | null }
  | { op: "take-shortcut"; shortcut: string }
  | { op: "theme"; theme: "light" | "dark" }
  | { op: "fail-sends"; on: boolean }
  | { op: "picks"; show: "none" | "examples" | "permission-screen" }
  | { op: "eval"; target: "bar" | "main"; js: string };

const steps: { step: string; detail?: unknown }[] = [];
const session = await openSession("linux-quick-chat-e2e");
let passed = false;
let error: string | undefined;
let stats: Stats | undefined;
let page: { url: string; html: string } | string | undefined;
let started: Harness<Command> | undefined;

try {
  const bundle = buildHarness("linux-quick-chat-electron.ts", "linux-quick-chat-e2e");
  const desktop = await startDesktopAndRecorder(session);
  const press = (keys: string) => run(session, "xdotool", ["key", "--clearmodifiers", keys]);

  const other = startHarness<Command>(session, bundle, "server");
  await other.ready;
  await firstClick(desktop, fromPixels(300, 900), () => clicksOf(other));
  const field = await other.send(
    {
      op: "eval",
      target: "main",
      js: "(() => { const r = document.querySelector('textarea').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()",
    },
    decodeBox,
  );
  assert.ok(field);
  /** At the right of the text, so the caret goes to its end. */
  const typeInOther = () => {
    desktop.move(field.x + 700, field.y + 24);
    desktop.click();
  };
  assert.equal(await other.send({ op: "take-shortcut", shortcut: TAKEN.accelerator }, decodeBoolean), true);

  const app = startHarness<Command>(session, bundle);
  started = app;
  await app.ready;
  const read = () => app.send({ op: "stats" }, decodeStats);
  const bar = <A>(js: string, decode: (value: unknown) => A) => app.send({ op: "eval", target: "bar", js }, decode);
  const barHas = (selector: string) =>
    bar(`document.querySelector(${JSON.stringify(selector)}) !== null`, decodeBoolean);
  const settle = async () => {
    await bar(TWO_FRAMES, nothing);
    await until(() => bar(MOTION_DONE, decodeBoolean), "the end of the motion");
    await bar(TWO_FRAMES, nothing);
  };
  const quickChat = async () => {
    const window = await app.send({ op: "window" }, decodeWindow);
    assert.ok(window, "Quick Chat has a window");
    return window;
  };
  const boxOf = async (selector: string): Promise<Rect> => {
    const { bounds } = await quickChat();
    const box = await bar(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`,
      decodeBox,
    );
    assert.ok(box, `the bar shows ${selector}`);
    return { ...box, x: box.x + bounds.x, y: box.y + bounds.y };
  };
  const clickOn = async (selector: string) => {
    // The bar and its parts move at an opening and with each message.
    let last = "";
    const box = await until(async () => {
      const next = await boxOf(selector).catch(nothing);
      const same = JSON.stringify(next) === last;
      last = JSON.stringify(next);
      return same && next !== undefined && next;
    }, `a still ${selector}`);
    desktop.move(box.x + box.width / 2, box.y + box.height / 2);
    desktop.click();
  };
  const editorText = () => bar(`document.querySelector(${JSON.stringify(EDITOR)}).textContent`, decodeString);
  const untilOpen = () =>
    until(async () => (await quickChat()).focused && (await barHas(".quick-chat[data-open]")), "the open bar");
  const untilHidden = () => until(async () => !(await quickChat()).visible, "the hidden bar");
  const typed = () =>
    until(
      () => bar(`document.activeElement?.matches(${JSON.stringify(EDITOR)}) === true`, decodeBoolean),
      "the focused input",
    );

  // 1. The other app holds the shortcut.
  let current = await app.send({ op: "prefer", enabled: true, shortcut: TAKEN.accelerator }, decodeSettings);
  assert.equal(current.supported, true);
  assert.equal(current.shortcutState, "taken");
  assert.equal(current.preference.shortcut, TAKEN.accelerator, "the choice stays");
  await until(async () => (await app.send({ op: "window" }, decodeWindow)) !== null, "the window of the bar");
  await until(() => barHas(".quick-chat"), "the page of the bar");
  press(TAKEN.keys);
  await sleep(NOTHING_MS);
  assert.equal((await read()).open, false, "a taken shortcut opens nothing");
  steps.push({ step: "taken shortcut", detail: current });

  // 2. A new shortcut.
  current = await app.send({ op: "prefer", enabled: true, shortcut: CHOSEN.accelerator }, decodeSettings);
  assert.equal(current.shortcutState, "active");
  steps.push({ step: "new shortcut", detail: current });

  // 3. From the other app.
  await app.send({ op: "theme", theme: "light" }, nothing);
  await other.send({ op: "theme", theme: "light" }, nothing);
  typeInOther();
  await desktop.type("Notes ");
  press(CHOSEN.keys);
  await untilOpen();
  await typed();
  await settle();
  const opened = await quickChat();
  const rest = await boxOf(".quick-chat");
  assert.equal(Math.round(rest.x + rest.width / 2), SCREEN.width / 2, "the bar is in the middle");
  assert.equal(rest.width, 680);
  assert.ok(rest.height >= 58 && rest.height <= 64, `the bar is one row: ${rest.height}px`);
  const properties = await windowManagerProperties(session, opened.xid);
  screenshot(session, "01-bar-light");
  steps.push({ step: "opens above another app", detail: { bar: rest, properties: properties.trim().split("\n") } });

  // 4. Outside the bar, in its window: the click is for the app under it.
  const clicks = await clicksOf(other);
  desktop.move(opened.bounds.x + opened.bounds.width / 2, opened.bounds.y + opened.bounds.height - 60);
  desktop.click();
  await until(async () => (await clicksOf(other)) > clicks, "the click under the bar");
  await untilHidden();
  steps.push({ step: "a click outside goes to the app under it and closes an unused bar" });

  // 5. The agent menu.
  press(CHOSEN.keys);
  await untilOpen();
  await typed();
  await clickOn(".quick-chat-agent");
  await until(() => barHas(".quick-chat-agent-menu"), "the agent menu");
  await settle();
  screenshot(session, "02-agents-light");
  await desktop.type("gra");
  await until(
    async () =>
      (await bar("document.querySelectorAll('.quick-chat-agent-menu [role=menuitem]').length", decodeNumber)) === 1,
    "the filtered agents",
  );
  desktop.key("Return");
  await until(async () => (await read()).agentId === "agent-2", "the selected agent");
  await typed();
  assert.match(await bar("document.querySelector('.quick-chat-agent').textContent", decodeString), /Grace/u);
  steps.push({ step: "the menu changes the agent" });

  // 6. Send, grow, stream.
  await desktop.type("Why did the build fail?");
  await settle();
  screenshot(session, "03-typed-light");
  desktop.key("Return");
  await until(async () => (await read()).sent.length === 1, "the sent message");
  assert.deepEqual((await read()).sent[0], { agentId: "agent-2", text: "Why did the build fail?", pickIds: [] });
  await until(() => barHas(".quick-chat[data-expanded]"), "the chat");
  await settle();
  const early = await boxOf(".quick-chat");
  assert.equal(early.y, rest.y, "the top edge stays");
  screenshot(session, "04-waiting-light");
  // The bubble after the message of the user. While the agent works, its dots are the last one.
  const answerLength = () =>
    bar("document.querySelectorAll('.quick-chat .agent-dock-bubble')[1]?.textContent.length ?? 0", decodeNumber);
  const first = await until(async () => {
    const length = await answerLength();
    return length > 60 && length;
  }, "the first words of the answer");
  screenshot(session, "05-streaming-light");
  await until(async () => (await answerLength()) > first + 40, "more words");
  await until(
    () => bar("document.querySelector('.quick-chat').textContent.includes('pull request?')", decodeBoolean),
    "the whole answer",
  );
  await settle();
  const grown = await boxOf(".quick-chat");
  assert.ok(grown.height > early.height && early.height > rest.height, "the chat grows with the answer");
  assert.ok(grown.height <= 560);
  assert.equal(await bar(`document.querySelectorAll(".quick-chat .agent-dock-bubble").length`, decodeNumber), 2);
  const shape = (await read()).regions.at(-1)?.rects[0];
  assert.ok(shape && shape.height >= grown.height, "the window shape holds the chat");
  screenshot(session, "06-answer-light");
  steps.push({
    step: "sends, grows and streams",
    detail: { rest: rest.height, sent: early.height, answered: grown.height },
  });

  // 7. The other app takes the focus.
  typeInOther();
  await until(async () => !(await quickChat()).focused, "the focus in the other app");
  await sleep(NOTHING_MS);
  assert.equal((await read()).open, true, "a chat stays open");
  assert.equal(topWindow(), (await quickChat()).xid, "the chat stays on top");
  screenshot(session, "07-other-app-light");
  await checkOtherWorkspace(session, desktop, opened.xid, "08-workspace-2");
  await sleep(400);
  assert.equal((await read()).open, true, "a chat stays open on another workspace");
  await clickOn(EDITOR);
  await untilOpen();
  await typed();
  steps.push({ step: "stays on top, and a click takes the focus back" });

  // 8. The shortcut on an open chat.
  typeInOther();
  await until(async () => !(await quickChat()).focused, "the focus in the other app");
  press(CHOSEN.keys);
  await untilOpen();
  press(CHOSEN.keys);
  await untilHidden();
  steps.push({ step: "the shortcut takes the focus back, then closes" });

  // 9. Escape, and the focus of the other app.
  press(CHOSEN.keys);
  await untilOpen();
  await typed();
  assert.equal(await barHas(".quick-chat[data-expanded]"), false, "a new opening is one row again");
  await settle();
  desktop.key("Escape");
  await untilHidden();
  await until(() => other.send({ op: "eval", target: "main", js: "document.hasFocus()" }, decodeBoolean), "the focus");
  await desktop.type("back");
  const value = await other.send(
    { op: "eval", target: "main", js: "document.querySelector('textarea').value" },
    decodeString,
  );
  assert.equal(value, "Notes back", "the keys go to the other app again");
  steps.push({ step: "Escape closes, and the other app has the focus again" });

  // 10. Dark theme: picks, a missing permission and a failed send.
  await app.send({ op: "theme", theme: "dark" }, nothing);
  await other.send({ op: "theme", theme: "dark" }, nothing);
  press(CHOSEN.keys);
  await untilOpen();
  await settle();
  screenshot(session, "09-bar-dark");
  await app.send({ op: "picks", show: "permission-screen" }, nothing);
  await until(() => barHas(".quick-chat-permission"), "the missing permission");
  await settle();
  screenshot(session, "10-permission-dark");
  await app.send({ op: "picks", show: "examples" }, nothing);
  await until(() => barHas(".quick-chat-pick:nth-child(2)"), "the picks");
  await desktop.type("What is wrong here?");
  // The picture of the second pick is on its way, and its motion repeats.
  await sleep(400);
  screenshot(session, "11-picks-dark");
  await app.send({ op: "fail-sends", on: true }, nothing);
  desktop.key("Return");
  await until(() => barHas(".agent-dock-failed"), "the failed message");
  assert.equal(await editorText(), "", "the message is in the chat");
  assert.equal(await barHas(".quick-chat-pick"), false, "its picks are on the message");
  await settle();
  screenshot(session, "12-failed-dark");
  // Another agent does not get it, and says that it failed.
  await clickOn(".quick-chat-agent");
  await until(() => barHas(".quick-chat-agent-menu"), "the agent menu");
  await desktop.type("ada");
  desktop.key("Return");
  await until(async () => (await read()).agentId === "agent-1", "the other agent");
  await until(() => barHas(".quick-chat-error"), "the note about the failed message");
  assert.equal(await barHas(".agent-dock-failed"), false);
  await settle();
  screenshot(session, "13-failed-elsewhere-dark");
  await clickOn(".quick-chat-error button");
  await until(() => barHas(".agent-dock-failed"), "the failed message of the first agent");
  desktop.key("Escape");
  await untilHidden();
  press(CHOSEN.keys);
  await untilOpen();
  await until(() => barHas(".agent-dock-failed"), "the failed message in the next opening");
  // Edit takes it back to the input, with its picks.
  await clickOn(".agent-dock-failed button:nth-of-type(1)");
  await until(async () => (await editorText()) === "What is wrong here?", "the words in the input");
  await until(() => barHas(".quick-chat-pick:nth-child(2)"), "the picks on the input");
  await typed();
  desktop.key("Return");
  await until(() => barHas(".agent-dock-failed"), "the second failure");
  await app.send({ op: "fail-sends", on: false }, nothing);
  await clickOn(".agent-dock-failed button:nth-of-type(2)");
  await until(async () => (await read()).sent.length === 2, "the second message");
  assert.deepEqual((await read()).sent[1], {
    agentId: "agent-2",
    text: "What is wrong here?",
    pickIds: ["pick-1", "pick-2"],
  });
  await until(async () => !(await barHas(".quick-chat-pick")), "no picks after the send");
  await sleep(4_000);
  screenshot(session, "14-streaming-dark");
  await until(
    () =>
      bar(
        "[...document.querySelectorAll('.quick-chat .agent-dock-bubble')].at(-1).textContent.includes('pull request?')",
        decodeBoolean,
      ),
    "the second answer",
  );
  await settle();
  const largest = await boxOf(".quick-chat");
  assert.ok(largest.height <= 560, `the chat has a largest height: ${largest.height}px`);
  screenshot(session, "15-answer-dark");
  desktop.key("Escape");
  await untilHidden();
  steps.push({ step: "picks, permission, failed send and retry", detail: { largest: largest.height } });

  // 11. The menu, the system and a sign-out.
  assert.deepEqual((await read()).visibility.slice(-2), ["chat", "closed"], "main hears of the chat and of its end");
  press(CHOSEN.keys);
  await untilOpen();
  await typed();
  await settle();
  await clickOn(".quick-chat-agent");
  await until(() => barHas(".quick-chat-agent-menu"), "the agent menu");
  press(CHOSEN.keys);
  await untilHidden();
  press(CHOSEN.keys);
  await untilOpen();
  await settle();
  assert.equal(await barHas(".quick-chat-agent-menu"), false, "the menu closed with the bar");
  assert.equal((await read()).visibility.at(-1), "bar", "one row is no chat");
  await app.send({ op: "close-window" }, nothing);
  await until(async () => !(await read()).open, "the closed state");
  press(CHOSEN.keys);
  await until(() => app.send({ op: "window" }, decodeWindow), "a new window");
  await untilOpen();
  await typed();
  await desktop.type("Private words");
  await app.send({ op: "picks", show: "examples" }, nothing);
  await until(() => barHas(".quick-chat-pick"), "the picks");
  await app.send({ op: "sign-out" }, nothing);
  await until(async () => !(await barHas(EDITOR)), "no agent after the sign-out");
  assert.equal(await barHas(".quick-chat-pick"), false, "no picks after the sign-out");
  assert.equal((await read()).published, false);
  await settle();
  screenshot(session, "16-signed-out-dark");
  await app.send({ op: "sign-in" }, nothing);
  await until(() => barHas(EDITOR), "the agents of the next user");
  assert.equal(await editorText(), "", "no words of the user who signed out");
  desktop.key("Escape");
  await untilHidden();
  steps.push({ step: "the menu closes with the bar, a closed window opens again, a sign-out leaves nothing" });

  // Off: the shortcut and the window go away.
  current = await app.send({ op: "prefer", enabled: false, shortcut: CHOSEN.accelerator }, decodeSettings);
  assert.equal(current.shortcutState, "off");
  assert.equal(await app.send({ op: "window" }, decodeWindow), null, "no window while it is off");
  steps.push({ step: "off" });

  // 12. A server.
  current = await other.send({ op: "prefer", enabled: true, shortcut: CHOSEN.accelerator }, decodeSettings);
  assert.equal(current.supported, false);
  assert.equal(current.shortcutState, "off");
  press(CHOSEN.keys);
  await sleep(NOTHING_MS);
  assert.equal(await other.send({ op: "window" }, decodeWindow), null, "a server opens no bar");
  steps.push({ step: "server: no bar" });

  stats = await read();
  assert.deepEqual(stats.unhandled, [], "the page calls no missing IPC channel");
  await app.quit();
  await other.quit();
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? cause.message : String(cause);
  screenshot(session, "failure");
  stats = await started?.send({ op: "stats" }, decodeStats).catch(nothing);
  page = await started
    ?.send(
      {
        op: "eval",
        target: "bar",
        js: "({ url: location.href, html: document.body.innerHTML.slice(0, 4000) })",
      },
      decodePage,
    )
    .catch((reason: unknown) => String(reason));
} finally {
  await closeSession(session);
  await writeFile(
    join(session.out, "report.json"),
    `${JSON.stringify({ passed, steps, stats, page, error }, null, 2)}\n`,
  );
  process.stdout.write(
    `${passed ? "PASS" : "FAIL"}${error ? `: ${error}` : ""}: report in ${join(session.out, "report.json")}\n`,
  );
  if (!passed) process.exitCode = 1;
}

function clicksOf(app: Harness<Command>): Promise<number> {
  return app.send({ op: "eval", target: "main", js: "clicks.length" }, decodeNumber);
}

/** The top window of the X server, from the stacking order of the window manager. */
function topWindow(): number {
  const list = run(session, "xprop", ["-root", "_NET_CLIENT_LIST_STACKING"]);
  return Number.parseInt(/0x[0-9a-f]+(?=\s*$)/u.exec(list)?.[0] ?? "", 16);
}
