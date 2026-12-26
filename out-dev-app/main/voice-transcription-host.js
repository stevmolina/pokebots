import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
// src/main/voice-transcription-host.ts
var SAMPLE_RATE = 16e3;
/**
* Whisper reads at most 30 s; sherpa-onnx cuts a longer input to its first 29.5 s. Cohere
* Transcribe has the same encoder-decoder design. Longer audio is decoded in parts of at most this
* many samples.
*/
var PART_MAXIMUM_SAMPLES = 28 * SAMPLE_RATE;
/** A part ends at the quietest moment in its last seconds, so a cut seldom splits a word. */
var PART_SPLIT_SEARCH_SAMPLES = 4 * SAMPLE_RATE;
var SPLIT_WINDOW_SAMPLES = SAMPLE_RATE / 50;
/**
* Whisper can write a sentence again when room sound comes before or after the speech. Only the
* speech goes to Whisper: a 20 ms frame is speech when it is this much louder than the quietest
* frames, and not much quieter than the loudest ones.
*/
var SPEECH_ABOVE_FLOOR_DB = 10;
var SPEECH_BELOW_PEAK_DB = 40;
/** The sound kept before and after the speech, so a soft start or end of a word stays. */
var SPEECH_MARGIN_SAMPLES = 450 * SAMPLE_RATE / 1e3;
/**
* Digital silence after the speech in each part, which stays under the 29.5 s that sherpa-onnx
* reads. With it, Whisper ends its text instead of writing it again.
*/
var SPEECH_END_SILENCE_SAMPLES = SAMPLE_RATE;
/** A frame this quiet is digital silence; no microphone in a real room is this quiet. */
var DIGITAL_SILENCE_DB = -90;
/** The most leading silence a request can ask for. */
var MAXIMUM_LEADING_SILENCE_SAMPLES = SAMPLE_RATE;
/** The most ONNX Runtime threads a request can ask for. */
var MAXIMUM_THREADS = 64;
/** A settings file is a plain name in the runtime directory; empty is the default settings. */
var SESSION_CONFIG_PATTERN = /^(?:[a-z0-9-]+\.cfg)?$/u;
var HostFailure = class extends Error {
	category;
	constructor(category) {
		super(category);
		this.category = category;
	}
};
var loading = null;
/** Requests run one at a time; the main process also never sends a second one before a reply. */
var queue = Promise.resolve();
function isAddon(value) {
	return typeof value === "object" && value !== null && "createOfflineRecognizerAsync" in value && typeof value.createOfflineRecognizerAsync === "function" && "createOfflineStream" in value && typeof value.createOfflineStream === "function" && "acceptWaveformOffline" in value && typeof value.acceptWaveformOffline === "function" && "decodeOfflineStreamAsync" in value && typeof value.decodeOfflineStreamAsync === "function" && "getOfflineStreamResultAsJson" in value && typeof value.getOfflineStreamResultAsJson === "function" && "offlineStreamSetOption" in value && typeof value.offlineStreamSetOption === "function" && "offlineRecognizerSetConfig" in value && typeof value.offlineRecognizerSetConfig === "function";
}
function loadAddon(path) {
	const module = { exports: {} };
	try {
		process.dlopen(module, path);
	} catch {
		throw new HostFailure("runtime-unavailable");
	}
	if (!isAddon(module.exports)) throw new HostFailure("runtime-unavailable");
	return module.exports;
}
/**
* The provider string. sherpa-onnx opens a settings file with a narrow path and ends the process
* when the file is missing, so the path is relative to the runtime directory, and a missing file
* gives the default settings.
*/
function providerFor(addonPath, sessionConfig) {
	if (sessionConfig === "") return "cpu";
	const directory = dirname(addonPath);
	if (!existsSync(join(directory, sessionConfig))) return "cpu";
	try {
		process.chdir(directory);
	} catch {
		return "cpu";
	}
	return `cpu:${sessionConfig}`;
}
function recognizerConfig(engine, modelDirectory, language, session) {
	const file = (name) => join(modelDirectory, name);
	const common = {
		numThreads: session.numThreads,
		provider: session.provider,
		debug: 0
	};
	if (engine === "whisper") return {
		featConfig: {
			sampleRate: SAMPLE_RATE,
			featureDim: 80
		},
		modelConfig: {
			whisper: {
				encoder: file("turbo-encoder.int8.onnx"),
				decoder: file("turbo-decoder.onnx"),
				language,
				task: "transcribe",
				tailPaddings: -1,
				enableTokenTimestamps: 0,
				enableSegmentTimestamps: 0
			},
			tokens: file("turbo-tokens.txt"),
			...common
		}
	};
	if (engine === "cohere-transcribe") return {
		featConfig: {
			sampleRate: SAMPLE_RATE,
			featureDim: 128
		},
		modelConfig: {
			cohereTranscribe: {
				encoder: file("encoder.int8.onnx"),
				decoder: file("decoder.int8.onnx"),
				language: language || "en",
				usePunct: 1,
				useItn: 1
			},
			tokens: file("tokens.txt"),
			...common
		}
	};
	return {
		featConfig: {
			sampleRate: SAMPLE_RATE,
			featureDim: 80
		},
		modelConfig: {
			transducer: {
				encoder: file("encoder.int8.onnx"),
				decoder: file("decoder.int8.onnx"),
				joiner: file("joiner.int8.onnx")
			},
			tokens: file("tokens.txt"),
			...common,
			modelType: "nemo_transducer"
		}
	};
}
function recognizerKey(request) {
	return [
		request.addonPath,
		request.modelDirectory,
		request.engine,
		request.numThreads,
		request.sessionConfig
	].join("\n");
}
async function createRecognizer(request) {
	const addon = loadAddon(request.addonPath);
	const session = {
		numThreads: request.numThreads,
		provider: providerFor(request.addonPath, request.sessionConfig)
	};
	try {
		const recognizer = await addon.createOfflineRecognizerAsync(recognizerConfig(request.engine, request.modelDirectory, request.language, session));
		return {
			key: recognizerKey(request),
			addon,
			recognizer,
			engine: request.engine,
			modelDirectory: request.modelDirectory,
			language: request.language,
			...session
		};
	} catch {
		throw new HostFailure("model-load-failed");
	}
}
/**
* Loads one model per process: a request for the other model replaces it. A failed load is not
* kept, so the next request tries again.
*/
function recognizerFor(request) {
	const key = recognizerKey(request);
	if (loading?.key === key) return loading.promise;
	const promise = createRecognizer(request);
	loading = {
		key,
		promise
	};
	promise.catch(() => {
		if (loading?.promise === promise) loading = null;
	});
	return promise;
}
/**
* A language change reuses the loaded model. Whisper changes its decoding settings; Cohere
* Transcribe sets the language on each stream, because sherpa-onnx cannot change its settings.
*/
function useLanguage(loaded, language) {
	if (loaded.engine === "cohere-transcribe") {
		loaded.language = language;
		return;
	}
	if (loaded.engine !== "whisper" || loaded.language === language) return;
	try {
		loaded.addon.offlineRecognizerSetConfig(loaded.recognizer, recognizerConfig(loaded.engine, loaded.modelDirectory, language, loaded));
	} catch {
		throw new HostFailure("model-load-failed");
	}
	loaded.language = language;
}
/** Converts the PCM to samples after `leadingSilence` zero samples. */
function toSamples(pcm, leadingSilence) {
	const aligned = pcm.byteOffset % 2 === 0 ? pcm : pcm.slice();
	const input = new Int16Array(aligned.buffer, aligned.byteOffset, aligned.byteLength >> 1);
	const samples = new Float32Array(leadingSilence + input.length);
	for (let index = 0; index < input.length; index += 1) samples[leadingSilence + index] = (input[index] ?? 0) / 32768;
	return samples;
}
async function transcribe(request) {
	const loaded = await recognizerFor(request);
	useLanguage(loaded, request.language);
	if (request.pcm.byteLength < 2) return "";
	const recording = toSamples(request.pcm, request.leadingSilenceSamples);
	const speech = loaded.engine === "whisper" ? speechOnly(recording) : void 0;
	const samples = speech ?? recording;
	const parts = loaded.engine === "nemo-transducer" ? [samples] : splitIntoParts(samples);
	let text = "";
	for (const part of parts) text = joinText(text, await decode(loaded, speech ? withEndSilence(part) : part));
	return text;
}
async function decode({ addon, recognizer, engine, language }, samples) {
	try {
		const stream = addon.createOfflineStream(recognizer);
		if (engine === "cohere-transcribe") addon.offlineStreamSetOption(stream, "language", language || "en");
		addon.acceptWaveformOffline(stream, {
			samples,
			sampleRate: SAMPLE_RATE
		});
		await addon.decodeOfflineStreamAsync(recognizer, stream);
		return resultText(JSON.parse(addon.getOfflineStreamResultAsJson(stream))).trim();
	} catch (error) {
		if (error instanceof HostFailure) throw error;
		throw new HostFailure("inference-failed");
	}
}
/** The sum of the squared samples of the 20 ms window that starts at `start`. */
function windowEnergy(samples, start) {
	let energy = 0;
	for (let index = start; index < start + SPLIT_WINDOW_SAMPLES; index += 1) {
		const sample = samples[index] ?? 0;
		energy += sample * sample;
	}
	return energy;
}
/**
* The speech of a recording with a short margin, or undefined when no frame counts as speech.
* Digital silence, from a stream that has not started to flow or from a muted input, is not
* room sound, so it does not set the quietest level.
*/
function speechOnly(samples) {
	const frames = Math.floor(samples.length / SPLIT_WINDOW_SAMPLES);
	const loudness = new Float64Array(frames);
	for (let frame = 0; frame < frames; frame += 1) loudness[frame] = 10 * Math.log10(windowEnergy(samples, frame * SPLIT_WINDOW_SAMPLES) / SPLIT_WINDOW_SAMPLES + 1e-12);
	const sound = loudness.filter((value) => value > DIGITAL_SILENCE_DB).sort();
	if (sound.length === 0) return void 0;
	const floor = sound[Math.floor(sound.length * .1)] ?? 0;
	const peak = sound[Math.floor(sound.length * .95)] ?? 0;
	const threshold = Math.max(floor + SPEECH_ABOVE_FLOOR_DB, peak - SPEECH_BELOW_PEAK_DB);
	const first = loudness.findIndex((value) => value > threshold);
	if (first < 0) return void 0;
	const last = loudness.findLastIndex((value) => value > threshold);
	const start = Math.max(0, first * SPLIT_WINDOW_SAMPLES - SPEECH_MARGIN_SAMPLES);
	const end = Math.min(samples.length, (last + 1) * SPLIT_WINDOW_SAMPLES + SPEECH_MARGIN_SAMPLES);
	return samples.subarray(start, end);
}
function withEndSilence(part) {
	const padded = new Float32Array(part.length + SPEECH_END_SILENCE_SAMPLES);
	padded.set(part);
	return padded;
}
/** Splits audio into parts that the model reads whole, each cut at the quietest point near its end. */
function splitIntoParts(samples) {
	const parts = [];
	let start = 0;
	while (samples.length - start > PART_MAXIMUM_SAMPLES) {
		const limit = start + PART_MAXIMUM_SAMPLES;
		let end = limit;
		let quietest = Number.POSITIVE_INFINITY;
		for (let windowStart = limit - SPLIT_WINDOW_SAMPLES; windowStart >= limit - PART_SPLIT_SEARCH_SAMPLES; windowStart -= SPLIT_WINDOW_SAMPLES) {
			const energy = windowEnergy(samples, windowStart);
			if (energy < quietest) {
				quietest = energy;
				end = windowStart + SPLIT_WINDOW_SAMPLES / 2;
			}
		}
		parts.push(samples.subarray(start, end));
		start = end;
	}
	parts.push(samples.subarray(start));
	return parts;
}
/** Scripts that write no space between words. */
var NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
function joinText(left, right) {
	if (!left || !right) return left || right;
	return NO_SPACE_SCRIPT.test(left.at(-1) ?? "") && NO_SPACE_SCRIPT.test(right[0] ?? "") ? `${left}${right}` : `${left} ${right}`;
}
/** Reads `text` from the result JSON of the addon. */
function resultText(result) {
	if (typeof result !== "object" || result === null || !("text" in result) || typeof result.text !== "string") throw new HostFailure("inference-failed");
	return result.text;
}
function isRequest(value) {
	return typeof value === "object" && value !== null && "id" in value && typeof value.id === "number" && "addonPath" in value && typeof value.addonPath === "string" && "modelDirectory" in value && typeof value.modelDirectory === "string" && "engine" in value && (value.engine === "nemo-transducer" || value.engine === "whisper" || value.engine === "cohere-transcribe") && "language" in value && typeof value.language === "string" && "leadingSilenceSamples" in value && typeof value.leadingSilenceSamples === "number" && Number.isInteger(value.leadingSilenceSamples) && value.leadingSilenceSamples >= 0 && value.leadingSilenceSamples <= MAXIMUM_LEADING_SILENCE_SAMPLES && "numThreads" in value && typeof value.numThreads === "number" && Number.isInteger(value.numThreads) && value.numThreads >= 1 && value.numThreads <= MAXIMUM_THREADS && "sessionConfig" in value && typeof value.sessionConfig === "string" && SESSION_CONFIG_PATTERN.test(value.sessionConfig) && "pcm" in value && value.pcm instanceof Uint8Array;
}
function accept(value, respond) {
	if (!isRequest(value)) return;
	queue = queue.then(async () => {
		try {
			respond({
				id: value.id,
				text: await transcribe(value)
			});
		} catch (error) {
			respond({
				id: value.id,
				error: error instanceof HostFailure ? error.category : "inference-failed"
			});
		}
	});
}
function isParentPort(value) {
	return typeof value === "object" && value !== null && "postMessage" in value && "start" in value;
}
var parentPort = isParentPort(process.parentPort) ? process.parentPort : void 0;
if (parentPort) {
	parentPort.on("message", (message) => accept(message.data, (response) => parentPort.postMessage(response)));
	parentPort.start();
} else if (process.send) {
	const send = process.send.bind(process);
	process.on("message", (message) => accept(message, (response) => send(response)));
	process.on("disconnect", () => process.exit(0));
}
export {};
