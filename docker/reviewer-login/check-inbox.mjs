import { strict as assert } from "node:assert";
import { generateKeyPairSync, randomInt } from "node:crypto";
import { dkimSign } from "mailauth/lib/dkim/sign";
import { inspectMail } from "./inbox.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "der" },
});
const resolve = async () => [["v=DKIM1; k=rsa; p=" + publicKey.toString("base64")]];
const address = "sample@demo.example.org";
const value = String(randomInt(100000, 1000000));
const now = Date.now();
async function sample(subject = "Pokebots sign-in code", to = address, signingDomain = "workos.dev") {
  const mail = [
    "From: demo@workos.dev",
    "To: " + to,
    "Date: " + new Date(now).toUTCString(),
    "Subject: " + subject,
    "",
    "Your code is " + value,
    "",
  ].join("\r\n");
  const signed = await dkimSign(mail, { signatureData: [{ signingDomain, selector: "test", privateKey }] });
  return Buffer.from(signed.signatures + mail);
}
const inspect = (raw, time = now) => inspectMail(raw, address, time, resolve);
const raw = await sample();
const result = await inspect(raw);
assert.ok(result.code === value, result.reason);
assert.equal((await inspect(raw, now + 600001)).reason, "expired");
assert.equal((await inspect(await sample("Reset your Pokebots password"))).reason, "purpose");
assert.equal((await inspect(await sample("Order confirmation"))).reason, "brand");
assert.equal((await inspect(await sample(undefined, "other@demo.example.org"))).reason, "envelope");
assert.equal((await inspect(await sample(undefined, address, "example.org"))).reason, "unsigned");
assert.equal((await inspect(Buffer.from("Subject: sign-in\r\n\r\n" + value))).reason, "unsigned");
assert.equal((await inspect(Buffer.concat([raw, Buffer.from("changed")]))).reason, "unsigned");
console.log("8 checks passed. Signed code, expiration, purpose, recipient, sender and integrity.");
