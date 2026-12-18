import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { SMTPServer } from "smtp-server";
import { inspectMail } from "./inbox.mjs";

const read = (name) => readFileSync("/run/private/" + name, "utf8").trim();
const host = process.env.MAIL_HOST;
const recipient = read("address");
const digest = (text) => createHash("sha256").update(text).digest();
const secret = read("viewer");
if (
  !/^[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(host) ||
  !/^[-a-z0-9]+@/.test(recipient) ||
  recipient.split("@").length !== 2 ||
  !recipient.endsWith("@" + host) ||
  secret.length < 32
)
  throw Error("Invalid settings");
const expected = digest(secret);
let slot = null;
const size = 256 * 1024;
const refused = (responseCode = 550) => Object.assign(Error("Delivery refused"), { responseCode });
const smtp = new SMTPServer({
  name: host,
  logger: false,
  authOptional: true,
  disabledCommands: ["AUTH"],
  hideSTARTTLS: false,
  key: read("smtp.key"),
  cert: read("smtp.crt"),
  minVersion: "TLSv1.2",
  size,
  maxClients: 16,
  socketTimeout: 20000,
  disableReverseLookup: true,
  onMailFrom(_sender, session, next) {
    session.invalid = false;
    next(session.secure ? undefined : refused(530));
  },
  onRcptTo(address, session, next) {
    if (!session.secure || session.envelope.rcptTo.length || address.address.toLowerCase() !== recipient)
      session.invalid = true;
    next(session.invalid ? refused() : undefined);
  },
  onData(stream, session, next) {
    const chunks = [];
    let total = 0;
    stream.on("data", (chunk) => {
      total += chunk.length;
      if (total <= size) chunks.push(chunk);
    });
    stream.once("end", async () => {
      if (stream.sizeExceeded || total > size || session.invalid || session.envelope.rcptTo.length !== 1)
        return next(refused());
      try {
        const item = await inspectMail(Buffer.concat(chunks), recipient);
        if (item.reason) {
          console.log(item.reason);
          return next(item.reason === "temporary" ? refused(451) : undefined);
        }
        if (!slot || item.sent > slot.sent) {
          slot = item;
          setTimeout(() => {
            if (slot === item) slot = null;
          }, item.expiresAt - Date.now()).unref();
        }
        console.log("accepted");
        next();
      } catch {
        console.log("processing-error");
        next(refused(451));
      }
    });
  },
});
smtp.on("error", () => console.error("mail-error"));
smtp.listen(2525, "0.0.0.0");

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-robots-tag": "noindex",
  "content-security-policy":
    "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'",
  "strict-transport-security": "max-age=86400",
};
const sessions = new Map();
const attempts = [];
const cookie = "__Host-reviewer_session";
const page = (
  body,
) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pokebots review</title>
<style>body{background:#edf4ff;color:#152642;font:17px/1.5 system-ui;margin:0;padding:7vh 18px}main{max-width:380px;margin:auto;background:white;border-radius:22px;padding:26px}h1{font-size:26px}input,button{box-sizing:border-box;font:inherit;width:100%;padding:12px;border:1px solid #8094aa;border-radius:12px;margin:6px 0}button{background:#0668dc;color:white;border:0;font-weight:600}strong{font-size:32px;letter-spacing:5px}a{color:#0654ad}small{color:#546987}</style>
<main><small>Pokebots · App Review</small><h1>Get a sign-in code</h1>${body}</main></html>`;
const login = page(
  '<p>Request a code in the app first. Then enter the mailbox password from the review notes.</p><form action="/session" method="post"><label>Password<input required type="password" name="secret" autocomplete="current-password"></label><button>Open mailbox</button></form>',
);
const http = createServer(async (req, res) => {
  const send = (status, body = "", extra = {}) => {
    res.writeHead(status, { ...headers, "content-type": "text/html; charset=utf-8", ...extra });
    res.end(body);
  };
  try {
    if (req.headers.host !== host || req.headers["x-forwarded-proto"] !== "https") return send(421);
    const now = Date.now();
    for (const [key, until] of sessions) if (until <= now) sessions.delete(key);
    const id =
      req.headers.cookie
        ?.split(/;\s*/)
        .find((s) => s.startsWith(cookie + "="))
        ?.slice(cookie.length + 1) || "";
    const hash = digest(id).toString("hex");
    if (req.method === "POST") {
      if (req.headers.origin !== "https://" + host) return send(403);
      if (req.url === "/session/end") {
        sessions.delete(hash);
        return send(303, "", {
          location: "/",
          "set-cookie": cookie + "=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
        });
      }
      if (req.url !== "/session" || req.headers["content-type"] !== "application/x-www-form-urlencoded")
        return send(400);
      while (attempts.length && attempts[0] <= now - 60000) attempts.shift();
      if (attempts.length >= 8) return send(429, page("Please wait one minute and try again."));
      attempts.push(now);
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 512) return send(413);
      }
      const entered = new URLSearchParams(body).get("secret") || "";
      if (!timingSafeEqual(digest(entered), expected))
        return send(401, page('Incorrect password. <a href="/">Try again</a>'));
      const token = randomBytes(32).toString("hex");
      sessions.set(digest(token).toString("hex"), now + 900000);
      return send(303, "", {
        location: "/",
        "set-cookie": cookie + "=" + token + "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=900",
      });
    }
    if (req.method !== "GET" || !["/", "/code"].includes(req.url)) return send(404);
    if (!sessions.has(hash)) return req.url === "/" ? send(200, login) : send(401);
    const code = slot && slot.expiresAt > now ? slot.code : null;
    if (req.url === "/code") return send(200, JSON.stringify({ code }), { "content-type": "application/json" });
    return send(
      200,
      page(
        (code
          ? `<p>Enter this code in the app.</p><strong>${code}</strong><p>Valid for up to 10 minutes.</p>`
          : "<p>Waiting for a new code. Refresh after requesting one in the app.</p>") +
          '<p><a href="/">Refresh</a></p><form method="post" action="/session/end"><button>Sign out</button></form>',
      ),
    );
  } catch {
    if (!res.headersSent) send(400);
  }
});
http.maxConnections = 32;
http.requestTimeout = 10000;
http.listen(8787, "0.0.0.0");
