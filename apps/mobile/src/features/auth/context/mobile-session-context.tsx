import { createRemoteAccountRefresh, runTeamEffect } from "@pokebots/team-client";
import { Effect } from "effect";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import {
  followAccountAnalytics,
  loadAnalyticsPreference,
  type SendAnalyticsChoice,
  sendAnalyticsChoice,
} from "@/features/analytics/preference";
import {
  listMobileAccounts,
  logoutMobileSession,
  type MobileProfileChange,
  type MobileSession,
  MobileSessionExpiredError,
  readMobileSession,
  retryMobileSessionRevocations,
  setAddingAccount,
  switchMobileAccount,
  updateMobileProfile,
  validateMobileSession,
} from "@/features/auth/api/mobile-auth";
import { selectDraftAccount } from "@/features/chat/model/composer-drafts";
import { deleteComposerFiles, useComposerRequest } from "@/features/chat/model/composer-requests";
import { deleteSideQuestions } from "@/features/chat/model/side-questions";
import { deleteAgentBackdrops } from "@/features/settings/model/chat-backdrop";
import { clearStatusWidget } from "@/features/status-widget/status-widget";
import { deleteAgentAvatars } from "@/features/workspace/model/agent-avatar-cache";
import { type QueryScope, queryKeys } from "@/features/workspace/model/query-keys";
import { deleteWorkspaceCache, deleteWorkspaceCaches } from "@/features/workspace/model/workspace-cache";
import { queryClient } from "@/shared/lib/query-client";
import { untilForeground } from "@/shared/lib/until-foreground";
import { useAppForeground } from "@/shared/lib/use-app-foreground";
import { accountKey, type MobileAccount } from "../model/mobile-accounts";

import { resolveSessionValidation } from "./session-validation";

interface MobileSessionContextValue {
  loading: boolean;
  session: MobileSession | null;
  sessionScope: number;
  refreshProfile: () => Promise<void>;
  handleSessionError: (error: unknown, initiatingSession: MobileSession) => void;
  connect: (session: MobileSession) => void;
  accounts: MobileAccount[];
  addingAccount: boolean;
  changingAccount: boolean;
  takeChatRestore: () => boolean;
  startAddingAccount: () => void;
  cancelAddingAccount: () => void;
  switchAccount: (account: MobileAccount) => Promise<void>;
  signOut: () => Promise<void>;
  signOutAll: () => Promise<void>;
  updateProfile: (change: MobileProfileChange) => Promise<MobileSession>;
  /** Sends this phone's unsent analytics choice to the account. */
  sendAnalyticsChoice: () => Promise<void>;
}

const MobileSessionContext = createContext<MobileSessionContextValue | null>(null);

/** Deletes the account data that this phone keeps between launches, including the widget. */
function deletePhoneCopy() {
  void deleteWorkspaceCaches();
  deleteAgentBackdrops();
  deleteAgentAvatars();
  clearStatusWidget();
}

