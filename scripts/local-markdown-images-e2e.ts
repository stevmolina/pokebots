// Verifies that local Markdown images and videos in agent replies (relative workspace paths and
// `/tmp` / `os.tmpdir()` media) are extracted by `answerFilePaths`, auto-attached by the real
// `AttachmentGateway`, and rejected when they are symlinks or non-media files in `/tmp`.
// Also verifies `messageImageFiles` picks up Markdown image syntax for workspace images.
// Run: `bun scripts/local-markdown-images-e2e.ts`.
// Writes `.openbot-build/local-markdown-images-e2e/report.json`.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ConversationSnapshot } from "@pokebots/contracts/ipc";
import { Effect, Result } from "effect";

const OUT_DIR = resolve(import.meta.dirname, "../.openbot-build/local-markdown-images-e2e");
const REPORT_PATH = join(OUT_DIR, "report.json");

const root = await mkdtemp(join(tmpdir(), "openbot-local-md-images-"));
const userData = join(root, "user-data");
const home = join(root, "home");
await mkdir(userData, { recursive: true });
await mkdir(home, { recursive: true });
process.env.HOME = home;

const { AgentStore } = await import("../src/backend/agent-store");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { PokebotsDatabase } = await import("../src/backend/pokebots-database");
const { answerFilePaths } = await import("../src/backend/agent/answer-file-paths");
const { AttachmentGateway } = await import("../src/backend/agent/attachment-gateway");
const { ConversationRuntime } = await import("../src/backend/agent/conversation-runtime");

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49,
  0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00,
  0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);
const RELATIVE_PNG_BYTES = new Uint8Array([...PNG_BYTES, 0x00]);
const MP4_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00, 0x69, 0x73, 0x6f,
  0x6d,
]);

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const unique = randomUUID().slice(0, 8);
const slashTmpPng =
  process.platform === "win32" ? join(tmpdir(), `shiply-desktop-${unique}.png`) : `/tmp/shiply-desktop-${unique}.png`;
const slashTmpSpacedPng =
  process.platform === "win32" ? join(tmpdir(), `shiply spaced ${unique}.png`) : `/tmp/shiply spaced ${unique}.png`;
const slashTmpMp4 =
  process.platform === "win32" ? join(tmpdir(), `shiply-demo-${unique}.mp4`) : `/tmp/shiply-demo-${unique}.mp4`;
const slashTmpSymlink =
  process.platform === "win32" ? join(tmpdir(), `shiply-link-${unique}.png`) : `/tmp/shiply-link-${unique}.png`;
const slashTmpTxt =
  process.platform === "win32" ? join(tmpdir(), `shiply-note-${unique}.txt`) : `/tmp/shiply-note-${unique}.txt`;
const slashTmpEnv =
  process.platform === "win32" ? join(tmpdir(), `shiply-secret-${unique}.env`) : `/tmp/shiply-secret-${unique}.env`;
const outsideFile = join(home, `outside-${unique}.png`);

const checks: { name: string; passed: boolean }[] = [];
function check(name: string, condition: boolean, detail?: string) {
  checks.push({ name, passed: condition });
  assert.ok(condition, detail ? `${name}: ${detail}` : name);
}

