import type { ShiplyRequest } from "@pokebots/contracts/team-protocol/shiply-v1";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "heroui-native";
import { memo, useRef, useState } from "react";
import { View } from "react-native";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { isShiplyNotFound, shiplyDeviceDetail } from "../model/shiply-text";
import { useShiplyServer } from "../model/use-shiply";
import { DeviceSessionCard } from "./device-session-card";
import { ShiplyCard, ShiplyNote } from "./shiply-card";

/**
 * The requests the user put aside with "Not now", until the app restarts. Shiply has no route to
 * decline one: the host forgets it after 30 minutes, and nothing is booked without an approval.
 */
const putAside = new Set<string>();

/** A paid device that waits for the person. Only a press of this card approves it. */
export const DeviceApprovalCard = memo(function DeviceApprovalCard({
  serverId,
  requestId,
}: {
  serverId: string;
  requestId: string;
}) {
  const { t, format, errorMessage } = useText();
  const { api, scope, enabled, online, reconnecting } = useShiplyServer(serverId);
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState(requestId);
  const [aside, setAside] = useState(() => putAside.has(requestId));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const locked = useRef(false);
  const key = (id: string) => queryKeys.shiply(scope, serverId, "request", id);
  const query = useQuery({
    queryKey: key(current),
    queryFn: () => api.request(current, serverId),
    enabled,
    retry: (count, error) => !isShiplyNotFound(error) && count < 2,
    refetchInterval: (state) => {
      const request = state.state.data;
      return !state.state.error && (request?.state === "pending" || request?.state === "starting") ? 5_000 : false;
    },
  });
  const request = isShiplyNotFound(query.error) ? undefined : query.data;

  if (request?.state === "started" && request.session)
    return <DeviceSessionCard serverId={serverId} task={request.session.task} lease={request.session.lease} />;

  const title = request?.device.name ?? t("mobile.shiply.paidDevice");
  if (!request)
    return (
      <ShiplyCard title={title}>
        <ShiplyNote>
          {isShiplyNotFound(query.error)
            ? t("mobile.shiply.private")
            : !online
              ? t(reconnecting ? "mobile.shiply.reconnecting" : "mobile.shiply.serverOffline")
              : query.error
                ? t("mobile.shiply.failed")
                : t("mobile.shiply.starting")}
        </ShiplyNote>
      </ShiplyCard>
    );

  async function approve(shown: ShiplyRequest) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setNote(null);
    void haptics.impact("medium");
    try {
      // The amount is the one on this card. The host refuses another.
      const result = await api.approve({ requestId: shown.requestId, maxCents: shown.approval.maxCents }, serverId);
      if (result.state === "ready") {
        const { task, lease } = result.session;
        queryClient.setQueryData(queryKeys.shiply(scope, serverId, "session", task, lease), result.session);
        queryClient.setQueryData(key(shown.requestId), { ...shown, state: "started", session: { task, lease } });
      } else if (result.state === "approval_required") {
        // The price changed: the person sees the new one and approves again.
        queryClient.setQueryData(key(result.request.requestId), result.request);
        setCurrent(result.request.requestId);
      } else {
        setNote([result.reason, result.action].filter(Boolean).join(" "));
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.shiply(scope, serverId) });
    } catch (cause) {
      setNote(errorMessage(cause, t("mobile.shiply.failed")));
      void query.refetch();
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const { approval } = request;
  const cost = t("mobile.shiply.estimate", {
    cost: format.currencyUsd(approval.estimatedCents / 100),
    max: format.currencyUsd(approval.maxCents / 100),
  });
  return (
    <ShiplyCard
      title={title}
      subtitle={[
        shiplyDeviceDetail(request.device, t),
        t("mobile.shiply.paidDetail", { provider: approval.provider, minutes: format.number(approval.minutes) }),
      ].join(" · ")}
    >
      <ShiplyNote>{`${cost}. ${request.reason}`}</ShiplyNote>
      {note ? <ShiplyNote alert>{note}</ShiplyNote> : null}
      {request.state === "expired" || request.state === "failed" ? (
        <ShiplyNote>{t("mobile.shiply.requestExpired")}</ShiplyNote>
      ) : request.state !== "pending" || busy ? (
        <ShiplyNote>{t("mobile.shiply.starting")}</ShiplyNote>
      ) : aside ? (
        <View className="gap-2">
          <ShiplyNote>{t("mobile.shiply.notBooked")}</ShiplyNote>
          <Button
            size="sm"
            variant="secondary"
            className="min-h-11 self-start"
            onPress={() => {
              putAside.delete(requestId);
              setAside(false);
            }}
          >
            <Button.Label>{t("mobile.shiply.review")}</Button.Label>
          </Button>
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            className="min-h-11"
            isDisabled={!online}
            onPress={() => void approve(request)}
          >
            <Button.Label>
              {t("mobile.shiply.approve", { cost: format.currencyUsd(approval.maxCents / 100) })}
            </Button.Label>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="min-h-11"
            onPress={() => {
              putAside.add(requestId);
              setAside(true);
            }}
          >
            <Button.Label>{t("mobile.shiply.notNow")}</Button.Label>
          </Button>
        </View>
      )}
    </ShiplyCard>
  );
});
