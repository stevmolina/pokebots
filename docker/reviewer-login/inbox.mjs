import { dkimVerify } from "mailauth/lib/dkim/verify";
import { simpleParser } from "mailparser";

const lifetime = 10 * 60 * 1000;
const domain = "workos.dev";
export async function inspectMail(raw, recipient, now = Date.now(), resolver) {
  const { results } = await dkimVerify(raw, { strict: true, maxSignatures: 4, resolver });
  const signed = results.find(
    (r) =>
      r.status.result === "pass" &&
      r.signingDomain === domain &&
      r.signatureTimeValid !== false &&
      !r.status.underSized &&
      ["from", "to", "subject", "date"].every((h) =>
        r.signingHeaders.keys
          .toLowerCase()
          .split(":")
          .map((k) => k.trim())
          .includes(h),
      ),
  );
  if (!signed) return { reason: results.some((r) => r.status.result === "temperror") ? "temporary" : "unsigned" };
  const mail = await simpleParser(raw, {
    skipImageLinks: true,
    skipTextToHtml: true,
    maxHtmlLengthToParse: 256 * 1024,
  });
  if (
    ["from", "to", "subject", "date"].some((h) => mail.headerLines.filter((x) => x.key === h).length !== 1) ||
    mail.from?.value.length !== 1 ||
    !mail.from.value[0].address?.endsWith("@" + domain) ||
    mail.to?.value?.length !== 1 ||
    mail.to.value[0].address?.toLowerCase() !== recipient ||
    mail.attachments.length
  )
    return { reason: "envelope" };
  const sent = mail.date?.getTime();
  if (!Number.isFinite(sent) || sent > now + 60_000 || sent + lifetime <= now) return { reason: "expired" };
  const subject = mail.subject || "";
  const body = mail.text || "";
  const text = subject + " " + body;
  if (
    /\b(reset|password|invitation|invite|recovery|change email|email change)\b/i.test(subject) ||
    /reset your password|recover your account|password reset|account recovery|change your email/i.test(body)
  )
    return { reason: "purpose" };
  const developmentName = /\bpokebots\b/i.test(text);
  const login = /\b(sign[ -]?in|log[ -]?in|magic (code|auth))\b/i.test(text);
  const verification =
    /verify your email|email verification|verify your account|verification code|confirm your email/i.test(text);
  if (!developmentName) return { reason: "brand" };
  if (!login && !verification) return { reason: "purpose" };
  const candidates = [...new Set((subject + " " + body).match(/\b[0-9]{6}\b/g) || [])];
  if (candidates.length !== 1) return { reason: "format" };
  return { code: candidates[0], sent, expiresAt: Math.min(now, sent) + lifetime };
}
