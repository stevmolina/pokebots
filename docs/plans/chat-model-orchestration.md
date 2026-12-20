# Plan: bots with many chats (Working, Settled, Lineage)

## 1. Goal

Each bot has many chats. The sidebar shows live chats in one **Working** section (T3 Code style), bots as plain **Grok rows**, and a collapsed **Settled** section. An agent's other chats live inside the bot (header switcher, Chats tab). Workers show as **Lineage** in their parent, never as sidebar rows. One word everywhere: **chat**.

Out of scope: machines as an agent property, Updates circle, Marketplace apps, visual token cleanup. Those are later plans.

## 2. Decisions (taken)

| Decision | Choice | Why |
|---|---|---|
| The hide verb | **Settle** (keep), mostly automatic | Already shipped; T3 uses it |
| Tasks page | **Retire** (remove from Go to; route stays for old links) | Working section covers it; its words contradict the sidebar |
| ⌘N | New chat with the current bot; ⌘⇧N new bot | Today ⌘N makes an agent |
| Snooze | Keep in host; remove from sidebar menus | Five hide mechanisms today |
| Lineage storage | Derive from existing rows if possible; a migration only if not | Migrations are irreversible |

## 3. The chat state rule (the contract every lane uses)

One pure function, shared by desktop, web and mobile. Lane A owns it; nobody else computes chat state.

```ts
type ChatState = "needsYou" | "working" | "doneUnread" | "quiet" | "settled";
// Order when several apply: needsYou > working > doneUnread > quiet > settled.
// needsYou: waiting for approval/input, failed, interrupted, limited (and not read since).
// working: a turn is running or queued, nothing pending from the user.
// doneUnread: last turn finished after the member last opened the chat.
// quiet: read, idle, not settled.
// settled: settlement says settled (user, idle, merged) or the task is closed (auto-archive).
function chatState(input: ChatStateInput): ChatState;
function workingSection(chats): Chat[];   // needsYou, working, doneUnread; newest change first
function settledSection(chats): Chat[];   // settled; newest first; paged 25
```

Today this logic lives in three places: `src/renderer/src/features/sidebar/custom-sidebar-thread-lanes.ts` (`useCustomSidebarThreadLanes`), `src/renderer/src/features/agent-threads/sidebar-agent-threads.ts` (`sidebarAgentThreads`), `src/renderer/src/features/agent-threads/conversation-threads.ts` (`sessionSettlement`), plus shelf rules in `packages/ui/src/features/sidebar/sidebar-thread-shelves.ts`. Home: a package that both the renderer and `apps/mobile` import (check `packages/team-client` first). Inputs come from data clients already receive: agent tasks (`packages/contracts/src/ipc-agent-tasks.ts`) and thread settlement (`packages/contracts/src/thread-settlement.ts`). No wire change.

## 4. Lanes

Each lane = one worker, one git worktree, one branch, one PR. A lane owns its files; it does not edit another lane's files. If it must, it asks the orchestrator. All lane workers run on Claude Opus.

| Lane | Pieces | Branch | Owns (files) | Starts | Finish line |
|---|---|---|---|---|---|
| A. Chat state | rule | `chat-state-rule` | new shared module; replace the 3 copies with calls to it | now | auto-merge |
| B. Lineage | lineage | `chat-lineage` | backend agent tasks/threads store, new team-protocol file, host route, `background-worker-items.ts`, Lineage UI in the details pane, "From {parent}" bar | now | auto-merge if no migration; PR for Steven if it adds a migration |
| C. Sidebar | Working section, bot rows, Settled, Settle, cleanup | `sidebar-working-settled` | `packages/ui/src/features/sidebar/*`, `src/renderer/src/features/sidebar/*`, `agent-threads/SidebarAgentThreads*`, sidebar CSS, shortcuts ⌘⇧S / ⌘Z | after A merges | auto-merge |
| D. Bot details | Chats tab + header switcher | `bot-chats-tab` | `packages/ui/src/features/conversation/threads/AgentSessions.tsx`, `AgentSettingsPanel.tsx` tabs, header chat switcher (`ConversationHeader.tsx` `ThreadMenu`) | after A merges | auto-merge |
| E. Phone app | same model on iPhone | `mobile-working-settled` | `apps/mobile/src/features/agents`, chat (sessions sections, tray), `servers/components/task-list-row.tsx` | after A merges | auto-merge (iPhone screenshots required) |
| F. Words | one noun "chat", fix Needs you/Done/Waiting/main, ⌘N | `chat-words` | `packages/i18n/src/messages/*` (15 languages), `docs/glossary.md` | after C, D, E merge | auto-merge |

Lane C details:

