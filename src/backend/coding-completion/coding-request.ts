import { type PullRequestRef, threadPullRequests } from "../agent-tasks/thread-pull-requests";
import type { CodingCriteria, CodingIntent } from "./types";

/** What a text says about the criteria, whatever its intent. A missing field means that it says nothing. */
export interface CodingHints extends Partial<CodingCriteria> {
  /** The text asks for a review, an explanation or a plan, and for no change of code. */
  readOnly: boolean;
  /** The text asks for a change of code, not only for a merge of what exists. */
  builds: boolean;
}

/** A request that is longer than this holds pasted material after its first part. */
const READ_LIMIT = 20_000;

/** Stand-ins for removed text. They keep the signal and never read as a verb or a branch. */
const PULL_REQUEST = "PULLREQUESTURL";
const REPOSITORY = "REPOSITORYURL";
const WEB_PAGE = "WEBPAGEURL";
const QUOTED = "QUOTEDTEXT";

const words = (...alternatives: string[]): string => `(?:${alternatives.join("|")})`;

const BUILD_VERB = words(
  "(?:re)?implement",
  "(?:re)?build",
  "add",
  "fix",
  "hotfix",
  "refactor",
  "create",
  "make",
  "(?:re)?write",
  "change",
  "update",
  "remove",
  "delete",
  "rename",
  "replace",
  "migrate",
  "port",
  "extract",
  "wire(?: up)?",
  "hook up",
  "integrate",
  "support",
  "handle",
  "resolve",
  "patch",
  "optimi[sz]e",
  "improve",
  "upgrade",
  "bump",
  "finish",
  "complete",
  "code",
  "develop",
  "correct",
  "move",
  "redesign",
  "restyle",
  "convert",
  "enable",
  "disable",
  "expose",
  "revert",
  "repair",
  "solve",
  "set up",
  "rebase",
  "(?:open|raise|submit|send)(?= (?:a|the|one)? ?(?:draft )?(?:pr|pull request)\\b)",
  // Spanish: tu, usted, vos, subjunctive and infinitive, with an object pronoun.
  "implement(?:a|ar|as|e|es|alo|ala|arlo)",
  "agreg(?:a|ar|as|ue|ues|alo|ale|ame)",
  "anad(?:e|ir|as|a|ele|elo)",
  "arregl(?:a|ar|as|e|es|alo|ala|ame|arlo)",
  "corrig(?:e|elo|ela)",
  "corregir(?:lo)?",
  "corrijas?",
  "constru(?:ye|ir|yas?|yelo)",
  "cre(?:a|ar|ame|alo|e)",
  "haz(?:lo|me)?",
  "hagas?",
  "hacer(?:lo)?",
  "refactori(?:za|zar|zalo|ces?)",
  "cambi(?:a|ar|e|es|alo)",
  "actuali(?:za|zar|zalo|ces?)",
  "elimin(?:a|ar|e|es|alo)",
  "borr(?:a|ar|es?|alo)",
  "quit(?:a|ar|es?|alo)",
  "mejor(?:a|ar|es|alo)",
  "integr(?:a|ar|es?)",
  "migr(?:a|ar|es?)",
  "termin(?:a|ar|es?|alo)",
  "repar(?:a|ar|es?|alo)",
  "solucion(?:a|ar|es?|alo)",
  "desarroll(?:a|ar|es?)",
  "programa(?:r)?",
  "escrib(?:e|ir|as?)",
  "reempla(?:za|zar|ces?)",
  "renombr(?:a|ar|es?)",
  "abr(?:e|ir|as?)(?= (?:un |una |el )?(?:pr|pull request)\\b)",
);

const MERGE_VERB = words(
  "(?:auto-?|squash-?(?: and )?)?merge(?!-| conflicts?\\b| button\\b| queue\\b| commits?\\b)",
  "ship",
  "land",
  "merge(?:a|alo|ala|ar|arlo|as)",
  "mergees?",
  "fusion(?:a|alo|ala|ar|arlo|es?)",
  "(?:haz|hacer|hagas?|dale)(?:le|lo)? (?:el |un )?merge",
);

/** "merge it", "ship the feature", but not "ship the order". */
const MERGE_OBJECT =
  /^(?:\s*$|\s+(?:it|this|that|them|these|all|everything|now|to|into|when|once|after|as|if|directly|yourself|a|en|cuando|ya|ahora|todo|esto|eso)\b|\s+(?:the|my|your|both|el|la|los|las)\s+(?:prs?|pull requests?|changes?|branch|work|fix|feature|cambios?|rama|trabajo)\b)/iu;

const DEPLOY_OBJECT =
  "(?: (?:it|this|that|them|these|everything|all|to|the|when|after|once|lo|a|en|la|el|esto|todo|QUOTEDTEXT)\\b|[ ]*$)";
