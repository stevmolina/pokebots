// Gives an uploaded iPhone and iPad build to the external TestFlight group, and waits until Apple has it
// there. See docs/RELEASING.md#build-them-on-github. The `Pokebots Apple release` workflow runs it with
// Node and no dependencies. Each step is safe to repeat.
//
//   node scripts/testflight-beta.ts <build number>
//
// Environment: APPLE_API_KEY_P8, APPLE_API_KEY_ID and APPLE_API_ISSUER (App Store Connect key), and
// TESTFLIGHT_NOTES (what to test, for a build that has no text). TESTFLIGHT_API_URL,
// TESTFLIGHT_POLL_MS and TESTFLIGHT_WAIT_MINUTES are for the E2E script.
import { createPrivateKey, sign } from "node:crypto";
import { appendFileSync } from "node:fs";

const APP = "6849229286";
/** The group "Pokebots Beta". The devices of Steven install from it, and its public link is off. */
const GROUP = "9dc02c4f-0638-45c9-8329-996e69c01e12";
const API = process.env.TESTFLIGHT_API_URL ?? "https://api.appstoreconnect.apple.com";
const POLL_MS = Number(process.env.TESTFLIGHT_POLL_MS ?? 30_000);
const WAIT_MINUTES = Number(process.env.TESTFLIGHT_WAIT_MINUTES ?? 45);

/** States in which the testers have the build, or get it when Apple approves it. */
const DELIVERED = new Set(["IN_BETA_TESTING", "BETA_APPROVED"]);
const IN_REVIEW = new Set(["WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW"]);

interface Resource {
  id: string;
  attributes: {
    processingState?: string;
    externalBuildState?: string;
    locale?: string;
    whatsNew?: string | null;
  };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

/** Apple accepts a token for at most 20 minutes, so each request gets a new one. */
function token(): string {
  const encode = (value: { [name: string]: string | number }) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = encode({ alg: "ES256", kid: required("APPLE_API_KEY_ID"), typ: "JWT" });
  const body = encode({ iss: required("APPLE_API_ISSUER"), iat: now, exp: now + 600, aud: "appstoreconnect-v1" });
  const key = createPrivateKey(required("APPLE_API_KEY_P8"));
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${signature.toString("base64url")}`;
}

class AppleError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, data?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
    ...(data !== undefined && { body: JSON.stringify({ data }) }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok)
    throw new AppleError(response.status, `${method} ${path}: ${response.status} ${text.slice(0, 600)}`);
  const value: T = text ? JSON.parse(text) : {};
  return value;
}

const list = async (path: string) => (await request<{ data: Resource[] }>("GET", path)).data;
const pause = () => new Promise((done) => setTimeout(done, POLL_MS));

/** Reads until `read` has a value. A short fault at Apple (429, 5xx, no answer) does not end the wait. */
async function until<T>(what: string, read: () => Promise<T | null>): Promise<T> {
  const end = Date.now() + WAIT_MINUTES * 60_000;
  let fault = "";
  while (Date.now() < end) {
    try {
      const value = await read();
      if (value !== null) return value;
      fault = "";
    } catch (error) {
      if (error instanceof AppleError && error.status < 500 && error.status !== 429) throw error;
      if (error instanceof Fatal) throw error;
      fault = ` Last error: ${String(error)}`;
    }
    await pause();
  }
  throw new Error(`${what} took more than ${WAIT_MINUTES} minutes.${fault}`);
}

class Fatal extends Error {}

async function processedBuild(number: string): Promise<Resource> {
  const query = `filter[app]=${APP}&filter[version]=${number}&filter[preReleaseVersion.platform]=IOS&limit=1`;
  return until(`Apple's processing of build ${number}`, async () => {
    const build = (await list(`/v1/builds?${query}`))[0];
    const state = build?.attributes.processingState;
    if (state === "FAILED" || state === "INVALID") throw new Fatal(`Apple refused build ${number}: ${state}.`);
    return build && state === "VALID" ? build : null;
  });
}

async function externalState(build: string): Promise<string> {
  const detail = await request<{ data: Resource }>("GET", `/v1/builds/${build}/buildBetaDetail`);
  return String(detail.data.attributes.externalBuildState);
}

/** Apple refuses an external build with no text. A text that a person wrote stays. */
async function writeNotes(build: string, notes: string): Promise<void> {
  const texts = await list(`/v1/builds/${build}/betaBuildLocalizations`);
  if (texts.some((text) => text.attributes.whatsNew)) return;
  const own = texts.find((text) => text.attributes.locale === "en-US");
  if (own) {
    const attributes = { whatsNew: notes };
    await request("PATCH", `/v1/betaBuildLocalizations/${own.id}`, {
      type: "betaBuildLocalizations",
      id: own.id,
      attributes,
    });
    return;
  }
  await request("POST", "/v1/betaBuildLocalizations", {
    type: "betaBuildLocalizations",
    attributes: { locale: "en-US", whatsNew: notes },
    relationships: { build: { data: { type: "builds", id: build } } },
  });
}

const inGroup = async (number: string) =>
  (await list(`/v1/builds?filter[app]=${APP}&filter[version]=${number}&filter[betaGroups]=${GROUP}&limit=1`)).length >
  0;

async function main(): Promise<void> {
  const number = process.argv[2] ?? "";
  if (!/^[1-9][0-9]*$/u.test(number)) throw new Error("Give the build number, for example 9001.");
  const { id } = await processedBuild(number);

  await writeNotes(id, (process.env.TESTFLIGHT_NOTES || "Open the app and check your conversations.").slice(0, 3900));
  // Without this, an approved build waits for a person to release it.
  await request("PATCH", `/v1/buildBetaDetails/${id}`, {
    type: "buildBetaDetails",
    id,
    attributes: { autoNotifyEnabled: true },
  });
  if (!(await inGroup(number))) {
    await request("POST", `/v1/betaGroups/${GROUP}/relationships/builds`, [{ type: "builds", id }]);
  }
  if ((await externalState(id)) === "READY_FOR_BETA_SUBMISSION") {
    await request("POST", "/v1/betaAppReviewSubmissions", {
      type: "betaAppReviewSubmissions",
      relationships: { build: { data: { type: "builds", id } } },
    });
  }

  const state = await until(`The TestFlight state of build ${number}`, async () => {
    const now = await externalState(id);
    if (DELIVERED.has(now) || IN_REVIEW.has(now)) return (await inGroup(number)) ? now : null;
    if (now === "READY_FOR_BETA_SUBMISSION" || now === "PROCESSING") return null;
    throw new Fatal(`Testers cannot get build ${number}: ${now}.`);
  });
  const message = IN_REVIEW.has(state)
    ? `Build ${number} is in Pokebots Beta and waits for Apple's beta review (${state}).`
    : `Build ${number} is in Pokebots Beta and testers can install it (${state}).`;
  process.stdout.write(`${message}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
