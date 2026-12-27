// Runs Point and Chat from the shortcut to the agent on a Linux X11 desktop, with the real pointer and
// keyboard, and reads exactly what the model gets. Real parts: the Quick Chat window, the screen picker,
// the sender, the agent service of this computer, and two joined servers with their Team API: one of this
// version, and one that speaks protocol 8, as the oldest hosts of the support window do. The provider is a
// fake one that writes its input to a file.
//
// Three windows of other processes are on the screen: a blue and a green one, which the test picks, and a
// red one with a secret title, which it never picks. No message, picture or log of a provider may have it.
// 1. The shortcut opens the bar and starts the picker. The user types while an outline follows the pointer.
// 2. A click picks a window, a drag picks a region, and a chip goes away. Another agent changes the color.
// 3. Return sends: the agent gets the words, the names and the two pictures, and nothing else.
// 4. Esc stops the picker, then closes the bar. A click on the desktop and the shortcut close it too, and
//    the picks stay. The button of the bar starts and stops the picker.
// 5. A pick goes with no words.
// 6. A joined server refuses a picture: the message stays with its picks, and Retry sends it once. When only
//    the answer of the server is lost, the message counts as sent. A closed bar takes the pictures of a
//    failed message off the server.
// 7. The older server gets the same.
//
// Build the app first (`bun run build`), then run on Linux: bun scripts/linux-point-and-chat-e2e.ts
// It needs xclock and xlogo (x11-apps), and ImageMagick. `OPENBOT_E2E_OLDER_HOST` runs a real older release.
// It writes .openbot-build/linux-point-and-chat-e2e/x11/report.json, screenshots, the pictures and video.mp4.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { Schema } from "effect";
import {
  buildHarness,
  closeSession,
  decodeBoolean,
  decodeBox,
  decodeNumber,
  type Harness,
  MOTION_DONE,
  openSession,
  type Rect,
  RectSchema,
  ROOT,
  run,
  screenshot,
  startDesktopAndRecorder,
  startHarness,
  TWO_FRAMES,
  until,
} from "./linux-above-apps-e2e";
import { DRAWN, decodeDrawn, middle, near, openApp } from "./linux-x11-apps";
import { type FakeCodex, writeFakeCodex } from "./point-and-chat-codex";

const SHORTCUT = "ctrl+shift+k";
const EDITOR = ".quick-chat [contenteditable='true']";
const BLUE = "#2266cc";
const GREEN = "#118844";
const RED = "#cc2222";
const SECRET_TITLE = "Payroll 2026 secret";
const OLDER_PROTOCOL = 8;
/** A copy of `point-and-chat-host.ts` in the checkout of an older release. Its own code is then the older host. */
const OLDER_HOST = process.env.OPENBOT_E2E_OLDER_HOST;