const DEPLOY_VERB = words(
  `(?:re)?deploy${DEPLOY_OBJECT}(?! (?:scripts?|jobs?|workflows?|buttons?|pipelines?|page)\\b)`,
  "(?:release|publish)(?: (?:it|this|that|them)\\b| (?:a|the|to)(?: new)? (?:release|version|package|app|update|users|production|npm|store)\\b|[ ]*$)",
  "(?:re)?install (?:it|this|that|the (?:app|build|new (?:version|build|app)|result))\\b",
  "roll (?:it |this )?out\\b",
  "go live\\b",
  "(?:make|get|put|push|bring|take|have) (?:it|this|that|them) (?:go )?live\\b",
  "push (?:it |this )?to (?:production|prod)\\b",
  "despl(?:iega|iegalo|iegala|egar|egarlo|iegues?)\\b(?! automatic)",
  "public(?:alo|ala|arlo)\\b",
  "publica(?:r)? (?:la|una|el|un) (?:version|app|aplicacion|paquete|nueva version)\\b",
  "lanza(?:lo|la)\\b",
  "instal(?:alo|ala|arlo)\\b",
  "instala(?:r)? la (?:app|aplicacion|version|nueva version)\\b",
  "pon(?:lo|la) en produccion\\b",
  "sube(?:lo|la) a produccion\\b",
);

const READ_VERB = words(
  "(?:re-?)?review",
  "audit",
  "explain",
  "analy[sz]e",
  "investigate",
  "inspect",
  "look (?:at|into)",
  "check",
  "read",
  "summari[sz]e",
  "describe",
  "tell me",
  "show me",
  "research",
  "compare",
  "plan",
  "propose",
  "brainstorm",
  "make (?:a|the) plan",
  "write (?:a|the) plan",
  "revis(?:a|ar|es?|alo)",
  "audit(?:a|ar)",
  "explic(?:a|ar|ame)",
  "analiz(?:a|ar)",
  "investig(?:a|ar)",
  "resum(?:e|ir)",
  "dime",
  "cuentame",
  "compar(?:a|ar)",
  "planific(?:a|ar)",
  "haz un plan",
);

/** Words before the verb of an instruction. "I fixed" and "the build fails" have no such start. */
const LEAD = words(
  "please",
  "pls",
  "plz",
  "ok(?:ay)?",
  "yes",
  "yep",
  "sure",
  "great",
  "perfect",
  "good",
  "hey",
  "hi",
  "hello",
  "now",
  "then",
  "next",
  "also",
  "and",
  "but",
  "or",
  "so",
  "just",
  "only",
  "first",
  "finally",
  "afterwards",
  "after that",
  "when (?:done|ready|finished|green)",
  "once (?:done|ready|finished|green)",
  "go ahead(?: and)?",
  "go and",
  "actually",
  "instead",
  "quickly",
  "directly",
  "(?:can|could|would|will) you",
  "(?:i|we)(?: would|'d)? (?:want|need|like)(?: you)? to",
  "(?:i|we)'d like(?: you)? to",
  "you (?:need to|have to|should|must|can)",
  "we (?:need to|have to|should|must)",
  "need to",
  "let'?s",
  "let us",
  "try to",
  "make sure (?:to|you)",
  "remember to",
  "help me(?: to)?",
  "your task is to",
  "the task is to",
  "task",
  "todo",
  "por favor",
  "porfa",
  "ahora",
  "luego",
  "despues",
  "tambien",
  "y",
  "e",
  "pero",
  "o",
  "si",
  "dale",
  "listo",
  "solo",
  "primero",
  "ya",
  "entonces",
  "hola",
  "me",
  "(?:me )?(?:puedes|podrias|puede|podria|podes)",
  "(?:necesito|quiero|quisiera)(?: que)?(?: me| lo)?",
  "necesitamos",
  "queremos",
  "hay que",
  "tienes que",
  "tenemos que",
  "debes",
  "vamos a",
  "favor de",
);

const CLAUSE = new RegExp(`^(?:${LEAD}(?:\\s+|$))*(.*)$`, "iu");
const BUILDS = new RegExp(`^${BUILD_VERB}\\b(.*)$`, "iu");
const MERGES = new RegExp(`^${MERGE_VERB}\\b(.*)$`, "iu");
const DEPLOYS = new RegExp(`^${DEPLOY_VERB}`, "iu");
const READS = new RegExp(`^${READ_VERB}\\b`, "iu");

const QUESTION_WORD =
  "(?:how|what|why|when|where|who|which|should|shall|is|are|was|were|does|do (?:we|you|i|they)|did|has|have (?:we|you)|can (?:we|i|it)|could (?:we|i|it)|would (?:we|it|this|that)|como|que|por que|cual(?:es)?|cuando|donde|quien|cuanto|deberiamos|debo|se puede|podemos)";
