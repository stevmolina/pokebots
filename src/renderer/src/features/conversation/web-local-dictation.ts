import { sourceText } from "@pokebots/i18n/source";

/** Chromium can recognize a recorded audio track on device if the language pack is installed. */
interface LocalRecognition extends EventTarget {
  lang: string;
  processLocally?: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(track: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}

type LocalRecognitionClass = {
  new (): LocalRecognition;
  available?(options: { langs: string[]; processLocally: true }): Promise<string>;
};

declare global {
  interface Window {
    SpeechRecognition?: LocalRecognitionClass;
  }
}

export function transcribeWebLocally(audio: Uint8Array): Promise<{ text: string }> {
  return recognize(audio).catch(() => {
    throw new Error(sourceText("error.voice.managedUnavailable"));
  });
}

async function availableRecognizer(): Promise<LocalRecognitionClass | null> {
  const recognition = window.SpeechRecognition;
  if (!recognition?.available) return null;
  const availability = await recognition.available({ langs: [navigator.language], processLocally: true });
  return availability === "available" ? recognition : null;
}

/** An optional browser capability. Check installed languages only when the user needs it. */
export function webLocalDictationAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.SpeechRecognition?.available === "function";
}

async function recognize(audio: Uint8Array): Promise<{ text: string }> {
  const Recognition = await availableRecognizer();
  if (!Recognition) throw new Error(sourceText("error.voice.managedUnavailable"));
  const recognizer = new Recognition();
  if (!("processLocally" in recognizer)) throw new Error(sourceText("error.voice.managedUnavailable"));
  recognizer.processLocally = true;
  recognizer.lang = navigator.language;
  const context = new AudioContext();
  try {
    await context.resume();
    const source = context.createBufferSource();
    source.buffer = await context.decodeAudioData(new Uint8Array(audio).buffer);
    const destination = context.createMediaStreamDestination();
    source.connect(destination);
    const track = destination.stream.getAudioTracks()[0];
    if (!track) throw new Error(sourceText("error.voice.managedUnavailable"));
    try {
      return await new Promise<{ text: string }>((resolve, reject) => {
        let text = "";
        const timer = setTimeout(
          () => {
            recognizer.abort();
            reject(new Error(sourceText("error.voice.managedUnavailable")));
          },
          (source.buffer?.duration ?? 0) * 1000 + 8_000,
        );
        recognizer.onresult = (event) => {
          text = Array.from(event.results, (result) => result[0]?.transcript ?? "")
            .join(" ")
            .trim();
        };
        recognizer.onerror = () => {
          clearTimeout(timer);
          reject(new Error(sourceText("error.voice.managedUnavailable")));
        };
        recognizer.onend = () => {
          clearTimeout(timer);
          resolve({ text });
        };
        source.onended = () => recognizer.stop();
        try {
          recognizer.start(track);
          source.start();
        } catch (error) {
          clearTimeout(timer);
          reject(error);
        }
      });
    } finally {
      track.stop();
    }
  } finally {
    await context.close();
  }
}
