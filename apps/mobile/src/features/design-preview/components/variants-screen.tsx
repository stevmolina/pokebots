import type { AvatarHue } from "@pokebots/contracts/ipc";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Button, Typography } from "heroui-native";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import ExternalLink from "lucide-react-native/icons/external-link";
import Monitor from "lucide-react-native/icons/monitor";
import Play from "lucide-react-native/icons/play";
import Plus from "lucide-react-native/icons/plus";
import Search from "lucide-react-native/icons/search";
import Settings from "lucide-react-native/icons/settings";
import X from "lucide-react-native/icons/x";
import { createContext, type PropsWithChildren, type ReactNode, useContext, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useUniwind } from "uniwind";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import type { PreviewAgent } from "../model/preview-data";
import { PreviewFace } from "./preview-parts";
import { type VariantId, type VT, variantTokens } from "./variant-tokens";

/*
 * Design exploration (not shipped UI). Three visual styles for Rooms, Brain and Computers, drawn
 * with made-up fixture data so they run on a simulator with no server. Open with
 * `openbot://design-preview/variants?style=a|b|c|today&screen=rooms|room|brain|result|computers|new`.
 * Labels are literal here; the picked style moves into the real screens with catalog keys.
 */

const agent = (id: string, name: string, hue: AvatarHue): PreviewAgent => ({ id, name, hue });
const POKE = agent("poke", "Poke", 215);
const DECK = agent("deck", "Pitch Deck", 280);
const FLIGHTS = agent("flights", "Flights", 30);
const BRAIN = agent("brain", "Brain Keeper", 150);

const ROOMS = [
  { id: "r1", agent: POKE, name: "Launch week", last: "Flights: Booked the 9:40 train, details in Memory.", time: "2m", unread: 3, meta: "3 people · 2 agents listening" },
  { id: "r2", agent: DECK, name: "Pitch review", last: "You: Can you tighten slide 4 before noon?", time: "1h", unread: 0, meta: "2 people · 1 agent listening" },
  { id: "r3", agent: BRAIN, name: "Brain curators", last: "Brain Keeper: Two claims look outdated.", time: "Yesterday", unread: 1, meta: "4 people · 2 agents listening" },
  { id: "r4", agent: FLIGHTS, name: "Trip planning", last: "Paused. Resume to let agents reply.", time: "Mon", unread: 0, meta: "Paused", paused: true },
];

const MESSAGES: { id: string; who: "agent" | "user"; agent?: PreviewAgent; text: string }[] = [
  { id: "m1", who: "agent", agent: FLIGHTS, text: "I found two options for Thursday. The early train is cheaper and arrives before the demo." },
  { id: "m2", who: "user", text: "Book the early one, please." },
  { id: "m3", who: "agent", agent: POKE, text: "Done. I added the ticket to the room Memory and put a reminder in Tasks." },
  { id: "m4", who: "agent", agent: DECK, text: "Slides are updated. I trimmed slide 4 to three bullets." },
];

const CLAIMS = [
  { id: "c1", text: "Pokebots servers deploy by themselves from main once the required check passes.", meta: "wiki/deploys.md · verified 12 Nov" },
  { id: "c2", text: "Mobile builds use one dedicated checkout, one build at a time, so disk stays small.", meta: "wiki/mobile.md · verified 3 Dec" },
  { id: "c3", text: "A brain write goes straight to main. No pull request is needed for Steven's brains.", meta: "wiki/brain.md · verified 25 Nov" },
  { id: "c4", text: "Friend servers live in their own stacks and never get host access.", meta: "wiki/machines.md · verified 30 Nov" },
];

const MACHINES = [
  { id: "k1", name: "Design workstation", state: "running", size: "Large", note: "Active 4 min ago" },
  { id: "k2", name: "Build box", state: "stopped", size: "Standard", note: "Stopped yesterday" },
  { id: "k3", name: "Render queue", state: "starting", size: "Large", note: "Starting, about a minute" },
] as const;

const Ctx = createContext<VT>(null as unknown as VT);
const useVT = () => useContext(Ctx);