const QUESTION = new RegExp(
  `^(?!(?:necesito|quiero|quisiera|hay|tienes|tenemos) que\\b)(?:(?:${LEAD}|explain|describe|tell me|show me|summari[sz]e|understand|know|explica(?:me)?|dime|cuentame|saber)\\s+)*${QUESTION_WORD}\\b`,
  "iu",
);
const REQUEST_QUESTION = /\b(?:(?:can|could|would|will) you|puedes|podrias|puede|podria|podes)\b/iu;

/** Things that a person builds with words, not with code. */
const PROSE = new RegExp(
  `^${words(
    "e?-?mails?",
    "correos?",
    "letters?",
    "cartas?",
    "messages?",
    "mensajes?",
    "replies",
    "reply",
    "respuestas?",
    "posts?",
    "tweets?",
    "spreadsheets?",
    "sheets?",
    "excel",
    "hojas?",
    "presentations?",
    "presentacion(?:es)?",
    "slides?",
    "decks?",
    "documents?",
    "documentos?",
    "reports?",
    "informes?",
    "reportes?",
    "summary",
    "summaries",
    "resumen(?:es)?",
    "plans?",
    "plan(?:es)?",
    "roadmap",
    "proposals?",
    "propuestas?",
    "invoices?",
    "facturas?",
    "budgets?",
    "presupuestos?",
    "agendas?",
    "meetings?",
    "reunion(?:es)?",
    "reminders?",
    "recordatorios?",
    "events?",
    "itinerary",
    "itinerario",
    "recipes?",
    "recetas?",
    "essays?",
    "ensayos?",
    "articles?",
    "articulos?",
    "story",
    "stories",
    "poems?",
    "poemas?",
    "translations?",
    "traduccion(?:es)?",
    "checklists?",
    "tickets?",
    "wording",
    "prose",
    "grammar",
    "gramatica",
    "ortografia",
    "redaccion",
    "paragraphs?",
    "parrafos?",
    "sentences?",
    "tone",
    "diagrams?",
    "diagramas?",
    "images?",
    "imagen(?:es)?",
    "videos?",
    "playlists?",
    "notes?",
    "notas?",
    "resume",
    "cv",
    "contracts?",
    "contratos?",
    "lists?",
    "listas?",
  )}$`,
  "iu",
);
const PHRASE_END =
  /\s+(?:about|for|in|on|onto|into|to|with|of|from|that|which|so|by|at|as|where|when|and|or|before|after|using|sobre|para|en|de|del|con|que|por|y|al|como|donde)\b.*$/iu;
const DETERMINER =
  /^(?:a|an|the|my|our|your|his|her|their|this|that|these|those|some|any|new|short|quick|me|us|un|una|unos|unas|el|la|los|las|mi|mis|tu|tus|este|esta|estos|estas|nuevo|nueva|breve)\s+/iu;

const CODE = new RegExp(
  `${PULL_REQUEST}|${REPOSITORY}|\\b${words(
    "prs?",
    "pull requests?",
    "repos?",
    "repositor(?:y|ies|ios?)",
    "github",
    "branch(?:es)?",
    "ramas?",
    "code ?base",
    "(?<!(?:discount|zip|dress|qr|promo|postal|area|coupon|access|bar) )code",
    "codigo(?! postal| de descuento| qr| de barras)",
    "bugs?",
    "bugfix",
    "features?",
    "funcionalidad(?:es)?",
    "endpoints?",
    "components?",
    "componentes?",
    "(?:unit |e2e |integration )?tests?(?! for (?:my|the) (?:class|students?|pupils?))",
    "pruebas? unitarias?",
    "apis?",
    "ui",
    "frontend",
    "backend",
    "typescript",
    "javascript",
    "typecheck",
    "linter",
    "css",
    "webhooks?",
    "refactor",
    "stack ?trace",
    "merge conflicts?",
    "dark mode",
    "modo oscuro",
    "regression",
    "middleware",
    "cli",
    "sdk",
    "migration",
    "database schema",
  )}\\b`,
  "iu",
);
const FILE_NAME =
  /(?:^|[\s(])[\w@./-]*[\w-]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|go|rb|java|kt|swift|s?css|html|sql|sh|ya?ml|toml|vue|svelte|cpp|hpp|cs|php|json|md)\b/iu;