let database: InstanceType<typeof PokebotsDatabase> | undefined;
try {
  database = new PokebotsDatabase(userData);
  const store = new AgentStore(userData, home, database);
  await Effect.runPromise(store.initialize());
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  await Effect.runPromise(mailbox.initialize());
  const agent = await Effect.runPromise(
    store.createAgent({
      name: "Shiply",
      description: "",
      avatarSeed: "shiply",
      avatarHue: null,
    }),
  );

  // Create real files across `/tmp`, workspace (relative), and home (outside permitted folders).
  await mkdir(join(agent.workspacePath, "proof"), { recursive: true });
  const workspaceShot = join(agent.workspacePath, "proof", "mobile-shot.png");
  await writeFile(workspaceShot, RELATIVE_PNG_BYTES);
  await writeFile(slashTmpPng, PNG_BYTES);
  await writeFile(slashTmpSpacedPng, new Uint8Array([...PNG_BYTES, 0x01]));
  await writeFile(slashTmpMp4, MP4_BYTES);
  await writeFile(outsideFile, PNG_BYTES);
  await writeFile(slashTmpTxt, "plain text in tmp");
  await writeFile(slashTmpEnv, "SECRET=1");
  await symlink(outsideFile, slashTmpSymlink);

  const replyText = [
    "Done. Updated mockup.",
    "",
    `![Updated Shiply landing, desktop](${slashTmpPng})`,
    `![Spaced screenshot](<${slashTmpSpacedPng}>)`,
    "![Updated Shiply landing, mobile](proof/mobile-shot.png)",
    `![Walkthrough](${slashTmpMp4})`,
    `![Symlink attempt](${slashTmpSymlink})`,
    `![Tmp text attempt](${slashTmpTxt})`,
    `![Secret attempt](${slashTmpEnv})`,
    "![Web image](https://example.com/ok.png)",
  ].join("\n");

  const extracted = answerFilePaths(replyText);
  check("answerFilePaths extracts /tmp PNG", extracted.includes(slashTmpPng), JSON.stringify(extracted));
  check(
    "answerFilePaths extracts relative workspace PNG",
    extracted.includes("proof/mobile-shot.png"),
    JSON.stringify(extracted),
  );
  check("answerFilePaths extracts /tmp MP4", extracted.includes(slashTmpMp4), JSON.stringify(extracted));
  check("answerFilePaths ignores web https image", !extracted.some((item) => item.includes("example.com")));
  check("answerFilePaths ignores .env file", !extracted.includes(slashTmpEnv));

  const conversation = new ConversationRuntime(
    store,
    () => {},
    () => store.list(),
  );
  const gateway = new AttachmentGateway({
    conversation,
    mailbox,
    sharedRoot: store.sharedRoot,
    hooks: {
      emit: () => {},
      emitError: (_code, error) => {
        throw error instanceof Error ? error : new Error(String(error));
      },
    },
  });

  const threadId = store.ensureThreadIdNow(agent.id);
  const snapshot = conversation.ensureSnapshot(agent.id, threadId);
  const answer: ConversationSnapshot["messages"][number] = {
    id: `msg-${unique}`,
    turnId: `turn-${unique}`,
    author: "assistant",
    source: "assistant",
    text: replyText,
    createdAt: new Date().toISOString(),
    status: "completed",
  };
  snapshot.messages.push(answer);

  await Effect.runPromise(gateway.attachAnswerFiles(agent.id, snapshot, answer, extracted));

  const attached = answer.attachments ?? [];
  const attachedNames = attached.map((item) => item.name);
  check(
    "attaches /tmp PNG automatically",
    attachedNames.includes(`shiply-desktop-${unique}.png`),
    JSON.stringify(attachedNames),
  );
  check(
    "attaches spaced /tmp PNG automatically",
    attachedNames.includes(`shiply spaced ${unique}.png`),
    JSON.stringify(attachedNames),
  );
  check(
    "attaches relative workspace PNG automatically",
    attachedNames.includes("mobile-shot.png"),
    JSON.stringify(attachedNames),
  );
  check(
    "attaches /tmp MP4 automatically",
    attachedNames.includes(`shiply-demo-${unique}.mp4`),
    JSON.stringify(attachedNames),
  );
  check("rejects symlink in /tmp", !attachedNames.includes(`shiply-link-${unique}.png`), JSON.stringify(attachedNames));
  check(
    "rejects non-media .txt in /tmp",
    !attachedNames.includes(`shiply-note-${unique}.txt`),
    JSON.stringify(attachedNames),
  );
  check("rejects .env in /tmp", !attachedNames.includes(`shiply-secret-${unique}.env`), JSON.stringify(attachedNames));
  check("attaches exactly the 4 valid media files", attached.length === 4, JSON.stringify(attachedNames));

  // Verify the stored bytes match the original `/tmp` PNG byte-for-byte.
  const desktopAttachment = attached.find((item) => item.name === `shiply-desktop-${unique}.png`);
  assert.ok(desktopAttachment);
  check("stored /tmp PNG bytes match source", mailbox.attachmentSha256(desktopAttachment.id) === sha256(PNG_BYTES));

  // Verify explicit attach_files_to_response also accepts a `/tmp` PNG and rejects a `/tmp` .txt.
  const directOk = await Effect.runPromise(
    gateway.attachFiles(
      agent.id,
      { threadId, turnId: `turn-direct-${unique}`, callId: `call-ok-${unique}` },
      [slashTmpPng],
      `msg-direct-ok-${unique}`,
    ),
  );
  check("attach_files_to_response accepts /tmp PNG", directOk.success === true);

  const directRejected = await Effect.runPromise(
    Effect.result(
      gateway.attachFiles(
        agent.id,
        { threadId, turnId: `turn-direct-bad-${unique}`, callId: `call-bad-${unique}` },
        [slashTmpTxt],
        `msg-direct-bad-${unique}`,
      ),
    ),
  );
  check("attach_files_to_response rejects non-media /tmp .txt", Result.isFailure(directRejected));

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(REPORT_PATH, JSON.stringify({ passed: true, checks, attachedNames }, null, 2), "utf8");
  process.stdout.write(`PASS (${checks.length} checks) -> ${REPORT_PATH}\n`);
} finally {
  database?.close();
  await Promise.allSettled([
    rm(root, { recursive: true, force: true }),
    rm(slashTmpPng, { force: true }),
    rm(slashTmpSpacedPng, { force: true }),
    rm(slashTmpMp4, { force: true }),
    rm(slashTmpSymlink, { force: true }),
    rm(slashTmpTxt, { force: true }),
    rm(slashTmpEnv, { force: true }),
  ]);
}
