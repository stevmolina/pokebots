import { homedir } from "node:os";
import { basename } from "node:path";
import { isString } from "@pokebots/contracts/runtime-values";
import { canonicalToolNamespace, TOOL_NAMESPACE } from "@pokebots/contracts/tool-names";
import { sourceText } from "@pokebots/i18n/source";
import { redactText } from "@pokebots/logging";
import { bridgedToolName, getArray, getRecord, getString, isRecord, type ThreadItem } from "../protocol";

/** The longest path, query or name that a step label quotes. A label is one short line. */
const QUOTE_LIMIT = 48;
/**
 * A shell wrapper in front of the real command, such as Codex's `/bin/zsh -lc '…'`. Only the first
 * program counts, so the opening quote goes and the rest stays, also when the quotes are mixed.
 */
const SHELL_WRAPPER = /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+['"]?/u;
/** Words in front of a command that do not say what it does. */
const PREFIX_WORDS = new Set(["sudo", "time", "nice", "command", "exec", "env", "nohup", "timeout"]);
const READ_PROGRAMS = new Set(["cat", "head", "tail", "less", "more", "bat", "sed", "awk", "jq", "wc", "file", "stat"]);
const LIST_PROGRAMS = new Set(["ls", "find", "fd", "tree", "mdfind", "locate"]);
const SEARCH_PROGRAMS = new Set(["rg", "grep", "ag", "ack", "git-grep"]);
const PROCESS_PROGRAMS = new Set(["ps", "top", "htop", "lsof", "pgrep", "vm_stat", "iostat", "uptime", "pmset"]);
const TEST_PROGRAMS = new Set(["vitest", "jest", "mocha", "ava", "tap", "pytest", "ctest", "rspec", "phpunit"]);
const PACKAGE_MANAGERS = new Set(["bun", "npm", "pnpm", "yarn"]);
const PACKAGE_EXECUTORS = new Set(["bunx", "npx"]);
const GIT_READ_COMMANDS = new Set(["status", "log", "diff", "show", "blame"]);

/**
 * A short label of a running tool step, written from what the step does: "Reading main.ts…",
 * "Measuring folder sizes…", "Running sqlite3…". The model's own label is better and comes first;
 * this is for providers that send none, such as Codex and the ACP agents. Null when the step says
 * too little, so the caller keeps its general text.
 *
 * A path, query or host can hold a secret, so each one is redacted and shortened. A path in the
 * home folder starts with `~`.
 */
export function stepLabel(item: ThreadItem): string | null {
  const actions = codexActionLabel(item);
  if (actions) return actions;
  const integration = integrationLabel(item);
  if (integration) return integration;
  const type = item.type.toLowerCase();
  const name = (getString(item, "name") ?? "").toLowerCase();
  const query = getString(item, "query") ?? getString(item, "pattern");
  if (query && (type === "websearch" || name === "websearch"))
    return sourceText("status.agent.webSearching", { query: quote(query) });
  const searched = webSearchQuery(item);
  if (searched) return sourceText("status.agent.webSearching", { query: quote(searched) });
  const url = getString(item, "url");
  const host = url ? urlHost(url) : null;
  if (host) return sourceText("status.agent.urlFetching", { host });
  const path = getString(item, "path");
  if (path && name === "read") return sourceText("status.agent.fileReading", { name: fileName(path) });
  if (query && (name === "grep" || name === "glob"))
    return sourceText("status.agent.textSearching", { query: quote(query) });
  const command = shellCommand(item);
  const parsed = command && firstProgram(command);
  return parsed ? programLabel(parsed.program, parsed.args) : null;
}

/** Classifies commands from their program and arguments, without reading the step title. */
export function shellStepActivity(item: ThreadItem): "testing" | "running" | "searching" | "reading" | "editing" {
  const action = getArray(item, "commandActions").find(isRecord)?.type;
  const command = shellCommand(item, true);
  const parsed = command && firstProgram(command);
  const program = parsed ? parsed.program : "";
  const args = parsed ? parsed.args.map((word) => word.replace(/^['"]+|['"]+$/gu, "")) : [];
  if (runsTests(program, args)) return "testing";
  if (action === "search" || SEARCH_PROGRAMS.has(program) || LIST_PROGRAMS.has(program)) return "searching";
  if (program === "sed" && args.some((arg) => /^-i|^--in-place/u.test(arg))) return "editing";
  if (
    action === "read" ||
    action === "listFiles" ||
    READ_PROGRAMS.has(program) ||
    (program === "git" && GIT_READ_COMMANDS.has(args[0] ?? ""))
  )
    return "reading";
  return "running";
}

function runsTests(program: string, args: string[]): boolean {
  const [first, second] = args;
  if (TEST_PROGRAMS.has(program)) return true;
  if (PACKAGE_EXECUTORS.has(program)) return invokesTestRunner(first, second);
  if (PACKAGE_MANAGERS.has(program)) {
    if (first === "exec" || first === "dlx" || first === "x") return invokesTestRunner(second, args[2]);
    const script = first === "run" ? second : first;
    return script !== undefined && /^test(?::[\w-]+)*$/u.test(script);
  }
  if (/^python(?:3(?:\.\d+)?)?$/u.test(program) && first === "-m") return second === "pytest" || second === "unittest";
  if (program === "node") return first === "--test";
  if (program === "uv" && first === "run") return invokesTestRunner(second, args[2]);
  return (
    ["cargo", "go", "swift", "dotnet", "mix", "gradle", "gradlew", "mvn", "playwright"].includes(program) &&
    first === "test"
  );
}

function invokesTestRunner(program: string | undefined, firstArg: string | undefined): boolean {
  return TEST_PROGRAMS.has(program ?? "") || (program === "playwright" && firstArg === "test");
}

/** The MCP server names of Second Brain and Rooms. A provider can write `second-brain` as `second_brain`. */
const BRAIN_SERVERS = new Set(["second-brain", "second_brain"]);
const ROOMS_SERVERS = new Set(["rooms"]);
const BRAIN_SEARCH_TOOLS = new Set(["search", "context", "search_sessions"]);
const BRAIN_WRITE_TOOLS = new Set(["remember", "update_fact", "save_to_brain", "add_file", "forget"]);
const ROOMS_READ_TOOLS = new Set(["read", "room_resume"]);
const ROOMS_LISTEN_TOOLS = new Set(["wait", "listen_token"]);

/**
 * The server and tool of an MCP call, and where its arguments are: a Claude `mcp__<server>__<tool>`
 * call keeps its target fields, such as `query` and `room`, on the item; a Codex or ACP MCP item
 * keeps them in `arguments`.
 */
function mcpCall(item: ThreadItem): { server: string; tool: string; input: unknown } | null {
  if (item.type === "toolCall") {
    const name = /^mcp__(.+?)__([^_].*)$/u.exec(getString(item, "name") ?? "");
    return name?.[1] && name[2] ? { server: canonicalToolNamespace(name[1]), tool: name[2], input: item } : null;
  }
  if (item.type !== "mcpToolCall" && item.type !== "dynamicToolCall") return null;
  const server = getString(item, "server") ?? getString(item, "namespace");
  const tool = getString(item, "tool");
  return server && tool ? { server: canonicalToolNamespace(server), tool, input: getRecord(item, "arguments") } : null;
}

/** A Rooms room id, such as `r_71zrs7cv5b`. A label names a room only by its name, never by its id. */
const ROOM_ID = /^r_[A-Za-z0-9]+$/u;
/** The Agent Computer tools, which an agent runs directly or through `tool_call`. */
const COMPUTER_TOOLS = new Set(["computer_list", "computer_start"]);

/**
 * A Second Brain, Rooms or Agent Computer step: "Searching the brain for “pricing”…", "Posting in
 * the room launch…". The chat recognizes these lines and draws them as chips. Null for any other step.
 */
function integrationLabel(item: ThreadItem): string | null {
  const computer = computerTool(item);
  if (computer === "computer_list") return sourceText("status.agent.computersChecking");
  if (computer === "computer_start") return sourceText("status.agent.computerStarting");
  const call = mcpCall(item);
  if (!call) return null;
  const text = (key: string) => {
    const value = getString(call.input, key)?.trim();
    return value ? quote(value) : null;
  };
  if (BRAIN_SERVERS.has(call.server)) {
    if (BRAIN_SEARCH_TOOLS.has(call.tool)) {
      const query = text("query") ?? text("question");
      return query
        ? sourceText("status.agent.brainSearching", { query })
        : sourceText("status.agent.brainSearchingUnnamed");
    }
    if (BRAIN_WRITE_TOOLS.has(call.tool)) return sourceText("status.agent.brainSaving");
    return sourceText("status.agent.brainReading");
  }
  if (ROOMS_SERVERS.has(call.server)) {
    // The arguments often hold only the room's id. The id means nothing to the user, so it goes. A
    // Claude item keeps its arguments on the item, so its `name` is the tool's name, not a room's.
    const room = [text("room_name"), text("room"), text("room_id")].find(
      (value) => value !== null && !ROOM_ID.test(value),
    );
    if (call.tool === "send")
      return room ? sourceText("status.agent.roomPosting", { room }) : sourceText("status.agent.roomPostingUnnamed");
    if (ROOMS_LISTEN_TOOLS.has(call.tool))
      return room ? sourceText("status.agent.roomListening", { room }) : sourceText("status.agent.roomsWorking");
    if (ROOMS_READ_TOOLS.has(call.tool))
      return room ? sourceText("status.agent.roomReading", { room }) : sourceText("status.agent.roomReadingUnnamed");
    if (call.tool === "rooms_list") return sourceText("status.agent.roomsReading");
    return sourceText("status.agent.roomsWorking");
  }
  return null;
}

/** The Agent Computer tool of a step: a direct Pokebots tool call, or one through `tool_call`. */
function computerTool(item: ThreadItem): string | null {
  const bridged = bridgedToolName(item);
  const call = bridged ? null : mcpCall(item);
  const tool = bridged?.startsWith(`${TOOL_NAMESPACE}.`)
    ? bridged.slice(TOOL_NAMESPACE.length + 1)
    : call?.server === TOOL_NAMESPACE
      ? call.tool
      : null;
  return tool && COMPUTER_TOOLS.has(tool) ? tool : null;
}

/** The query of a `pokebots.web_search` call. Agents find the tool in the catalog and run it with `tool_call`. */
function webSearchQuery(item: ThreadItem): string | null {
  if (bridgedToolName(item) !== `${TOOL_NAMESPACE}.web_search`) return null;
  return getString(getRecord(getRecord(item, "arguments"), "arguments"), "query");
}

/** Codex parses its own commands into actions: a read, a file list or a search. */
function codexActionLabel(item: ThreadItem): string | null {
  if (item.type !== "commandExecution") return null;
  const action = getArray(item, "commandActions").find(isRecord);
  if (!action) return null;
  const path = getString(action, "path");
  switch (action.type) {
    case "read": {
      const name = getString(action, "name") ?? path;
      return name ? sourceText("status.agent.fileReading", { name: fileName(name) }) : null;
    }
    case "listFiles":
      return path
        ? sourceText("status.agent.filesListing", { path: shownPath(path) })
        : sourceText("status.agent.filesLooking");
    case "search": {
      const query = getString(action, "query");
      return query ? sourceText("status.agent.textSearching", { query: quote(query) }) : null;
    }
    default:
      return null;
  }
}

/** The shell command of a step: a Codex command, a Claude `Bash` call, or an ACP `execute` tool. */
function shellCommand(item: ThreadItem, includeDynamic = false): string | null {
  const command = getString(item, "command");
  if (command) return command;
  const tool = getString(item, "tool");
  if (getString(item, "toolKind") !== "execute" && !(includeDynamic && (tool === "bash" || tool === "powershell")))
    return null;
  const input = getRecord(item, "arguments");
  const value = input?.command ?? input?.cmd;
  if (isString(value)) return value;
  return Array.isArray(value) && value.every(isString) ? value.join(" ") : null;
}

/** The first real program in a command line, such as `du` in `cd ~ && du -sh * | sort -h`. */
function firstProgram(line: string): { program: string; args: string[] } | null {
  const command = line.trim().replace(SHELL_WRAPPER, "");
  for (const part of command.split(/&&|\|\||;|\n/u)) {
    const words = (part.split("|")[0] ?? "").trim().split(/\s+/u);
    while (words.length > 0 && (PREFIX_WORDS.has(words[0] ?? "") || /^[A-Z_][A-Z0-9_]*=/u.test(words[0] ?? "")))
      words.shift();
    const program = basename((words[0] ?? "").replace(/['"]+$/u, ""));
    if (!program || program === "cd" || program === "export" || program === "set" || program === "source") continue;
    return { program, args: words.slice(1) };
  }
  return null;
}

function programLabel(program: string, args: string[]): string {
  if (program === "du") return sourceText("status.agent.folderSizesMeasuring");
  if (program === "df") return sourceText("status.agent.diskSpaceChecking");
  if (PROCESS_PROGRAMS.has(program)) return sourceText("status.agent.processesChecking");
  if (SEARCH_PROGRAMS.has(program)) return sourceText("status.agent.filesSearchingText");
  if (LIST_PROGRAMS.has(program)) {
    const path = args.find((arg) => !arg.startsWith("-"));
    return path && program !== "find"
      ? sourceText("status.agent.filesListing", { path: shownPath(path) })
      : sourceText("status.agent.filesLooking");
  }
  if (READ_PROGRAMS.has(program)) {
    const path = args.filter((arg) => !arg.startsWith("-") && /[./]/u.test(arg)).at(-1);
    return path
      ? sourceText("status.agent.fileReading", { name: fileName(path) })
      : sourceText("status.agent.filesReading");
  }
  if (program === "git") {
    const sub = args.find((arg) => !arg.startsWith("-"));
    return sub && ["status", "log", "diff", "show", "blame", "branch"].includes(sub)
      ? sourceText("status.agent.gitChecking")
      : sourceText("status.agent.commandRunning", { program: "git" });
  }
  if (program === "curl" || program === "wget") {
    const host = args.map(urlHost).find(isString);
    return host
      ? sourceText("status.agent.urlFetching", { host })
      : sourceText("status.agent.commandRunning", { program });
  }
  return sourceText("status.agent.commandRunning", { program: quote(program) });
}

function urlHost(value: string): string | null {
  try {
    const url = new URL(value.replace(/^['"]|['"]$/gu, ""));
    return url.protocol === "http:" || url.protocol === "https:" ? url.hostname : null;
  } catch {
    return null;
  }
}

/** The last part of a path, for a file name. */
function fileName(path: string): string {
  return quote(basename(path.replace(/^['"]|['"]$/gu, "")) || path);
}

/** A path with the home folder as `~`. */
function shownPath(path: string): string {
  const home = homedir();
  const clean = path.replace(/^['"]|['"]$/gu, "");
  return quote(clean === home ? "~" : clean.startsWith(`${home}/`) ? `~${clean.slice(home.length)}` : clean);
}

function quote(value: string): string {
  const redacted = redactText(value.trim());
  return redacted.length > QUOTE_LIMIT ? `${redacted.slice(0, QUOTE_LIMIT - 1)}…` : redacted;
}