function T({ children, size = 16, weight = "400", color, lines, style }: { children: ReactNode; size?: number; weight?: "400" | "500" | "600" | "700"; color?: string; lines?: number; style?: object }) {
  const t = useVT();
  return (
    <Typography numberOfLines={lines} style={[{ fontSize: size, lineHeight: Math.round(size * 1.3), fontWeight: weight, color: color ?? t.text }, style]}>
      {children}
    </Typography>
  );
}

function IconBtn({ children, onPress, label }: PropsWithChildren<{ onPress?: () => void; label: string }>) {
  const t = useVT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: t.iconFill,
        borderWidth: t.iconBorder ? 1 : 0,
        borderColor: t.line,
        boxShadow: t.shadow,
      }}
    >
      {children}
    </Pressable>
  );
}

function Face({ a, size = 44 }: { a: PreviewAgent; size?: number }) {
  return <PreviewFace agent={a} size={size} />;
}

function PrimaryButton({ label, icon, onPress, wide }: { label: string; icon?: ReactNode; onPress?: () => void; wide?: boolean }) {
  const t = useVT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        height: wide ? 50 : 38,
        paddingHorizontal: wide ? 24 : 16,
        borderRadius: t.buttonRadius,
        backgroundColor: t.primary,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        boxShadow: t.glow,
      }}
    >
      {icon}
      <T size={wide ? 17 : 15} weight="600" color={t.onPrimary}>
        {label}
      </T>
    </Pressable>
  );
}

function SoftButton({ label, icon, onPress }: { label: string; icon?: ReactNode; onPress?: () => void }) {
  const t = useVT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        height: 34,
        paddingHorizontal: 14,
        borderRadius: t.buttonRadius,
        backgroundColor: t.softFill,
        borderWidth: t.iconBorder ? 1 : 0,
        borderColor: t.line,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      }}
    >
      {icon}
      <T size={14} weight="600" color={t.accent}>
        {label}
      </T>
    </Pressable>
  );
}

/** The screen frame: flat background, safe areas and the compact header. */
function Screen({ title, sub, left, right, children, bottom, large = true }: { title: string; sub?: string; left?: ReactNode; right?: ReactNode; children: ReactNode; bottom?: ReactNode; large?: boolean }) {
  const t = useVT();
  const insets = useSafeAreaInsets();
  const compact = !large || t.compactTitle;
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: compact ? 10 : 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", height: 44, gap: 10 }}>
          {left}
          {compact ? (
            <View style={{ flex: 1, alignItems: left ? "center" : "flex-start" }}>
              <T size={t.compactTitle ? 17 : 17} weight="600" lines={1} style={t.titleCaps ? { letterSpacing: 0.4 } : undefined}>
                {title}
              </T>
              {sub ? (
                <T size={12} color={t.sub} lines={1}>
                  {sub}
                </T>
              ) : null}
            </View>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          <View style={{ flexDirection: "row", gap: 8 }}>{right}</View>
        </View>
        {!compact ? (
          <T size={32} weight="700" style={{ marginTop: 2, letterSpacing: -0.6 }}>
            {title}
          </T>
        ) : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
      {bottom}
      <View style={{ height: insets.bottom }} />
    </View>
  );
}

/** One list row. Flat styles draw a hairline; the card style draws a rounded surface. */
function Item({ children, last, onPress, padded = true }: PropsWithChildren<{ last?: boolean; onPress?: () => void; padded?: boolean }>) {
  const t = useVT();
  const body = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: t.cards ? 14 : 13,
        paddingHorizontal: padded ? (t.cards ? 14 : 0) : 0,
      }}
    >
      {children}
    </View>
  );
  const wrap = t.cards
    ? { marginHorizontal: 16, marginBottom: 10, borderRadius: t.cardRadius, borderCurve: "continuous" as const, backgroundColor: t.surface, borderWidth: t.cardBorder ? 1 : 0, borderColor: t.line, boxShadow: t.shadow }
    : { marginHorizontal: 20, borderBottomWidth: last ? 0 : 0.5, borderColor: t.line };
  return (
    <Pressable onPress={onPress} accessibilityRole={onPress ? "button" : undefined} style={wrap}>
      {body}
    </Pressable>
  );
}