export function MobileSessionProvider({ children }: PropsWithChildren) {
  const [sessionState, setSessionState] = useState<MobileSession | null | undefined>(undefined);
  const [accounts, setAccounts] = useState<MobileAccount[]>([]);
  const [addingAccount, setAdding] = useState(false);
  const [transition, setTransition] = useState<MobileSession | null>(null);
  const restoreChat = useRef(false);
  const takeChatRestore = useCallback(() => {
    const requested = restoreChat.current;
    restoreChat.current = false;
    return requested;
  }, []);
  const sessionRef = useRef<MobileSession | null>(null);
  const sessionScope = useRef(0);
  const foreground = useAppForeground();
  const foregroundRef = useRef(foreground);
  foregroundRef.current = foreground;
  const validation = useRef<ReturnType<typeof createRemoteAccountRefresh> | null>(null);
  const refreshProfileRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshProfile = useCallback(() => refreshProfileRef.current(), []);

  const setCurrentSession = useCallback((session: MobileSession | null) => {
    if (sessionRef.current?.sessionToken !== session?.sessionToken || sessionRef.current?.apiUrl !== session?.apiUrl) {
      sessionScope.current += 1;
      queryClient.removeQueries({ queryKey: queryKeys.accountSessions() });
      // The hosted server plans keep the last answer for the life of the app; a new session drops it.
      queryClient.removeQueries({ queryKey: queryKeys.hostedServerPlans() });
      queryClient.removeQueries({ queryKey: queryKeys.billing() });
      selectDraftAccount(session ? accountKey(session) : null);
      if (sessionRef.current && session) {
        deleteAgentBackdrops();
        deleteAgentAvatars();
      }
      deleteComposerFiles(useComposerRequest.getState().request?.files ?? []);
      useComposerRequest.setState({ request: null, focus: null });
      deleteSideQuestions();
    }
    // Sign-out, and a session that the account service refused or that expired, delete the phone's copy.
    if (sessionRef.current && !session) deletePhoneCopy();
    mobileAnalytics.setUser(session?.user ?? null);
    sessionRef.current = session;
    setSessionState(session);
    if (!session) setAccounts([]);
    else
      void listMobileAccounts()
        .then((items) => {
          if (sessionRef.current === session) setAccounts(items);
        })
        .catch(() => undefined);
  }, []);

  const startAddingAccount = useCallback(() => {
    if (sessionRef.current && setAddingAccount(sessionRef.current)) setAdding(true);
  }, []);
  const cancelAddingAccount = useCallback(() => {
    if (setAddingAccount(null)) setAdding(false);
  }, []);
  const connect = useCallback(
    (session: MobileSession) => {
      setAdding(false);
      setCurrentSession(session);
    },
    [setCurrentSession],
  );

  // First close the protected navigator, including sheets and chat routes. Its cleanup
  // removes push registrations and native shortcuts before the next account mounts.
  useEffect(() => {
    if (!transition) return;
    restoreChat.current = true;
    setCurrentSession(transition);
    setTransition(null);
  }, [transition, setCurrentSession]);
  const switchAccount = useCallback(async (account: MobileAccount) => {
    const current = sessionRef.current;
    if (!current) return;
    try {
      const target = await switchMobileAccount(current, account);
      setTransition(target);
    } catch (error) {
      if (error instanceof MobileSessionExpiredError) {
        void deleteWorkspaceCache(`${account.apiUrl}:${account.user.id}`);
        setAccounts((rows) => rows.filter((row) => accountKey(row) !== accountKey(account)));
      }
      throw error;
    }
  }, []);

  const endSession = useCallback(
    async (current: MobileSession, all = false) => {
      const next = all ? null : await readMobileSession().catch(() => null);
      if (sessionRef.current?.sessionToken !== current.sessionToken || sessionRef.current.apiUrl !== current.apiUrl)
        return;
      setAdding(false);
      setAddingAccount(null);
      selectDraftAccount(null, all);
      if (next) {
        void deleteWorkspaceCache(`${current.apiUrl}:${current.user.id}`);
        setTransition(next);
      } else setCurrentSession(null);
    },
    [setCurrentSession],
  );

  const handleSessionError = useCallback(
    (error: unknown, initiatingSession: MobileSession) => {
      if (
        error instanceof MobileSessionExpiredError &&
        sessionRef.current?.sessionToken === initiatingSession.sessionToken &&
        sessionRef.current?.apiUrl === initiatingSession.apiUrl
      )
        void endSession(initiatingSession);
    },
    [endSession],
  );

  useEffect(() => {
    let active = true;
    const scope = sessionScope.current;
    void untilForeground().then(loadAnalyticsPreference);
    const read = () =>
      readMobileSession().then((stored) => {
        if (!active || scope !== sessionScope.current) return;
        // The keychain opened and has no valid session: a copy left by a sign-out or an invalid session
        // that the app did not finish deleting belongs to no account. A closed keychain throws instead.
        if (!stored) deletePhoneCopy();
        setCurrentSession(stored);
      });
    // A start in the background can find the keychain closed. The app reads again when the user
    // opens it, so it does not show sign-in for a session that it still has.
    void read()
      .catch(() => untilForeground().then(read))
      .catch(() => {
        if (active && scope === sessionScope.current) setCurrentSession(null);
      });
    return () => {
      active = false;
    };
  }, [setCurrentSession]);

  const credentialToken = addingAccount || transition ? undefined : sessionState?.sessionToken;
  const credentialApiUrl = sessionState?.apiUrl;
  useEffect(() => {
    if (!credentialToken || !credentialApiUrl) return;
    let active = true;
    const controller = createRemoteAccountRefresh(() =>
      Effect.tryPromise(async () => {
        const current = sessionRef.current;
        if (!current) return;
        await validateMobileSession(current, (validated) => {
          if (!active) return;
          const next = resolveSessionValidation(sessionRef.current, current, validated);
          if (!next) void endSession(current);
          else if (next !== sessionRef.current) setCurrentSession(next);
        });
      }),
    );
    validation.current = controller;
    refreshProfileRef.current = () => {
      controller.invalidate();
      return runTeamEffect(controller.refresh()).catch(() => undefined);
    };
    controller.setActive(foregroundRef.current);
    return () => {
      active = false;
      controller.dispose();
      validation.current = null;
      refreshProfileRef.current = async () => undefined;
    };
  }, [credentialToken, credentialApiUrl, setCurrentSession, endSession]);

  useEffect(() => {
    validation.current?.setActive(foreground);
    if (foreground) void retryMobileSessionRevocations();
  }, [foreground]);

  const signOut = useCallback(
    async (all = false) => {
      const current = sessionRef.current;
      if (!current) return;
      await mobileAnalytics.operation("account_sign_out", {}, () => logoutMobileSession(current, all));
      await endSession(current, all);
    },
    [endSession],
  );

  const updateProfile = useCallback(
    async (change: MobileProfileChange) => {
      const current = sessionRef.current;
      if (!current) throw new MobileSessionExpiredError();
      try {
        return await updateMobileProfile(current, change, (updated) => {
          const next = resolveSessionValidation(sessionRef.current, current, updated);
          if (next !== sessionRef.current) setCurrentSession(next);
        });
      } catch (error) {
        handleSessionError(error, current);
        throw error;
      }
    },
    [handleSessionError, setCurrentSession],
  );

  const sendAnalytics = useCallback<SendAnalyticsChoice>(
    async (enabled, ageMs) => (await updateProfile({ analyticsEnabled: enabled, ageMs })).user.analyticsEnabled ?? null,
    [updateProfile],
  );
  const sendUnsentAnalytics = useCallback(() => sendAnalyticsChoice(sendAnalytics), [sendAnalytics]);

  // The account keeps the user's latest analytics answer. This phone sends its unsent choice, or
  // follows the account. A failed send stays marked for the next profile refresh.
  const accountAnalytics = sessionState?.user.analyticsEnabled;
  const signedIn = Boolean(sessionState);
  useEffect(() => {
    if (!signedIn) return;
    void followAccountAnalytics(accountAnalytics, sendAnalytics).catch(() => undefined);
  }, [signedIn, accountAnalytics, sendAnalytics]);

  const value = useMemo<MobileSessionContextValue>(
    () => ({
      loading: sessionState === undefined,
      session: sessionState ?? null,
      sessionScope: sessionScope.current,
      refreshProfile,
      handleSessionError,
      connect,
      takeChatRestore,
      accounts,
      addingAccount,
      changingAccount: Boolean(transition),
      startAddingAccount,
      cancelAddingAccount,
      switchAccount,
      signOut: () => signOut(),
      signOutAll: () => signOut(true),
      updateProfile,
      sendAnalyticsChoice: sendUnsentAnalytics,
    }),
    [
      sessionState,
      connect,
      takeChatRestore,
      accounts,
      addingAccount,
      transition,
      startAddingAccount,
      cancelAddingAccount,
      switchAccount,
      signOut,
      updateProfile,
      sendUnsentAnalytics,
      handleSessionError,
      refreshProfile,
    ],
  );

  return <MobileSessionContext.Provider value={value}>{children}</MobileSessionContext.Provider>;
}

export function useMobileSession(): MobileSessionContextValue {
  const value = useContext(MobileSessionContext);
  if (!value) throw new Error("useMobileSession must be used within MobileSessionProvider.");
  return value;
}

/** The account part of the query keys (`queryKeys`). */
export function useQueryScope(): QueryScope {
  const { session, sessionScope } = useMobileSession();
  return [session?.apiUrl, session?.user.id, sessionScope];
}
