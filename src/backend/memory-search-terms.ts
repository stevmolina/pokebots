/**
 * The words of a message that carry its topic, for memory search and for the "new topic" test of the
 * brain lookup. Filler words are dropped, and a small reviewed table joins related words, in English
 * and Spanish. No model and no network: a lookup costs a few milliseconds.
 */

/** Words that say nothing about a topic. Written without accents: `fold` removes them before the lookup. */
const FILLER_WORDS = new Set(
  `a about above after again all also am an and any anything are around as ask at back be because been before being
  below best better both but by can cannot come could did do does doing done down during each else even ever every
  few find first for from get gets getting give go goes going good got great had has have having he help her here hers
  him his how i if in into is it its just keep know knows later let lets like look make makes many may maybe me might
  mine more most much must my need needs new no nope not now of off ok okay on once one only or other our ours out over
  own perfect please put right run said same say see seem send sends sent she should show so some something still such sure take tell
  than thank thanks that the their theirs them then there these they thing things think this those through to today
  tomorrow too try two under until up us use used uses using very want wants was way we well were what when where whether which while
  who whom whose why will with without work would yeah yep yes yesterday yet you your yours continue long longer shorter next
  several short write writes wrote explain explains explained simple simpler simply

  usando usar explica explicar explicame simple adelante ahi ahora al algo alguien algun alguna alli ante antes aqui asi aun bien bueno cada casi como con contra
  cual cuales cualquier cuando cuanta cuantas cuanto cuantos da dale dame de decir del desde dia dime donde dos el ella
  ellas ellos en entre era eran eres es esa esas ese eso esos esta estaba estamos estan estar estas este esto estos
  estoy fue fueron genial gracias ha haber habia hace hacemos hacen hacer haces hacia hago han has hasta hay haz hazlo
  he hemos hizo hola hoy la las le les lo los luego mas me mejor mi mientras mis mismo mucha muchas mucho muchos muy
  nada ni no nos nosotros nuestra nuestras nuestro nuestros o os otra otras otro otros para pero poco por porfa favor
  porque puede pueden puedes puedo pues que quien quienes quiero sabe sabemos saben saber sabes se sea segun ser si
  sido sigue sin sobre solo somos son soy su sus tal tambien tan tanto te teneis tenemos tener tengo ti tiene tienen
  tienes toda todas todo todos tu tus un una unas uno unos usted vale vamos van vas ver vez voy vosotros ya yo`.split(
    /\s+/,
  ),
);

/**
 * Words that mean close things. A message with one word of a group also finds a memory with another
 * one, which ranks below a memory with the same word. Entries are matched without case or accents.
 * A phrase is allowed: the search matches it as written. Review each change: a wide group gives noise.
 */
const RELATED_WORDS: readonly (readonly string[])[] = [
  ["stats", "statistics", "metrics", "metric", "analytics", "usage", "tracking", "telemetry"].concat([
    "numbers",
    "figures",
    "numeros",
    "cifras",
    "estadisticas",
    "metricas",
    "uso",
    "analitica",
  ]),
  ["deploy", "deploys", "deployment", "release", "releases", "publish", "published", "hosting", "production"].concat([
    "desplegar",
    "despliegue",
    "publicar",
    "publicamos",
    "publicacion",
    "lanzamiento",
    "produccion",
  ]),
  ["login", "log in", "signin", "sign in", "auth", "authentication", "oauth", "autenticacion", "acceso"],
  ["error", "errors", "errores", "bug", "bugs", "crash", "crashes", "failure", "failing", "fallo", "fallos"],
  ["price", "prices", "pricing", "cost", "costs", "billing", "payment", "payments", "pay", "paid", "charge"].concat([
    "charged",
    "subscription",
    "precio",
    "precios",
    "cuesta",
    "coste",
    "costo",
    "pago",
    "pagos",
    "pagamos",
    "cobro",
    "cobramos",
    "facturacion",
    "suscripcion",
  ]),
  ["app", "apps", "application", "aplicacion"],
  ["user", "users", "people", "customer", "customers", "usuario", "usuarios", "gente", "personas", "clientes"],
  ["phone", "mobile", "iphone", "ios", "android", "movil", "telefono", "celular"],
  ["server", "servers", "vps", "servidor", "servidores"],
  ["computer", "computers", "machine", "machines", "ordenador", "computadora", "maquina", "maquinas"],
  ["database", "databases", "sqlite", "db", "base de datos"],
  ["email", "emails", "mail", "correo", "correos"],
  ["key", "keys", "token", "tokens", "secret", "secrets", "credential", "password", "clave", "claves", "contrasena"],
  ["test", "tests", "testing", "prueba", "pruebas"],
  ["domain", "dns", "website", "dominio", "sitio web"],
  ["limit", "limits", "quota", "limite", "limites", "cuota"],
  ["chat", "chats", "conversation", "conversations", "conversacion", "conversaciones"],
];

