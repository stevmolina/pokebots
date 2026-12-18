import { isSafeIndependentServerUrl } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { registerSecretValue } from "@pokebots/logging";
import { z } from "zod";
import { type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const inputs = {
  state: z.strictObject({}),
  history: z.strictObject({ id }),
  create: z.strictObject({ agentId: id, title: z.string().max(120) }),
  send: z.strictObject({ id, text: z.string().max(64000), requestId: id }),
  migrate: z.strictObject({ agentId: id, taskId: id.nullable() }),
  transfer: z.strictObject({ id, target: id }),
};
const request = z.strictObject({
  url: z.string().max(2048).refine(isSafeIndependentServerUrl),
  token: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/u),
  route: z.enum(["state", "history", "create", "send", "migrate", "transfer"]),
  body: z.string().max(256 * 1024),
});
function failure() {
  return new Error(sourceText("error.agent.independentRequest"));
}
function decode(value: unknown) {
  try {
    const input = request.parse(value);
    const body = inputs[input.route].parse(JSON.parse(input.body));
    return { ...input, body: JSON.stringify(body) };
  } catch {
    throw failure();
  }
}

// The renderer never chooses headers, HTTP method or an arbitrary path. Node fetch
// uses no Electron cookies. In particular, do not forward the owner login on redirects.
export function independentIpcHandlers(): Pick<IpcGroupHandlers, "independent"> {
  return {
    independent: {
      request: payloadHandler(decode, async ({ url, token, route, body }) => {
        registerSecretValue(token);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 35000);
        try {
          const response = await fetch(url + "/threads/" + route, {
            method: "POST",
            redirect: "error",
            signal: controller.signal,
            body,
            headers: { "content-type": "application/json", authorization: "Bearer " + token },
          });
          if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("application/json"))
            throw failure();
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let bytes = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 48 * 1024 * 1024) throw failure();
            chunks.push(value);
          }
          return Buffer.concat(chunks).toString("utf8");
        } catch {
          throw failure();
        } finally {
          controller.abort();
          clearTimeout(timer);
        }
      }),
    },
  };
}
