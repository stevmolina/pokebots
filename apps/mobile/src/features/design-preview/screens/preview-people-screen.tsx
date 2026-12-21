import { useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import Clock3 from "lucide-react-native/icons/clock-3";
import LayoutGrid from "lucide-react-native/icons/layout-grid";
import Plus from "lucide-react-native/icons/plus";
import Search from "lucide-react-native/icons/search";
import X from "lucide-react-native/icons/x";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColumnWidth } from "@/shared/components/adaptive-split";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { PreviewCircleButton, PreviewFace, PreviewGlass } from "../components/preview-parts";
import { usePreviewTime } from "../components/preview-time";
import { PREVIEW_MAIN_AGENT, PREVIEW_SECTIONS, type PreviewChat } from "../model/preview-data";
import {
  hiddenPeopleLine,
  PREVIEW_PEOPLE,
  PREVIEW_PEOPLE_COPY,
  type PreviewPerson,
} from "../model/preview-people-data";
import { previewProfile, previewSize as size, previewType as type } from "../model/preview-tokens";

const VIEWS = ["open", "hidden", "invite", "kept", "join"] as const;
type PeopleView = (typeof VIEWS)[number];

const CHATS: readonly PreviewChat[] = PREVIEW_SECTIONS[0]?.chats.slice(0, 4) ?? [];
const copy = PREVIEW_PEOPLE_COPY;

function readView(value: string | string[] | undefined): PeopleView {
  const raw = Array.isArray(value) ? value[0] : value;
  return VIEWS.find((view) => view === raw) ?? "open";
}