/** One of these alone also occurs in ordinary requests, so two different ones are needed. */
const WEAK_CODE = new RegExp(
  `\\b${words(
    "app",
    "aplicacion",
    "pages?",
    "paginas?",
    "buttons?",
    "boton(?:es)?",
    "screens?",
    "pantallas?",
    "dialogs?",
    "modals?",
    "sidebar",
    "navbar",
    "menus?",
    "settings",
    "ajustes",
    "log-?in",
    "log-?out",
    "sign-?in",
    "sign-?up",
    "servers?",
    "servidor(?:es)?",
    "errors?",
    "error(?:es)?",
    "crash(?:es)?",
    "scripts?",
    "modules?",
    "modulos?",
    "functions?",
    "class",
    "database",
    "base de datos",
    "query",
    "queries",
    "routes?",
    "hooks?",
    "forms?",
    "formularios?",
    "parser",
    "cache",
    "dashboard",
    "website",
    "toggle",
    "dropdown",
    "tooltip",
    "header",
    "footer",
    "field",
    "validation",
    "validacion",
    "search",
    "layout",
    "loading",
    "spinner",
    "library",
    "package",
    "dependency",
    "dependencies",
    "build",
    "ci",
    "deploy",
    "landing",
  )}\\b`,
  "giu",
);
/** Parts of a screen. With an instruction to change them, one is enough. */
const SCREEN_PART =
  /\b(?:buttons?|boton(?:es)?|sidebar|navbar|dropdowns?|tooltips?|modals?|toggles?|spinners?|dashboards?|log-?in|sign-?in|sign-?up)\b/iu;
/** Verbs that people use for software. One word of software, or no object at all, is enough with them. */
const SOFTWARE_VERB = /^(?:(?:re)?implement\w*|refactor\w*|hotfix)\b(.*)$/iu;
/** "implement it", "implement the plan", "implementalo". */
const SETTLED_OBJECT =
  /^(?:\s*$|\s+(?:it|this|that|them|these|all|everything|now|esto|eso|todo)\b|\s+(?:the|your|this|that|el|tu|este)\s+(?:plan|proposal|spec|design|change|changes|fix|solution|propuesta|diseno|cambio|cambios|solucion)\b)/iu;
const NOT_REPOSITORY = /^(?:and\/or|y\/o|he\/she|she\/he|his\/her|n\/a|w\/o|a\/b|either\/or|yes\/no|on\/off)$/iu;
const NAMED_REPOSITORY =
  /(?:^|\s)(?:in|on|to|from|for|of|repo|repository|en|para|de|del|repositorio)\s+([a-z\d][a-z\d-]{0,38}\/[\w.-]{2,100})(?=$|[\s,.:;!?)])/iu;

const EXPLICIT = new RegExp(
  `${PULL_REQUEST}|${REPOSITORY}|\\b${words("prs?", "pull requests?", "github", "branch", "rama", "ship")}\\b`,
  "iu",
);

const NO_CODE = new RegExp(
  words(
    "\\b(?:do not|don'?t|never|without) (?:write|writing) (?:any |the )?code\\b",
    "\\b(?:do not|don'?t) (?:code|implement|build)(?: (?:it|anything|this|that|yet|now|any of (?:it|this)))*(?=\\s*(?:$|[,.;!?\\n]))",
    "\\b(?:do not|don'?t) (?:change|edit|modify|touch) (?:anything|any code|any files?|the code|code)(?! else| other)(?=\\s*(?:$|[,.;!?\\n]|yet|for now))",
    "\\b(?:do not|don'?t) make (?:any )?changes(?=\\s*(?:$|[,.;!?\\n]|yet))",
    "\\bwithout (?:changing|editing|touching) (?:anything|any code|the code|code|any files?)(?! else)",
    "\\bno (?:code|code changes|changes)(?=\\s*(?:$|[,.;!?\\n]|yet|for now))",
    "\\b(?:do not|don'?t|without) (?:open(?:ing)?|creat(?:e|ing)) (?:a |any |the )?(?:prs?|pull requests?)(?=\\s*(?:$|[,.;!?\\n]|yet|for now))",
    "\\b(?:no|sin) (?:abr(?:as|ir)|cre(?:es|ar)) (?:un |ningun |el )?(?:pr|pull request)\\b",
    "\\b(?:plan|review|research|analysis|explanation) only\\b",
    "\\b(?:only|just) (?:a )?(?:plan|review|explain|research|propose|analy[sz]e|look)\\b",
    "\\bread-?only (?:task|review|request)\\b",
    "\\b(?:no|sin) (?:lo )?(?:implement(?:es|ar(?:lo)?)|codifi(?:ques|car)|program(?:es|ar))(?: (?:nada|todavia|aun|esto))*(?=\\s*(?:$|[,.;!?\\n]))",
    "\\b(?:no|sin) (?:cambi(?:es|ar)|toqu?(?:es|ar)|modifi(?:ques|car)) (?:nada|el codigo)\\b",
    "\\bsolo (?:un plan|revisa|explica(?:me)?|planifica|analiza|investiga)\\b",
  ),
  "iu",
);

