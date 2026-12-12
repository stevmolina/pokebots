import type { BrainRequest, BrainResponse } from "@pokebots/contracts/brain";
import {
  ArrowLeft,
  Brain,
  Button,
  ChevronDown,
  ChevronRight,
  ConfirmDialog,
  Dialog,
  Download,
  ExternalLink,
  FileText,
  Input,
  MessageSquare,
  NativeSelect,
  Pencil,
  Plus,
  Search,
  SlidingTabs,
  Spinner,
  Textarea,
  Trash2,
  Upload,
} from "@pokebots/ui";
import { MarkdownFilePreview } from "@pokebots/ui/features/conversation/MarkdownFilePreview";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createStore, For, Match, onCleanup, onSettled, Show, Switch } from "solid-js";
import "./brain.css";

type BrainTab = "facts" | "pages" | "files" | "chats";
type EditMode = "remember" | "fix" | "forget" | "upload";
type BrainDetail =
  | { kind: "claim"; data: BrainResponse }
  | { kind: "page"; path: string; data: BrainResponse }
  | { kind: "file"; path: string; data: BrainResponse }
  | { kind: "chat"; data: BrainResponse };
interface BrainResult {
  kind: "proposed" | "committed" | "saved";
  url: string | null;
}

export interface BrainPanelProps {
  request: (input: BrainRequest) => Promise<BrainResponse>;
  connectionId: string | null;
  accountControls?: JSX.Element;
  onConnect: () => void;
  onOpenLink: (url: string) => void;
}
interface BrainPanelState {
  brains: NonNullable<BrainResponse["brains"]>;
  brainsLoaded: boolean;
  brain: string;
  tab: BrainTab;
  query: string;
  list: BrainResponse;
  trail: BrainDetail[];
  busy: boolean;
  saving: boolean;
  error: string;
  result: BrainResult | null;
  editor: EditMode | null;
  discard: boolean;
  text: string;
  pagePath: string;
  topics: string[];
  accountOpen: boolean;
}

/** The host JSON body limit is 1 MiB and base64 adds a third, so a file stays under 512 KB. */
const FILE_LIMIT = 512 * 1024;
const TABS: readonly BrainTab[] = ["facts", "pages", "files", "chats"];

const isTab = (value: string): value is BrainTab => TABS.some((tab) => tab === value);
const pageName = (path: string) => (path.split("/").pop() ?? "").replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "") || "file";

export function BrainUpdateRequired(props: { canUpdate: boolean }) {
  const { t } = useText();
  return (
    <section class="brain-panel">
      <div class="brain-empty">
        <Brain aria-hidden="true" />
        <h1>{t("brain.title")}</h1>
        <p>{props.canUpdate ? t("brain.updateRequired") : t("brain.updateRequiredMember")}</p>
      </div>
    </section>
  );
}