/** The phone look of a people list that hides, on the calm design preview. */
export function PreviewPeopleScreen() {
  const { t } = useText();
  const params = useLocalSearchParams<{ view?: string | string[] }>();
  const view = readView(params.view);
  const colors = useCalmColors();
  const insets = useSafeAreaInsets();
  const width = useColumnWidth();
  const time = usePreviewTime();
  const [bringChief, setBringChief] = useState(true);
  const [bringResearch, setBringResearch] = useState(true);
  const listOpen = view === "open" || view === "join";
  const quiet = view === "hidden" || view === "invite" || view === "kept";
  const searchWidth = width - size.bottomBarInset * 2 - size.gridButton - size.bottomBarGap;
  const online = PREVIEW_PEOPLE.filter((person) => person.online);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + size.headerButton + 16,
          paddingBottom: insets.bottom + size.bottomBarBottom + size.searchHeight + (quiet ? 88 : 40),
        }}
        showsVerticalScrollIndicator={false}
      >
        {view === "invite" ? <InviteCard /> : null}
        {listOpen ? (
          <>
            <HideBar />
            <AddRow />
            {PREVIEW_PEOPLE.map((person) => (
              <PersonRow key={person.id} person={person} />
            ))}
          </>
        ) : (
          <>
            <View style={{ alignSelf: "center", alignItems: "center", marginBottom: size.sectionsTop }}>
              <PreviewFace agent={PREVIEW_MAIN_AGENT} size={size.heroAvatar} />
              <Typography style={[type.heroLabel, { color: colors.title, marginTop: size.heroLabelGap }]}>
                {PREVIEW_MAIN_AGENT.name}
              </Typography>
            </View>
            {CHATS.map((chat) => (
              <View
                key={chat.agent.id}
                style={{
                  height: size.rowHeight,
                  flexDirection: "row",
                  alignItems: "center",
                  paddingLeft: size.rowAvatarInset,
                  paddingRight: size.rowTrailingInset,
                }}
              >
                <PreviewFace agent={chat.agent} size={size.rowAvatar} />
                <View style={{ flex: 1, marginLeft: size.rowTextGap }}>
                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: size.rowTrailingGap }}>
                    <Typography numberOfLines={1} style={[type.rowTitle, { flex: 1, color: colors.title }]}>
                      {chat.agent.name}
                    </Typography>
                    <Typography style={[type.rowTime, { color: colors.time }]}>{time.row(chat.minutesAgo)}</Typography>
                  </View>
                  <Typography numberOfLines={1} style={[type.rowPreview, { color: colors.preview }]}>
                    {chat.preview}
                  </Typography>
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>

      <View style={{ position: "absolute", top: insets.top, left: size.headerInset + insets.left }}>
        <PreviewGlass width={size.headerButton} height={size.headerButton}>
          <ProfileAvatar name={copy.you} neutral size={size.headerButton - 6} />
        </PreviewGlass>
      </View>
      <View style={{ position: "absolute", top: insets.top, right: size.headerInset + insets.right }}>
        <PreviewCircleButton label={t("mobile.workspace.preview.newChat")}>
          <Plus size={22} color={colors.icon} strokeWidth={1.6} />
        </PreviewCircleButton>
      </View>

      {quiet ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view === "kept" ? copy.keptLabel : copy.hiddenLabel}
          onPress={() => void haptics.selection()}
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: size.bottomBarBottom + size.searchHeight + 8,
            paddingHorizontal: size.rowAvatarInset,
            paddingVertical: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            borderTopWidth: 1,
            borderTopColor: colors.groupSeparator,
            backgroundColor: colors.background,
          }}
        >
          <View style={{ flexDirection: "row" }}>
            {online.slice(0, 3).map((person, index) => (
              <View key={person.id} style={{ marginLeft: index === 0 ? 0 : -10 }}>
                <ProfileAvatar name={person.name} size={28} />
              </View>
            ))}
          </View>
          <View style={{ flex: 1 }}>
            <Typography style={[type.rowTitle, { color: colors.title }]}>{copy.people}</Typography>
            <Typography style={[type.rowPreview, { color: colors.preview }]}>
              {view === "kept" ? copy.kept : hiddenPeopleLine(online.length)}
            </Typography>
          </View>
          {view === "kept" ? (
            <View
              style={{
                width: size.unreadDot,
                height: size.unreadDot,
                borderRadius: size.unreadDot / 2,
                backgroundColor: colors.accent,
              }}
            />
          ) : null}
          <ChevronRight size={18} color={colors.section} strokeWidth={1.8} />
        </Pressable>
      ) : null}

      <View
        style={{
          position: "absolute",
          left: size.bottomBarInset + insets.left,
          right: size.bottomBarInset + insets.right,
          bottom: size.bottomBarBottom,
          flexDirection: "row",
          alignItems: "center",
          gap: size.bottomBarGap,
        }}
      >
        <PreviewCircleButton label={t("mobile.workspace.preview.apps")} size={size.gridButton}>
          <LayoutGrid size={22} color={colors.icon} strokeWidth={1.8} />
        </PreviewCircleButton>
        <PreviewGlass width={searchWidth} height={size.searchHeight}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingLeft: 15, gap: 10 }}>
            <Search size={21} color={colors.icon} strokeWidth={2.5} />
            <Typography style={[type.search, { color: colors.placeholder }]}>
              {t("mobile.workspace.preview.search")}
            </Typography>
          </View>
        </PreviewGlass>
      </View>

      {view === "join" ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingTop: 10,
            paddingBottom: insets.bottom + 16,
            paddingHorizontal: previewProfile.groupInset,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            borderCurve: "continuous",
            backgroundColor: colors.sheetBackground,
            borderTopWidth: 1,
            borderTopColor: colors.groupSeparator,
            gap: 14,
          }}
        >
          <View
            style={{
              alignSelf: "center",
              width: 36,
              height: 5,
              borderRadius: 3,
              backgroundColor: colors.groupSeparator,
            }}
          />
          <View style={{ alignItems: "center", gap: 6 }}>
            <ProfileAvatar name={PREVIEW_PEOPLE[0]?.name ?? copy.you} size={72} />
            <Typography style={[type.profileName, { color: colors.title }]}>{PREVIEW_PEOPLE[0]?.name}</Typography>
            <Typography style={[type.rowPreview, { color: colors.preview }]}>{copy.vicStatus}</Typography>
            <Typography style={[type.groupCaption, { color: colors.section }]}>{copy.vicServer}</Typography>
          </View>
          <Typography style={[type.groupCaption, { color: colors.section }]}>{copy.include}</Typography>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <JoinChip label={copy.chief} selected={bringChief} onPress={() => setBringChief((value) => !value)} />
            <JoinChip
              label={copy.research}
              selected={bringResearch}
              onPress={() => setBringResearch((value) => !value)}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.join}
            onPress={() => void haptics.selection()}
            style={{
              height: 48,
              borderRadius: 14,
              borderCurve: "continuous",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.strongFill,
            }}
          >
            <Typography style={[type.rowTitle, { color: colors.background }]}>{copy.join}</Typography>
          </Pressable>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Clock3 size={14} color={colors.section} strokeWidth={1.8} />
            <Typography style={[type.help, { flex: 1, color: colors.preview }]}>{copy.joinNote}</Typography>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function HideBar() {
  const colors = useCalmColors();
  return (
    <View
      style={{
        marginHorizontal: previewProfile.groupInset,
        marginBottom: 8,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: previewProfile.groupRadius,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: colors.groupSeparator,
        backgroundColor: colors.groupBackground,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <View>
        <Typography style={[type.rowTitle, { color: colors.title }]}>{copy.people}</Typography>
        <Typography style={[type.rowPreview, { color: colors.preview }]}>{copy.hides}</Typography>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.closeList} hitSlop={8}>
        <X size={18} color={colors.icon} strokeWidth={1.8} />
      </Pressable>
    </View>
  );
}

function AddRow() {
  const colors = useCalmColors();
  return (
    <View
      style={{
        marginHorizontal: previewProfile.groupInset,
        marginBottom: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <View
        style={{
          flex: 1,
          height: 36,
          borderRadius: 10,
          borderCurve: "continuous",
          justifyContent: "center",
          paddingHorizontal: 12,
          backgroundColor: colors.softFill,
        }}
      >
        <Typography style={[type.rowPreview, { color: colors.placeholder }]}>{copy.addPlaceholder}</Typography>
      </View>
      <View
        style={{
          height: 36,
          paddingHorizontal: 14,
          borderRadius: 10,
          borderCurve: "continuous",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.softFill,
        }}
      >
        <Typography style={[type.chip, { color: colors.title }]}>{copy.add}</Typography>
      </View>
    </View>
  );
}

function PersonRow({ person }: { person: PreviewPerson }) {
  const colors = useCalmColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={person.name}
      style={{
        minHeight: 64,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: size.rowAvatarInset,
        paddingRight: size.rowTrailingInset,
        gap: 12,
      }}
    >
      <View>
        <ProfileAvatar name={person.name} size={44} />
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: 12,
            height: 12,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: colors.background,
            backgroundColor: person.online ? colors.accent : colors.sectionCount,
          }}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Typography numberOfLines={1} style={[type.rowTitle, { color: colors.title }]}>
          {person.name}
        </Typography>
        <Typography numberOfLines={1} style={[type.rowPreview, { color: colors.preview }]}>
          {person.server} · {person.status}
        </Typography>
      </View>
      {person.agent ? (
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 8,
            backgroundColor: colors.softFill,
          }}
        >
          <Typography style={[type.groupCaption, { color: colors.preview }]}>{person.agent}</Typography>
        </View>
      ) : null}
    </Pressable>
  );
}