function SectionLabel({ children }: { children: string }) {
  const t = useVT();
  return (
    <T size={t.titleCaps ? 11 : 13} weight="600" color={t.faint} style={{ marginHorizontal: 20, marginTop: 14, marginBottom: 8, letterSpacing: t.titleCaps ? 1.2 : 0, textTransform: t.titleCaps ? "uppercase" : "none" }}>
      {children}
    </T>
  );
}

function Badge({ n }: { n: number }) {
  const t = useVT();
  return (
    <View style={{ minWidth: 22, height: 22, paddingHorizontal: 7, borderRadius: 11, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", boxShadow: t.glow }}>
      <T size={12} weight="700" color={t.onAccent}>
        {String(n)}
      </T>
    </View>
  );
}

/* ------------------------------------------------------------------ Rooms */

function RoomsInbox() {
  const t = useVT();
  const router = useRouter();
  return (
    <Screen title="Rooms" right={<IconBtn label="New room"><Plus size={20} color={t.text} strokeWidth={1.9} /></IconBtn>}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24, paddingTop: 4 }} showsVerticalScrollIndicator={false}>
        {ROOMS.map((r, i) => (
          <Item key={r.id} last={i === ROOMS.length - 1} onPress={() => router.setParams({ screen: "room" })}>
            <Face a={r.agent} size={46} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <T size={t.titleCaps ? 15.5 : 17} weight="600" lines={1} style={{ flexShrink: 1 }}>
                  {r.name}
                </T>
                {r.paused ? (
                  <View style={{ paddingHorizontal: 7, paddingVertical: 1, borderRadius: 6, backgroundColor: t.softFill }}>
                    <T size={11} weight="600" color={t.sub}>
                      Paused
                    </T>
                  </View>
                ) : null}
              </View>
              <T size={t.titleCaps ? 13.5 : 15} color={t.sub} lines={1}>
                {r.last}
              </T>
              <T size={12} color={t.faint} lines={1}>
                {r.meta}
              </T>
            </View>
            <View style={{ alignItems: "flex-end", gap: 6 }}>
              <T size={12.5} color={r.unread ? t.accent : t.faint}>
                {r.time}
              </T>
              {r.unread ? <Badge n={r.unread} /> : <View style={{ height: 22 }} />}
            </View>
          </Item>
        ))}
      </ScrollView>
    </Screen>
  );
}

function Tabs({ items, active }: { items: string[]; active: string }) {
  const t = useVT();
  if (t.pillTabs)
    return (
      <View style={{ marginHorizontal: 16, marginBottom: 8, padding: 3, borderRadius: 14, backgroundColor: t.softFill, flexDirection: "row" }}>
        {items.map((i) => (
          <View key={i} style={{ flex: 1, height: 32, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: i === active ? t.surface : "transparent", boxShadow: i === active ? t.shadow : undefined }}>
            <T size={14} weight={i === active ? "600" : "500"} color={i === active ? t.text : t.sub}>
              {i}
            </T>
          </View>
        ))}
      </View>
    );
  return (
    <View style={{ flexDirection: "row", gap: 22, marginHorizontal: 20, borderBottomWidth: 0.5, borderColor: t.line, marginBottom: 6 }}>
      {items.map((i) => (
        <View key={i} style={{ paddingVertical: 9, borderBottomWidth: 2, borderColor: i === active ? t.accent : "transparent", marginBottom: -0.5, boxShadow: i === active ? t.underlineGlow : undefined }}>
          <T size={t.titleCaps ? 13 : 15} weight={i === active ? "600" : "500"} color={i === active ? t.text : t.sub}>
            {i}
          </T>
        </View>
      ))}
    </View>
  );
}

