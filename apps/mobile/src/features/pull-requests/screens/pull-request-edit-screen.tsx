import { pullRequestEditable, removableNames, validPullRequestName } from "@pokebots/team-client/pull-request-model";
import type { PullRequestStore } from "@pokebots/team-client/pull-request-store";
import type { PullRequest, PullRequestForm } from "@pokebots/team-client/pull-request-types";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Plus from "lucide-react-native/icons/plus";
import X from "lucide-react-native/icons/x";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { SheetSaveAction } from "@/shared/components/sheet-save-action";
import { SheetScrollView } from "@/shared/components/sheet-scroll-view";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { HostStatus } from "../components/host-status";
import {
  usePullRequest,
  usePullRequestState,
  usePullRequestStore,
  useWatchedPullRequests,
} from "../model/pull-request-stores";

const TITLES = {
  edit: "common.edit",
  request: "pulls.reviewers",
  label: "pulls.labels",
  assign: "pulls.assignees",
} as const;

/** One sheet for the edits of the "…" menu: the text, the reviewers or the labels. */
export function PullRequestEditScreen() {
  const { t } = useText();
  const params = useLocalSearchParams<{ serverId: string; pull: string; form: string }>();
  const form: PullRequestForm =
    params.form === "request" || params.form === "label" || params.form === "assign" ? params.form : "edit";
  const store = usePullRequestStore(params.serverId);
  const watched = useMemo(() => [params.pull], [params.pull]);
  useWatchedPullRequests(store, watched);
  const pull = usePullRequest(store, params.pull);
  const close = () => {
    void haptics.impact("soft");
    router.back();
  };
  return (
    <SheetScrollView
      className="bg-sheet"
      contentContainerClassName="gap-5 px-5 pb-safe-offset-5 pt-5"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: t(TITLES[form]) }} />
      {isAndroid ? (
        <AndroidHeaderButton placement="left" icon={X} accessibilityLabel={t("common.close")} onPress={close} />
      ) : (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button icon="xmark" accessibilityLabel={t("common.close")} onPress={close}>
            {t("common.close")}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      {store && pull ? (
        form === "edit" ? (
          <TextForm store={store} pull={pull} id={params.pull} />
        ) : (
          <NamesForm store={store} pull={pull} id={params.pull} form={form} />
        )
      ) : (
        <HostStatus status={store ? "loading" : "unsupported"} onRetry={() => undefined} />
      )}
      {store ? <FormStatus store={store} id={params.pull} /> : null}
    </SheetScrollView>
  );
}

function FormStatus({ store, id }: { store: PullRequestStore; id: string }) {
  const status = usePullRequestState(store, (state) => state.status);
  return status && status !== "loading" ? <HostStatus status={status} onRetry={() => void store.refresh(id)} /> : null;
}

/** Another write or read can be on its way, so each form holds its own busy state. */
function useSave() {
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const save = async (work: () => Promise<boolean>): Promise<boolean> => {
    if (locked.current) return false;
    locked.current = true;
    setSaving(true);
    try {
      const saved = await work();
      void haptics.notification(saved ? "success" : "error");
      return saved;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  };
  return { saving, save };
}

function TextForm({ store, pull, id }: { store: PullRequestStore; pull: PullRequest; id: string }) {
  const { t } = useText();
  const write = usePullRequestState(store, (state) => state.write);
  // The time of the text that the person started from: the host refuses to write over a newer one.
  const [first] = useState({ title: pull.title, body: pull.body, updatedAt: pull.updatedAt });
  const [title, setTitle] = useState(first.title);
  const [body, setBody] = useState(first.body);
  const { saving, save } = useSave();
  const [done, setDone] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const dirty = title !== first.title || body !== first.body;
  usePreventRemove(!done && !discarding && (dirty || saving), ({ repeat }) => {
    if (saving) return;
    Alert.alert(t("mobile.agent.discard.title"), t("mobile.agent.discard.body"), [
      { text: t("mobile.agent.discard.keepEditing"), style: "cancel" },
      {
        text: t("mobile.agent.discard.discard"),
        style: "destructive",
        onPress: () => {
          setDiscarding(true);
          repeat();
        },
      },
    ]);
  });
  useEffect(() => {
    if (done) router.back();
  }, [done]);
  const submit = async () => {
    if (await save(() => store.update(id, { action: "edit", title: title.trim(), body, updatedAt: first.updatedAt })))
      setDone(true);
  };
  return (
    <>
      <SheetSaveAction
        dirty={dirty}
        canSave={pullRequestEditable(pull, write) && title.trim().length > 0}
        pending={saving}
        label={t("common.save")}
        onSave={() => void submit()}
      />
      <SheetFormField
        label={t("pulls.title")}
        value={title}
        editable={!saving}
        maxLength={256}
        returnKeyType="done"
        onChangeText={setTitle}
      />
      <SheetFormField
        label={t("pulls.description")}
        value={body}
        editable={!saving}
        maxLength={65_536}
        multiline
        tall
        onChangeText={setBody}
      />
    </>
  );
}

function NamesForm({
  store,
  pull,
  id,
  form,
}: {
  store: PullRequestStore;
  pull: PullRequest;
  id: string;
  form: Exclude<PullRequestForm, "edit">;
}) {
  const { t } = useText();
  const [foreground, muted] = useThemeColor(["foreground", "muted"]).map(String);
  const write = usePullRequestState(store, (state) => state.write);
  const [name, setName] = useState("");
  const { saving, save } = useSave();
  const editable =
    (form === "assign"
      ? write && pull.state === "open" && pull.assignees !== undefined
      : pullRequestEditable(pull, write)) && !saving;
  const ready = editable && validPullRequestName(name, form);
  const names = removableNames(pull, form);
  const label = t(
    form === "request" ? "pulls.askReviewer" : form === "assign" ? "pulls.addAssignee" : "pulls.addLabel",
  );
  const add = async () => {
    if (!ready) return;
    const saved =
      form === "assign"
        ? await save(() => store.review(id, { action: "assign", name: name.trim() }))
        : await save(() => store.update(id, { action: form, name: name.trim() }));
    if (saved) setName("");
  };
  const remove = (item: string) =>
    void save(() =>
      form === "assign"
        ? store.review(id, { action: "unassign", name: item })
        : store.update(id, { action: form === "label" ? "unlabel" : "unrequest", name: item }),
    );
  return (
    <>
      <SheetFormField
        label={label}
        value={name}
        editable={!saving}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={form === "label" ? 50 : 39}
        returnKeyType="done"
        submitBehavior="submit"
        onChangeText={setName}
        onSubmitEditing={() => void add()}
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.add")}
            accessibilityState={{ disabled: !ready, busy: saving }}
            disabled={!ready}
            className="size-12 items-center justify-center"
            onPress={() => void add()}
          >
            <Plus size={20} color={ready ? foreground : muted} strokeWidth={2} />
          </Pressable>
        }
      />
      {names.length > 0 ? (
        <View>
          {names.map((item) => (
            <View key={item} className="min-h-12 flex-row items-center">
              <Typography.Paragraph className="min-w-0 flex-1 px-4" numberOfLines={1} style={typeScale.body}>
                {item}
              </Typography.Paragraph>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("common.remove")} ${item}`}
                disabled={!editable}
                className="size-12 items-center justify-center active:opacity-60"
                onPress={() => remove(item)}
              >
                <X size={18} color={muted} strokeWidth={2} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}
