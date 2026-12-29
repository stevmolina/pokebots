import { sourceText } from "@pokebots/i18n/source";
import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { speechNative } from "@/features/voice/model/speech-native";
import { speechRecognition } from "@/shared/lib/speech-recognition";

export async function transcribeMobileLocally(
  audio: Uint8Array,
  lang: string,
  signal: AbortSignal,
): Promise<{ text: string }> {
  const module = speechRecognition;
  const android = Platform.OS === "android";
  if (
    !module?.supportsOnDeviceRecognition() ||
    (android ? Number(Platform.Version) < 33 : speechNative?.supportsOfflineRecognition?.(lang) !== true)
  )
    throw new Error(sourceText("error.voice.managedUnavailable"));
  const file = new File(Paths.cache, `voice-offline-${Crypto.randomUUID()}.${android ? "pcm" : "wav"}`);
  try {
    signal.throwIfAborted();
    await file.write(android ? audio.subarray(44) : audio);
    signal.throwIfAborted();
    return await new Promise((resolve, reject) => {
      let text = "";
      const fail = () => settle(new Error(sourceText("error.voice.managedUnavailable")));
      const subscriptions = [
        module.addListener("result", (event) => {
          if (event.isFinal) text += `${event.results[0]?.transcript ?? ""} `;
        }),
        module.addListener("error", fail),
        module.addListener("end", () => settle()),
      ];
      const abort = () => {
        fail();
        module.abort();
      };
      function settle(failure?: Error): void {
        signal.removeEventListener("abort", abort);
        for (const subscription of subscriptions) subscription.remove();
        if (failure) reject(failure);
        else resolve({ text: text.trim() });
      }
      signal.addEventListener("abort", abort, { once: true });
      try {
        module.start({
          lang,
          requiresOnDeviceRecognition: true,
          continuous: true,
          audioSource: { uri: file.uri, chunkDelayMillis: 100 },
        });
      } catch {
        fail();
      }
    });
  } finally {
    if (file.exists) file.delete();
  }
}