- Working section: T3 cards (bot face, chat title, live "Working 6s" / "Needs you" / blue dot, time). Hover: Settle, Stop. Hidden when empty.
- Bot rows: Grok rows (face, name, last line, time, unread dot). No tree lines, no hollow circles, no per-row "Done", no server icon unless two machines share a name. Main bot tile always shown (today hidden when shelves are on: `SidebarChat.tsx:566`).
- Settled: collapsed at the bottom with a count, 25 at a time.
- Settle: hover button, ⌘⇧S, right-click; ⌘Z undo for every settle (reuse the Settle all undo toast).
- One row menu for bots: Pin, Mark read, Move to, Agent settings…
- Delete: Pinned/Needs you/Working/Done/Snoozed shelves, the hover preview card (`SidebarAgentThreads.tsx` hover card), the old sidebar mode that never renders (`Sidebar.tsx` fallback branch: SidebarTopbar, SidebarSearch, SidebarViewSwitch, SidebarNav, lanes, waiting group) and their stories.
- Server setting text: "Close chats after N days".
- Tasks page: remove it from Go to; keep the route.

Lane B details:

- Today the worker link (`worker.parentThreadId` in `ipc-agent-tasks.ts:147`) exists only while the worker's turn runs; it becomes null after (`src/backend/agent-tasks/agent-tasks.test.ts:294-298`).
- First try to derive the parent from rows that already exist (the message that started the worker, mailbox delivery; see `agent-thread-store.ts` `replacementTime` and `mailbox-store.ts` worker delivery). Only if that fails, add migration `0069-...` with the data-preservation fixtures `src/backend/AGENTS.md` requires. Latest migration on main is `0068-hot-query-indexes`.
- New optional capability `agent-thread-lineage-v1` in `packages/contracts/src/team-protocol/`, host route in `src/main/team-api/`, clients hide Lineage when the host lacks it (joined servers rule).
- UI: in the parent's details pane, "Lineage · N running", then "Previous agents (N)" collapsed; in the child, a bar "From {parent chat}" with "Open parent". Composer tray: one row type, kept as "Ran N" after the turn.
- E2E: a script under `scripts/` that starts a worker through the Team API and checks the parent link after the turn ends (like `scripts/team-api-routes-e2e.ts`).

## 5. Timeline

t0: A and B start. t1 (A merged): C, D, E start. t2: F after C, D, E merge; B merges when ready. t3: orchestrator final check on desktop/web (and iPhone via limrun). Peak 4 workers (B, C, D, E).

## 6. Orchestrator setup

- Worktrees from `origin/main` after a fetch; run `bun install --frozen-lockfile` in each. C, D, E branch from main AFTER A merges.
- `TASKS.md` at the orchestrator's worktree root, one section per lane, ticked as work lands.
- Brief for each worker: the goal (1), the rule (3), its lane row and details, files it must not touch, checks (7), proof (8), finish line.
- Review: each PR goes through the ship skill (local auditor subagent; Greptile or CodeRabbit if available). The orchestrator reads the diff and opens the screenshots itself; a worker's claim is not proof.
- Merging: `gh pr merge <pr> --squash --auto -R stevmolina/pokebots`; one background `gh pr checks --watch`. Rebase on `origin/main` right before each push. Merge order: A, then B/C/D/E as they pass, then F. No AI co-author lines in commits or PRs.
- Two lanes need the same file: the orchestrator decides who edits it.
- Stop rules: a lane that fails CI 3 times or is stuck 30 minutes reports back with what failed; the orchestrator fixes small issues itself.

## 7. Checks per lane (AGENTS.md)

`bun run test:changed` (or `bun run test:desktop -- <file>`); one typecheck project (`typecheck:renderer` / `typecheck:node` / the mobile package typecheck only if mobile changed); `bun run check:paths <changed files>`; `bun run check:prepush` before each push; no full lint/typecheck/suites locally; release notes in `changelog.d/<branch>.md` (mobile: `apps/mobile/changelog.d/<branch>.md`); interface text only from `@pokebots/i18n` keys.

## 8. Proof per PR

Before/after screenshots of the real app (desktop 960 px and wide; web 390 px for C and D; iPhone for E). A 10-30 s recording for C (a chat going Working → Done → Settled → back) and B (worker in Lineage, "From" bar, open parent). PR body from `.github/PULL_REQUEST_TEMPLATE.md` with a `## Proof` section; model and harness named.

## 9. Done means

Sidebar: Working section, Grok bot rows, Settled at the bottom; no chat listed twice. Bot details: Chats tab by day with Settled; header switcher. Worker parents survive the turn; Lineage and "From" work on desktop, web and iPhone, hidden on hosts without the capability. One word "chat" in all 15 languages; ⌘N, ⌘⇧N, ⌘⇧S, ⌘Z work.

## 10. Risks

Migration loses data → prefer derived lineage; if a migration, fixtures for every shipped schema, PR held for Steven. Old clients (60-day window) → no wire meaning changes; lineage is an optional capability. Lanes C and F both edit sidebar strings → F only after C merges. Mobile/desktop drift → both call the same `chatState` from lane A. Upstream sync → fork migrations 0066-0068 already collide with upstream numbers; do not renumber.