function Composer({ reply }: { reply?: string }) {
  const t = useVT();
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, backgroundColor: t.bg, borderTopWidth: t.cards ? 0 : 0.5, borderColor: t.line }}>
      {reply ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingBottom: 8 }}>
          <View style={{ width: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: t.accent }} />
          <View style={{ flex: 1 }}>
            <T size={12.5} weight="600" color={t.accent}>
              Replying to Flights
            </T>
            <T size={13} color={t.sub} lines={1}>
              I found two options for Thursday...
            </T>
          </View>
          <X size={18} color={t.sub} />
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingLeft: 18, paddingRight: 6, borderRadius: t.composerRadius, backgroundColor: t.composerFill, borderWidth: t.iconBorder ? 1 : 0, borderColor: t.line, boxShadow: t.shadow }}>
        <TextInput placeholder="Message the room" placeholderTextColor={t.faint} style={{ flex: 1, fontSize: 16, color: t.text, paddingVertical: 12 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Send" style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.primary, alignItems: "center", justifyContent: "center", boxShadow: t.glow }}>
          <ArrowUp size={19} color={t.onPrimary} strokeWidth={2.2} />
        </Pressable>
      </View>
    </View>
  );
}

function RoomChat() {
  const t = useVT();
  const router = useRouter();
  return (
    <Screen
      title="Launch week"
      sub="3 people · 2 agents listening · Room details"
      large={false}
      left={<IconBtn label="Back" onPress={() => router.setParams({ screen: "rooms" })}><ChevronLeft size={22} color={t.text} strokeWidth={1.9} /></IconBtn>}
      right={<IconBtn label="Room details"><Ellipsis size={20} color={t.text} /></IconBtn>}
      bottom={<Composer reply="Flights" />}
    >
      <Tabs items={["Messages", "Memory", "Tasks"]} active="Messages" />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} showsVerticalScrollIndicator={false}>
        <T size={12} color={t.faint} style={{ textAlign: "center" }}>
          Today 9:12
        </T>
        {MESSAGES.map((m) =>
          m.who === "user" ? (
            <View key={m.id} style={{ alignItems: "flex-end" }}>
              <View style={{ maxWidth: "78%", paddingHorizontal: 15, paddingVertical: 9, borderRadius: t.bubbleRadius, backgroundColor: t.userBubble, boxShadow: t.glowSoft }}>
                <T size={16} color={t.onUserBubble}>
                  {m.text}
                </T>
              </View>
            </View>
          ) : (
            <View key={m.id} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
              {m.agent ? <Face a={m.agent} size={30} /> : null}
              <View style={{ flexShrink: 1, maxWidth: "82%" }}>
                <T size={12} weight="600" color={t.sub} style={{ marginBottom: 3 }}>
                  {m.agent?.name}
                </T>
                <View style={t.agentBubble ? { paddingHorizontal: 14, paddingVertical: 9, borderRadius: t.bubbleRadius, backgroundColor: t.surface, borderWidth: t.cardBorder ? 1 : 0, borderColor: t.line } : undefined}>
                  <T size={16}>{m.text}</T>
                </View>
              </View>
            </View>
          ),
        )}
      </ScrollView>
    </Screen>
  );
}

/* ------------------------------------------------------------------ Brain */

function BrainPicker() {
  const t = useVT();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Choose brain" style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", marginHorizontal: 16, marginBottom: 10, paddingHorizontal: 12, height: 32, borderRadius: 16, backgroundColor: t.softFill, borderWidth: t.iconBorder ? 1 : 0, borderColor: t.line }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.ok }} />
      <T size={14} weight="600">
        Pokebots brain
      </T>
      <ChevronDown size={16} color={t.sub} />
    </Pressable>
  );
}

function SearchField({ value }: { value: string }) {
  const t = useVT();
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 12, height: 46, borderRadius: t.fieldRadius, backgroundColor: t.fieldFill, borderWidth: t.iconBorder ? 1 : 0, borderColor: t.line, flexDirection: "row", alignItems: "center", paddingHorizontal: 14, gap: 10, boxShadow: t.shadow }}>
      <Search size={19} color={t.sub} />
      <T size={16} style={{ flex: 1 }} lines={1}>
        {value}
      </T>
      <X size={18} color={t.faint} />
    </View>
  );
}