const TARGET_VERB = words(
  "(?:auto-?)?merg(?:e|ing)",
  "ship(?:ping)?",
  "land(?:ing)?",
  "deploy(?:ing|ment)?",
  "releas(?:e|ing)",
  "publish(?:ing)?",
  "install(?:ing)?",
  "go(?:ing)? live",
  "mergees?",
  "merge(?:ar|arlo)",
  "fusion(?:es?|ar|arlo)",
  "despl(?:iegues?|egar|egarlo)",
  "publi(?:ques?|car|carlo)",
  "instal(?:es?|ar|arlo)",
);
/** "do not merge or deploy it": the negation covers each joined verb. */
const NEGATED = new RegExp(
  `\\b(?:do not|don'?t|never|not|no|without|sin|nunca|hold off(?: on)?|before you|avoid)\\s+(?:(?:you|ever|yet|please|to|be|lo|la|le|hagas?|hacer|el|un|a|any|the|automatically|directly) )*(${TARGET_VERB}(?:(?:,| it| this)*\\s*(?:and|or|nor|ni|y|o|,)\\s*(?:(?:do not|don'?t|no|to|lo) )*${TARGET_VERB})*)\\b([^,.;!?\\n]*)`,
  "giu",
);
const MERGE_WORD = /merg|ship|land|fusion/iu;
const DEPLOY_WORD = /deploy|releas|publi|install|instal|live|despl/iu;
/** The host waits for these anyway, so the person still wants the merge. */
const MERGE_CONDITION =
  /^(?: (?:it|this|the pr|the pull request|lo))? ?(?:until|before|unless|if|while|hasta que|si|mientras) (?:the |all |every |los |las |el )?(?:ci|checks?|tests?|build|pipeline|it is green|they|it|pruebas|pasen)\b/iu;

const PERSON_MERGES = new RegExp(
  words(
    "\\bi(?:'ll| will| want to| would like to|'d like to| can)(?: then)? (?:(?:do the |hit |click |review and |review it and |press )?merge|land it|ship it)\\b",
    "\\blet me (?:merge|do the merge|review)\\b",
    "\\bleave (?:it|the (?:pr|pull request)|that|them)(?: as)? (?:open|unmerged|a draft|draft)\\b",
    "\\bkeep (?:it|the (?:pr|pull request)) (?:open|as a draft|unmerged|a draft)\\b",
    "\\b(?:for|awaiting|needs|wait for) my (?:review|approval|ok)\\b",
    "\\bso (?:that )?i can (?:review|merge|check|look)\\b",
    "\\b(?:for me|for us|for someone|for the team) to (?:review|merge|approve)\\b",
    "\\buntil i(?:'ve| have)? (?:review|approve|say|look|check|confirm|test)",
    "\\bbefore i(?:'ve| have)? (?:review|approve|say|look|check|confirm|test)",
    "\\byo (?:lo |la )?(?:mergeo|fusiono|hago (?:el )?merge|apruebo)\\b",
    "\\bpara que (?:yo )?(?:lo |la )?(?:pueda )?(?:revis(?:e|ar(?:lo)?)|mergee)\\b",
    "\\bpara mi (?:revision|aprobacion)\\b",
    "\\bdeja(?:lo|la)?(?: el (?:pr|pull request))? (?:abierto|abierta|sin mergear|en borrador)\\b",
    "\\bhasta que (?:yo )?(?:lo )?(?:revise|apruebe|diga)\\b",
  ),
  "iu",
);
const REVIEW_ONLY_PULL_REQUEST = new RegExp(
  words(
    "\\b(?:pr|pull request)s? only\\b",
    "\\bdraft (?:pr|pull request) (?:only|for)\\b",
    "\\b(?:only|just)(?: \\w+)? (?:a |the )?(?:draft )?(?:pr|pull request)\\b",
    "\\b(?:open|create|make|raise|submit|push|leave|keep)\\b[^.;!?\\n]{0,40}\\b(?:draft (?:pr|pull request)|as (?:a )?draft|for review)\\b",
    "\\b(?:solo|solamente|unicamente) (?:abre |abrir |abras |crea |crear |haz |un |el )*(?:pr|pull request)\\b",
    "\\b(?:pr|pull request) (?:en|de|como) borrador\\b",
    "\\b(?:pr|pull request) (?:para|a) revision\\b",
  ),
  "iu",
);

const DRAFT = /\bdraft\b|\bborrador\b/iu;

