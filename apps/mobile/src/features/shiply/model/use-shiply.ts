import type {
  ShiplyControlHolder,
  ShiplyInputAction,
  ShiplySessionRef,
} from "@pokebots/contracts/team-protocol/shiply-v1";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import { isShiplyNotFound, isShiplySessionOver } from "./shiply-text";

/** The control beat. The host ends control 12 seconds after the last one. */
const BEAT_MS = 4_000;
const SESSION_REFRESH_MS = 5_000;
const FRAME_RETRY_MS = 3_000;

/** The port, the query scope and the state of one server. `enabled` when a read can go to it. */
export function useShiplyServer(serverId: string) {
  const { shiply: api } = useMobileWorkspaceActions();
  const scope = useQueryScope();
  const supported = useMobileWorkspaceSelector((workspace) => workspace.canUseShiply(serverId));
  const server = useMobileWorkspaceSelector((workspace) => workspace.servers.find((item) => item.id === serverId));
  const online = showsOnline(server);
  return {
    api,
    scope,
    supported,
    online,
    reconnecting: !online && server?.state !== "offline",
    enabled: supported && online,
  };
}

export function useShiplySession(serverId: string, ref: ShiplySessionRef | null) {
  const { api, scope, enabled } = useShiplyServer(serverId);
  return useQuery({
    queryKey: queryKeys.shiply(scope, serverId, "session", ref?.task ?? "", ref?.lease ?? ""),
    queryFn: () => {
      if (!ref) throw new Error("No session.");
      return api.session(ref, serverId);
    },
    enabled: enabled && ref !== null,
    retry: (count, error) => !isShiplyNotFound(error) && count < 2,
    // `shiply-changed` reads it again too. The replay saves after the end.
    refetchInterval: (query) => {
      const session = query.state.data;
      if (!session || query.state.error) return false;
      const saving = session.replay.state === "saving" || session.replay.state === "recording";
      return isShiplySessionOver(session) && !saving ? false : SESSION_REFRESH_MS;
    },
  });
}

/**
 * The newest picture of a running session while `active`, as a data URI. `visible` answers before
 * each read, so a picture that the user cannot see costs no data.
 */
export function useShiplyFrame(
  serverId: string,
  ref: ShiplySessionRef,
  active: boolean,
  intervalMs: number,
  visible?: () => Promise<boolean>,
) {
  const { api, scope } = useShiplyServer(serverId);
  const key = JSON.stringify([scope, serverId, ref.task, ref.lease]);
  const [frame, setFrame] = useState<{ key: string; uri: string } | null>(null);
  const etag = useRef<{ key: string; value: string } | null>(null);
  const shows = useRef(visible);
  shows.current = visible;
  const { task, lease } = ref;
  // A read soon after an input, so the user sees its effect.
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      clearTimeout(timer);
      if (reading) return;
      reading = true;
      let delay = intervalMs;
      try {
        if (!shows.current || (await shows.current())) {
          const result = await api.frame(
            { task, lease, ...(etag.current?.key === key ? { etag: etag.current.value } : {}) },
            serverId,
          );
          if (stopped) return;
          if (result.frame) {
            etag.current = { key, value: result.frame.etag };
            setFrame({ key, uri: `data:${result.frame.mime};base64,${result.frame.data}` });
          }
        }
      } catch {
        // The card keeps the last picture. The session query says what happened.
        delay = FRAME_RETRY_MS;
      } finally {
        reading = false;
      }
      if (!stopped) timer = setTimeout(() => void read(), delay);
    };
    wake.current = () => void read();
    void read();
    return () => {
      stopped = true;
      wake.current = () => undefined;
      clearTimeout(timer);
    };
  }, [active, api, intervalMs, key, lease, serverId, task]);
  return { uri: frame?.key === key ? frame.uri : null, refresh: useCallback(() => wake.current(), []) };
}

/**
 * Control of one session by this view. It beats while `active`, and gives control back when the view
 * leaves. When the app goes to the background no request can go, so the host ends control itself.
 */
export function useShiplyControl(serverId: string, ref: ShiplySessionRef, active: boolean) {
  const { api, scope } = useShiplyServer(serverId);
  const queryClient = useQueryClient();
  const [holder] = useState(() => Crypto.randomUUID());
  const [holding, setHolding] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const held = useRef(false);
  const live = useRef(active);
  live.current = active;
  const inputs = useRef<Promise<unknown>>(Promise.resolve());
  const { task, lease } = ref;

  const apply = useCallback(
    (control: ShiplyControlHolder) => {
      held.current = control === "you";
      setHolding(held.current);
      void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId, "session", task, lease) });
    },
    [lease, queryClient, scope, serverId, task],
  );
  const release = useCallback(async () => {
    if (!held.current) return;
    held.current = false;
    setHolding(false);
    try {
      apply((await api.control({ task, lease, holder, op: "resume" }, serverId)).control);
    } catch {
      // The host ends control 12 seconds after the last beat.
    }
  }, [api, apply, holder, lease, serverId, task]);
  const take = useCallback(async () => {
    setError(null);
    try {
      const { control } = await api.control({ task, lease, holder, op: "take" }, serverId);
      apply(control);
      // The user left while the answer was on its way.
      if (!live.current) await release();
    } catch (cause) {
      setError(cause);
    }
  }, [api, apply, holder, lease, release, serverId, task]);
  const send = useCallback(
    (action: ShiplyInputAction) => {
      // In order: a tap must not pass the text before it.
      const next = inputs.current.then(async () => {
        if (!held.current) return;
        try {
          await api.control({ task, lease, holder, op: "input", action }, serverId);
          setError(null);
        } catch (cause) {
          setError(cause);
        }
      });
      inputs.current = next;
      return next;
    },
    [api, holder, lease, serverId, task],
  );

  useEffect(() => {
    if (!active) {
      void release();
      return;
    }
    if (!holding) return;
    const beat = setInterval(() => {
      api.control({ task, lease, holder, op: "beat" }, serverId).then(
        (result) => {
          if (result.control !== "you") apply(result.control);
        },
        () => undefined,
      );
    }, BEAT_MS);
    return () => clearInterval(beat);
  }, [active, api, apply, holder, holding, lease, release, serverId, task]);
  useEffect(
    () => () => {
      void release();
    },
    [release],
  );

  return { holding, error, take, release, send };
}