function BrainHome() {
  const t = useVT();
  const router = useRouter();
  return (
    <Screen title="Brain" right={<IconBtn label="Add"><Plus size={20} color={t.text} strokeWidth={1.9} /></IconBtn>}>
      <BrainPicker />
      <SearchField value="deploy" />
      <View style={{ flexDirection: "row", gap: 8, marginHorizontal: 16, marginBottom: 4 }}>
        {["Results", "Pages", "Files", "Chats"].map((c, i) => (
          <View key={c} style={{ paddingHorizontal: 13, height: 30, borderRadius: 15, justifyContent: "center", backgroundColor: i === 0 ? t.chipActive : t.softFill }}>
            <T size={13.5} weight="600" color={i === 0 ? t.onChipActive : t.sub}>
              {c}
            </T>
          </View>
        ))}
      </View>
      <ScrollView contentContainerStyle={{ paddingTop: 6, paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
        <SectionLabel>4 results</SectionLabel>
        {CLAIMS.map((c, i) => (
          <Item key={c.id} last={i === CLAIMS.length - 1} onPress={() => router.setParams({ screen: "result" })}>
            <View style={{ flex: 1, gap: 4 }}>
              <T size={t.titleCaps ? 14.5 : 16} lines={2} weight="500">
                {c.text}
              </T>
              <T size={12.5} color={t.faint} lines={1}>
                {c.meta}
              </T>
            </View>
            <ChevronRight size={18} color={t.faint} />
          </Item>
        ))}
      </ScrollView>
    </Screen>
  );
}

function BrainResult() {
  const t = useVT();
  const router = useRouter();
  return (
    <Screen
      title="Claim"
      sub="Pokebots brain"
      large={false}
      left={<IconBtn label="Back" onPress={() => router.setParams({ screen: "brain" })}><ChevronLeft size={22} color={t.text} strokeWidth={1.9} /></IconBtn>}
      right={<IconBtn label="Edit, forget"><Ellipsis size={20} color={t.text} /></IconBtn>}
    >
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} showsVerticalScrollIndicator={false}>
        <T size={22} weight="600" style={{ letterSpacing: -0.3 }}>
          Pokebots servers deploy by themselves from main once the required check passes.
        </T>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {["wiki/deploys.md:14", "Durable", "Verified 12 Nov"].map((m) => (
            <View key={m} style={{ paddingHorizontal: 10, height: 26, borderRadius: 13, justifyContent: "center", backgroundColor: t.softFill }}>
              <T size={12.5} weight="500" color={t.sub}>
                {m}
              </T>
            </View>
          ))}
        </View>
        <View style={{ borderRadius: t.cards ? t.cardRadius : 0, backgroundColor: t.cards ? t.surface : "transparent", padding: t.cards ? 16 : 0, borderTopWidth: t.cards ? 0 : 0.5, borderColor: t.line, paddingTop: t.cards ? 16 : 16, gap: 8 }}>
          <T size={13} weight="600" color={t.faint}>
            Replaces
          </T>
          <T size={15} color={t.sub}>
            Deploys ran by hand from the Contabo box after each merge.
          </T>
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <PrimaryButton label="Open source" icon={<ExternalLink size={16} color={t.onPrimary} />} />
          <SoftButton label="Open page" />
        </View>
      </ScrollView>
    </Screen>
  );
}

/* -------------------------------------------------------------- Computers */

function MachineRow({ m, last }: { m: (typeof MACHINES)[number]; last: boolean }) {
  const t = useVT();
  const word = m.state === "running" ? "Running" : m.state === "stopped" ? "Stopped" : "Starting";
  const color = m.state === "running" ? t.ok : m.state === "stopped" ? t.faint : t.accent;
  return (
    <Item last={last}>
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: t.softFill, alignItems: "center", justifyContent: "center" }}>
        <Monitor size={22} color={t.text} strokeWidth={1.6} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T size={t.titleCaps ? 15.5 : 17} weight="600" lines={1}>
          {m.name}
        </T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
          <T size={13.5} color={t.sub} lines={1}>
            {word} · {m.size}
          </T>
        </View>
        <T size={12} color={t.faint}>
          {m.note}
        </T>
      </View>
      {m.state === "running" ? <PrimaryButton label="Open live view" /> : null}
      {m.state === "stopped" ? <SoftButton label="Resume" icon={<Play size={14} color={t.accent} />} /> : null}
      {m.state === "starting" ? <ActivityIndicator color={t.accent} /> : null}
    </Item>
  );
}

