// The phone's member conversation against the real direct-message store.
//
// A small adapter applies the host's access statuses, then the store reads and writes. The phone
// client decodes that JSON, marks the conversation read, and sends a reply. A server with no
// conversation route answers 404 and the client does not send. Nothing leaves this process.
// Run it with `bun scripts/mobile-member-conversation-e2e.ts`.
// Writes .openbot-build/mobile-member-conversation-e2e/report.json.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { DirectConversationPageAnchor, DirectMessage } from "@pokebots/contracts/ipc";
import { isNumber, isString } from "@pokebots/contracts/runtime-values";
import { sourceText } from "@pokebots/i18n/source";
import { remoteWorkspaceReadTimeout } from "@pokebots/team-client/remote-recovery";
import {
  type DirectHostRequest,
  directConversationPagePath,
  directFailure,
  directTypingFor,
  isDirectRequestError,
  markMemberRead,
  memberConversationBlock,
  readMemberConversationPage,
  sendMemberReply,
  visibleDirectSequence,
  withDirectMessage,
  withOlderPage,
} from "../apps/mobile/src/features/direct/model/member-conversation";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { PokebotsDatabase } from "../src/backend/pokebots-database";
import { TeamChatStore } from "../src/backend/team-chat-store";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mobile-member-conversation-e2e");
const SELF = "member-self";
const OTHER = "member-other";
const STRANGER = "member-stranger";

const root = mkdtempSync(join(tmpdir(), "pokebots-member-conversation-"));
const database = new PokebotsDatabase(root);
let passed = false;