function InviteCard() {
  const colors = useCalmColors();
  return (
    <View
      accessibilityRole="summary"
      accessibilityLabel={copy.inviteLabel}
      style={{
        marginHorizontal: previewProfile.groupInset,
        marginBottom: 12,
        padding: 14,
        gap: 12,
        borderRadius: previewProfile.groupRadius,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: colors.groupSeparator,
        backgroundColor: colors.groupBackground,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Clock3 size={14} color={colors.accent} strokeWidth={1.8} />
        <Typography style={[type.groupCaption, { color: colors.accent }]}>{copy.inviteKicker}</Typography>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <ProfileAvatar name={copy.you} size={40} />
        <View style={{ flex: 1 }}>
          <Typography style={[type.rowTitle, { color: colors.title }]}>{copy.inviteTitle}</Typography>
          <Typography style={[type.rowPreview, { color: colors.preview }]}>{copy.inviteMeta}</Typography>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View
          style={{
            flex: 1,
            height: 40,
            borderRadius: 12,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.softFill,
          }}
        >
          <Typography style={[type.chip, { color: colors.title }]}>{copy.close}</Typography>
        </View>
        <View
          style={{
            flex: 1,
            height: 40,
            borderRadius: 12,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.strongFill,
          }}
        >
          <Typography style={[type.chip, { color: colors.background }]}>{copy.joinAction}</Typography>
        </View>
      </View>
    </View>
  );
}

function JoinChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const colors = useCalmColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 12,
        height: previewProfile.chipHeight,
        borderRadius: previewProfile.chipHeight / 2,
        borderCurve: "continuous",
        backgroundColor: selected ? colors.accent : colors.softFill,
      }}
    >
      {selected ? <Check size={14} color={colors.onAccent} strokeWidth={2.2} /> : null}
      <Typography style={[type.chip, { color: selected ? colors.onAccent : colors.title }]}>{label}</Typography>
    </Pressable>
  );
}