function Computers({ sheet }: { sheet?: boolean }) {
  const t = useVT();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      <Screen
        title="Computers"
        right={
          <>
            <IconBtn label="Connection settings"><Settings size={19} color={t.text} strokeWidth={1.7} /></IconBtn>
            <IconBtn label="New computer"><Plus size={20} color={t.text} strokeWidth={1.9} /></IconBtn>
          </>
        }
      >
        <ScrollView contentContainerStyle={{ paddingBottom: 24, paddingTop: 4 }} showsVerticalScrollIndicator={false}>
          <SectionLabel>Your computers</SectionLabel>
          {MACHINES.map((m, i) => (
            <MachineRow key={m.id} m={m} last={i === MACHINES.length - 1} />
          ))}
        </ScrollView>
      </Screen>
      {sheet ? (
        <View style={{ position: "absolute", inset: 0, backgroundColor: t.scrim, justifyContent: "flex-end" }}>
          <View style={{ height: "72%", backgroundColor: t.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderCurve: "continuous", paddingHorizontal: 20, paddingTop: 10, paddingBottom: insets.bottom + 16, gap: 14 }}>
            <View style={{ alignSelf: "center", width: 38, height: 5, borderRadius: 3, backgroundColor: t.line }} />
            <T size={20} weight="700" style={{ marginTop: 6 }}>
              New computer
            </T>
            <View style={{ height: 48, borderRadius: t.fieldRadius, backgroundColor: t.fieldFill, borderWidth: t.iconBorder ? 1 : 0, borderColor: t.line, paddingHorizontal: 14, justifyContent: "center" }}>
              <T size={16} color={t.faint}>
                Name (optional)
              </T>
            </View>
            <T size={13} weight="600" color={t.faint}>
              Size
            </T>
            {[
              ["Standard", "Everyday work and light builds", false],
              ["Large", "Heavy builds, video and long jobs", true],
            ].map(([name, desc, on]) => (
              <View key={String(name)} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: t.cardRadius, backgroundColor: t.surface, borderWidth: on ? 1.5 : t.cardBorder ? 1 : 0, borderColor: on ? t.accent : t.line, boxShadow: on ? t.glowSoft : undefined }}>
                <View style={{ flex: 1 }}>
                  <T size={16} weight="600">
                    {String(name)}
                  </T>
                  <T size={13.5} color={t.sub}>
                    {String(desc)}
                  </T>
                </View>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? t.accent : t.line, alignItems: "center", justifyContent: "center" }}>
                  {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.accent }} /> : null}
                </View>
              </View>
            ))}
            <View style={{ flex: 1 }} />
            <PrimaryButton label="Start computer" wide />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/* ----------------------------------------------------------------- Today */