export function BrainPanel(props: BrainPanelProps) {
  const { t, format, errorMessage } = useText();
  const [state, setState] = createStore<BrainPanelState>({
    brains: [],
    brainsLoaded: false,
    brain: "",
    tab: "facts",
    query: "",
    list: {},
    trail: [],
    busy: false,
    saving: false,
    error: "",
    result: null,
    editor: null,
    discard: false,
    text: "",
    pagePath: "",
    topics: [],
    accountOpen: false,
  });
  // A late answer must not fill a screen the person has left: reads keep the newest answer only,
  // and a brain switch or a close drops every answer that is still on its way.
  let readGeneration = 0;
  let scopeGeneration = 0;
  let pendingFile: File | undefined;
  let panel: HTMLElement | undefined;
  let fileInput: HTMLInputElement | undefined;
  onCleanup(() => {
    readGeneration++;
    scopeGeneration++;
    pendingFile = undefined;
  });

  const scope = () => ({ mcpServerId: props.connectionId ?? "", brain: state.brain });
  const detail = (): BrainDetail | undefined => state.trail[state.trail.length - 1];
  const claimView = () => {
    const row = detail();
    return row?.kind === "claim" ? row.data : undefined;
  };
  const readerView = () => {
    const row = detail();
    return row?.kind === "page" || row?.kind === "file" ? row : undefined;
  };
  const chatView = () => {
    const row = detail();
    return row?.kind === "chat" ? row.data : undefined;
  };
  const day = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : format.date(date, { dateStyle: "medium", timeZone: "UTC" });
  };

  async function read<T>(task: () => Promise<T>): Promise<T | undefined> {
    const current = ++readGeneration;
    setState((draft) => {
      Object.assign(draft, { busy: true, error: "" });
    });
    try {
      const value = await task();
      return current === readGeneration ? value : undefined;
    } catch (error) {
      if (current === readGeneration)
        setState((draft) => {
          draft.error = errorMessage(error, t("brain.failed"));
        });
      return undefined;
    } finally {
      if (current === readGeneration)
        setState((draft) => {
          draft.busy = false;
        });
    }
  }
  async function write(input: BrainRequest): Promise<BrainResponse | undefined> {
    const current = scopeGeneration;
    setState((draft) => {
      Object.assign(draft, { saving: true, error: "", result: null });
    });
    try {
      const value = await props.request(input);
      return current === scopeGeneration ? value : undefined;
    } catch (error) {
      if (current === scopeGeneration)
        setState((draft) => {
          draft.error = errorMessage(error, t("brain.failed"));
        });
      return undefined;
    } finally {
      if (current === scopeGeneration)
        setState((draft) => {
          draft.saving = false;
        });
    }
  }
  const resultOf = (response: BrainResponse): BrainResult => {
    if (response.mode === "pull_request") return { kind: "proposed", url: response.pull_request?.url ?? null };
    if (response.mode === "commit")
      return { kind: "committed", url: typeof response.commit === "object" ? response.commit.url : null };
    return { kind: "saved", url: null };
  };
  const safeLink = (url: string | null | undefined) => {
    if (!url) return;
    try {
      if (new URL(url).protocol === "https:") props.onOpenLink(url);
    } catch {
      /* A source link that is not valid stays inert. */
    }
  };

  async function loadTab(tab: BrainTab, brain = state.brain) {
    if (!brain) return;
    setState((draft) => {
      Object.assign(draft, { tab, query: "", list: {}, trail: [], result: null, accountOpen: false });
    });
    const base = { ...scope(), brain };
    const data = await read(() =>
      props.request(
        tab === "files"
          ? { operation: "files", ...base }
          : tab === "chats"
            ? { operation: "sessions", ...base, query: "" }
            : { operation: "overview", ...base },
      ),
    );
    if (!data) return;
    setState((draft) => {
      if (tab === "facts") {
        // The API searches words, including page names. It has no unfiltered facts list.
        const names = (data.pages ?? []).map((page) => pageName(page.path)).filter(Boolean);
        draft.topics = [...new Set(names)].slice(0, 8);
      } else draft.list = data;
    });
  }
  async function loadBrains() {
    if (!props.connectionId) return;
    const data = await read(() => props.request({ operation: "brains", mcpServerId: props.connectionId ?? "" }));
    const brains = data?.brains;
    if (!brains) return;
    setState((draft) => {
      Object.assign(draft, { brains, brainsLoaded: true, brain: brains[0]?.id ?? "" });
    });
    await loadTab(state.tab, brains[0]?.id);
  }
  onSettled(() => {
    void loadBrains();
  });
  function chooseBrain(id: string) {
    scopeGeneration++;
    readGeneration++;
    setState((draft) => {
      Object.assign(draft, { brain: id, busy: false, saving: false, error: "", topics: [] });
    });
    void loadTab(state.tab, id);
  }

  async function submit(query = state.query.trim()) {
    const tab = state.tab;
    if (tab !== "chats" && (tab !== "facts" || !query)) return;
    setState((draft) => {
      Object.assign(draft, { query, result: null, accountOpen: false });
    });
    const base = scope();
    const data = await read(() =>
      props.request(
        tab === "facts" ? { operation: "search", ...base, query } : { operation: "sessions", ...base, query },
      ),
    );
    if (data && state.query.trim() === query)
      setState((draft) => {
        Object.assign(draft, { list: data, trail: [] });
      });
  }
  const reveal = () =>
    onSettled(() => {
      panel?.querySelector("h1")?.scrollIntoView({ block: "nearest" });
      panel?.focus({ preventScroll: true });
    });
  function push(next: BrainDetail) {
    setState((draft) => {
      Object.assign(draft, { accountOpen: false, result: null });
      draft.trail.push(next);
    });
    reveal();
  }
  function back() {
    readGeneration++;
    setState((draft) => {
      draft.trail.pop();
      Object.assign(draft, { result: null, busy: false, error: "" });
    });
    reveal();
  }
  async function openClaim(claimId: string) {
    const base = scope();
    const data = await read(async () => {
      const [explained, context] = await Promise.all([
        props.request({ operation: "explain", ...base, claim_id: claimId }),
        props.request({ operation: "claim", ...base, claim_id: claimId }),
      ]);
      return { ...explained, nearby: context.nearby };
    });
    if (!data) return;
    if (!data.claim) {
      setState((draft) => {
        draft.error = t("brain.goneClaim");
      });
      return;
    }
    push({ kind: "claim", data });
  }
  async function openPage(path: string) {
    const base = scope();
    const data = await read(() => props.request({ operation: "page", ...base, path }));
    if (data) push({ kind: "page", path, data });
  }
  async function openFile(path: string) {
    const base = scope();
    const data = await read(() => props.request({ operation: "file", ...base, path }));
    if (data) push({ kind: "file", path, data });
  }
  async function openChat(id: string, source: string) {
    const base = scope();
    const data = await read(() => props.request({ operation: "session", ...base, session: id, source }));
    if (data) push({ kind: "chat", data });
  }
  async function moreFiles(cursor: string) {
    const base = scope();
    const data = await read(() => props.request({ operation: "files", ...base, cursor }));
    if (data)
      setState((draft) => {
        draft.list = { ...data, files: [...(draft.list.files ?? []), ...(data.files ?? [])] };
      });
  }
  async function moreTurns(chat: BrainResponse, from: number) {
    const session = chat.session;
    if (!session) return;
    const base = scope();
    const data = await read(() =>
      props.request({ operation: "session", ...base, session: session.id, from_turn: from, ...sourceOf(session) }),
    );
    const next = data?.session;
    if (!next) return;
    setState((draft) => {
      const top = draft.trail[draft.trail.length - 1];
      if (top?.kind !== "chat" || !top.data.session) return;
      top.data.session.turns = [...(top.data.session.turns ?? []), ...(next.turns ?? [])];
      top.data.next_from_turn = data.next_from_turn ?? null;
    });
  }
  const sourceOf = (session: { source?: string | undefined }) => (session.source ? { source: session.source } : {});

  function edit(editor: EditMode, pagePath = "") {
    setState((draft) => {
      Object.assign(draft, {
        editor,
        text: editor === "fix" ? (claimView()?.claim?.text ?? "") : "",
        pagePath,
        error: "",
        result: null,
      });
    });
  }
  function closeEditor() {
    pendingFile = undefined;
    setState((draft) => {
      Object.assign(draft, { editor: null, text: "", pagePath: "", error: "", discard: false });
    });
  }
  function cancelEdit() {
    if (state.saving) return;
    const changed =
      state.editor === "fix"
        ? state.text !== claimView()?.claim?.text
        : state.editor === "upload"
          ? false
          : !!(state.text || state.pagePath);
    if (changed)
      setState((draft) => {
        draft.discard = true;
      });
    else closeEditor();
  }
  const valid = () =>
    state.editor === "upload"
      ? !!state.pagePath.trim()
      : state.text.trim().length >= 3 &&
        (state.editor !== "fix" || state.text.trim() !== claimView()?.claim?.text.trim());

  function chooseFile(file: File) {
    if (file.size > FILE_LIMIT) {
      setState((draft) => {
        draft.error = t("brain.fileLimit");
      });
      return;
    }
    pendingFile = file;
    const today = new Date().toISOString().slice(0, 10);
    edit("upload", `inputs/${today}-${slug(file.name)}`);
  }
  async function save() {
    if (state.saving || !valid()) return;
    const base = scope();
    const page = state.pagePath.trim();
    const text = state.text.trim();
    const editor = state.editor;
    const claim = claimView()?.claim;
    let response: BrainResponse | undefined;
    if (editor === "upload") {
      const file = pendingFile;
      if (!file) return;
      const ticket = scopeGeneration;
      setState((draft) => {
        draft.saving = true;
      });
      let content: string;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const chunks: string[] = [];
        for (let index = 0; index < bytes.length; index += 8192)
          chunks.push(String.fromCharCode(...bytes.subarray(index, index + 8192)));
        content = btoa(chunks.join(""));
      } catch (error) {
        if (ticket === scopeGeneration)
          setState((draft) => {
            draft.saving = false;
            draft.error = errorMessage(error, t("brain.failed"));
          });
        return;
      }
      if (ticket !== scopeGeneration) return;
      response = await write({ operation: "addFile", ...base, path: page, content });
    } else if (editor === "remember") {
      response = await write({ operation: "remember", ...base, text, ...(page ? { page } : {}) });
    } else if (claim && editor === "fix") {
      response = await write({ operation: "update", ...base, claim_id: claim.id, text });
    } else if (claim && editor === "forget") {
      response = await write({ operation: "forget", ...base, claim_id: claim.id, reason: text });
    }
    if (!response) return;
    closeEditor();
    const result = resultOf(response);
    // A committed correction can replace the claim ID. Do not offer another edit on the old ID.
    setState((draft) => {
      draft.result = result;
      if (result.kind !== "proposed" && (editor === "fix" || editor === "forget")) {
        Object.assign(draft, { trail: [], list: {}, query: "" });
      }
    });
    reveal();
    if (editor === "upload") {
      const files = await read(() => props.request({ operation: "files", ...base }));
      if (files)
        setState((draft) => {
          draft.list = files;
        });
    }
  }
  const editorTitle = () =>
    state.editor === "fix"
      ? t("brain.fix")
      : state.editor === "forget"
        ? t("brain.forget")
        : state.editor === "upload"
          ? t("brain.addFile")
          : t("brain.remember");
  const needle = () => state.query.trim().toLowerCase();
  const pages = createMemo(() => (state.list.pages ?? []).filter((page) => page.path.toLowerCase().includes(needle())));
  const files = createMemo(() => (state.list.files ?? []).filter((file) => file.path.toLowerCase().includes(needle())));
  const searchLabel = () =>
    ({
      facts: t("brain.searchFacts"),
      pages: t("brain.filterPages"),
      files: t("brain.filterFiles"),
      chats: t("brain.searchChats"),
    })[state.tab];
  const empty = () => {
    if (state.busy || state.error) return "";
    if (state.tab === "facts") return state.list.claims?.length === 0 ? t("brain.noResults") : "";
    if (state.tab === "pages") return state.list.pages && pages().length === 0 ? t("brain.noPages") : "";
    if (state.tab === "files") return state.list.files && files().length === 0 ? t("brain.noFiles") : "";
    return state.list.sessions?.length === 0 ? t("brain.noChats") : "";
  };
  const roleLabel = (role: string) =>
    role === "user" ? t("brain.roleUser") : role === "assistant" ? t("brain.roleAgent") : role;
  const brainName = (id: string) => state.brains.find((brain) => brain.id === id)?.repo || id;

  return (
    <section
      class="brain-panel"
      ref={(element) => {
        panel = element;
      }}
      tabindex={-1}
      aria-label={t("brain.title")}
      aria-busy={state.busy ? "true" : "false"}
    >
      <Show
        when={props.connectionId}
        fallback={
          <div class="brain-empty">
            {props.accountControls}
            <Brain aria-hidden="true" />
            <h1>{t("brain.connectTitle")}</h1>
            <p>{t("brain.connectBody")}</p>
            <Button onClick={props.onConnect}>{t("brain.connect")}</Button>
          </div>
        }
      >
        <header class="brain-header">
          <h1>{t("brain.title")}</h1>
          <Show when={state.brain && !detail()}>
            <Button class="brain-add" disabled={state.busy} onClick={() => edit("remember")}>
              <Plus aria-hidden="true" />
              {t("brain.remember")}
            </Button>
          </Show>
        </header>
        <Show when={state.brain} fallback={props.accountControls}>
          <div class="brain-account">
            <Show
              when={state.brains.length > 1 || !!props.accountControls}
              fallback={<span>{brainName(state.brain)}</span>}
            >
              <Button
                class="brain-scope"
                size="sm"
                variant="ghost"
                aria-expanded={state.accountOpen ? "true" : "false"}
                onClick={() =>
                  setState((draft) => {
                    draft.accountOpen = !draft.accountOpen;
                  })
                }
              >
                <span>{brainName(state.brain)}</span>
                <ChevronDown aria-hidden="true" />
              </Button>
            </Show>
            <Show when={state.accountOpen}>
              <div class="brain-header-actions">
                <Show when={state.brains.length > 1}>
                  <NativeSelect
                    size="sm"
                    aria-label={t("brain.pick")}
                    value={state.brain}
                    onChange={(event) => chooseBrain(event.currentTarget.value)}
                  >
                    <For each={state.brains}>{(brain) => <option value={brain.id}>{brainName(brain.id)}</option>}</For>
                  </NativeSelect>
                </Show>
                {props.accountControls}
              </div>
            </Show>
          </div>
        </Show>
        <Show when={!state.brainsLoaded && state.busy}>
          <Spinner aria-label={t("brain.loading")} />
        </Show>
        <Show when={state.error && !state.editor}>
          <div class="brain-alert" role="alert">
            <p>{state.error}</p>
            <div class="brain-alert-actions">
              <Show when={state.brains.length === 0}>
                <Button size="sm" variant="secondary" onClick={() => void loadBrains()}>
                  {t("brain.retry")}
                </Button>
                <Button size="sm" variant="ghost" onClick={props.onConnect}>
                  {t("brain.connect")}
                </Button>
              </Show>
            </div>
          </div>
        </Show>
        <Show when={state.brainsLoaded && state.brains.length === 0 && !state.busy && !state.error}>
          <p class="brain-hint">{t("brain.noBrains")}</p>
          <div class="brain-actions">
            <Button size="sm" onClick={() => safeLink("https://brain.mcpbox.dev")}>
              {t("brain.openSite")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void loadBrains()}>
              {t("brain.retry")}
            </Button>
          </div>
        </Show>
        <Show when={state.result}>
          {(result) => (
            <div class="brain-result" role="status">
              <p>
                {result().kind === "proposed"
                  ? t("brain.proposed")
                  : result().kind === "committed"
                    ? t("brain.committed")
                    : t("brain.saved")}
              </p>
              <Show when={result().url}>
                {(url) => (
                  <Button variant="link" size="sm" onClick={() => safeLink(url())}>
                    {result().kind === "proposed" ? t("brain.openResult") : t("brain.viewCommit")}
                  </Button>
                )}
              </Show>
            </div>
          )}
        </Show>

        <Show when={state.brain}>
          <Show
            when={detail()}
            fallback={
              <>
                <SlidingTabs.Root
                  class="brain-tabs"
                  value={state.tab}
                  onChange={(value) => {
                    if (isTab(value)) void loadTab(value);
                  }}
                >
                  <SlidingTabs.List aria-label={t("brain.sections")}>
                    <SlidingTabs.Trigger value="facts">{t("brain.tabFacts")}</SlidingTabs.Trigger>
                    <SlidingTabs.Trigger value="pages">{t("brain.tabPages")}</SlidingTabs.Trigger>
                    <SlidingTabs.Trigger value="files">{t("brain.tabFiles")}</SlidingTabs.Trigger>
                    <SlidingTabs.Trigger value="chats">{t("brain.tabChats")}</SlidingTabs.Trigger>
                  </SlidingTabs.List>
                </SlidingTabs.Root>
                <form
                  class="brain-search"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!state.busy) void submit();
                  }}
                >
                  <Search aria-hidden="true" />
                  <Input
                    type="search"
                    maxlength={2000}
                    aria-label={searchLabel()}
                    placeholder={searchLabel()}
                    value={state.query}
                    onValueChange={(query) =>
                      setState((draft) => {
                        draft.query = query;
                        if (draft.tab === "facts" || draft.tab === "chats") draft.list = {};
                      })
                    }
                  />
                  <Show
                    when={state.busy}
                    fallback={
                      <Show when={state.tab === "facts" || state.tab === "chats"}>
                        <Button
                          type="submit"
                          variant="secondary"
                          size="sm"
                          disabled={state.tab === "facts" && !needle()}
                        >
                          {t("common.search")}
                        </Button>
                      </Show>
                    }
                  >
                    <Spinner aria-label={t("brain.loading")} />
                  </Show>
                </form>
                <Show when={state.tab === "files"}>
                  <div class="brain-upload">
                    <Input
                      ref={(element: HTMLInputElement) => {
                        fileInput = element;
                      }}
                      class="sr-only"
                      type="file"
                      aria-label={t("brain.addFile")}
                      onChange={(event: Event & { currentTarget: HTMLInputElement }) => {
                        const file = event.currentTarget.files?.[0];
                        if (file) chooseFile(file);
                        event.currentTarget.value = "";
                      }}
                    />
                    <Button variant="secondary" size="sm" disabled={state.busy} onClick={() => fileInput?.click()}>
                      <Upload aria-hidden="true" />
                      {t("brain.addFile")}
                    </Button>
                  </div>
                </Show>

                <Show when={empty()}>{(message) => <p class="brain-hint">{message()}</p>}</Show>
                <Show when={state.tab === "facts" && !state.list.claims}>
                  <p class="brain-hint">{t("brain.factsHint")}</p>
                  <Show when={!needle() && state.topics.length}>
                    <div class="brain-topics">
                      <h2>{t("brain.topics")}</h2>
                      <For each={state.topics}>
                        {(topic) => (
                          <Button
                            class="brain-topic"
                            variant="ghost"
                            disabled={state.busy}
                            onClick={() => void submit(topic)}
                          >
                            <Search aria-hidden="true" />
                            <span>{topic}</span>
                            <ChevronRight aria-hidden="true" />
                          </Button>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
                <div class="brain-list">
                  <For each={state.tab === "facts" ? state.list.claims : undefined}>
                    {(claim) => (
                      <Button class="brain-row" variant="ghost" onClick={() => void openClaim(claim.id)}>
                        <span class="brain-row-title">{claim.text}</span>
                        <span class="brain-row-meta">
                          <span>
                            {claim.page}:{claim.line}
                          </span>
                          <span>{claim.verified_at ? day(claim.verified_at) : t("brain.undated")}</span>
                        </span>
                      </Button>
                    )}
                  </For>
                  <For each={state.tab === "pages" ? pages() : undefined}>
                    {(page) => (
                      <Button class="brain-row" variant="ghost" onClick={() => void openPage(page.path)}>
                        <span class="brain-row-line">
                          <FileText aria-hidden="true" />
                          <span class="brain-row-title">{pageName(page.path) || page.path}</span>
                        </span>
                        <span class="brain-row-meta">{page.path}</span>
                      </Button>
                    )}
                  </For>
                  <For each={state.tab === "files" ? files() : undefined}>
                    {(file) => (
                      <Button class="brain-row" variant="ghost" onClick={() => void openFile(file.path)}>
                        <span class="brain-row-line">
                          <FileText aria-hidden="true" />
                          <span class="brain-row-title">{file.path}</span>
                        </span>
                        <span class="brain-row-meta">
                          <span>{format.fileSize(file.size)}</span>
                          <Show when={file.last_modified}>{(value) => <span>{day(value())}</span>}</Show>
                        </span>
                      </Button>
                    )}
                  </For>
                  <For each={state.tab === "chats" ? state.list.sessions : undefined}>
                    {(session) => (
                      <Button
                        class="brain-row"
                        variant="ghost"
                        onClick={() => void openChat(session.id, session.source)}
                      >
                        <span class="brain-row-line">
                          <MessageSquare aria-hidden="true" />
                          <span class="brain-row-title">{session.title || session.id}</span>
                        </span>
                        <Show when={session.snippet}>
                          {(snippet) => <span class="brain-row-snippet">{snippet()}</span>}
                        </Show>
                        <span class="brain-row-meta">
                          <span>{session.source}</span>
                          <Show when={session.started_at}>{(value) => <span>{day(value())}</span>}</Show>
                        </span>
                      </Button>
                    )}
                  </For>
                </div>
                <Show when={state.tab === "files" && state.list.next_cursor}>
                  {(cursor) => (
                    <Button
                      class="brain-more"
                      variant="ghost"
                      disabled={state.busy}
                      onClick={() => void moreFiles(cursor())}
                    >
                      {t("brain.more")}
                    </Button>
                  )}
                </Show>
              </>
            }
          >
            <article class="brain-detail">
              <Button class="brain-back" variant="ghost" size="sm" onClick={back}>
                <ArrowLeft aria-hidden="true" />
                {t("brain.back")}
              </Button>
              <Show when={state.busy}>
                <Spinner aria-label={t("brain.loading")} />
              </Show>
              <Switch>
                <Match when={claimView()}>
                  {(data) => (
                    <Show when={data().claim}>
                      {(claim) => (
                        <>
                          <h2 class="brain-claim">{claim().text}</h2>
                          <div class="brain-row-meta">
                            <span>{claim().authority ?? t("brain.durable")}</span>
                            <span>
                              {claim().verified_at
                                ? t("brain.verifiedOn", { date: day(claim().verified_at ?? "") })
                                : t("brain.undated")}
                            </span>
                          </div>
                          <div class="brain-actions">
                            <Button disabled={state.busy} onClick={() => edit("fix")}>
                              <Pencil aria-hidden="true" />
                              {t("brain.fix")}
                            </Button>
                            <Button variant="ghost" disabled={state.busy} onClick={() => edit("forget")}>
                              <Trash2 aria-hidden="true" />
                              {t("brain.forget")}
                            </Button>
                          </div>
                          <h3>{t("brain.source")}</h3>
                          <div class="brain-source">
                            <Button variant="link" size="sm" onClick={() => void openPage(claim().page)}>
                              {claim().page}:{claim().line}
                            </Button>
                            <code>{claim().commit.slice(0, 7)}</code>
                            <Button variant="ghost" size="sm" onClick={() => safeLink(claim().url)}>
                              <ExternalLink aria-hidden="true" />
                              {t("brain.openSource")}
                            </Button>
                          </div>
                          <Show when={data().sources?.length}>
                            <h3>{t("brain.cites")}</h3>
                            <ul class="brain-plain-list">
                              <For each={data().sources}>
                                {(source) => (
                                  <li>
                                    <span>{source.path}</span>
                                    <Show when={source.origin}>{(origin) => <small>{origin()}</small>}</Show>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                          <Show when={data().replaces?.length || data().replaced_by?.length}>
                            <h3>{t("brain.history")}</h3>
                            <ul class="brain-plain-list">
                              <For each={data().replaces}>
                                {(old) => (
                                  <li>
                                    <small>{t("brain.replaces")}</small>
                                    <span>{old.text ?? t("brain.goneClaim")}</span>
                                  </li>
                                )}
                              </For>
                              <For each={data().replaced_by}>
                                {(next) => (
                                  <li>
                                    <small>{t("brain.replacedBy")}</small>
                                    <Button variant="link" size="sm" onClick={() => void openClaim(next.id)}>
                                      {next.text}
                                    </Button>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                          <Show when={data().nearby?.length}>
                            <h3>{t("brain.nearby")}</h3>
                            <ul class="brain-plain-list">
                              <For each={data().nearby}>
                                {(near) => (
                                  <li>
                                    <small>
                                      {near.page}:{near.line}
                                    </small>
                                    <Button variant="link" size="sm" onClick={() => void openClaim(near.id)}>
                                      {near.text}
                                    </Button>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                        </>
                      )}
                    </Show>
                  )}
                </Match>
                <Match when={readerView()}>
                  {(item) => (
                    <>
                      <div class="brain-reader-head">
                        <h2>{item().path}</h2>
                        <Show when={item().data.url}>
                          {(url) => (
                            <Button variant="ghost" size="sm" onClick={() => safeLink(url())}>
                              <ExternalLink aria-hidden="true" />
                              {t("brain.openSource")}
                            </Button>
                          )}
                        </Show>
                        <Show when={item().data.download_url}>
                          {(url) => (
                            <Button variant="secondary" size="sm" onClick={() => safeLink(url())}>
                              <Download aria-hidden="true" />
                              {t("brain.download")}
                            </Button>
                          )}
                        </Show>
                      </div>
                      <Show when={item().data.text !== undefined}>
                        <Show
                          when={item().path.toLowerCase().endsWith(".md")}
                          fallback={<pre class="brain-text">{item().data.text}</pre>}
                        >
                          <MarkdownFilePreview
                            class="brain-page"
                            renderedClass="message-markdown"
                            statusClass="brain-text"
                            truncatedClass="brain-hint"
                            body={item().data.text ?? ""}
                            agents={[]}
                            onSelectAgent={() => undefined}
                            onOpenLink={safeLink}
                            onOpenSharedFile={() => undefined}
                          />
                        </Show>
                      </Show>
                    </>
                  )}
                </Match>
                <Match when={chatView()}>
                  {(data) => (
                    <Show when={data().session}>
                      {(session) => (
                        <>
                          <h2>{session().title || session().id}</h2>
                          <div class="brain-chat">
                            <For each={session().turns}>
                              {(turn) => (
                                <div class="brain-turn" data-role={turn.role}>
                                  <strong>{roleLabel(turn.role)}</strong>
                                  <p>{turn.text}</p>
                                </div>
                              )}
                            </For>
                          </div>
                          <Show when={data().next_from_turn}>
                            {(next) => (
                              <Button
                                class="brain-more"
                                variant="ghost"
                                disabled={state.busy}
                                onClick={() => void moreTurns(data(), next())}
                              >
                                {t("brain.more")}
                              </Button>
                            )}
                          </Show>
                        </>
                      )}
                    </Show>
                  )}
                </Match>
              </Switch>
            </article>
          </Show>
        </Show>
        <Dialog.Root
          open={!!state.editor}
          onOpenChange={(open) => {
            if (!open) cancelEdit();
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay>
              <Dialog.Content class="brain-editor">
                <Dialog.Title as="h2">{editorTitle()}</Dialog.Title>
                <Dialog.Description as="p">
                  {state.editor === "forget" ? t("brain.forgetHelp") : brainName(state.brain)}
                </Dialog.Description>
                <Show when={state.editor === "forget"}>
                  <p>{claimView()?.claim?.text}</p>
                </Show>
                <form
                  class="brain-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }}
                >
                  <Show when={state.editor !== "upload"}>
                    <Textarea
                      aria-label={state.editor === "forget" ? t("brain.reason") : t("brain.fact")}
                      placeholder={state.editor === "forget" ? t("brain.reason") : t("brain.factPlaceholder")}
                      disabled={state.saving}
                      value={state.text}
                      rows={5}
                      maxlength={20000}
                      onValueChange={(text) =>
                        setState((draft) => {
                          draft.text = text;
                        })
                      }
                    />
                  </Show>
                  <Show when={state.editor === "remember" || state.editor === "upload"}>
                    <Input
                      aria-label={state.editor === "upload" ? t("brain.filePath") : t("brain.pagePath")}
                      placeholder={state.editor === "upload" ? t("brain.filePath") : t("brain.pagePath")}
                      disabled={state.saving}
                      value={state.pagePath}
                      maxlength={1000}
                      onValueChange={(pagePath) =>
                        setState((draft) => {
                          draft.pagePath = pagePath;
                        })
                      }
                    />
                  </Show>
                  <Show when={state.error}>
                    <p role="alert" class="brain-alert">
                      {state.error}
                    </p>
                  </Show>
                  <div class="brain-actions">
                    <Button type="button" variant="ghost" disabled={state.saving} onClick={cancelEdit}>
                      {t("brain.cancel")}
                    </Button>
                    <Button
                      type="submit"
                      variant={state.editor === "forget" ? "destructive" : "default"}
                      disabled={!valid()}
                      loading={state.saving}
                    >
                      {state.editor === "forget" || state.editor === "upload" ? editorTitle() : t("brain.save")}
                    </Button>
                  </div>
                </form>
              </Dialog.Content>
            </Dialog.Overlay>
          </Dialog.Portal>
        </Dialog.Root>
        <ConfirmDialog
          open={state.discard}
          title={t("routine.settings.discardTitle")}
          confirmLabel={t("routine.settings.discardConfirm")}
          cancelLabel={t("routine.settings.keepEditing")}
          initialFocus="cancel"
          onCancel={() =>
            setState((draft) => {
              draft.discard = false;
            })
          }
          onConfirm={closeEditor}
        />
      </Show>
    </section>
  );
}