try {
  await runCauseEffect(database.initialize());
  const store = new TeamChatStore(database);
  const open = adapter(
    store,
    new Map([
      [SELF, false],
      [OTHER, false],
    ]),
    true,
  );
  const seeded = seed(store, 3, "hello");
  const page = await readMemberConversationPage(open, OTHER);
  assert.equal(page.messages.length, 3);
  assert.equal(page.messages[0]?.text, "hello-0");
  assert.equal(page.messages[2]?.text, "hello-2");
  assert.equal(page.otherMemberId, OTHER);
  assert.equal(page.readState?.unreadCount, 3);
  assert.equal(page.readState?.firstUnreadMessageId, seeded[0]?.id);
  assert.equal(page.pageInfo.hasOlder, false);

  assert.ok(seeded[0] && seeded[2]);
  assert.equal(visibleDirectSequence(page, SELF, new Set([seeded[2].id]), 0), 0);
  assert.equal(visibleDirectSequence(page, SELF, new Set([seeded[0].id]), 0), seeded[0].sequence);
  const read = await markMemberRead(open, { memberId: OTHER, throughSequence: page.messages[2]?.sequence ?? 0 });
  assert.equal(read.unreadCount, 0);
  assert.equal(read.throughSequence, seeded[2]?.sequence);
  assert.equal(store.readThroughSequence(SELF, OTHER), seeded[2]?.sequence);

  const reply = await sendMemberReply(open, { memberId: OTHER, text: "  reply text  ", clientMessageId: "reply-1" });
  assert.equal(reply.text, "reply text");
  assert.equal(reply.senderMemberId, SELF);
  const afterReply = await readMemberConversationPage(open, OTHER);
  assert.equal(afterReply.messages.at(-1)?.id, "reply-1");
  const retried = await sendMemberReply(open, { memberId: OTHER, text: "reply text", clientMessageId: "reply-1" });
  assert.equal(retried.id, reply.id);
  const merged = withDirectMessage(
    page,
    { type: "team-direct-message", message: reply, memberIds: [reply.senderMemberId, reply.recipientMemberId] },
    SELF,
    OTHER,
  );
  assert.equal(merged?.messages.at(-1)?.id, "reply-1");
  assert.equal(visibleDirectSequence(afterReply, SELF, new Set([reply.id]), 0), read.throughSequence);
  assert.equal(
    withDirectMessage(
      afterReply,
      {
        type: "team-direct-message",
        message: { ...reply, id: "other-pair", senderMemberId: STRANGER, recipientMemberId: "member-else" },
        memberIds: [STRANGER, "member-else"],
      },
      SELF,
      OTHER,
    ),
    null,
  );
  assert.equal(
    withDirectMessage(
      afterReply,
      { type: "team-direct-message", message: reply, memberIds: [SELF, OTHER] },
      SELF,
      OTHER,
    ),
    afterReply,
  );

  seed(store, 60, "older");
  const latest = await readMemberConversationPage(open, OTHER);
  assert.equal(latest.messages.length, 50);
  assert.equal(latest.pageInfo.hasOlder, true);
  assert.ok(latest.pageInfo.olderCursor);
  const older = await readMemberConversationPage(open, OTHER, { type: "before", cursor: latest.pageInfo.olderCursor });
  assert.equal(older.messages.length, 14);
  assert.equal(older.messages[0]?.text, "hello-0");
  assert.equal(older.pageInfo.hasOlder, false);
  assert.equal(remoteWorkspaceReadTimeout("GET", directConversationPagePath(OTHER)), 15000);
  assert.equal(directFailure(403, {}).kind, "access");
  assert.equal(
    visibleDirectSequence(latest, SELF, new Set(latest.messages.map((item) => item.id)), 0),
    latest.readState?.throughSequence,
  );
  const mixed = { ...older, messages: older.messages.map((item) => ({ ...item, senderMemberId: "unrelated" })) };
  assert.equal(withOlderPage(latest, mixed, SELF), latest);
  const joined = withOlderPage(latest, older, SELF);
  assert.equal(joined.messages.length, 64);
  assert.equal(joined.messages[0]?.id, older.messages[0]?.id);
  assert.equal(joined.pageInfo.hasOlder, false);

  const before = store.readConversation(SELF, OTHER).messages.length;
  await assert.rejects(
    sendMemberReply(open, { memberId: SELF, text: "no", clientMessageId: "self-1" }),
    (error: unknown) => {
      assert.equal(isDirectRequestError(error) && error.failure.kind, "self");
      return true;
    },
  );
  const revoked = adapter(
    store,
    new Map([
      [SELF, false],
      [OTHER, true],
    ]),
    true,
  );
  await assert.rejects(
    sendMemberReply(revoked, { memberId: OTHER, text: "no", clientMessageId: "revoked-1" }),
    (error: unknown) => {
      assert.equal(isDirectRequestError(error) && error.failure.kind, "unavailable");
      return true;
    },
  );
  const closed = adapter(
    store,
    new Map([
      [SELF, false],
      [OTHER, false],
    ]),
    false,
  );
  await assert.rejects(readMemberConversationPage(closed, OTHER), (error: unknown) => {
    assert.equal(isDirectRequestError(error) && error.failure.kind, "unsupported");
    return true;
  });
  await assert.rejects(
    sendMemberReply(open, { memberId: OTHER, text: "   ", clientMessageId: "empty-1" }),
    (error: unknown) => {
      assert.equal(isDirectRequestError(error) && error.failure.kind, "invalid");
      return true;
    },
  );
  assert.equal(store.readConversation(SELF, OTHER).messages.length, before);

  assert.deepEqual(memberConversationBlock({ selfId: SELF, otherId: SELF, members: null }), {
    kind: "self",
    message: sourceText("error.team.directMessageSelf"),
  });
  assert.equal(
    memberConversationBlock({
      selfId: SELF,
      otherId: OTHER,
      members: [{ membershipId: OTHER, status: "revoked" }],
    })?.kind,
    "unavailable",
  );
  assert.equal(memberConversationBlock({ selfId: SELF, otherId: OTHER, members: null }), null);
  assert.equal(
    directTypingFor(
      { type: "team-direct-typing", senderMemberId: OTHER, recipientMemberId: SELF, typing: true },
      SELF,
      OTHER,
    ),
    true,
  );
  assert.equal(
    directTypingFor(
      { type: "team-direct-typing", senderMemberId: SELF, recipientMemberId: OTHER, typing: true },
      SELF,
      OTHER,
    ),
    null,
  );
  assert.equal(directFailure(404, { error: sourceText("error.team.routeNotFound") }).kind, "unsupported");
  assert.equal(directFailure(404, { error: sourceText("error.team.directRecipientUnavailable") }).kind, "unavailable");
  assert.equal(directFailure(403, { error: sourceText("error.host.teamAccessUnavailable") }).kind, "access");
  assert.equal(
    directFailure(400, {
      error: sourceText("error.backend.directMessageTooLong", { limit: INPUT_LIMITS.directMessageText }),
    }).kind,
    "invalid",
  );
  assert.match(directConversationPagePath(OTHER), /\/v1\/direct\/conversations\/member-other\/page\?limit=50$/);

  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, "report.json"),
    `${JSON.stringify(
      {
        passed: true,
        messages: before,
        older: older.messages.length,
        surface: "member conversation client -> TeamChatStore",
        transport: "local status adapter over the direct-message store; no network",
      },
      null,
      2,
    )}\n`,
  );
  passed = true;
} finally {
  database.close();
  rmSync(root, { recursive: true, force: true });
}