const BRANCH = "([A-Za-z0-9][\\w./-]{0,100})";
/** Order: the most exact form first. The branch name keeps its case. */
const BASE_PATTERNS = [
  `\\b(?:target|base)(?: branch)?(?: is| should be| to| of|:| =)? (?:the )?${BRANCH}`,
  `\\brama (?:destino|objetivo|base)(?: es|:)? (?:la )?${BRANCH}`,
  `\\b(?:into|onto|to|against) (?:the )?branch ${BRANCH}`,
  `\\b(?:into|onto|to|against|targeting) (?:the |our )?${BRANCH} branch\\b`,
  `\\b(?:merg(?:e|ing)|ship|land|rebase)\\b[^.;!?\\n]{0,60}? (?:in)?to (?:the )?${BRANCH}`,
  `\\b(?:pr|prs|pull requests?|${PULL_REQUEST})\\b[^,.;!?\\n]{0,30}? (?:into|against|onto|targeting|to|contra|hacia|a) (?:the |la rama )?${BRANCH}`,
  `\\b(?:merge\\w*|fusion\\w*)\\b[^.;!?\\n]{0,40}? (?:a|en|hacia|contra) (?:la rama )?${BRANCH}`,
  `\\b(?:a|contra|hacia) la rama ${BRANCH}`,
  "\\b(?:into|onto|against|targeting) ((?:develop|development|dev|staging|main|master|trunk|next|beta|canary)|(?:release|hotfix|feature|feat|integration)[/-][\\w./-]+)\\b",
].map((source) => new RegExp(source, "iu"));
const DEFAULT_BRANCH =
  /\b(?:into|to|against|onto|a|en) (?:the |la )?(?:default branch|rama (?:por defecto|principal|predeterminada))\b/iu;
const NOT_BRANCH = new RegExp(
  `^${words(
    "the",
    "a",
    "an",
    "it",
    "its",
    "is",
    "my",
    "our",
    "your",
    "this",
    "that",
    "these",
    "one",
    "branch(?:es)?",
    "rama",
    "default",
    "production",
    "prod",
    "produccion",
    "github",
    "review",
    "me",
    "us",
    "you",
    "be",
    "make",
    "fix",
    "add",
    "see",
    "do",
    "and",
    "or",
    "when",
    "if",
    "once",
    "after",
    "before",
    "users?",
    "customers?",
    "la",
    "el",
    "los",
    "las",
    "un",
    "una",
    "mi",
    "tu",
    "revision",
    "que",
    "favor",
    "pr",
    "prs",
    "repo",
    "repository",
    PULL_REQUEST,
    REPOSITORY,
    WEB_PAGE,
    QUOTED,
  )}$`,
  "iu",
);
/** "merge main into my branch" brings a branch up to date. It names no target. */
const SYNC =
  /\bmerge (?:origin\/\S+|main|master|the (?:latest )?(?:main|master)|latest main) (?:branch )?into(?: [\w./-]+){1,3}?(?= and | y |[,;!?\n]|\.?\s|\.?$)/giu;

const REFERENCE =
  /(?:\blike|\bas in|\bsimilar to|\bsame (?:as|way)|\bbased on|\bsee|\bfrom|\breference|\bexample|\bfollow(?:s|ing)?|\bafter|\binstead of|\bnot|\bcomo(?: en)?|\bigual que|\bbasado en|\bejemplo|\bdesde)[^,.;!?\n]{0,40}$/iu;

const CANCEL = new RegExp(
  `^(?:(?:${LEAD}|no|wait|sorry|espera|perdon)[\\s,.!]+)*${words(
    "cancel",
    "never ?mind",
    "abort",
    "stop(?: working)?(?: on)?",
    "forget (?:about )?(?:it|this|that)",
    "(?:drop|scrap|abandon) (?:it|this|that|the)",
    "do(?: not|n'?t) (?:bother|continue)",
    "cancela(?:lo|la|r)?",
    "olvida(?:lo|la|te|r)?",
    "deja(?:lo)? (?:asi|de trabajar)",
    "para",
    "detente",
    "no (?:sigas|continues)",
    "ya no (?:lo hagas|hace falta|es necesario)",
  )}(?:[\\s,.!]+${words(
    "this",
    "that",
    "it",
    "the",
    "work(?:ing)?",
    "tasks?",
    "job",
    "request",
    "everything",
    "all",
    "of",
    "on",
    "with",
    "about",
    "please",
    "now",
    "for",
    "thanks",
    "thank you",
    "anymore",
    "here",
    "el",
    "la",
    "en",
    "con",
    "de",
    "esto",
    "eso",
    "trabajo",
    "tarea",
    "todo",
    "ya",
    "gracias",
    "por favor",
  )})*[\\s,.!]*$`,
  "iu",
);