const MessageSchema = Schema.Struct({
  author: Schema.String,
  text: Schema.String,
  attachments: Schema.Array(Schema.Struct({ name: Schema.String, mimeType: Schema.String, size: Schema.Number })),
});
const StatsSchema = Schema.Struct({
  open: Schema.Boolean,
  agentId: Schema.String,
  picking: Schema.Boolean,
  pickError: Schema.NullOr(Schema.String),
  picks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.String,
      appName: Schema.String,
      title: Schema.NullOr(Schema.String),
      pending: Schema.Boolean,
    }),
  ),
  messages: Schema.Array(MessageSchema),
  working: Schema.Boolean,
  rendererErrors: Schema.Array(Schema.String),
  unhandled: Schema.Array(Schema.String),
});
const WindowsSchema = Schema.Struct({
  bar: Schema.NullOr(Schema.Struct({ bounds: RectSchema, visible: Schema.Boolean, focused: Schema.Boolean })),
  overlays: Schema.Number,
});
const HostStateSchema = Schema.Struct({
  uploads: Schema.Number,
  discards: Schema.Number,
  sends: Schema.Number,
  broken: Schema.Number,
  protocols: Schema.Array(Schema.String),
  messages: Schema.Array(MessageSchema),
});
const HostSchema = Schema.Struct({ url: Schema.String, token: Schema.String, agentId: Schema.String });
const TurnSchema = Schema.fromJsonString(
  Schema.Struct({
    turnId: Schema.String,
    input: Schema.Array(
      Schema.Struct({
        type: Schema.String,
        text: Schema.optional(Schema.String),
        path: Schema.optional(Schema.String),
        bytes: Schema.optional(Schema.Number),
        sha256: Schema.optional(Schema.String),
      }),
    ),
  }),
);
const HostAnswerSchema = Schema.fromJsonString(Schema.Struct({ id: Schema.Number, value: Schema.Unknown }));
type Turn = typeof TurnSchema.Type;
const decodeStats = Schema.decodeUnknownSync(StatsSchema);
const decodeWindows = Schema.decodeUnknownSync(WindowsSchema);
const decodeHostState = Schema.decodeUnknownSync(HostStateSchema);
const decodeHost = Schema.decodeUnknownSync(HostSchema);
const decodeTurn = Schema.decodeUnknownSync(TurnSchema);
const decodeHostAnswer = Schema.decodeUnknownSync(HostAnswerSchema);
const decodeString = Schema.decodeUnknownSync(Schema.String);
const nothing = () => undefined;

type Command =
  | { op: "stats" | "windows" }
  | { op: "prefer"; pointOnOpen: boolean }
  | { op: "theme"; theme: "light" | "dark" }
  | { op: "server"; serverId: string }
  | { op: "open"; point: boolean }
  | { op: "eval"; target: "bar" | "overlay"; js: string };

const steps: { step: string; detail?: unknown }[] = [];
const session = await openSession("linux-point-and-chat-e2e");
const pictures = join(session.out, "pictures");
mkdirSync(pictures, { recursive: true });
const providers: FakeCodex[] = [];
let passed = false;
let error: string | undefined;
let started: Harness<Command> | undefined;