/** The current screens' layout: the real settings rows, buttons and fields, with fixture data. */
function Today({ screen }: { screen: string }) {
  const insets = useSafeAreaInsets();
  const { theme } = useUniwind();
  const color = theme === "dark" ? "#ffffff" : "#000000";
  const bg = theme === "dark" ? "#000000" : "#f2f2f7";
  const title = screen === "rooms" || screen === "room" ? "Rooms" : screen === "computers" || screen === "new" ? "Cloud computers" : "Brain";
  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <View style={{ paddingTop: insets.top + 12, height: insets.top + 56, alignItems: "center" }}>
        <Typography style={{ fontSize: 17, fontWeight: "600", color }}>{title}</Typography>
      </View>
      <ScrollView contentContainerStyle={{ gap: 28, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 60 }}>
        {screen === "rooms" || screen === "room" ? (
          <>
            <Typography style={{ color }}>Account: Linked · Native</Typography>
            <SettingsSection>
              {ROOMS.map((r) => (
                <SettingsRow key={r.id} onPress={() => undefined}>
                  <Typography>
                    {r.name}
                    {r.unread ? `  (${r.unread})` : ""}
                  </Typography>
                </SettingsRow>
              ))}
            </SettingsSection>
            <Typography style={{ color }}>Notice: be kind. Invite link · Agents: Flights listening, Poke listening</Typography>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Button>Messages</Button>
              <Button>Memory</Button>
              <Button>Tasks</Button>
              <Button>Copy invite</Button>
            </View>
            {MESSAGES.map((m) => (
              <Typography key={m.id} style={{ color }}>
                {m.who === "user" ? "You" : m.agent?.name}: {m.text}
              </Typography>
            ))}
            <SheetFormField label="Message" value="" onChangeText={() => undefined} />
            <Button>Send</Button>
          </>
        ) : null}
        {screen === "brain" || screen === "result" ? (
          <>
            <Typography style={{ color }}>Account: Linked · Native</Typography>
            <SettingsSection>
              <SettingsRow onPress={() => undefined}>
                <Typography>pokebots/pokebots-brain</Typography>
              </SettingsRow>
              <SettingsRow onPress={() => undefined}>
                <Typography>stevmolina/personal-brain</Typography>
              </SettingsRow>
            </SettingsSection>
            <Typography style={{ color }}>pokebots/pokebots-brain</Typography>
            <SheetFormField label="Search" value="deploy" onChangeText={() => undefined} />
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Button>Search</Button>
              <Button>Pages</Button>
              <Button>Files</Button>
              <Button>Chats</Button>
            </View>
            {CLAIMS.slice(0, 2).map((c) => (
              <SettingsRow key={c.id} onPress={() => undefined}>
                <View>
                  <Typography>{c.text}</Typography>
                  <Typography>{c.meta}</Typography>
                </View>
              </SettingsRow>
            ))}
            <SheetFormField label="Path" value="" onChangeText={() => undefined} />
            <Button>Add file</Button>
            <SheetFormField multiline label="Fact" value="" onChangeText={() => undefined} />
            <Button>Remember</Button>
          </>
        ) : null}
        {screen === "computers" || screen === "new" ? (
          <>
            <Typography style={{ color }}>Account: Linked · Native</Typography>
            <Button>Refresh</Button>
            <Button>Connect account</Button>
            <SheetFormField label="Name" value="" onChangeText={() => undefined} />
            <Button>Start new computer (Standard)</Button>
            <Button>Refresh</Button>
            {MACHINES.map((m) => (
              <SettingsRow key={m.id} onPress={() => undefined}>
                <Typography>
                  {m.name} · {m.state}
                </Typography>
              </SettingsRow>
            ))}
            <Button>Start</Button>
            <Button>Screenshot</Button>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

/* ----------------------------------------------------------------- Route */

/** Tour order: today (3 screens), then each style (6 screens). One slot is TOUR_MS long. */
const TOUR: [string, string][] = [
  ...["rooms", "brain", "computers"].map((s): [string, string] => ["today", s]),
  ...["a", "b", "c"].flatMap((st) => ["rooms", "room", "brain", "result", "computers", "new"].map((s): [string, string] => [st, s])),
];
export const TOUR_MS = 6000;
export const tourIndex = (now: number) => Math.floor(now / TOUR_MS) % TOUR.length;

export function VariantsScreen() {
  const params = useLocalSearchParams<{ style?: string; screen?: string; tour?: string }>();
  const { theme } = useUniwind();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!params.tour) return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [params.tour]);
  // With `tour=1` the screen follows the wall clock, so a script can name each screenshot by its time.
  const slot = params.tour ? TOUR[tourIndex(Date.now())] : undefined;
  const style = slot?.[0] ?? params.style ?? "a";
  const screen = slot?.[1] ?? params.screen ?? "rooms";
  if (style === "today") return <Today screen={screen} />;
  const id: VariantId = style === "b" || style === "c" ? style : "a";
  const tokens = variantTokens(id, theme === "dark");
  return (
    <Ctx.Provider value={tokens}>
      {screen === "room" ? <RoomChat /> : null}
      {screen === "brain" ? <BrainHome /> : null}
      {screen === "result" ? <BrainResult /> : null}
      {screen === "computers" ? <Computers /> : null}
      {screen === "new" ? <Computers sheet /> : null}
      {!["room", "brain", "result", "computers", "new"].includes(screen) ? <RoomsInbox /> : null}
    </Ctx.Provider>
  );
}
