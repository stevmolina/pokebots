import { agentProviderName } from "@pokebots/contracts/agent-providers";
import {
  type AgentProviderId,
  canAdministerServer,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  HOME_MACHINE_ID,
} from "@pokebots/contracts/ipc";
import { CLAUDE_API_KEY_ACCOUNT_ID } from "@pokebots/contracts/team-protocol/claude-api-key-v1";
import { useQuery } from "@tanstack/react-query";
import { Button, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Check from "lucide-react-native/icons/check";
import { createContext, type ReactNode, use, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import Animated, { ZoomIn } from "react-native-reanimated";
import { currentMachineId, workMoveText } from "@/features/agents/model/run-on";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { isProviderKeyAccount } from "@/features/servers/model/provider-admin";
import { useOpenSignIn } from "@/features/servers/model/use-open-sign-in";
import { useServerProviderAccounts, useServerProviders } from "@/features/servers/model/use-server-providers";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import type { ChatBubbleMessage } from "../model/chat-messages";
import {
  accountSignInMethod,
  failedSignInScope,
  isFailedRunner,
  type SignInResendMode,
  signInAccess,
  signInAccountId,
  signInAttempts,
} from "../model/provider-sign-in";

/** What a chat with one agent gives its failed turns. A chat without it shows the error text only. */
export interface ChatSignIn {
  serverId: string;
  agentId: string;
  /** Null for the agent's own chat. */
  taskId: string | null;
  provider: AgentProviderId;
  /** The agent's own provider. A side session can run on another one. */
  agentProvider: AgentProviderId;
  /** The provider account that a side session chose for itself. */
  threadAccountId?: string | undefined;
  /** The row of the newest message of the reader. Null when the list does not show the latest page. */
  newestUserMessageId: string | null;
  /** The host's id of a row: a message sent from this phone keeps its local row id. */
  hostId: (rowId: string) => string;
  resendMode: (message: ChatBubbleMessage) => SignInResendMode;
  /** Sends the failed message again, through the outbox. */
  resend: (message: ChatBubbleMessage) => void;
}

export const ChatSignInContext = createContext<ChatSignIn | null>(null);

interface FailureProps {
  reason: string;
  message: ChatBubbleMessage;
  /** The plain error text, shown when the card has nothing to offer. */
  fallback: ReactNode;
}

/** The place of a failed turn's error: a Connect card for an expired sign-in, else the error text. */
export function ChatSignInFailure({ reason, message, fallback }: FailureProps) {
  const chat = use(ChatSignInContext);
  const { sourceText } = useText();
  if (!chat) return fallback;
  const newest = chat.newestUserMessageId === message.id;
  const card = { chat, message, reason, newest, fallback };
  const stated = message.kind === "message" ? message.signInFailure : undefined;
  const scope = failedSignInScope(stated, reason, chat.provider, sourceText);
  if (scope === "home") return <HomeSignIn {...card} />;
  // The machine of a runner's failure is checked against the session's placement.
  if (newest && scope === "runner") return <RunnerSignIn {...card} />;
  return fallback;
}

type CardProps = FailureProps & { chat: ChatSignIn; newest: boolean };

function HomeSignIn({ chat, message, newest, fallback }: CardProps) {
  const { serverId } = chat;
  const key = JSON.stringify([serverId, chat.agentId, chat.taskId, chat.hostId(message.id)]);
  const phase = useSyncExternalStore(signInAttempts.subscribe, () => signInAttempts.phase(key));
  const connected = phase === "connected" || phase === "resent";
  // An older failure without a sign-in of its own reads nothing from the host.
  if (!newest && !connected) return fallback;
  return <HomeSignInCard chat={chat} message={message} attempt={key} phase={phase} fallback={fallback} />;
}

function HomeSignInCard({
  chat,
  message,
  attempt,
  phase,
  fallback,
}: {
  chat: ChatSignIn;
  message: ChatBubbleMessage;
  attempt: string;
  phase: string | undefined;
  fallback: ReactNode;
}) {
  const { t } = useText();
  const { serverId, provider } = chat;
  const name = agentProviderName(provider);
  const role = useMobileWorkspaceSelector((current) => current.servers.find((item) => item.id === serverId)?.role);
  const { available, admin, rows } = useServerProviders(serverId);
  const { list } = useServerProviderAccounts(serverId, admin);
  const row = rows.find((candidate) => candidate.id === provider);
  const openSignIn = useOpenSignIn();
  const reduced = useReducedMotion();
  const successColor = useThemeColor("success");
  const mode = chat.resendMode(message);

  if (phase === "connected" || phase === "resent")
    return (
      <Card provider={provider} title={name}>
        <View className="flex-row items-center gap-1" accessible accessibilityRole="text">
          <Animated.View entering={reduced ? undefined : ZoomIn.springify().damping(9)}>
            <Check color={String(successColor)} size={16} />
          </Animated.View>
          <Typography type="body-sm" className="text-text-secondary">
            {t("mobile.chat.providerSignIn.connected")}
          </Typography>
        </View>
        {phase === "connected" && mode !== "none" ? (
          <Button
            size="sm"
            variant="primary"
            onPress={() => {
              void haptics.impact();
              signInAttempts.resent(attempt);
              chat.resend(message);
            }}
          >
            <Button.Label>{t("mobile.chat.providerSignIn.sendAgain")}</Button.Label>
          </Button>
        ) : null}
      </Card>
    );

  // An agent on an account after the first signs that account in, never the provider's own sign-in.
  const accountId = signInAccountId({
    agentId: chat.agentId,
    threadAccountId: chat.threadAccountId,
    ownProvider: chat.agentProvider === provider,
    hasAccounts: admin?.accounts !== undefined,
    accounts: list.data,
  });
  const account = accountId === DEFAULT_PROVIDER_ACCOUNT_ID ? null : accountId;
  const administers = role !== undefined && canAdministerServer(role);
  // Without the account list the phone cannot tell which sign-in to open.
  if (administers && accountId === null) return fallback;
  const accountMethod =
    account === null
      ? null
      : accountSignInMethod({
          state: list.data?.providers
            .find((entry) => entry.provider === provider)
            ?.accounts.find((entry) => entry.id === account)?.state,
          keyAccount: isProviderKeyAccount(provider, account) || account === CLAUDE_API_KEY_ACCOUNT_ID,
          relay: admin?.accounts?.canSignIn(provider) === true,
          code: admin?.accounts?.code?.offered(provider) === true,
        });
  if (administers && accountMethod === "text") return fallback;
  const method = accountMethod === null ? (row?.signIn ?? null) : accountMethod === "text" ? null : accountMethod;
  const access = signInAccess({
    administers,
    canManage: available,
    row:
      account !== null
        ? // The account's own state decided above; the row describes the provider's own sign-in.
          { state: "sign-in-required", canSignIn: method !== null, runtimeReady: true }
        : row
          ? {
              state: row.status?.state,
              canSignIn: row.signIn !== null,
              runtimeReady: !row.runtime || row.runtime.phase === "ready",
            }
          : null,
  });
  if (access === "text") return fallback;
  const connecting = account === null && row?.status?.connectionState === "connecting";
  return (
    <Card
      provider={provider}
      title={t("mobile.chat.providerSignIn.title", { provider: name })}
      note={
        access === "ask-admin"
          ? t("mobile.chat.providerSignIn.askAdmin", { provider: name })
          : access === "computer"
            ? t("mobile.server.providers.connectOnComputer")
            : undefined
      }
    >
      {access === "connect" ? (
        <Button
          size="sm"
          variant="primary"
          isDisabled={connecting}
          accessibilityLabel={t("mobile.chat.providerSignIn.title", { provider: name })}
          onPress={() => {
            if (!method) return;
            void haptics.selection();
            signInAttempts.start(attempt);
            openSignIn({ serverId, provider, method, account: account ?? undefined, attempt });
          }}
        >
          <Button.Label>
            {connecting ? t("mobile.server.providers.status.connecting") : t("mobile.chat.providerSignIn.connect")}
          </Button.Label>
        </Button>
      ) : null}
    </Card>
  );
}

/**
 * The sign-in of another computer expired. The phone cannot sign that computer in, so the card says
 * so, and offers the same move to the server as the Run on page.
 */
function RunnerSignIn({ chat, message, reason, fallback }: CardProps) {
  const { t, sourceText, errorMessage } = useText();
  const { serverId, agentId, taskId, provider } = chat;
  const workspace = useMobileWorkspaceReader();
  const scope = useQueryScope();
  const placeable = useMobileWorkspaceSelector((current) => current.canChooseSessionMachine(serverId));
  const machines = useQuery({
    queryKey: queryKeys.sessionMachines(scope, serverId, agentId),
    queryFn: () => workspace().loadSessionMachines(agentId, serverId),
    enabled: placeable,
    retry: false,
  });
  const placements = useQuery({
    queryKey: queryKeys.sessionPlacements(scope, serverId, agentId),
    queryFn: () => workspace().loadSessionPlacements(agentId, serverId),
    enabled: placeable,
    retry: false,
  });
  const [moving, setMoving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const currentId = currentMachineId(placements.data, taskId);
  const machine = machines.data?.machines.find((candidate) => candidate.id === currentId);
  const home = machines.data?.machines.find((candidate) => candidate.id === HOME_MACHINE_ID);
  const stated = message.kind === "message" ? message.signInFailure : undefined;
  // Once moved, the placement names the server, and the card keeps what the move said.
  if (
    note === null &&
    (!placeable ||
      !machine ||
      machine.id === HOME_MACHINE_ID ||
      !isFailedRunner(stated, reason, provider, machine, sourceText))
  )
    return fallback;

  async function move() {
    setMoving(true);
    setFailed(null);
    try {
      const outcome = await workspace().updateSessionPlacement({ agentId, taskId, runOn: null }, serverId);
      const moved = t("mobile.agent.runOn.moved", { machine: home?.name ?? "" });
      setNote([moved, workMoveText(outcome, t)].filter(Boolean).join(" "));
    } catch (cause) {
      setFailed(errorMessage(cause, t("mobile.agent.runOn.error")));
      void haptics.notification("error");
    } finally {
      setMoving(false);
    }
  }

  return (
    <Card provider={provider} title={agentProviderName(provider)} note={note ?? failed ?? sourceText(reason)}>
      {note === null ? (
        <Button
          size="sm"
          variant="primary"
          isDisabled={moving}
          onPress={() => {
            void haptics.selection();
            void move();
          }}
        >
          <Button.Label>{t("mobile.chat.providerSignIn.runOnServer")}</Button.Label>
        </Button>
      ) : null}
    </Card>
  );
}

/** The look of the MCP sign-in card, with the provider's mark. */
function Card({
  provider,
  title,
  note,
  children,
}: {
  provider: AgentProviderId;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <View
      className="max-w-[92%] self-start gap-2 rounded-[20px] bg-control/60 px-4 py-3"
      style={{ borderCurve: "circular" }}
    >
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-xl bg-control">
          <ProviderMark provider={provider} size={18} />
        </View>
        <Typography.Paragraph className="shrink grow font-medium" numberOfLines={1}>
          {title}
        </Typography.Paragraph>
        {children}
      </View>
      {note ? (
        <Typography.Paragraph type="body-xs" className="shrink text-text-secondary">
          {note}
        </Typography.Paragraph>
      ) : null}
    </View>
  );
}
