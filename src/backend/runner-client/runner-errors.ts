/** Provider errors as data, so that the host sees the same error classes through `pokebots-runner`. */
import type { RunnerProviderError } from "@pokebots/contracts/runner-protocol";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import {
  AgentProcessExitError,
  ProviderSessionBusyError,
  ProviderStoppedError,
  RequestTimeoutError,
} from "../agent-client";
import { AppServerError } from "../app-server-client";
import { ProviderClientOperationError, ProviderSignInError } from "../provider-client-effects";

export function encodeRunnerError(failure: unknown): RunnerProviderError {
  const error = failure instanceof ProviderClientOperationError ? failure.cause : failure;
  if (error instanceof AppServerError)
    return { kind: "app-server", message: error.message, code: error.code, data: error.data };
  if (error instanceof RequestTimeoutError)
    return { kind: "timeout", providerName: error.providerName, method: error.method };
  if (error instanceof ProviderSessionBusyError) return { kind: "session-busy", providerName: error.providerName };
  if (error instanceof ProviderStoppedError)
    return { kind: "stopped", providerName: error.providerName, message: error.message };
  if (error instanceof AgentProcessExitError) return { kind: "exit", ...error.forRunner() };
  if (error instanceof ProviderSignInError) return { kind: "sign-in", message: error.message };
  return { kind: "error", message: error instanceof Error ? error.message : String(error) };
}

/** A value that does not have the wire shape becomes a plain error. */
export function decodeRunnerError(value: unknown): Error {
  if (!isDynamicRecord(value)) return new Error("The runner sent an unknown error.");
  const { kind, message, code, providerName, method, detail } = value;
  const text = isString(message) ? message : "The runner sent an unknown error.";
  const name = isString(providerName) ? providerName : "Codex";
  if (kind === "app-server" && isNumber(code)) return new AppServerError(text, code, value.data);
  if (kind === "timeout" && isString(method)) return new RequestTimeoutError(name, method);
  if (kind === "session-busy") return new ProviderSessionBusyError(name);
  if (kind === "stopped") return new ProviderStoppedError(name, text);
  if (kind === "exit") return new AgentProcessExitError(text, isString(detail) ? detail : null);
  if (kind === "sign-in") return new ProviderSignInError({ message: text });
  return new Error(text);
}
