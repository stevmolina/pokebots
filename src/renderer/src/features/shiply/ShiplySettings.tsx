import type { ShiplyDeviceList, ShiplyStatus } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Button, SettingsSection, SwitchField } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, Show } from "solid-js";
import { ShiplyLink } from "./ShiplyLink";
import { createShiplyRead } from "./shiply-hooks";
import type { ShiplyCalls } from "./shiply-port";

/** Settings > Account: the Shiply link, the offered devices, the providers and the spend. */
export default function ShiplySettings(props: { calls: ShiplyCalls; openUrl: (url: string) => void }) {
  const { t, format, errorMessage } = useText();
  const calls = props.calls;
  const status = createShiplyRead(calls, () => calls.status());
  const list = createShiplyRead(calls, () => calls.devices());
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | undefined>(undefined);
  const money = (cents: number) => format.currencyUsd(cents / 100);
  const run = async (call: () => Promise<ShiplyStatus>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      status.accept(await call());
      await list.reload();
    } catch (error) {
      setProblem(errorMessage(error, t("shiply.link.failed")));
    } finally {
      setBusy(false);
    }
  };
  const broken = (value: ShiplyDeviceList) =>
    value.connections.filter((item) => item.state === "missing" || item.state === "expired");
  return (
    <SettingsSection title={t("shiply.settings.title")}>
      <div class="shiply-settings">
        <Show when={status.value()}>
          {(value) => (
            <>
              <Show
                when={value().state === "linked"}
                fallback={
                  <ShiplyLink
                    calls={calls}
                    status={value()}
                    onStatus={status.accept}
                    onReload={() => void list.reload().then(status.reload)}
                    openUrl={props.openUrl}
                  />
                }
              >
                <div class="shiply-settings-row">
                  <span>{value().email ?? value().name}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    class="shiply-action"
                    disabled={busy()}
                    onClick={() => void run(() => calls.unlink())}
                  >
                    {t("shiply.settings.disconnect")}
                  </Button>
                </div>
              </Show>
              <Show when={value().hostOffer}>
                {(offer) => (
                  <SwitchField
                    label={t("shiply.settings.offer")}
                    description={
                      offer().supported
                        ? offer().enabled
                          ? offer().connected
                            ? t("shiply.settings.offerConnected")
                            : t("shiply.settings.offerWaiting")
                          : t("shiply.settings.offerOff")
                        : t("shiply.settings.offerUnsupported")
                    }
                    checked={offer().enabled}
                    disabled={!offer().supported || busy()}
                    onChange={(enabled) => void run(() => calls.setHostOffer(enabled))}
                  />
                )}
              </Show>
            </>
          )}
        </Show>
        <Show when={list.value()}>
          {(value) => (
            <>
              <For each={broken(value())} keyed={(item) => item.provider}>
                {(item) => (
                  <div class="shiply-settings-row">
                    <span>
                      {item().name} · {item().message ?? t("shiply.settings.providerMissing")}
                    </span>
                    <Show when={item().url}>
                      {(url) => (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          class="shiply-action"
                          onClick={() => props.openUrl(url())}
                        >
                          {t("shiply.settings.fix")}
                        </Button>
                      )}
                    </Show>
                  </div>
                )}
              </For>
              <Show when={value().policy}>
                {(policy) => (
                  <p class="shiply-muted">
                    {t("shiply.settings.spend", {
                      today: money(policy().spentTodayCents),
                      daily: money(policy().dailyLimitCents),
                      month: money(policy().spentMonthCents),
                      monthly: money(policy().monthlyLimitCents),
                    })}
                  </p>
                )}
              </Show>
            </>
          )}
        </Show>
        <Show when={problem()}>
          {(text) => (
            <p class="shiply-error" role="alert">
              {text()}
            </p>
          )}
        </Show>
      </div>
    </SettingsSection>
  );
}
