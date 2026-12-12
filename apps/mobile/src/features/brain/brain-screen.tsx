import type { BrainRequest, BrainResponse } from "@pokebots/contracts/brain";
import { POKEBOTS_BRAIN_ID } from "@pokebots/contracts/team-protocol/pokebots-integrations-v1";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { Button, Typography } from "heroui-native";
import { useCallback, useRef, useState } from "react";
import { Alert, Linking, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { IntegrationProfiles } from "@/shared/components/integration-profiles";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";

type BrainTab = "facts" | "pages" | "files" | "chats";
type Editor = "remember" | "update" | "forget" | "addFile";
const pageName = (path: string) => (path.split("/").pop() ?? "").replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();

export function BrainScreen() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { canUsePokebotsIntegrations } = useMobileWorkspace();
  const [native, onSelect] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const builtIn = canUsePokebotsIntegrations(serverId);
  const profile = builtIn && native ? "native" : undefined;
  return (
    <BrainAccountScreen
      key={JSON.stringify([serverId, builtIn, profile, refresh])}
      retry={() => setRefresh((value) => value + 1)}
      serverId={serverId}
      builtIn={builtIn}
      native={profile === "native"}
      onSelect={onSelect}
    />
  );
}

function BrainAccountScreen({
  serverId,
  builtIn,
  native,
  onSelect,
  retry,
}: {
  serverId: string;
  builtIn: boolean;
  native: boolean;
  onSelect: (native: boolean) => void;
  retry: () => void;
}) {
  const workspace = useMobileWorkspace();
  const profile = native ? "native" : undefined;
  const { t, errorMessage, format } = useText();
  const [state, setState] = useState<{
    connection: string;
    brain: string;
    brains: NonNullable<BrainResponse["brains"]>;
    query: string;
    text: string;
    topics: string[];
    path: string;
    data: BrainResponse;
    detail: BrainResponse | null;
    result: BrainResponse | null;
    busy: boolean;
    error: string;
  }>({
    connection: "",
    brain: "",
    brains: [],
    query: "",
    text: "",
    topics: [],
    path: "",
    data: {},
    detail: null,
    result: null,
    busy: false,
    error: "",
  });
  const generation = useRef(0);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [tab, setTab] = useState<BrainTab>("facts");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [pageLimit, setPageLimit] = useState(30);
  const saving = useRef(false);
  const [retryRead, setRetryRead] = useState<{ input: BrainRequest; target: "data" | "detail" } | null>(null);
  const supported = workspace.canUseBrain(serverId);
  const scope = { mcpServerId: state.connection, brain: state.brain };
  const connect = () => router.push({ pathname: "/server-settings/mcp-server", params: { serverId, preset: "brain" } });
  useFocusEffect(
    useCallback(() => {
      if (!supported) return;
      setTab("facts");
      setRetryRead(null);
      setPickerOpen(false);
      setEditor(null);
      setState((previous) => ({
        ...previous,
        connection: "",
        brain: "",
        brains: [],
        topics: [],
        text: "",
        path: "",
        query: "",
        data: {},
        detail: null,
        result: null,
        error: "",
        busy: true,
      }));
      let alive = true;
      const connectionId = async () => {
        if (builtIn) return POKEBOTS_BRAIN_ID;
        const rows = await workspace.listMcpServers(serverId);
        const row = rows.find((item) => {
          if (item.transport !== "http") return false;
          try {
            const url = new URL(item.url);
            return url.origin === "https://brain.mcpbox.dev" && url.pathname === "/mcp";
          } catch {
            return false;
          }
        });
        return row?.id;
      };
      void connectionId()
        .then((id) => {
          if (!id || !alive) return;
          return workspace.brainRequest({ operation: "brains", mcpServerId: id }, serverId, profile).then((data) => {
            if (alive)
              setState((previous) => ({
                ...previous,
                connection: id,
                brains: data.brains ?? [],
                brain: data.brains?.[0]?.id ?? "",
              }));
          });
        })
        .catch((error) => {
          if (alive) setState((previous) => ({ ...previous, error: errorMessage(error, t("mobile.brain.failed")) }));
        })
        .finally(() => {
          if (alive) setState((previous) => ({ ...previous, busy: false }));
        });
      return () => {
        alive = false;
        generation.current++;
      };
    }, [serverId, supported, builtIn, profile, workspace.listMcpServers, workspace.brainRequest, errorMessage, t]),
  );
  useFocusEffect(
    useCallback(() => {
      if (!state.brain || !state.connection) return;
      let alive = true;
      // Suggestions use page names. The host requires at least one word to search facts.
      void workspace
        .brainRequest({ operation: "overview", brain: state.brain, mcpServerId: state.connection }, serverId, profile)
        .then((data) => {
          if (!alive) return;
          const names = (data.pages ?? []).map((page) => pageName(page.path)).filter(Boolean);
          setState((previous) => ({ ...previous, topics: [...new Set(names)].slice(0, 8) }));
        })
        .catch(() => {
          // A failed suggestion request must not prevent a manual search. Pages has its own retry.
        });
      return () => {
        alive = false;
      };
    }, [workspace.brainRequest, state.brain, state.connection, serverId, profile]),
  );
  async function run(input: BrainRequest, target: "data" | "detail" | "result" = "data") {
    setRetryRead(null);
    if (target === "result") {
      if (saving.current) return;
      saving.current = true;
    }
    const current = ++generation.current;
    setState((previous) => ({ ...previous, busy: true, result: null, error: "" }));
    try {
      const data = await workspace.brainRequest(input, serverId, profile);
      if (current !== generation.current) return;
      if (input.operation === "brains") {
        setState((previous) => ({
          ...previous,
          brains: data.brains ?? [],
          brain: data.brains?.[0]?.id ?? "",
        }));
      } else if (target === "result") {
        setEditor(null);
        const changed = data.mode !== "pull_request" && (input.operation === "update" || input.operation === "forget");
        setState((previous) => ({
          ...previous,
          result: data,
          text: "",
          path: "",
          // A committed edit can invalidate the old claim ID.
          ...(changed ? { detail: null, data: {}, query: "" } : {}),
        }));
      } else if (input.operation === "files" && input.cursor) {
        setState((previous) => ({
          ...previous,
          data: { ...data, files: [...(previous.data.files ?? []), ...(data.files ?? [])] },
        }));
      } else if (input.operation === "session" && input.from_turn && data.session) {
        const session = data.session;
        setState((previous) => ({
          ...previous,
          detail: {
            ...data,
            session: { ...session, turns: [...(previous.detail?.session?.turns ?? []), ...(session.turns ?? [])] },
          },
        }));
      } else {
        setState((previous) => ({ ...previous, [target]: data }));
      }
    } catch (error) {
      if (current === generation.current) {
        if (target !== "result") setRetryRead({ input, target });
        setState((previous) => ({ ...previous, error: errorMessage(error, t("mobile.brain.failed")) }));
      }
    } finally {
      if (target === "result") saving.current = false;
      if (current === generation.current) setState((previous) => ({ ...previous, busy: false }));
    }
  }
  function open(url: string) {
    try {
      if (new URL(url).protocol === "https:") void Linking.openURL(url);
    } catch {
      /* Invalid source links stay inert. */
    }
  }
  async function upload() {
    if (saving.current) return;
    const ticket = ++generation.current;
    saving.current = true;
    setState((previous) => ({ ...previous, busy: true, error: "" }));
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: false });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      const file = new File(asset.uri);
      if (file.size > 512 * 1024) throw new Error(t("mobile.brain.fileLimit"));
      const content = await file.base64();
      if (ticket !== generation.current) return;
      saving.current = false;
      await run({ operation: "addFile", ...scope, path: state.path.trim() || asset.name, content }, "result");
    } catch (error) {
      if (ticket === generation.current)
        setState((previous) => ({ ...previous, error: errorMessage(error, t("mobile.brain.failed")) }));
    } finally {
      if (ticket === generation.current) {
        saving.current = false;
        setState((previous) => ({ ...previous, busy: false }));
      }
    }
  }
  function selectTab(next: BrainTab) {
    if (state.busy || tab === next) return;
    void KeyboardController.dismiss();
    setPickerOpen(false);
    setRetryRead(null);
    setTab(next);
    setPageLimit(30);
    setState((previous) => ({ ...previous, data: {}, result: null, error: "", query: "" }));
    if (next === "pages") void run({ operation: "overview", ...scope });
    if (next === "files") void run({ operation: "files", ...scope });
    if (next === "chats") void run({ operation: "sessions", ...scope, query: "" });
  }
  function search(query = state.query.trim()) {
    if (state.busy || (tab === "facts" && !query)) return;
    void KeyboardController.dismiss();
    setPickerOpen(false);
    setState((previous) => ({ ...previous, query }));
    if (tab === "facts") void run({ operation: "search", ...scope, query });
    if (tab === "chats") void run({ operation: "sessions", ...scope, query });
  }
  function edit(mode: Editor) {
    setRetryRead(null);
    setPickerOpen(false);
    setState((previous) => ({
      ...previous,
      text: mode === "update" ? (previous.detail?.claim?.text ?? "") : "",
      path: "",
      error: "",
      result: null,
    }));
    setEditor(mode);
  }
  function closeEditor() {
    setEditor(null);
    setState((previous) => ({ ...previous, text: "", path: "", error: "" }));
  }
  function cancelEdit() {
    if (saving.current) return;
    const dirty = editor === "update" ? state.text !== state.detail?.claim?.text : !!(state.text || state.path);
    if (!dirty) return closeEditor();
    Alert.alert(t("mobile.agent.discard.title"), t("mobile.agent.discard.body"), [
      { text: t("mobile.agent.discard.keepEditing"), style: "cancel" },
      { text: t("mobile.agent.discard.discard"), style: "destructive", onPress: closeEditor },
    ]);
  }
  function back() {
    generation.current++;
    setRetryRead(null);
    setState((previous) => ({ ...previous, detail: null, result: null, error: "", busy: false }));
  }
  usePreventRemove(!!editor || !!state.detail, () => {
    if (editor) cancelEdit();
    else back();
  });
  const claim = state.detail?.claim;
  const brainName = state.brains.find((row) => row.id === state.brain)?.repo || state.brain;
  const tabLabels = {
    facts: t("mobile.brain.facts"),
    pages: t("mobile.brain.pages"),
    files: t("mobile.brain.files"),
    chats: t("mobile.brain.chats"),
  };
  const result = state.result;
  const feedback = (
    <>
      {state.busy ? <Typography accessibilityLiveRegion="polite">{t("mobile.brain.loading")}</Typography> : null}
      {state.error ? (
        <Typography accessibilityRole="alert" className="text-danger-text">
          {state.error}
        </Typography>
      ) : null}
      {state.error && !state.connection ? (
        <Button variant="secondary" onPress={retry}>
          {t("common.retry")}
        </Button>
      ) : null}
      {retryRead ? (
        <Button variant="secondary" isDisabled={state.busy} onPress={() => void run(retryRead.input, retryRead.target)}>
          {t("common.retry")}
        </Button>
      ) : null}
      {result ? (
        <View className="gap-2">
          <Typography accessibilityLiveRegion="polite" weight="medium">
            {result.mode === "pull_request"
              ? t("mobile.brain.proposed")
              : result.mode === "commit"
                ? t("mobile.brain.committed")
                : t("mobile.brain.saved")}
          </Typography>
          {result.pull_request ? (
            <Button variant="secondary" onPress={() => open(result.pull_request?.url ?? "")}>
              {t("mobile.brain.openResult")}
            </Button>
          ) : null}
        </View>
      ) : null}
    </>
  );
  if (editor) {
    const title = {
      remember: t("mobile.brain.remember"),
      update: t("mobile.brain.manageFact"),
      forget: t("mobile.brain.forget"),
      addFile: t("mobile.brain.addFile"),
    }[editor];
    const text = state.text.trim();
    const page = state.path.trim();
    const valid = editor === "addFile" || (text.length >= 3 && (editor !== "update" || text !== claim?.text.trim()));
    function save() {
      if (!valid || state.busy || saving.current) return;
      if (editor === "addFile") void upload();
      else if (editor === "remember")
        void run({ operation: "remember", ...scope, text, ...(page ? { page } : {}) }, "result");
      else if (claim && editor === "update")
        void run({ operation: "update", ...scope, claim_id: claim.id, text }, "result");
      else if (claim && editor === "forget")
        void run({ operation: "forget", ...scope, claim_id: claim.id, reason: text }, "result");
    }
    return (
      <>
        <Stack.Screen options={{ title }} />
        <SettingsContent>
          <View className="mx-auto w-full max-w-2xl gap-4">
            <Typography type="body-sm" className="text-grouped-secondary">
              {brainName}
            </Typography>
            {editor === "forget" ? (
              <>
                <Typography>{claim?.text}</Typography>
                <Typography.Paragraph>{t("mobile.brain.forgetHelp")}</Typography.Paragraph>
              </>
            ) : null}
            {editor !== "addFile" ? (
              <SheetFormField
                autoFocus
                multiline
                editable={!state.busy}
                label={editor === "forget" ? t("mobile.brain.reason") : t("mobile.brain.fact")}
                value={state.text}
                maxLength={20000}
                onChangeText={(text) => setState((previous) => ({ ...previous, text }))}
              />
            ) : null}
            {editor === "addFile" || editor === "remember" ? (
              <SheetFormField
                label={t("mobile.brain.path")}
                editable={!state.busy}
                value={state.path}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={1000}
                onChangeText={(path) => setState((previous) => ({ ...previous, path }))}
              />
            ) : null}
            {feedback}
            <View className="flex-row flex-wrap justify-end gap-2">
              <Button variant="ghost" isDisabled={state.busy} onPress={cancelEdit}>
                {t("common.cancel")}
              </Button>
              <Button
                variant={editor === "forget" ? "danger" : "primary"}
                isDisabled={state.busy || !valid}
                onPress={save}
              >
                {editor === "forget" || editor === "addFile" ? title : t("common.save")}
              </Button>
            </View>
          </View>
        </SettingsContent>
      </>
    );
  }
  const needle = state.query.trim().toLowerCase();
  const pages = state.data.pages?.filter((page) => page.path.toLowerCase().includes(needle));
  const files = state.data.files?.filter((file) => file.path.toLowerCase().includes(needle));
  const noResults =
    state.data.claims?.length === 0 || pages?.length === 0 || files?.length === 0 || state.data.sessions?.length === 0;
  const canSubmit = tab === "facts" || tab === "chats";
  const searchLabel = tab === "facts" ? t("mobile.brain.query") : t("mobile.brain.search");
  const session = state.detail?.session;
  // Turns have no ID. The service identifies each one by its position in the session.
  const turns = session?.turns?.map((turn, position) => ({
    ...turn,
    id: `${session.source}:${session.id}:${position}`,
  }));
  return (
    <>
      <Stack.Screen options={{ title: t("mobile.brain.title") }} />
      <View style={{ flex: 1, display: state.detail ? "none" : "flex" }}>
        <SettingsContent>
          <View className="mx-auto w-full max-w-2xl gap-4">
            {state.detail ? null : feedback}
            {builtIn && !state.connection && !state.busy ? (
              <IntegrationProfiles native={native} onSelect={onSelect} />
            ) : null}
            {!supported || !state.connection ? (
              builtIn || state.busy ? null : (
                <Button onPress={connect}>{t("mobile.brain.connect")}</Button>
              )
            ) : state.brains.length === 0 ? (
              <View className="gap-3">
                {builtIn ? <IntegrationProfiles native={native} onSelect={onSelect} /> : null}
                {!state.error ? <Typography>{t("mobile.brain.noBrains")}</Typography> : null}
                <View className="flex-row flex-wrap gap-2">
                  <Button onPress={() => open("https://brain.mcpbox.dev")}>{t("mobile.brain.openSite")}</Button>
                  <Button
                    variant="secondary"
                    isDisabled={state.busy}
                    onPress={() => void run({ operation: "brains", mcpServerId: state.connection })}
                  >
                    {t("common.retry")}
                  </Button>
                </View>
              </View>
            ) : (
              <>
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <View className="min-w-0 flex-1">
                    {builtIn || state.brains.length > 1 ? (
                      <SettingsRow
                        expanded={pickerOpen}
                        accessibilityLabel={`${t("mobile.brain.scope")} ${brainName}`}
                        onPress={() => setPickerOpen(!pickerOpen)}
                      >
                        <Typography numberOfLines={1} ellipsizeMode="middle" weight="medium">
                          {brainName}
                        </Typography>
                      </SettingsRow>
                    ) : (
                      <Typography numberOfLines={2} weight="medium">
                        {brainName}
                      </Typography>
                    )}
                  </View>
                  <Button size="sm" isDisabled={state.busy} onPress={() => edit("remember")}>
                    {t("mobile.brain.add")}
                  </Button>
                </View>
                {pickerOpen ? (
                  <View className="gap-3">
                    <SettingsSection>
                      {state.brains.map((brain) => (
                        <SettingsRow
                          key={brain.id}
                          checked={brain.id === state.brain}
                          onPress={() => {
                            setPickerOpen(false);
                            if (brain.id === state.brain) return;
                            generation.current++;
                            setTab("facts");
                            setRetryRead(null);
                            setState((previous) => ({
                              ...previous,
                              brain: brain.id,
                              data: {},
                              detail: null,
                              result: null,
                              topics: [],
                              query: "",
                              path: "",
                              text: "",
                              busy: false,
                              error: "",
                            }));
                          }}
                        >
                          <Typography>{brain.repo || brain.id}</Typography>
                        </SettingsRow>
                      ))}
                    </SettingsSection>
                    {builtIn ? <IntegrationProfiles native={native} onSelect={onSelect} /> : null}
                  </View>
                ) : null}
                <View className="flex-row flex-wrap gap-1">
                  {(["facts", "pages", "files", "chats"] as const).map((section) => (
                    <Button
                      key={section}
                      size="sm"
                      className="min-h-11 px-3"
                      variant={tab === section ? "secondary" : "ghost"}
                      accessibilityState={{ selected: tab === section }}
                      isDisabled={state.busy}
                      onPress={() => selectTab(section)}
                    >
                      {tabLabels[section]}
                    </Button>
                  ))}
                </View>
                <SheetFormField
                  label={searchLabel}
                  placeholder={searchLabel}
                  hideLabel
                  appearance="soft"
                  maxLength={2000}
                  value={state.query}
                  returnKeyType="search"
                  onSubmitEditing={() => search()}
                  onChangeText={(query) => {
                    if (canSubmit && state.busy) generation.current++;
                    if (canSubmit) setRetryRead(null);
                    setState((previous) => ({
                      ...previous,
                      query,
                      ...(canSubmit ? { data: {}, busy: false, error: "" } : {}),
                    }));
                  }}
                  trailing={
                    canSubmit ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="mx-2"
                        isDisabled={state.busy || (tab === "facts" && !needle)}
                        onPress={() => search()}
                      >
                        {t("mobile.brain.search")}
                      </Button>
                    ) : undefined
                  }
                />
                {tab === "files" ? (
                  <Button
                    className="self-start"
                    variant="secondary"
                    isDisabled={state.busy}
                    onPress={() => edit("addFile")}
                  >
                    {t("mobile.brain.addFile")}
                  </Button>
                ) : null}
                {noResults && !state.busy && !state.error ? (
                  <Typography className="text-grouped-secondary">{t("mobile.brain.noResults")}</Typography>
                ) : null}
                {tab === "facts" && !state.data.claims ? (
                  <>
                    <Typography.Paragraph type="body-sm" className="text-grouped-secondary">
                      {t("mobile.brain.factsHint")}
                    </Typography.Paragraph>
                    {!needle && state.topics.length > 0 ? (
                      <View className="gap-2">
                        <Typography weight="medium">{t("mobile.brain.topics")}</Typography>
                        <SettingsSection>
                          {state.topics.map((topic) => (
                            <SettingsRow key={topic} disabled={state.busy} onPress={() => search(topic)}>
                              <Typography>{topic.charAt(0).toUpperCase() + topic.slice(1)}</Typography>
                            </SettingsRow>
                          ))}
                        </SettingsSection>
                      </View>
                    ) : null}
                  </>
                ) : null}
                {state.data.claims?.length || pages?.length || files?.length || state.data.sessions?.length ? (
                  <SettingsSection>
                    {state.data.claims?.map((item) => (
                      <SettingsRow
                        key={item.id}
                        supportingText={`${item.page}:${item.line}`}
                        onPress={() => void run({ operation: "explain", ...scope, claim_id: item.id }, "detail")}
                      >
                        <Typography numberOfLines={3}>{item.text}</Typography>
                      </SettingsRow>
                    ))}
                    {pages?.slice(0, pageLimit).map((page) => (
                      <SettingsRow
                        key={page.path}
                        supportingText={page.path}
                        onPress={() => void run({ operation: "page", ...scope, path: page.path }, "detail")}
                      >
                        <Typography>{pageName(page.path) || page.path}</Typography>
                      </SettingsRow>
                    ))}
                    {files?.map((file) => (
                      <SettingsRow
                        key={file.path}
                        supportingText={format.fileSize(file.size)}
                        onPress={() => void run({ operation: "file", ...scope, path: file.path }, "detail")}
                      >
                        <Typography>{file.path}</Typography>
                      </SettingsRow>
                    ))}
                    {state.data.sessions?.map((item) => (
                      <SettingsRow
                        key={`${item.source}:${item.id}`}
                        supportingText={item.source}
                        onPress={() =>
                          void run({ operation: "session", ...scope, session: item.id, source: item.source }, "detail")
                        }
                      >
                        <Typography numberOfLines={2}>{item.title || item.id}</Typography>
                        {item.snippet ? (
                          <Typography type="body-sm" numberOfLines={2} className="text-grouped-secondary">
                            {item.snippet}
                          </Typography>
                        ) : null}
                      </SettingsRow>
                    ))}
                  </SettingsSection>
                ) : null}
                {pages && pages.length > pageLimit ? (
                  <Button variant="ghost" onPress={() => setPageLimit(pageLimit + 30)}>
                    {t("mobile.brain.more")}
                  </Button>
                ) : null}
                {state.data.next_cursor ? (
                  <Button
                    variant="ghost"
                    isDisabled={state.busy}
                    onPress={() =>
                      void run({ operation: "files", ...scope, cursor: state.data.next_cursor ?? undefined })
                    }
                  >
                    {t("mobile.brain.more")}
                  </Button>
                ) : null}
              </>
            )}
          </View>
        </SettingsContent>
      </View>
      {state.detail ? (
        <SettingsContent>
          <View className="mx-auto w-full max-w-2xl gap-4">
            <Button className="self-start" variant="ghost" onPress={back}>
              {t("mobile.brain.back")}
            </Button>
            {feedback}
            {claim ? (
              <>
                <Typography.Paragraph weight="medium">{claim.text}</Typography.Paragraph>
                <Typography type="body-sm" className="text-grouped-secondary">
                  {claim.authority ?? t("mobile.brain.durable")} · {claim.verified_at ?? t("mobile.brain.undated")}
                </Typography>
                <View className="flex-row flex-wrap gap-2">
                  <Button isDisabled={state.busy} onPress={() => edit("update")}>
                    {t("mobile.brain.update")}
                  </Button>
                  <Button isDisabled={state.busy} variant="ghost" onPress={() => edit("forget")}>
                    {t("mobile.brain.forget")}
                  </Button>
                </View>
                <SettingsSection>
                  <SettingsRow
                    supportingText={`${claim.page}:${claim.line}`}
                    onPress={() => void run({ operation: "page", ...scope, path: claim.page }, "detail")}
                  >
                    <Typography>{t("mobile.brain.page")}</Typography>
                  </SettingsRow>
                  <SettingsRow onPress={() => open(claim.url)}>
                    <Typography>{t("mobile.brain.source")}</Typography>
                  </SettingsRow>
                </SettingsSection>
                {state.detail.sources?.map((source) => (
                  <View key={source.path} className="gap-1">
                    <Typography type="body-sm">{source.path}</Typography>
                    {source.origin ? (
                      <Typography type="body-xs" className="text-grouped-secondary">
                        {source.origin}
                      </Typography>
                    ) : null}
                  </View>
                ))}
                {state.detail.replaces?.map((old) => (
                  <Typography type="body-sm" className="text-grouped-secondary line-through" key={old.old_claim_id}>
                    {old.text || old.old_claim_id}
                  </Typography>
                ))}
                {state.detail.replaced_by?.map((item) => (
                  <SettingsRow
                    key={item.id}
                    onPress={() => void run({ operation: "explain", ...scope, claim_id: item.id }, "detail")}
                  >
                    <Typography>{item.text}</Typography>
                  </SettingsRow>
                ))}
              </>
            ) : null}
            {state.detail.path ? <Typography weight="medium">{state.detail.path}</Typography> : null}
            {state.detail.text ? <Typography selectable>{state.detail.text}</Typography> : null}
            {state.detail.download_url ? (
              <Button onPress={() => open(state.detail?.download_url ?? "")}>{t("mobile.brain.download")}</Button>
            ) : null}
            {session?.title ? <Typography weight="medium">{session.title}</Typography> : null}
            {turns?.map((turn) => (
              <View key={turn.id} className="gap-1">
                <Typography type="body-xs" className="text-grouped-secondary">
                  {turn.role}
                </Typography>
                <Typography selectable>{turn.text}</Typography>
              </View>
            ))}
            {state.detail.next_from_turn && session ? (
              <Button
                variant="secondary"
                isDisabled={state.busy}
                onPress={() =>
                  void run(
                    {
                      operation: "session",
                      ...scope,
                      session: session.id,
                      source: session.source,
                      from_turn: state.detail?.next_from_turn ?? undefined,
                    },
                    "detail",
                  )
                }
              >
                {t("mobile.brain.more")}
              </Button>
            ) : null}
          </View>
        </SettingsContent>
      ) : null}
    </>
  );
}
