// A Keeper failure that the status shows: catalog text and, for some, an `errorCode`. The Commander
// path (`keeper-driver.ts`) and the Secrets Manager path (`keeper-ksm.ts`) both fail with it.

import type { PasswordManagerErrorCode } from "@pokebots/contracts/ipc";
import { isFixedSourceText, sourceText } from "@pokebots/i18n/source";
import { PasswordManagerError } from "./driver";

export class KeeperFailure extends Error {
  readonly code: PasswordManagerErrorCode | null;
  constructor(message: string, code: PasswordManagerErrorCode | null = null) {
    super(message);
    this.code = code;
  }
}

export function keeperFailure(message: string, code: PasswordManagerErrorCode | null = null): PasswordManagerError {
  return new PasswordManagerError({ cause: new KeeperFailure(message, code) });
}

/** The failure of any cause. A cause that is not catalog text shows the generic message. */
export function keeperFailureOf(cause: unknown): KeeperFailure {
  if (cause instanceof KeeperFailure) return cause;
  return new KeeperFailure(
    cause instanceof Error && isFixedSourceText(cause.message)
      ? cause.message
      : sourceText("error.connector.keeperFailed"),
  );
}