if (!passed) process.exit(1);

function seed(store: TeamChatStore, count: number, label: string): DirectMessage[] {
  const messages: DirectMessage[] = [];
  for (let index = 0; index < count; index += 1) {
    messages.push(
      store.sendMessage({
        clientMessageId: `${label}-${index}-${messages.length}`,
        senderMemberId: OTHER,
        recipientMemberId: SELF,
        text: `${label}-${index}`,
      }),
    );
  }
  return messages;
}

function adapter(store: TeamChatStore, members: Map<string, boolean>, supported: boolean): DirectHostRequest {
  return {
    async fetch(method, path, body) {
      if (!supported) return { status: 404, body: { error: sourceText("error.team.routeNotFound") } };
      const url = new URL(path, "http://member-conversation.local");
      if (method === "POST" && url.pathname === "/v1/direct/messages") {
        const memberId = stringField(body, "memberId");
        const refused = access(memberId, members);
        if (refused) return refused;
        try {
          return {
            status: 201,
            body: store.sendMessage({
              clientMessageId: stringField(body, "clientMessageId"),
              senderMemberId: SELF,
              recipientMemberId: memberId,
              text: stringField(body, "text"),
            }),
          };
        } catch (error) {
          return { status: 400, body: { error: error instanceof Error ? error.message : "" } };
        }
      }
      const match = url.pathname.match(/^\/v1\/direct\/conversations\/([^/]+)(?:\/(page|read))?$/);
      if (!match?.[1]) return { status: 404, body: { error: sourceText("error.team.routeNotFound") } };
      const memberId = decodeURIComponent(match[1]);
      const refused = access(memberId, members);
      if (refused) return refused;
      if (method === "POST" && match[2] === "read") {
        const throughSequence = body?.throughSequence;
        if (!isNumber(throughSequence))
          return { status: 400, body: { error: "Invalid direct-message read boundary." } };
        return { status: 200, body: store.markRead(SELF, memberId, throughSequence) };
      }
      if (method === "GET" && match[2] === "page") {
        return { status: 200, body: store.readConversationPage(SELF, memberId, anchor(url), limit(url)) };
      }
      return { status: 404, body: { error: sourceText("error.team.routeNotFound") } };
    },
  };
}

function access(otherId: string, members: Map<string, boolean>): { status: number; body: unknown } | null {
  if (SELF === otherId) return { status: 400, body: { error: sourceText("error.team.directMessageSelf") } };
  const senderDisabled = members.get(SELF);
  const recipientDisabled = members.get(otherId);
  if (senderDisabled === undefined || senderDisabled) {
    return { status: 403, body: { error: sourceText("error.host.teamAccessUnavailable") } };
  }
  if (recipientDisabled === undefined || recipientDisabled) {
    return { status: 404, body: { error: sourceText("error.team.directRecipientUnavailable") } };
  }
  return null;
}

function anchor(url: URL): DirectConversationPageAnchor {
  const before = url.searchParams.get("before");
  const around = url.searchParams.get("around");
  if (before && around) throw new Error("Choose one conversation page anchor.");
  if (before) return { type: "before", cursor: before };
  if (around) return { type: "around", messageId: around };
  return { type: "latest" };
}

function limit(url: URL): number {
  const raw = url.searchParams.get("limit");
  const value = raw === null ? 50 : Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 100)
    throw new Error("The conversation page limit must be between 1 and 100.");
  return value;
}

function stringField(body: { [key: string]: string | number } | undefined, field: string): string {
  const value = body?.[field];
  if (!isString(value)) throw new Error(`Invalid ${field}.`);
  return value;
}
