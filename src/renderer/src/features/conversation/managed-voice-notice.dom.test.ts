import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { createManagedVoiceNotice, managedVoiceChoice, saveManagedVoiceChoice } from "./managed-voice-notice";

describe("managed voice consent in desktop and web", () => {
  afterEach(() => localStorage.clear());

  it("waits for new consent when the stored choice predates the Gemini dictation notice", async () => {
    const account = "previous-cloud";
    const key = `pokebots:managed-voice-notice:v1:${account}`;
    localStorage.setItem(key, "cloud");
    const { notice, dispose } = createRoot((dispose) => ({ notice: createManagedVoiceNotice(), dispose }));
    try {
      expect(managedVoiceChoice(account)).toBeUndefined();
      const decision = notice.ask(account);
      flush();
      expect(notice.open()).toBe(true);
      notice.choose(null);
      await expect(decision).resolves.toBeNull();
      expect(localStorage.getItem(key)).toBe("cloud");

      const accepted = notice.ask(account);
      notice.choose("cloud");
      flush();
      await expect(accepted).resolves.toBe("cloud");
      expect(localStorage.getItem(key)).toBe("cloud-v2");
      await expect(notice.ask(account)).resolves.toBe("cloud");
      expect(notice.open()).toBe(false);
    } finally {
      dispose();
    }
  });

  it("retains on-device preferences from the previous notice", async () => {
    const account = "previous-local";
    localStorage.setItem(`pokebots:managed-voice-notice:v1:${account}`, "local");
    const { notice, dispose } = createRoot((dispose) => ({ notice: createManagedVoiceNotice(), dispose }));
    try {
      await expect(notice.ask(account)).resolves.toBe("local");
      expect(notice.open()).toBe(false);

      saveManagedVoiceChoice(account, null);
      const decision = notice.ask(account);
      flush();
      expect(notice.open()).toBe(true);
      notice.choose("local");
      await expect(decision).resolves.toBe("local");
    } finally {
      dispose();
    }
  });
});