try {
  const bundle = buildHarness("linux-point-and-chat-electron.ts", "linux-point-and-chat-e2e");
  const desktop = await startDesktopAndRecorder(session);
  const blue = await openApp(session, "xclock", "Blue notes", BLUE, { x: 80, y: 560, width: 420, height: 340 });
  const green = await openApp(session, "xlogo", "Green board", GREEN, { x: 560, y: 700, width: 420, height: 240 });
  const secret = await openApp(session, "xlogo", SECRET_TITLE, RED, { x: 1140, y: 560, width: 380, height: 340 });

  const current = await startHost("current", null);
  const older = await (OLDER_HOST ? startHost("older", null, OLDER_HOST) : startHost("older", OLDER_PROTOCOL));
  const local = provider("local");
  Object.assign(session.environment, local.environment, {
    OPENBOT_E2E_SERVERS: JSON.stringify([
      { id: "current", name: "Studio", ...current.host },
      { id: "older", name: "Old server", ...older.host },
    ]),
  });
  const app = startHarness<Command>(session, bundle);
  started = app;
  await app.ready;

  const press = (keys: string) => run(session, "xdotool", ["key", "--clearmodifiers", keys]);
  const read = () => app.send({ op: "stats" }, decodeStats);
  const windows = () => app.send({ op: "windows" }, decodeWindows);
  const bar = <A>(js: string, decode: (value: unknown) => A) => app.send({ op: "eval", target: "bar", js }, decode);
  const barHas = (selector: string) =>
    bar(`document.querySelector(${JSON.stringify(selector)}) !== null`, decodeBoolean);
  const barText = (selector: string) =>
    bar(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`, decodeString);
  const count = (selector: string) =>
    bar(`document.querySelectorAll(${JSON.stringify(selector)}).length`, decodeNumber);
  const settle = async () => {
    await bar(TWO_FRAMES, nothing);
    await until(() => bar(MOTION_DONE, decodeBoolean), "the end of the motion");
  };
  const clickOn = async (selector: string) => {
    const { bar: window } = await windows();
    const place = () =>
      bar(
        `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`,
        decodeBox,
      );
    // A message that comes in moves the parts under it.
    let last = "";
    const box = await until(async () => {
      const next = await place();
      const same = JSON.stringify(next) === last;
      last = JSON.stringify(next);
      return same && next !== null && next;
    }, `a still ${selector}`);
    assert.ok(window && box, `the bar shows ${selector}`);
    desktop.move(window.bounds.x + box.x + box.width / 2, window.bounds.y + box.y + box.height / 2);
    await sleep(80);
    desktop.click();
  };
  const typing = () =>
    until(
      async () =>
        (await windows()).bar?.focused === true &&
        (await bar(`document.activeElement?.matches(${JSON.stringify(EDITOR)}) === true`, decodeBoolean)),
      "the focus in the input",
    );
  const picking = () =>
    until(async () => (await read()).picking && (await windows()).overlays > 0, "the picker over the screen");
  const notPicking = () =>
    until(async () => !(await read()).picking && (await windows()).overlays === 0, "the end of the picking");
  const open = async () => {
    press(SHORTCUT);
    await until(async () => (await read()).open && (await barHas(".quick-chat[data-open]")), "the open bar");
    await typing();
  };
  const closed = () =>
    until(async () => !(await read()).open && (await windows()).bar?.visible === false, "the closed bar");
  const drawn = () => app.send({ op: "eval", target: "overlay", js: DRAWN }, decodeDrawn);
  const hoverOn = async (rect: Rect) => {
    const { x, y } = middle(rect);
    desktop.move(x, y);
    await until(async () => near((await drawn()).hover, rect), "the outline of the window");
  };
  const picked = (total: number) =>
    until(async () => {
      const { picks, pickError } = await read();
      assert.equal(pickError, null);
      return picks.length === total && picks.every(({ pending }) => !pending);
    }, `${total} finished picks`);
  /** Leaves a bar with no draft, no pick and no chat on it. */
  const pickWindow = async (rect: Rect, total: number) => {
    await hoverOn(rect);
    desktop.click();
    await picked(total);
  };
  const answered = () =>
    until(
      () =>
        bar(
          `[...document.querySelectorAll(".quick-chat .agent-dock-bubble")].at(-1)?.textContent.endsWith("asked about.") === true`,
          decodeBoolean,
        ),
      "the answer in the bar",
    );
  await until(async () => !(await read()).working, "the first turns of the agents");

  // 1. Open, hover and type.
  await app.send({ op: "theme", theme: "light" }, nothing);
  await app.send({ op: "prefer", pointOnOpen: true }, nothing);
  await until(() => barHas(".quick-chat"), "the page of the bar");
  await open();
  await picking();
  await desktop.type("What is in ");
  await hoverOn(blue.frame);
  assert.equal((await drawn()).label, "XClock");
  await desktop.type("these");
  assert.equal(await barText(EDITOR), "What is in these", "the keys go to the bar while the pointer picks");
  await settle();
  screenshot(session, "01-pointing-light");
  steps.push({ step: "the shortcut opens the bar with the picker, and the user types while pointing" });

  // 2. Two picks, one more that goes away, and another agent.
  await pickWindow(blue.frame, 1);
  await typing();
  const from = { x: green.content.x + 40, y: green.content.y + 40 };
  desktop.move(from.x, from.y);
  desktop.button(true);
  for (const part of [0.3, 0.7, 1]) {
    desktop.move(from.x + Math.round(200 * part), from.y + Math.round(100 * part));
    await sleep(60);
  }
  screenshot(session, "02-dragging-light");
  desktop.button(false);
  await picked(2);
  await pickWindow(green.frame, 3);
  assert.equal(await count(".quick-chat-pick"), 3);
  await clickOn(".quick-chat-pick:nth-child(3) button");
  await until(async () => (await count(".quick-chat-pick")) === 2, "the removed chip");
  assert.equal((await read()).picking, true, "a click on the bar goes to the bar");
  const outline = () =>
    app.send(
      {
        op: "eval",
        target: "overlay",
        js: `getComputedStyle(document.querySelector(".screen-picker-picked")).borderColor`,
      },
      decodeString,
    );
  const adaColor = await outline();
  await clickOn(".quick-chat-agent");
  await until(() => barHas(".quick-chat-agent-menu"), "the agent menu");
  await desktop.type("linus");
  await until(async () => (await count(".quick-chat-agent-menu [role=menuitem]")) === 1, "the filtered agents");
  desktop.key("Return");
  await until(async () => (await outline()) !== adaColor, "the color of the other agent");
  const linusColor = await outline();
  await typing();
  await desktop.type("?");
  assert.equal(await barText(EDITOR), "What is in these?");
  await hoverOn(blue.frame);
  await settle();
  screenshot(session, "03-picks-light");
  steps.push({ step: "a click, a drag, a removed chip and another agent", detail: { adaColor, linusColor } });

  // 3. Send to this computer.
  desktop.key("Return");
  await notPicking();
  const shown = await until(
    async () =>
      (await bar(
        `[...document.querySelectorAll(".quick-chat .agent-dock-bubble")].map((bubble) => bubble.textContent).find((text) => text.includes("What is in these?")) ?? ""`,
        decodeString,
      )) || false,
    "the message in the bar",
  );
  assert.ok(!shown.includes("quote:") && !shown.includes("@["), `the message shows chips and no tag: ${shown}`);
  assert.match(shown, /XClock · Blue notes/u);
  screenshot(session, "04-sent-light");
  const localTurn = await turnWith(local, "What is in these?");
  const localProof = proof(
    localTurn,
    [
      { app: "XClock", title: "Blue notes", color: BLUE, size: [blue.content.width, blue.content.height] },
      { app: "XLogo", title: "Green board", color: GREEN, size: [200, 100] },
    ],
    "What is in these?",
  );
  await answered();
  assert.equal(await count(".quick-chat-pick"), 0, "the picks leave after the send");
  await settle();
  screenshot(session, "05-answer-light");
  assert.equal((await read()).messages.filter(({ text }) => text.includes("What is in these?")).length, 1);
  steps.push({ step: "this computer: what the agent got", detail: localProof });

  // 4. Esc, the desktop, the shortcut and the button.
  await clickOn(".quick-chat-point");
  await picking();
  desktop.key("Escape");
  await notPicking();
  assert.equal((await read()).open, true, "the first Esc stops only the picker");
  await typing();
  desktop.key("Escape");
  await closed();
  await open();
  await picking();
  await pickWindow(green.frame, 1);
  desktop.move(1050, 40);
  await until(async () => (await drawn()).hover === null, "no outline on the desktop");
  desktop.click();
  await closed();
  await notPicking();
  await open();
  await picking();
  assert.equal(await count(".quick-chat-pick"), 1, "the pick stays for the next opening");
  press(SHORTCUT);
  await closed();
  await notPicking();
  await app.send({ op: "prefer", pointOnOpen: false }, nothing);
  await open();
  assert.equal((await read()).picking, false, "the bar opens without the picker");
  await clickOn(".quick-chat-point");
  await picking();
  await clickOn(".quick-chat-point");
  await notPicking();
  steps.push({ step: "Esc, the desktop, the shortcut and the button" });

  // 5. No words, in the dark theme.
  await app.send({ op: "theme", theme: "dark" }, nothing);
  await typing();
  await settle();
  screenshot(session, "06-pick-dark");
  const before = turns(local).length;
  desktop.key("Return");
  const wordless = await until(() => turns(local)[before], "the message with no words");
  steps.push({
    step: "a pick with no words",
    detail: proof(
      wordless,
      [{ app: "XLogo", title: "Green board", color: GREEN, size: [green.content.width, green.content.height] }],
      "",
    ),
  });
  await answered();
  press("Escape");
  await closed();

  // 6. A joined server.
  await app.send({ op: "server", serverId: "current" }, nothing);
  await app.send({ op: "open", point: true }, nothing);
  await picking();
  await typing();
  await pickWindow(blue.frame, 1);
  await pickWindow(green.frame, 2);
  await desktop.type("Compare them");
  await hoverOn(green.frame);
  await settle();
  screenshot(session, "07-joined-picks-dark");
  await current.break("upload");
  desktop.key("Return");
  await until(() => barHas(".agent-dock-failed"), "the failed message");
  await settle();
  screenshot(session, "08-failed-dark");
  assert.equal((await read()).picks.length, 2, "the picks stay with the message");
  let state = await current.state();
  assert.deepEqual([state.uploads, state.sends], [1, 0], "one picture arrived and no message");
  await clickOn(".agent-dock-failed button:nth-of-type(2)");
  const joinedTurn = await turnWith(current.provider, "Compare them");
  await answered();
  await settle();
  screenshot(session, "09-joined-answer-dark");
  state = await current.state();
  assert.deepEqual([state.uploads, state.sends, state.discards], [2, 1, 0], "each picture went once");
  assert.equal(turns(current.provider).filter((turn) => textOf(turn).includes("Compare them")).length, 1);
  steps.push({
    step: "a joined server of this version: a refused picture, then Retry",
    detail: {
      protocols: state.protocols,
      ...proof(
        joinedTurn,
        [
          { app: "XClock", title: "Blue notes", color: BLUE, size: [blue.content.width, blue.content.height] },
          { app: "XLogo", title: "Green board", color: GREEN, size: [green.content.width, green.content.height] },
        ],
        "Compare them",
      ),
    },
  });

  // The server took the message, and its answer is lost.
  await clickOn(".quick-chat-point");
  await picking();
  await pickWindow(blue.frame, 1);
  await desktop.type("Only once");
  await current.break("answer");
  desktop.key("Return");
  await until(async () => (await current.state()).sends === 2, "the send with the lost answer");
  // The message is in the chat, because the server has it. Nothing is left to send.
  await answered();
  await until(async () => (await read()).picks.length === 0, "no picks of a message that arrived");
  assert.equal(await barHas(".agent-dock-failed"), false);
  await settle();
  screenshot(session, "10-lost-answer-dark");
  state = await current.state();
  assert.equal(state.uploads, 3, "the picture went once");
  assert.equal(state.messages.filter(({ text }) => text.includes("Only once")).length, 1, "one message");
  await answered();
  assert.equal(turns(current.provider).filter((turn) => textOf(turn).includes("Only once")).length, 1, "one turn");
  steps.push({
    step: "a lost answer: one message, and nothing to send again",
    detail: { uploads: state.uploads, sends: state.sends },
  });

  // The user gives up.
  await clickOn(".quick-chat-point");
  await picking();
  await pickWindow(blue.frame, 1);
  await pickWindow(green.frame, 2);
  await current.break("upload");
  desktop.key("Return");
  await until(() => barHas(".agent-dock-failed"), "the failed message");
  assert.equal((await current.state()).uploads, 4);
  press("Escape");
  await closed();
  // The first one is of the lost answer. The server used that picture, so it keeps it.
  await until(async () => (await current.state()).discards === 2, "the picture off the server");
  steps.push({ step: "a closed bar takes the picture of a failed message off the server" });

  // 7. The older server. The picks of the closed bar are still there.
  await app.send({ op: "server", serverId: "older" }, nothing);
  await open();
  assert.equal(await count(".quick-chat-pick"), 0, "the picks of the failed message stay with its agent");
  await clickOn(".quick-chat-point");
  await picking();
  await pickWindow(blue.frame, 3);
  await pickWindow(green.frame, 4);
  await desktop.type("Read both");
  desktop.key("Return");
  const olderTurn = await turnWith(older.provider, "Read both");
  await answered();
  await settle();
  screenshot(session, "11-older-answer-dark");
  state = await older.state();
  assert.deepEqual(state.protocols, [String(OLDER_PROTOCOL)], "the client speaks the older protocol");
  assert.deepEqual([state.uploads, state.sends, state.discards], [2, 1, 0]);
  steps.push({
    step: `a joined server that speaks protocol ${OLDER_PROTOCOL}`,
    detail: {
      protocols: state.protocols,
      ...proof(
        olderTurn,
        [
          { app: "XClock", title: "Blue notes", color: BLUE, size: [blue.content.width, blue.content.height] },
          { app: "XLogo", title: "Green board", color: GREEN, size: [green.content.width, green.content.height] },
        ],
        "Read both",
      ),
    },
  });
  await sleep(600);
  press("Escape");
  await closed();

  // Nothing of the window that nobody picked.
  const all = providers.flatMap(turns);
  for (const text of [...all.map(textOf), JSON.stringify([await read(), await current.state(), await older.state()])])
    assert.ok(!text.includes("Payroll"), "no text of the window that nobody picked");
  for (const { sha256 } of all.flatMap(imagesOf))
    assert.ok(!colorsOf(sha256).some(({ color }) => color === RED), "no pixel of the window that nobody picked");
  const files = ["electron-app.log", "host-current.log", "host-older.log"];
  for (const name of files) {
    const log = readFileSync(join(session.out, name), "utf8");
    for (const words of ["Payroll", "Blue notes", "Green board"])
      assert.ok(!log.includes(words), `${name} has no text of the screen`);
  }
  steps.push({
    step: "the window that nobody picked is nowhere",
    detail: { title: SECRET_TITLE, place: secret.frame, turns: all.length, logs: files },
  });

  const stats = await read();
  assert.deepEqual(stats.unhandled, [], "the pages call no missing IPC channel");
  await app.quit();
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
  screenshot(session, "failure");
  steps.push({ step: "failure", detail: await started?.send({ op: "stats" }, decodeStats).catch(String) });
} finally {
  await closeSession(session);
  await writeFile(join(session.out, "report.json"), `${JSON.stringify({ passed, error, steps }, null, 2)}\n`);
}
process.stdout.write(passed ? `PASS: ${session.out}\n` : `FAIL: ${error}\n`);
process.exit(passed ? 0 : 1);

function provider(name: string): FakeCodex {
  const folder = join(session.root, name);
  mkdirSync(folder, { recursive: true });
  const codex = writeFakeCodex(folder);
  providers.push(codex);
  return codex;
}

/** Starts a joined server in its own process, and gives its address, its agent and what it took. */
async function startHost(
  name: string,
  protocol: number | null,
  script = join(ROOT, "scripts", "point-and-chat-host.ts"),
) {
  const codex = provider(name);
  const log = openSync(join(session.out, `host-${name}.log`), "w");
  const child = spawn(process.execPath, [script, join(session.root, name)], {
    cwd: dirname(script),
    env: {
      ...session.environment,
      ...codex.environment,
      ...(protocol === null ? {} : { OPENBOT_E2E_PROTOCOL: String(protocol) }),
    },
    stdio: ["pipe", "pipe", log],
  });
  closeSync(log);
  session.children.push(child);
  const { stdin, stdout } = child;
  assert.ok(stdin && stdout, "the host has pipes");
  const answers = new Map<number, (value: unknown) => void>();
  createInterface({ input: stdout }).on("line", (line) => {
    if (!line.startsWith("@@")) return;
    const { id, value } = decodeHostAnswer(line.slice(2));
    answers.get(id)?.(value);
    answers.delete(id);
  });
  let last = 0;
  const ask = (command: { op: "state" } | { op: "break"; what: "upload" | "answer" }) =>
    new Promise<unknown>((done, fail) => {
      last += 1;
      answers.set(last, done);
      setTimeout(() => fail(new Error(`The host ${name} did not answer.`)), 20_000).unref();
      stdin.write(`${JSON.stringify({ id: last, ...command })}\n`);
    });
  const host = decodeHost(
    await new Promise<unknown>((done, fail) => {
      answers.set(0, done);
      child.once("exit", (code) => fail(new Error(`The host ${name} stopped (${code}): see ${session.out}`)));
      setTimeout(() => fail(new Error(`The host ${name} was not ready in time.`)), 60_000).unref();
    }),
  );
  return {
    host,
    provider: codex,
    state: async () => decodeHostState(await ask({ op: "state" })),
    break: (what: "upload" | "answer") => ask({ op: "break", what }),
  };
}

function turns(codex: FakeCodex): Turn[] {
  try {
    return readFileSync(join(codex.log, "turns.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => decodeTurn(line));
  } catch {
    return [];
  }
}

function textOf(turn: Turn): string {
  return turn.input.map(({ text }) => text ?? "").join("\n");
}

function imagesOf(turn: Turn): { sha256: string; bytes: number }[] {
  return turn.input.flatMap(({ sha256, bytes }) => (sha256 && bytes ? [{ sha256, bytes }] : []));
}

function turnWith(codex: FakeCodex, words: string): Promise<Turn> {
  return until(() => turns(codex).find((turn) => textOf(turn).includes(words)), `the turn "${words}"`);
}

/** The file that the provider read, copied to the report. */
function pictureFile(sha256: string): string {
  const name = `${sha256.slice(0, 16)}.png`;
  const file = join(pictures, name);
  for (const { log } of providers) {
    try {
      copyFileSync(join(log, name), file);
    } catch {
      // Another provider got it.
    }
  }
  assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), sha256);
  return file;
}

function colorsOf(sha256: string): { color: string; pixels: number }[] {
  const result = spawnSync(
    "convert",
    [pictureFile(sha256), "-alpha", "off", "-depth", "8", "-format", "%c", "histogram:info:-"],
    {
      encoding: "utf8",
    },
  );
  return [...result.stdout.matchAll(/^\s*(\d+):.*?#([0-9A-F]{6})/gmu)].map(([, pixels, color]) => ({
    color: `#${color?.toLowerCase()}`,
    pixels: Number(pixels),
  }));
}