/** Removes what the person quoted or pasted, and accents, so one pattern reads both spellings. */
function readable(text: string): string {
  return (
    text
      .slice(0, READ_LIMIT)
      .replace(/```[\s\S]*?(?:```|$)/gu, `\n${QUOTED}\n`)
      .replace(/^\s*>.*$/gmu, " ")
      .replace(/https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+[^\s)>\]"'`]*/giu, ` ${PULL_REQUEST} `)
      .replace(/https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+[^\s)>\]"'`]*/giu, ` ${REPOSITORY} `)
      .replace(/https?:\/\/[^\s)>\]"'`]+/giu, ` ${WEB_PAGE} `)
      .replace(
        /`([^`\n]*)`|"([^"\n]*)"|“([^”\n]*)”|«([^»\n]*)»|(?<=^|\s)'([^'\n]+)'(?=$|[\s,.;:!?])/gmu,
        (_all, ...parts) => {
          const quoted = parts.slice(0, 5).find((part) => part !== undefined) ?? "";
          // One word can be a file, a repository or a branch. A sentence is somebody else's text.
          return /^[\w@][\w@./-]*$/u.test(quoted) ? quoted : QUOTED;
        },
      )
      // A long token is pasted data. It would also make the word patterns slow.
      .replace(/\S{300,}/gu, QUOTED)
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[’‘]/gu, "'")
      .replace(/[*_]{2,}|[¿¡]/gu, "")
      .replace(/[ \t]+/gu, " ")
  );
}

interface Clauses {
  builds: string[];
  merges: string[];
  deploys: boolean;
  reads: boolean;
}

/** The instructions of the text. A question about a change is not an instruction to make it. */
function readClauses(text: string): Clauses {
  const codeSignal = hasCodeSignal(text);
  const found: Clauses = { builds: [], merges: [], deploys: false, reads: false };
  for (const raw of text.split(/(?<=[.!?;])\s+|\n+/u)) {
    let sentence = raw.replace(/^\s*(?:[-*•]|\d+[.)])?\s*(?:\[[ x]?\]\s*)?/iu, "").trim();
    if (!sentence) continue;
    const asks =
      /\?["')\s]*$/u.test(sentence) && !/[,.] ?(?:ok(?:ay)?|please|right|vale|si|por favor)\s*\?\s*$/iu.test(sentence);
    const question =
      (QUESTION.test(sentence) && (asks || !/^(?:when|where|cuando|donde)\b/iu.test(sentence))) ||
      (asks && !REQUEST_QUESTION.test(sentence));
    if (question) {
      found.reads = true;
      // "Tell me what broke, then fix it": the second part is an instruction again.
      const next = sentence.search(/[,.]?\s(?:and )?(?:then|after that|y luego|luego|y despues|despues)\s/iu);
      if (next < 0 || asks) continue;
      sentence = sentence.slice(next).replace(/^[,.\s]+/u, "");
    }
    for (const part of sentence.split(/[,:;()?!]|\.(?=\s|$)|\s+-+\s+|\s(?=(?:and|then|but|so|y|luego|pero|e)\s)/iu)) {
      const clause = CLAUSE.exec(part.trim())?.[1]?.trim() ?? "";
      if (!clause) continue;
      const merge = MERGES.exec(clause);
      const build = merge ? null : BUILDS.exec(clause);
      if (merge && (codeSignal || MERGE_OBJECT.test(merge[1] ?? ""))) found.merges.push(clause);
      else if (READS.test(clause)) found.reads = true;
      else if (build && !FILES_ISSUE.test(clause) && (followsPlan(clause) || !isProse(build[1] ?? "")))
        found.builds.push(clause);
      if (DEPLOYS.test(clause)) found.deploys = true;
    }
  }
  return found;
}

/** "create an issue about the bug" writes a request for code. It is not code. */
const FILES_ISSUE =
  /^(?:create|open|file|write|add|make|crea|abre)\s+(?:(?:an?|the|new|un|una|github|linear)\s+)*issues?\b/iu;

/** "an email about the bug" and "un correo sobre el error", but not "the email template". */
function isProse(object: string): boolean {
  let phrase = ` ${object}`.replace(PHRASE_END, "").trim();
  while (DETERMINER.test(`${phrase} `)) phrase = `${phrase} `.replace(DETERMINER, "").trim();
  const parts = phrase.split(/\s+/u);
  const last = parts.at(-1) ?? "";
  if (PROSE.test(last)) return true;
  // Spanish puts the noun first: "correo electronico".
  return parts.length === 2 && PROSE.test(parts[0] ?? "") && /(?:o|a|os|as|al|ales|or|es)$/iu.test(last);
}

function readBase(text: string): string | null | undefined {
  if (DEFAULT_BRANCH.test(text)) return null;
  for (const pattern of BASE_PATTERNS) {
    const name = pattern.exec(text)?.[1]?.replace(/[./-]+$/u, "");
    if (name && !NOT_BRANCH.test(name) && !/^\d+$/u.test(name)) return name;
  }
  return undefined;
}

interface Reading {
  text: string;
  clauses: Clauses;
  hints: CodingHints;
}

function read(raw: string): Reading {
  const text = readable(raw)
    .replace(/\b(?:do not|don'?t|never) forget to\b|\bno (?:te )?olvides (?:de )?/giu, "")
    .replace(SYNC, "rebase");
  const negatedVerbs: string[] = [];
  /** "do not merge into main, merge into develop" and "never merge directly, open a PR and merge it". */
  let refusesOnlyTheWay = true;
  const positive = text.replace(NEGATED, (_all, verbs: string, rest: string) => {
    if (MERGE_WORD.test(verbs) && MERGE_CONDITION.test(rest)) return " merge ";
    negatedVerbs.push(verbs);
    if (MERGE_WORD.test(verbs) && !/^(?: (?:it|this))?(?: (?:in)?to| directly| straight| without)\b/iu.test(rest))
      refusesOnlyTheWay = false;
    return " ";
  });
  const clauses = readClauses(positive);
  const hints: CodingHints = {
    readOnly: false,
    builds: clauses.builds.length > 0 && !NO_CODE.test(text),
  };
  hints.readOnly = !hints.builds && clauses.merges.length === 0 && (clauses.reads || NO_CODE.test(text));

  const merges = clauses.merges.length > 0;
  const base = readBase(positive);
  const noMerge = negatedVerbs.some((verbs) => MERGE_WORD.test(verbs));
  if (PERSON_MERGES.test(text) || (noMerge && !(merges && refusesOnlyTheWay))) hints.finish = "pull-request";
  else if (merges) hints.finish = "merged";
  else if (REVIEW_ONLY_PULL_REQUEST.test(positive)) hints.finish = "pull-request";
  if (hints.finish === "pull-request" && DRAFT.test(positive)) hints.draft = true;
  if (base !== undefined) hints.base = base;
  if (clauses.deploys) hints.deployment = true;
  else if (negatedVerbs.some((verbs) => DEPLOY_WORD.test(verbs))) hints.deployment = false;
  return { text, clauses, hints };
}

function hasCodeSignal(text: string): boolean {
  if (CODE.test(text) || FILE_NAME.test(text)) return true;
  if (namesRepository(text)) return true;
  return new Set([...text.matchAll(WEAK_CODE)].map(([word]) => word.toLowerCase().replace(/s$/u, ""))).size >= 2;
}

function followsPlan(clause: string): boolean {
  const software = SOFTWARE_VERB.exec(clause);
  return software !== null && SETTLED_OBJECT.test(software[1] ?? "");
}

/** Whether one of the instructions changes software, when the words of the whole text do not say it. */
function changesSoftware(builds: readonly string[], text: string): boolean {
  return builds.some((clause) => {
    if (SCREEN_PART.test(clause) || followsPlan(clause)) return true;
    return SOFTWARE_VERB.test(clause) && text.search(WEAK_CODE) >= 0;
  });
}

function namesRepository(text: string): boolean {
  const name = NAMED_REPOSITORY.exec(text)?.[1];
  return name !== undefined && !NOT_REPOSITORY.test(name) && !/^\d+\/\d+$/u.test(name);
}

/** The links that a merge, ship or finish request is about. A link that only shows an example does not count. */
function requestedPullRequests(raw: string, clauses: Clauses): PullRequestRef[] {
  if (clauses.merges.length === 0 && !clauses.builds.some((clause) => /^(?:finish|complete|termin)/iu.test(clause)))
    return [];
  const kept = raw
    .slice(0, READ_LIMIT)
    .replace(/```[\s\S]*?(?:```|$)/gu, " ")
    .replace(/^\s*>.*$/gmu, " ")
    .replace(/https?:\/\/\S+/giu, (url, offset: number, all: string) =>
      REFERENCE.test(all.slice(Math.max(0, offset - 80), offset)) ? " " : url,
    );
  return threadPullRequests([kept]) ?? [];
}

const NAMES_TARGET = /\b(?:branch|rama|base|target|prs?|pull requests?)\b/iu;

export function readCodingHints(text: string): CodingHints {
  return read(text).hints;
}

/** What one message of a person asks for. Pure. In doubt `none`: a pull request of the chat enrolls the work anyway. */
export function readCodingIntent(raw: string): CodingIntent {
  const { text, clauses, hints } = read(raw);
  const plain = text.trim();
  if (plain.length <= 80 && CANCEL.test(plain)) return { kind: "cancel" };
  const { finish, base, deployment, draft } = hints;
  if (
    !NO_CODE.test(text) &&
    (hints.builds || clauses.merges.length > 0) &&
    (hasCodeSignal(text) || changesSoftware(clauses.builds, text))
  ) {
    return {
      kind: "implement",
      criteria: {
        finish: finish ?? "merged",
        base: base ?? null,
        deployment: deployment ?? false,
        ...(draft ? { draft } : {}),
      },
      pullRequests: requestedPullRequests(raw, clauses),
      explicit: EXPLICIT.test(text) || clauses.merges.length > 0 || base !== undefined || namesRepository(text),
    };
  }
  if (hints.readOnly && finish === undefined && deployment === undefined) return { kind: "none" };
  const change: Partial<CodingCriteria> = {};
  if (finish !== undefined) change.finish = finish;
  if (draft) change.draft = true;
  if (base !== undefined && (finish !== undefined || NAMES_TARGET.test(text))) change.base = base;
  if (deployment !== undefined) change.deployment = deployment;
  return Object.keys(change).length > 0 ? { kind: "amend", change } : { kind: "none" };
}
