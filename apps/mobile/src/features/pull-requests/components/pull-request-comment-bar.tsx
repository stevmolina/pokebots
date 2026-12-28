import { useThemeColor } from "heroui-native/hooks";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** A comment for GitHub. The text stays in the field until the host confirms it. */
export function PullRequestCommentBar({ onSend }: { onSend: (body: string) => Promise<boolean> }) {
  const { t } = useText();
  const [muted, onAccent] = useThemeColor(["muted", "accent-foreground"]).map(String);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const locked = useRef(false);
  const ready = draft.trim().length > 0 && !sending;
  async function send() {
    const body = draft.trim();
    if (!body || locked.current) return;
    locked.current = true;
    setSending(true);
    try {
      const sent = await onSend(body);
      void haptics.notification(sent ? "success" : "error");
      if (sent) setDraft("");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  return (
    <View className="bg-sheet px-4 pt-2 pb-safe-offset-2">
      <SheetFormField
        label={t("pulls.comment")}
        hideLabel
        placeholder={t("pulls.comment")}
        appearance="soft"
        value={draft}
        editable={!sending}
        maxLength={60_000}
        returnKeyType="send"
        submitBehavior="submit"
        onChangeText={setDraft}
        onSubmitEditing={() => void send()}
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("pulls.send")}
            accessibilityState={{ disabled: !ready, busy: sending }}
            disabled={!ready}
            className="size-12 items-center justify-center"
            onPress={() => void send()}
          >
            <View className="size-8 items-center justify-center">
              {/* Android keeps square corners when a mounted view gets its first background, so the circle mounts new. */}
              {ready ? <View className="absolute inset-0 rounded-full bg-accent" /> : null}
              <ArrowUp size={18} color={ready ? onAccent : muted} strokeWidth={2.2} />
            </View>
          </Pressable>
        }
      />
    </View>
  );
}