/** Checks the whole input of a turn: the parts in their order, the words, and one color in each picture. */
function proof(
  turn: Turn,
  parts: { app: string; title: string; color: string; size: [number, number] }[],
  words: string,
) {
  const text = turn.input
    .filter(({ text }) => text && !text.startsWith("<openbot_saved_memories>"))
    .map(({ text }) => text)
    .join("\n");
  let from = 0;
  for (const { app, title } of parts) {
    const at = text.indexOf(`App: ${app}`, from);
    assert.ok(at >= from, `the text names ${app}: ${text}`);
    assert.ok(text.indexOf(`Window: ${title}`, at) > at, `the text names the window ${title}: ${text}`);
    from = at + 1;
  }
  assert.ok(text.indexOf(words, from) >= from, "the words come after the parts");
  assert.ok(!text.includes("quote:screen") && !text.includes("@["), `the text has no tag: ${text}`);
  // The names in the text are the names of the files that the agent has.
  const files = [...text.matchAll(/^- (.+\.png): (.+)$/gmu)];
  assert.deepEqual(
    [...text.matchAll(/^> Picture: (.+)$/gmu)].map(([, name]) => name),
    files.map(([, name]) => name),
  );
  for (const [, name = "", path = ""] of files) assert.ok(path.endsWith(`/${name}`), path);
  const images = imagesOf(turn);
  assert.equal(images.length, parts.length, "one picture for each part");
  const got = images.map(({ sha256, bytes }, index) => {
    const part = parts[index];
    assert.ok(part);
    const colors = colorsOf(sha256);
    assert.deepEqual(
      colors,
      [{ color: part.color, pixels: part.size[0] * part.size[1] }],
      `the picture has only the pixels of ${part.title}`,
    );
    return { ...part, bytes, sha256, colors };
  });
  return { text, pictures: got };
}
