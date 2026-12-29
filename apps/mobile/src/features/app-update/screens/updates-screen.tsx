import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { router } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import { useEffect } from "react";
import { View } from "react-native";
import { useAppUpdate } from "@/features/app-update/model/app-update";
import type { PhoneUpdateRow } from "@/features/servers/model/update-all";
import {
  reportFailure,
  useAppInstall,
  usePhoneUpdateRows,
  usePhoneUpdatesStore,
} from "@/features/servers/model/use-phone-updates";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { haptics } from "@/shared/lib/haptics";
import { type MobileText, useText } from "@/shared/lib/text";

/** The sheet reads the servers again this often, so a new version shows. */
const REFRESH_MS = 15_000;

const STATUS_KEYS = {
  available: "mobile.app.update.status.available",
  updating: "mobile.app.update.status.updating",
  restarting: "mobile.app.update.status.restarting",
  updated: "mobile.app.update.status.updated",
  failed: "mobile.app.update.status.failed",
  refused: "mobile.app.update.status.refused",
  denied: "mobile.app.update.status.denied",
  offline: "mobile.app.update.status.offline",
  current: "mobile.app.update.status.current",
} as const satisfies Record<PhoneUpdateRow["state"], MobileTextKey>;

const STEP_KEYS = {
  download: "mobile.app.update.step.download",
  prepare: "mobile.app.update.step.prepare",
  backup: "mobile.app.update.step.backup",
  restart: "mobile.app.update.step.restart",
  check: "mobile.app.update.step.check",
} as const satisfies Record<NonNullable<PhoneUpdateRow["step"]>, MobileTextKey>;

/** The words of the desktop Updates list for one server. */
function statusText({ t }: MobileText, { state, step, percent, secondsLeft }: PhoneUpdateRow): string {
  if (state === "updating" && step === "download" && percent !== null)
    return t("mobile.app.update.status.downloading", { percent: Math.round(Math.min(100, Math.max(0, percent))) });
  if (state === "updating" && step) return t(STEP_KEYS[step]);
  if (state === "restarting" && secondsLeft !== null)
    return t("mobile.app.update.status.restartingLeft", { seconds: secondsLeft });
  return t(STATUS_KEYS[state]);
}

const actionable = (row: PhoneUpdateRow) => row.state === "available" || row.state === "failed";
const busy = (row: PhoneUpdateRow) => row.state === "updating" || row.state === "restarting";

/** Each server that the user can update, this app, and "Update all". */
export function UpdatesScreen() {
  const text = useText();
  const { t } = text;
  const appUpdate = useAppUpdate();
  const rows = usePhoneUpdateRows();
  const updates = usePhoneUpdatesStore((state) => state.updates);
  const running = usePhoneUpdatesStore((state) => state.running);
  const held = usePhoneUpdatesStore((state) => state.held);
  const { install, updateAll } = useAppInstall(appUpdate);

  useEffect(() => {
    void updates?.refresh();
    const timer = setInterval(() => void updates?.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [updates]);

  const actionableCount = rows.filter(actionable).length + (appUpdate ? 1 : 0);

  function action(label: string, name: string, run: () => Promise<void>) {
    return (
      <Button
        size="sm"
        variant="secondary"
        accessibilityLabel={t("mobile.app.update.actionLabel", { action: label, name })}
        onPress={() => {
          void haptics.impact("light");
          void run().catch(reportFailure);
        }}
      >
        <Button.Label>{label}</Button.Label>
      </Button>
    );
  }

  return (
    <SettingsContent>
      {actionableCount > 0 || running ? (
        <Button isDisabled={running || actionableCount === 0} onPress={() => void updateAll()}>
          {running ? <Spinner size="sm" /> : null}
          <Button.Label>{t("mobile.app.update.updateAll")}</Button.Label>
        </Button>
      ) : null}
      {held ? (
        <Typography.Paragraph type="body-sm" accessibilityLiveRegion="polite" className="px-4 text-grouped-secondary">
          {t("mobile.app.update.held")}
        </Typography.Paragraph>
      ) : null}
      {appUpdate ? (
        <SettingsSection>
          <SettingsRow
            supportingText={t(
              appUpdate.kind === "ready"
                ? "mobile.app.update.status.ready"
                : "mobile.app.update.status.available",
            )}
            trailing={action(
              t(appUpdate.kind === "ready" ? "mobile.app.update.action.restart" : "mobile.app.update.install"),
              t("mobile.app.update.appName"),
              install,
            )}
          >
            <Typography.Paragraph>{t("mobile.app.update.appName")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
      {rows.length > 0 ? (
        <SettingsSection title={t("mobile.app.update.servers")}>
          {rows.map((row) => {
            const update = actionable(row) && updates;
            return (
              <SettingsRow
                key={row.id}
                supportingText={statusText(text, row)}
                // A row with its own button does not open a page, so a screen reader reads both.
                onPress={
                  update
                    ? undefined
                    : () => router.push({ pathname: "/server-settings/updates", params: { serverId: row.id } })
                }
                trailing={
                  update ? (
                    action(
                      t(row.state === "failed" ? "mobile.app.update.action.retry" : "mobile.app.update.install"),
                      row.name,
                      () => update.update(row.id),
                    )
                  ) : busy(row) ? (
                    <View>
                      <Spinner size="sm" />
                    </View>
                  ) : undefined
                }
              >
                <Typography.Paragraph>{row.name}</Typography.Paragraph>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      ) : (
        <Typography.Paragraph type="body-sm" className="px-4 text-center text-grouped-secondary">
          {t("mobile.app.update.none")}
        </Typography.Paragraph>
      )}
    </SettingsContent>
  );
}
