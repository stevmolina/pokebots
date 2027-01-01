// Which account a CLI sign-in folder holds, from the IDs that the CLI stores there. The home and a
// runner read their own folders in the same way and compare digests, so a chat that chose an account
// runs only where that same account is signed in. No token leaves this module.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { CLAUDE_AUTH_OVERRIDE_VARIABLES } from "./claude-stored-sign-in";
import { codexHomeDirectory } from "./process-confinement";

function text(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function record(json: string | null): DynamicRecord | null {
  if (json === null) return null;
  try {
    const value = JSON.parse(json);
    return isDynamicRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function filled(value: unknown): value is string {
  return isString(value) && value.length > 0;
}

/** The claude.ai account and organization UUIDs. Null when anything else can sign the CLI in. */
function claudeIdentity(environment: NodeJS.ProcessEnv, home: string): string | null {
  if (CLAUDE_AUTH_OVERRIDE_VARIABLES.some((name) => environment[name])) return null;
  const directory = (environment.CLAUDE_CONFIG_DIR || join(home, ".claude")).normalize("NFC");
  const settings = record(text(join(directory, "settings.json")));
  const env = settings?.env;
  if (settings?.apiKeyHelper) return null;
  if (isDynamicRecord(env) && CLAUDE_AUTH_OVERRIDE_VARIABLES.some((name) => env[name])) return null;
  const config =
    text(join(directory, ".config.json")) || text(join(environment.CLAUDE_CONFIG_DIR || home, ".claude.json"));
  const account = record(config)?.oauthAccount;
  if (!isDynamicRecord(account)) return null;
  const { accountUuid, organizationUuid } = account;
  return filled(accountUuid) && filled(organizationUuid) ? `${accountUuid}\n${organizationUuid}` : null;
}

/** The ChatGPT workspace and user IDs of `auth.json`. Null for an API key or another credential store. */
function codexIdentity(environment: NodeJS.ProcessEnv, home: string): string | null {
  if (environment.CODEX_API_KEY || environment.CODEX_ACCESS_TOKEN) return null;
  const directory = codexHomeDirectory(environment, home);
  // With another store or model provider, `auth.json` does not say which account runs a turn.
  const config = text(join(directory, "config.toml")) ?? "";
  const setting = (name: string) => new RegExp(`^\\s*${name}\\s*=\\s*["']([^"']*)["']`, "mu").exec(config)?.[1];
  if ((setting("cli_auth_credentials_store") ?? "file") !== "file") return null;
  if ((setting("model_provider") ?? "openai") !== "openai") return null;
  const auth = record(text(join(directory, "auth.json")));
  if (!auth || !isDynamicRecord(auth.tokens)) return null;
  if (auth.auth_mode ? auth.auth_mode !== "chatgpt" : Boolean(auth.OPENAI_API_KEY)) return null;
  const { id_token: idToken, account_id: accountId } = auth.tokens;
  if (!isString(idToken)) return null;
  const claims = record(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8"));
  const openai = claims?.["https://api.openai.com/auth"];
  if (!isDynamicRecord(openai)) return null;
  const workspace = accountId ?? openai.chatgpt_account_id;
  const user = openai.chatgpt_user_id ?? openai.user_id;
  return filled(workspace) && filled(user) ? `${workspace}\n${user}` : null;
}

/** The providers whose CLI stores an ID of the signed-in account. Each other provider is unknown. */
export const IDENTIFIED_PROVIDERS = ["claude", "codex"] as const;

/**
 * The account that the CLI of `provider` uses with this environment, or null when that is unknown.
 * The value is private: send only its keyed digest.
 */
export function providerAccountIdentity(
  provider: string,
  environment: NodeJS.ProcessEnv,
  home: string = homedir(),
): string | null {
  if (provider === "claude") return claudeIdentity(environment, environment.HOME || home);
  if (provider === "codex") return codexIdentity(environment, environment.HOME || home);
  return null;
}
