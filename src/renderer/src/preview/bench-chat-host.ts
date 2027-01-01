import type { AgentEvent, ConversationMessage, ConversationPage, TeamRealtimeEvent } from "@pokebots/contracts/ipc";
import { requireFixture, STORY_AGENT_SUMMARIES } from "./fixtures";
import { createMockPokebots, type MockPokebotsControls } from "./mock-pokebots";

/**
 * The host of the `chat` phase of `bun run perf:web` (`scripts/web-client-perf-chat.ts`): many agents,
 * each with a long chat, behind a simulated link. The text of each message starts with a mark of its chat
 * and its number, so the script can find in the page which chat and which version a person can read.
 */
export interface ChatBenchOptions {
  agents: number;
  /** The characters of each seeded message. A page has 50 messages. */
  messageCharacters: number;
  /** `markdown` gives the agent long answers with headings, lists, code and a table, and the user short questions. */
  content: "plain" | "markdown";
  /** The simulated link. A round trip of 0 and no rate give each reply at once. */
  roundTripMs: number;
  bitsPerSecond: number;
}

const SEEDED_MESSAGES = 60;
/**
 * Old enough that the list folds the opened chats as settled. The list of recent chats changes its order
 * and its length with each open, and a row that moves under the mouse button loses the click.
 */
const START = Date.now() - 60 * 24 * 3_600_000;
/** The method, the path and the headers of a request, and the frame of a reply. */
const FRAME_BYTES = 250;
const QUIET_MS = 400;
/** The most messages of a preview, as the host has it. */
const PREVIEW_MESSAGES = 24;

/** The same words on each run. Real text compresses less than one repeated sentence. */
function createWords(): () => string {
  let seed = 20_261_228;
  const random = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  };
  const syllables = ["ka", "lo", "mi", "ter", "san", "vel", "do", "pri", "un", "est", "or", "ga", "fi", "re", "ent"];
  const vocabulary = Array.from({ length: 2_000 }, () =>
    Array.from({ length: 1 + Math.floor(random() * 3) }, () => syllables[Math.floor(random() * syllables.length)]).join(
      "",
    ),
  );
  return () => vocabulary[Math.floor(random() * vocabulary.length)] ?? "word";
}

async function compressedBytes(text: string): Promise<number> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

/** One queue in each direction, as the bridge of `scripts/team-protocol-v10-e2e.ts --slow-link` has. */
function createLink({ roundTripMs, bitsPerSecond }: ChatBenchOptions) {
  const shaped = roundTripMs > 0;
  const bytesPerMs = bitsPerSecond / 8_000;
  const freeAt = { up: 0, down: 0 };
  const traffic = { requests: 0, receivedBytes: 0 };
  let running = 0;
  /** Settles when the last answer of the fast channel is on the link. */
  let overtaking: Promise<void> = Promise.resolve();
  let lastActivity = performance.now();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const cross = async (direction: "up" | "down", bytes: number) => {
    const now = performance.now();
    freeAt[direction] = Math.max(now, freeAt[direction]) + bytes / bytesPerMs;
    await sleep(freeAt[direction] + roundTripMs / 2 - now);
  };
  let events = Promise.resolve();
  return {
    traffic,
    /**
     * `fast`: an answer of the interactive channel. In the app it goes between the parts of a large answer
     * that left first. This link sends whole answers, so an answer that follows waits for the fast one.
     */
    async call<T>(args: readonly string[], result: PromiseLike<T>, fast: boolean): Promise<T> {
      running += 1;
      traffic.requests += 1;
      const waitsFor = overtaking;
      const onLink = Promise.withResolvers<void>();
      if (fast) overtaking = onLink.promise;
      try {
        if (!shaped) return await result;
        await cross("up", FRAME_BYTES + (JSON.stringify(args)?.length ?? 0));
        const value = await result;
        const bytes = FRAME_BYTES + (await compressedBytes(JSON.stringify(value) ?? ""));
        traffic.receivedBytes += bytes;
        if (!fast) await waitsFor;
        const arrival = cross("down", bytes);
        onLink.resolve();
        await arrival;
        return value;
      } finally {
        onLink.resolve();
        running -= 1;
        lastActivity = performance.now();
      }
    },
    /** Events keep their order. */
    event(event: AgentEvent | TeamRealtimeEvent, deliver: () => void): void {
      if (!shaped) {
        deliver();
        return;
      }
      const arrival = cross("down", FRAME_BYTES + JSON.stringify(event).length);
      events = events.then(() => arrival).then(deliver);
    },
    async idle(): Promise<void> {
      while (running > 0 || performance.now() - lastActivity < QUIET_MS) await sleep(20);
    },
  };
}

