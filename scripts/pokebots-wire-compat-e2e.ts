import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { isFixedSourceText, localizeSourceText, matchingSourceKeys, sourceTranslateFor } from "@pokebots/i18n/source";
import { sourceText } from "@pokebots/i18n/source-english";
import type { MessageCatalog } from "../packages/i18n/src/message";
import { source as english } from "../packages/i18n/src/messages/en/source";
import { releasedSourceMessages } from "../packages/i18n/src/source-wire-compat";
import { teammatePrompts } from "../src/backend/agent/delivery-content";
import { appendRoutineDigest, handoffHasHistory, unsentHandoff } from "../src/backend/agent/handoff-history";

const templates: MessageCatalog = english;
const aliases = Object.entries(releasedSourceMessages);
const renderExample = (template: string) =>
  template.replace(/\{(\w+)\}/g, (_placeholder, name) => (name === "count" ? "2" : `test-${name}`));
for (const [key, template] of aliases) {
  const current = templates[key];
  assert.ok(typeof current === "string", key);
  const legacy = renderExample(template);
  const display = renderExample(current);
  assert.deepEqual(matchingSourceKeys(legacy), [key]);
  assert.deepEqual(matchingSourceKeys(display), [key]);
  assert.equal(localizeSourceText(legacy, "en"), display, key);
}

const legacyCopy = "OpenBot could not create a unique agent copy name.";
const displayCopy = "Pokebots could not create a unique agent copy name.";
assert.equal(sourceText("error.agent.copyNameFailed"), displayCopy);
assert.equal(sourceTranslateFor("en")("error.agent.copyNameFailed"), displayCopy);
for (const message of [legacyCopy, displayCopy]) {
  assert.deepEqual(matchingSourceKeys(message), ["error.agent.copyNameFailed"]);
  assert.equal(isFixedSourceText(message), true);
  assert.equal(localizeSourceText(message, "en"), displayCopy);
  assert.equal(localizeSourceText(message, "es"), "Pokebots no pudo crear un nombre único para la copia del agente.");
}

const name = "OpenBot notes.md";
const legacyAttachment = "OpenBot could not copy OpenBot notes.md.";
const displayAttachment = "Pokebots could not copy OpenBot notes.md.";
assert.equal(sourceText("error.backend.attachmentCopyFailed", { name }), displayAttachment);
for (const message of [legacyAttachment, displayAttachment]) {
  assert.deepEqual(matchingSourceKeys(message), ["error.backend.attachmentCopyFailed"]);
  assert.equal(isFixedSourceText(message), false);
  assert.equal(localizeSourceText(message, "en"), displayAttachment);
  assert.equal(localizeSourceText(message, "es"), "Pokebots no pudo copiar OpenBot notes.md.");
}

for (const count of [1, 3]) {
  const wire = sourceText("status.remote.connectionLostDetail", { count, detail: legacyCopy });
  assert.equal(wire, `Connection lost. Retrying in ${count}s.\n${legacyCopy}`);
  assert.equal(localizeSourceText(wire, "en"), `Connection lost. Retrying in ${count}s.\n${displayCopy}`);
}

for (const message of [`Provider: ${legacyCopy}`, `${legacyCopy}\n`, "OpenBot could not create another copy."]) {
  assert.deepEqual(matchingSourceKeys(message), []);
  assert.equal(isFixedSourceText(message), false);
  assert.equal(localizeSourceText(message, "en"), message);
  assert.equal(localizeSourceText(message, "es"), message);
}

// Provider histories and saved handoffs keep the prompts from before the rename.
for (const product of ["OpenBot", "Pokebots"]) {
  const start = `Continue this ${product} conversation.`;
  const end = "--- end previous transcript ---";
  const teammate = `Message from ${product} teammate Chief (agent-1).\nMessage ID: message-1\n\n--- collaborator message ---\nHello`;
  for (const prompt of [teammate, `${start}\n\nEarlier text\n\n${end}\n\n--- current message ---\n${teammate}`]) {
    const [found, ...others] = teammatePrompts(prompt);
    assert.equal(others.length, 0, product);
    assert.equal(found?.senderAgentId, "agent-1", product);
    assert.equal(found?.messageId, "message-1", product);
    assert.equal(found?.text, "Hello", product);
  }
  assert.equal(handoffHasHistory(`${start}\n\nEarlier text\n\n${end}`), true, product);
  assert.equal(handoffHasHistory(`${start}\n\n${end}`), false, product);
  const saved = `${start}\n\nEarlier text\n\n${end}`;
  const appended = appendRoutineDigest(saved, "Daily", "Done");
  assert.ok(appended.includes("Earlier text") && appended.includes("Done"), product);
  assert.ok(!unsentHandoff(appended, saved)?.includes("Earlier text"), product);
}

mkdirSync(".openbot-build", { recursive: true });
const report = ".openbot-build/pokebots-wire-compat-e2e.json";
writeFileSync(
  report,
  JSON.stringify(
    {
      passed: true,
      aliases: aliases.length,
      cases: ["fixed", "parameterized", "plural with nested detail", "unmatched", "teammate prompts and handoffs"],
    },
    null,
    2,
  ),
);
process.stdout.write(`PASS ${report}\n`);