/** Words that fit almost any question about a product, so they say little about its topic. */
const GENERAL_WORDS = new Set(["app", "user"]);

/** Lower case with no Latin accents, only to compare with the two lists above. */
function fold(word: string): string {
  return word
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC");
}

const GENERAL_GROUPS = new Set(
  RELATED_WORDS.flatMap((words, index) => (words.some((word) => GENERAL_WORDS.has(word)) ? [index] : [])),
);
const GROUP_OF = new Map(RELATED_WORDS.flatMap((words, index) => words.map((word) => [word, index] as const)));

export interface SearchConcept {
  /** The same for each word of one group, and for the forms of one other word. */
  readonly key: string;
  /** The words of the message, with their plural forms. */
  readonly direct: readonly string[];
  /** The stem of each long word, as a prefix. It also finds other words, so it counts as a related word. */
  readonly stems: readonly string[];
  /** The other words of the group. */
  readonly related: readonly string[];
  /** The words as the message has them. */
  readonly typed: readonly string[];
  /** True for a word such as "app" or "people", which counts less than a topic. */
  readonly general: boolean;
}

function forms(term: string): string[] {
  const letters = [...term];
  const result = [term, `${term}s`];
  if (letters.length > 3 && term.endsWith("s")) result.push(letters.slice(0, -1).join(""));
  return result;
}

/** unicode61 has no stemming: a long word also matches by its stem prefix, so "closing" finds "closes". */
function stemPrefix(term: string): string[] {
  const letters = [...term];
  return letters.length < 6 ? [] : [letters.slice(0, Math.max(4, letters.length - 3)).join("")];
}

/** A related word with its plural and past endings, and no stem prefix: "publ*" would also find "public". */
function inflections(word: string): string[] {
  return [word, `${word}s`, `${word}es`, `${word}d`, `${word}ed`];
}

/** A key that joins simple forms of a word, such as "merge", "merged" and "merging". */
function stem(folded: string): string {
  const root = folded.replace(/(?<=\p{L}{3})(?:ing|ed|es|s)$/u, "").replace(/(?<=\p{L}{3})e$/u, "");
  return [...root].slice(0, 6).join("");
}

export function searchTerms(text: string): string[] {
  return text.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
}

/**
 * The topics of a text, in the order of the text. Filler words give no topic, so the result can be
 * empty. `keepFiller` is for a query that holds only filler words: then each word is a topic of its own.
 */
export function searchConcepts(text: string, keepFiller = false): SearchConcept[] {
  return [...topics(text, keepFiller)].map(([key, { typed, group }]) => {
    const direct = [...new Set([...typed].flatMap(forms))];
    const related =
      group === undefined
        ? []
        : (RELATED_WORDS[group] ?? []).flatMap(inflections).filter((word) => !direct.includes(word));
    const stems = [...typed].flatMap(stemPrefix);
    return {
      key,
      direct,
      stems,
      related,
      typed: [...typed],
      general: group !== undefined && GENERAL_GROUPS.has(group),
    };
  });
}

/** Only the keys of the topics of a text: enough to compare two texts. */
export function topicKeys(text: string): Set<string> {
  return new Set(topics(text, false).keys());
}

function topics(text: string, keepFiller: boolean): Map<string, { typed: Set<string>; group: number | undefined }> {
  const joined = text.replace(/\b(sign|log)[\s-]+in\b/giu, "$1in");
  const concepts = new Map<string, { typed: Set<string>; group: number | undefined }>();
  for (const term of searchTerms(joined)) {
    const word = fold(term);
    const group = keepFiller ? undefined : GROUP_OF.get(word);
    // One Latin letter is what is left of "it's" or "don't".
    if (!keepFiller && group === undefined && (FILLER_WORDS.has(word) || /^[a-z]$/.test(word))) continue;
    const key = group === undefined ? `w:${keepFiller ? word : stem(word)}` : `g:${group}`;
    const concept = concepts.get(key) ?? { typed: new Set<string>(), group };
    concept.typed.add(term.toLowerCase());
    concepts.set(key, concept);
  }
  return concepts;
}