const has = <T extends object>(target: T, key: PropertyKey): key is keyof T => key in target;

/** The same object, whose asynchronous methods answer over the link. Nested groups of methods too. */
function overLink<T extends object>(target: T, link: ReturnType<typeof createLink>, fast = false): T {
  return new Proxy(target, {
    get(object, key) {
      if (!has(object, key)) return undefined;
      const value = object[key];
      if (typeof value === "function")
        return (...args: readonly string[]) => {
          const result = value.apply(object, args);
          return result instanceof Promise ? link.call(args, result, fast) : result;
        };
      return typeof value === "object" && value !== null && !Array.isArray(value) ? overLink(value, link, fast) : value;
    },
  });
}

const padded = (value: number, length: number) => String(value).padStart(length, "0");

export function createChatBenchHost(options: ChatBenchOptions) {
  const word = createWords();
  const template = requireFixture(STORY_AGENT_SUMMARIES[0], "The bench needs an agent.");
  const agents = Array.from({ length: options.agents }, (_, index) => ({
    ...template,
    id: `bench-${padded(index, 2)}`,
    threadId: `thread-bench-${padded(index, 2)}`,
    name: `Bench ${padded(index, 2)}`,
    title: "Long chat",
    preview: "Long chat",
    avatarSeed: `bench-${index}`,
    updatedAt: new Date(START - index * 60_000).toISOString(),
  }));
  const text = (mark: string, characters: number) => {
    let body = `${mark}. `;
    while (body.length < characters) body += `${word()} `;
    // The end too: the chat opens at its end, and one large message is taller than the window.
    return `${body}${mark}.`;
  };
  const words = (count: number) => Array.from({ length: count }, word).join(" ");
  /** One section of an answer, as agents write them. The parts take turns, so each answer has all of them. */
  const section = (part: number): string => {
    if (part % 4 === 0)
      return `## ${words(4)}\n\n${words(18)} **${words(2)}** ${words(12)} \`${word()}\` ${words(8)}.\n\n`;
    if (part % 4 === 1)
      return `${Array.from({ length: 5 }, () => `- **${word()}**: ${words(9)} \`${word()}.ts\``).join("\n")}\n\n`;
    if (part % 4 === 2)
      return `\`\`\`ts\n${Array.from({ length: 9 }, (_, line) => `  const ${word()}${line} = await ${word()}("${word()}", { limit: ${line} });`).join("\n")}\n\`\`\`\n\n`;
    return `| ${word()} | ${word()} | ${word()} |\n| --- | --- | ---: |\n${Array.from({ length: 4 }, (_, row) => `| ${words(2)} | ${words(3)} | ${row} |`).join("\n")}\n\n`;
  };
  const answer = (mark: string, characters: number) => {
    let body = `${mark}. `;
    for (let part = 0; body.length < characters; part += 1) body += section(part);
    return `${body}${mark}.`;
  };
  let sent = 0;
  const message = (index: number, mark: string): ConversationMessage => {
    const number = sent++;
    const user = number % 2 === 0;
    return {
      id: `bench-message-${index}-${number}`,
      turnId: `bench-turn-${index}-${number}`,
      author: user ? "user" : "assistant",
      source: user ? "user" : "assistant",
      text:
        options.content === "plain"
          ? text(mark, options.messageCharacters)
          : user
            ? text(mark, 120)
            : answer(mark, options.messageCharacters),
      createdAt: new Date(START + number * 1_000).toISOString(),
      status: "completed",
    };
  };
  const mock: MockPokebotsControls = createMockPokebots({
    agents,
    channels: [],
    snapshots: Object.fromEntries(
      agents.map((agent, index) => [
        agent.id,
        {
          agentId: agent.id,
          threadId: agent.threadId,
          activeTurnId: null,
          revision: 1,
          messages: Array.from({ length: SEEDED_MESSAGES }, (_, number) =>
            message(index, `C${padded(index, 2)}-seed-${number}`),
          ),
        },
      ]),
    ),
  });
  const link = createLink(options);
  const agentId = (index: number) => requireFixture(agents[index], `No chat ${index}.`).id;
  /** The chats whose page the host sent, with the last page: a client that keeps chats has it. */
  const servedPages = new Map<string, ConversationPage>();
  /** True while the host changes a chat and the client gets no event, as while it was not connected. */
  let silent = false;
  const received: Record<string, number> = {};
  /** When the client got the first full page of each chat. */
  const fullPages: Record<string, number> = {};
  let nextReply = 0;

  /** Runs `deliver` when the event has crossed the link, and notes when its text came. */
  function deliverEvent(event: AgentEvent | TeamRealtimeEvent, deliver: () => void): void {
    if (silent) return;
    link.event(event, () => {
      if (event.type === "conversation-delta") {
        const mark = /R\d+-\d+/u.exec(event.delta)?.[0];
        if (mark) received[mark] = performance.now();
      }
      deliver();
    });
  }

  /**
   * The newest messages that fit `bytes` on the link, as `src/main/team-api/conversation-preview.ts` gives
   * them. No message of this host is larger than a preview.
   */
  async function preview(id: string, bytes: number): Promise<ConversationPage> {
    const page = await mock.api.agent.readConversationPage({
      agentId: id,
      limit: PREVIEW_MESSAGES,
      anchor: { type: "latest" },
    });
    const newest = (count: number): ConversationPage => ({
      ...page,
      messages: page.messages.slice(-count),
      pageInfo: { hasOlder: true, olderCursor: "bench-preview" },
      preview: { partial: null, trimmed: [] },
    });
    let low = 1;
    let high = page.messages.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (FRAME_BYTES + (await compressedBytes(JSON.stringify(newest(middle)))) <= bytes) low = middle;
      else high = middle - 1;
    }
    return newest(low);
  }

  return {
    mock,
    link,
    servedPages,
    preview,
    /** Notes a latest page once the client has it. */
    noteFullPage(id: string, page: ConversationPage): void {
      servedPages.set(id, page);
      const agent = agents.findIndex((candidate) => candidate.id === id);
      fullPages[agent] ??= performance.now();
    },
    deliverEvent,
    overLink: <T extends object>(target: T, fast?: boolean) => overLink(target, link, fast),
    driver: {
      agents: agents.map((agent, index) => ({ name: agent.name, mark: `C${padded(index, 2)}-` })),
      traffic: link.traffic,
      received,
      fullPages,
      idle: link.idle,
      wasServed: (index: number) => servedPages.has(agentId(index)),
      /** Adds one message to a chat on the host only, and returns its mark. The next read has it. */
      append(index: number): string {
        const mark = `C${padded(index, 2)}-new-${padded(sent, 6)}`;
        silent = true;
        try {
          mock.updateConversationSnapshot(agentId(index), (snapshot) => {
            snapshot.messages = [...snapshot.messages, message(index, mark)];
          });
        } finally {
          silent = false;
        }
        return mark;
      },
      /** Streams one reply of `chunks` parts, `gapMs` apart. Each part has its own mark. Returns the marks. */
      async reply(index: number, chunks: number, gapMs: number): Promise<string[]> {
        const id = agentId(index);
        const threadId = requireFixture(agents[index], `No chat ${index}.`).threadId;
        const reply = nextReply++;
        const turnId = `bench-reply-${reply}`;
        const messageId = `${turnId}-message`;
        const createdAt = new Date().toISOString();
        const marks: string[] = [];
        mock.emitAgentEvent({ type: "turn-started", agentId: id, threadId, turnId });
        const message = {
          id: messageId,
          turnId,
          author: "assistant",
          source: "assistant",
          itemType: "final_answer",
          text: "",
          createdAt,
          status: "streaming",
        } satisfies ConversationMessage;
        // As a host, which saves each part before it sends it: a page read during the stream has the text so far.
        mock.updateConversationSnapshot(id, (snapshot) => {
          snapshot.activeTurnId = turnId;
          snapshot.messages = [...snapshot.messages, message];
        });
        let body = "";
        for (let chunk = 0; chunk < chunks; chunk += 1) {
          const mark = `R${padded(reply, 3)}-${padded(chunk, 3)}`;
          marks.push(mark);
          const delta = `${mark} ${word()} ${word()} `;
          body += delta;
          // As a current host does, the text event names the type of its message.
          mock.emitConversationDelta({
            agentId: id,
            threadId,
            turnId,
            messageId,
            delta,
            createdAt,
            itemType: "final_answer",
          });
          await new Promise<void>((resolve) => setTimeout(resolve, gapMs));
        }
        mock.updateConversationSnapshot(id, (snapshot) => {
          snapshot.activeTurnId = null;
          snapshot.messages = [
            ...snapshot.messages.filter((entry) => entry.id !== messageId),
            { ...message, text: body, status: "completed" },
          ];
        });
        mock.emitAgentEvent({ type: "turn-completed", agentId: id, threadId, turnId, status: "completed" });
        return marks;
      },
    },
  };
}
