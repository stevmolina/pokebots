/**
 * The settings that an operator or an installed service sets. Each is `POKEBOTS_<name>`, and the name
 * of an earlier release, `OPENBOT_<name>`, still works. The new name wins.
 *
 * The account service and Signal URLs are not here: `service-endpoint-environment.ts` reads them and
 * refuses two different values.
 *
 * `start.ts` imports this file, so it imports nothing.
 */
const SETTINGS = new Set([
  "AGENT_COMPUTER_API_URL",
  "AGENT_DISPLAY",
  "AGENT_FEEDBACK",
  "AGENT_SCREEN_BIN",
  "AGENT_SCREEN_RUNTIME",
  "AGENT_SCREEN_STATE",
  "AUTOMATION_DIR",
  "CODING_COMPLETION",
  "DISABLE_GPU",
  "DISPLAY_SIZE",
  "GITHUB_APP_SLUG",
  "GITHUB_CLIENT_ID",
  "HOSTED_CLAIM",
  "HOSTED_HOST_ID",
  "HOSTED_SERVER",
  "HOSTING_DEVELOPER_KEY",
  "IMAGE_CREATED",
  "IMAGE_REVISION",
  "LOG_LEVEL",
  "MOBILE_AUTH_API_URL",
  "NIGHT_UPDATE_HOUR",
  "REMOTE_DESKTOP_RUNTIME_PATH",
  "RUNNER_HOME",
  "SCREEN_IDLE_SECONDS",
  "SERVER",
  "SETUP_PAGE_PORT",
  "SHIPLY_URL",
  "SLACK_APP_AGENTS",
  "SLACK_CONNECT_APP_ID",
  "VERIFIED_TARGET",
]);

/** A program that the person installed, such as `POKEBOTS_CODEX_PATH`. */
const PROGRAM_PATH = /^[A-Z]+_PATH$/u;

/**
 * Moves each `POKEBOTS_` setting to the name that the rest of the app reads. It moves the value and
 * does not copy it, so that a secret that the app removes from its environment is gone under both names.
 */
export function adoptEnvironmentNames(environment: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(environment)) {
    if (!key.startsWith("POKEBOTS_") || value === undefined) continue;
    const name = key.slice("POKEBOTS_".length);
    if (!SETTINGS.has(name) && !PROGRAM_PATH.test(name)) continue;
    environment[`OPENBOT_${name}`] = value;
    delete environment[key];
  }
}
