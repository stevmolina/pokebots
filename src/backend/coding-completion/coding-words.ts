/** The words that the reader of coding requests (`coding-request.ts`) knows. Accents are removed first. */

/** Stand-ins for removed text. They keep the signal and never read as a verb or a branch. */
export const PULL_REQUEST_MARK = "PULLREQUESTURL";
/** The mark with the position of the link in the text. */
const PULL_REQUEST = `${PULL_REQUEST_MARK}\\d*`;
export const REPOSITORY = "REPOSITORYURL";
export const WEB_PAGE = "WEBPAGEURL";
export const QUOTED = "QUOTEDTEXT";

const words = (...alternatives: string[]): string => `(?:${alternatives.join("|")})`;

const IMPLEMENTATION =
  "(?:(?:proceed|start|begin|continue|move forward|proced\\w+|empie\\w+|comien\\w+|segu\\w+|sigue|contin\\w+|avanza)(?: with| con)?|with|con) (?:the |la )?implementa(?:tion|cion)";

const BUILD_VERB = words(
  "(?:re)?implement",
  // "Proceed with the implementation"; "go ahead" and "dale" are words before the instruction.
  IMPLEMENTATION,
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
  // "Stop the spinner from flickering" is a change of code. "Stop" alone is not.
  "stop(?= [^,.;!?]{1,60} from \\w+ing\\b)",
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
  // "Ship it to Madrid" sends a parcel.
  "ship(?! (?:it|them|this) to (?!the\\b|main\\b|master\\b|dev|staging|prod|users|customers|everyone))",
  "land",
  "merge(?:a|alo|ala|ar|arlo|as)",
  "mergees?",
  "fusion(?:a|alo|ala|ar|arlo|es?)",
  "(?:haz|hacer|hagas?|dale)(?:le|lo)? (?:el |un )?merge",
);

/** "merge it", "ship the feature", but not "ship the order". */
export const MERGE_OBJECT =
  /^(?:\s*$|\s+(?:it|this|that|them|these|all|everything|now|to|into|when|once|after|as|if|directly|yourself|a|en|cuando|ya|ahora|todo|esto|eso)\b|\s+#\d+\b|\s+(?:the|my|your|both|el|la|los|las)\s+(?:prs?|pull requests?|changes?|branch|work|fix|feature|cambios?|rama|trabajo)\b)/iu;

const DEPLOY_OBJECT =
  "(?: (?:it|this|that|them|these|everything|all|to|the|when|after|once|lo|a|en|la|el|esto|todo|QUOTEDTEXT)\\b|[ ]*$)";
const DEPLOY_VERB = words(
  `(?:re)?deploy${DEPLOY_OBJECT}(?! (?:scripts?|jobs?|workflows?|buttons?|pipelines?|page)\\b)`,
  "(?:release|publish)(?: (?:it|this|that|them)\\b| (?:a|the|to)(?: new)? (?:release|version|package|app|update|users|production|npm|store)\\b|[ ]*$)",
  "(?:re)?install (?:it|this|that|the (?:app|build|new (?:version|build|app)|result))\\b",
  "roll (?:it |this )?out\\b",
  "(?:release|publish|ship|send|upload|push|submit|get|put|deliver) (?:(?:it|this|that|them|a build|the build|the app|a new build|the new build) )?(?:in)?(?:to|on) (?:testflight|the app store|google play|the play store)\\b",
  "(?:sube|subelo|subela|manda|mandalo|publica|publicalo) (?:(?:la app|el build) )?a testflight\\b",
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

export const CLAUSE = new RegExp(`^(?:${LEAD}(?:\\s+|$))*(.*)$`, "iu");
export const BUILDS = new RegExp(`^${BUILD_VERB}\\b(.*)$`, "iu");
export const MERGES = new RegExp(`^${MERGE_VERB}\\b(.*)$`, "iu");
export const DEPLOYS = new RegExp(`^${DEPLOY_VERB}`, "iu");
export const READS = new RegExp(`^${READ_VERB}\\b`, "iu");

const QUESTION_WORD =
  "(?:how|what|why|when|where|who|which|should|shall|is|are|was|were|does|do (?:we|you|i|they)|did|has|have (?:we|you)|can (?:we|i|it)|could (?:we|i|it)|would (?:we|it|this|that)|como|que|por que|cual(?:es)?|cuando|donde|quien|cuanto|deberiamos|debo|se puede|podemos)";
export const QUESTION = new RegExp(
  `^(?!(?:necesito|quiero|quisiera|hay|tienes|tenemos) que\\b)(?:(?:${LEAD}|explain|describe|tell me|show me|summari[sz]e|understand|know|explica(?:me)?|dime|cuentame|saber)\\s+)*${QUESTION_WORD}\\b`,
  "iu",
);
export const REQUEST_QUESTION = /\b(?:(?:can|could|would|will) you|puedes|podrias|puede|podria|podes)\b/iu;

/** Things that a person builds with words, not with code. */
export const PROSE = new RegExp(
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
export const PHRASE_END =
  /\s+(?:about|for|in|on|onto|into|to|with|of|from|that|which|so|by|at|as|where|when|and|or|before|after|using|sobre|para|en|de|del|con|que|por|y|al|como|donde)\b.*$/iu;
export const DETERMINER =
  /^(?:a|an|the|my|our|your|his|her|their|this|that|these|those|some|any|new|short|quick|me|us|un|una|unos|unas|el|la|los|las|mi|mis|tu|tus|este|esta|estos|estas|nuevo|nueva|breve)\s+/iu;

export const CODE = new RegExp(
  `${PULL_REQUEST}|${REPOSITORY}|\\b(?:merge|ship|land) #\\d+|\\b${words(
    "prs?",
    "pull requests?",
    "repos?",
    "repositor(?:y|ies|ios?)",
    "(?<!(?:equipo|cuenta|organizacion) de )github(?! (?:teams?|org|organi[sz]ation|accounts?|profile|users?|members?|groups?)\\b)",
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
    "apis?(?! keys?\\b)",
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
export const FILE_NAME =
  /(?:^|[\s(])[\w@./-]*[\w-]+\.(?:tsx?|jsx?|mjs|cjs|py|rs|go|rb|java|kt|swift|s?css|html|sql|sh|ya?ml|toml|vue|svelte|cpp|hpp|cs|php|json|md)\b/iu;
/** One of these alone also occurs in ordinary requests, so two different ones are needed. */
export const WEAK_CODE = new RegExp(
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
export const SCREEN_PART =
  /\b(?:buttons?|boton(?:es)?|sidebar|navbar|dropdowns?|tooltips?|modals?|toggles?|spinners?|dashboards?|log-?in|sign-?in|sign-?up)\b/iu;
/** Verbs that people use for software. One word of software, or no object at all, is enough with them. */
export const SOFTWARE_VERB = /^(?:(?:re)?implement\w*|refactor\w*|hotfix)\b(.*)$/iu;
export const IMPLEMENTS = new RegExp(`^(?:(?:re)?implement\\w*|${IMPLEMENTATION})\\b(.*)$`, "iu");
/** People implement these without code. The last word decides, or the first one in Spanish. */
export const BUSINESS = new RegExp(
  `^${words(
    "process(?:es)?",
    "polic(?:y|ies)",
    "strateg(?:y|ies)",
    "routines?",
    "habits?",
    "budgets?",
    "programs?",
    "training",
    "culture",
    "diet",
    "workout",
    "rules? at (?:home|work)",
    "procesos?",
    "politicas?",
    "estrategias?",
    "rutinas?",
    "habitos?",
    "presupuestos?",
    "programas?",
    "capacitacion",
    "entrenamiento",
    "cultura",
    "dieta",
  )}$`,
  "iu",
);
export const BUSINESS_AREA =
  /\b(?:hiring|recruit\w*|marketing|sales|vacation|payroll|contratacion|reclutamiento|mercadeo|ventas|vacaciones|nomina)\b/iu;
/** "Steven approved implementation and shipping". */
export const APPROVED =
  /(?<!\b(?:not|never|nobody|yet) )\bapproved (?:the |this |for )?(?:implementation|building)\b(?: and (?:the )?(shipping|merge|merging|landing)\b)?/iu;
/** "Add buttons for merge and deploy": the words after it are things, not instructions. */
export const LISTS_ACTIONS =
  /\b(?:for|of|like|with|as|about|de|para|como|support|the|el|los)\s(?:cancel|stop|pause|merge|approve|deploy|publish|ship|cancelar|aprobar|publicar|desplegar)$/iu;
export const LISTED_ACTION =
  /^(?:\w+\s)?(?:merge|ship|land|(?:re)?deploy|release|publish)\b(?! (?:it|this|that|them|everything)\b)/iu;
/** "implement it", "implement the plan", "implementalo". */
export const SETTLED_OBJECT =
  /^(?:\s*$|\s+(?:it|this|that|them|these|all|everything|now|esto|eso|todo)\b|\s+(?:the|your|this|that|el|tu|este)\s+(?:plan|proposal|spec|design|change|changes|fix|solution|propuesta|diseno|cambio|cambios|solucion)\b)/iu;
export const NOT_REPOSITORY = /^(?:and\/or|y\/o|he\/she|she\/he|his\/her|n\/a|w\/o|a\/b|either\/or|yes\/no|on\/off)$/iu;
export const NAMED_REPOSITORY =
  /(?:^|\s)(?:in|on|to|from|for|of|repo|repository|en|para|de|del|repositorio)\s+([a-z\d][a-z\d-]{0,38}\/[\w.-]{2,100})(?=$|[\s,.:;!?)])/iu;

export const EXPLICIT = new RegExp(
  `${PULL_REQUEST}|${REPOSITORY}|\\b${words("prs?", "pull requests?", "github", "branch", "rama", "ship")}\\b`,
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
export const NEGATED = new RegExp(
  `\\b(?:do not|don'?t|never|not|no|without|sin|nunca|hold off(?: on)?|before you|avoid)\\s+(?:(?:you|ever|yet|please|to|be|lo|la|le|hagas?|hacer|el|un|a|any|the|automatically|directly) )*(${TARGET_VERB}(?:(?:,| it| this)*\\s*(?:and|or|nor|ni|y|o|,)\\s*(?:(?:do not|don'?t|no|to|lo) )*${TARGET_VERB})*)\\b([^,.;!?\\n]*)`,
  "giu",
);
export const MERGE_WORD = /merg|ship|land|fusion/iu;
export const DEPLOY_WORD = /deploy|releas|publi|install|instal|live|despl/iu;
const THAT = "(?:the|that|this|those|these|any|my|our|his|her|of|del?|el|la|los|ese|esos|esa|este|aquel|al)";
/** The object of "do not merge" is another pull request than the one of this work. */
export const OTHER_PULL = new RegExp(
  `^(?: ${THAT})*(?: ${words("unrelated", "other", "another", "old(?:er)?", "separate", "different", "stale", "otr[oa]s?", "viej[oa]s?")}(?: \\S+){0,2}? (?:prs?|pull requests?|#?\\d+|${PULL_REQUEST})\\b| (?:prs?|pull requests?) (?:viejos?|antiguos?|ajenos?|(?:que )?no (?:esta )?relacionados?|of (?:others?|other \\w+))\\b| unrelated (?:changes?|work|commits?|branch(?:es)?)\\b)`,
  "iu",
);
/** "do not merge #12" names one pull request. It can be the one of this work. */
export const NAMED_PULL = new RegExp(
  `^(?: (?:${THAT}|prs?|pull requests?))* (?:${PULL_REQUEST_MARK}(\\d+)|#?(\\d+))\\b`,
  "iu",
);
export const UNRELATED =
  /\b(?:unrelated|not related|no (?:esta |tiene )?relaci\w+|(?:only|just) (?:evidence|a reference|an example))\b/iu;
/** The host waits for these anyway, so the person still wants the merge. */
export const MERGE_CONDITION =
  /^(?: (?:it|this|the pr|the pull request|lo))? ?(?:until|before|unless|if|while|hasta que|si|mientras) (?:the |all |every |los |las |el )?(?:ci|checks?|tests?|build|pipeline|it is green|they|it|pruebas|pasen)\b|^(?: (?:it|an?|any|the|prs?|pull requests?))* (?:(?:red|failing|broken|untested)\b|with(?:out)? (?:the |any |all )?(?:red|failing|broken|passing|green|tests?|checks?|ci|conflicts?)\b)/iu;

export const REVIEW_ONLY_PULL_REQUEST = new RegExp(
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

export const DRAFT = /\bdraft\b|\bborrador\b/iu;

/** "merge main into my branch" brings a branch up to date. It names no target. */
export const SYNC =
  /\bmerge (?:origin\/\S+|main|master|the (?:latest )?(?:main|master)|latest main) (?:branch )?into(?: [\w./-]+){1,3}?(?= and | y |[,;!?\n]|\.?\s|\.?$)/giu;

export const CANCEL = new RegExp(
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

/** Words that come after the name of a branch. Another word makes it a thing: "to the main page". */
const AFTER_BRANCH = `(?=\\s*(?:$|[,.;:!?)\\n]|${words(
  "and",
  "or",
  "then",
  "but",
  "so",
  "when",
  "once",
  "after",
  "before",
  "if",
  "until",
  "unless",
  "with",
  "without",
  "via",
  "using",
  "for",
  "as",
  "by",
  "not",
  "instead",
  "please",
  "directly",
  "first",
  "now",
  "today",
  "too",
  "also",
  "only",
  "yourself",
  "y",
  "o",
  "pero",
  "luego",
  "cuando",
  "si",
  "despues",
  "antes",
  "con",
  "sin",
  "para",
  "por",
  "ya",
  "ahora",
  "directamente",
  "tambien",
)}\\b))`;
const REMOTE = "(?:origin/|upstream/)?";
const FREE_BRANCH = `${REMOTE}([A-Za-z0-9][\\w./-]{0,100})`;
/** After a plain "to" only a name that people use for a branch counts. */
const KNOWN_BRANCH = `${REMOTE}(${words(
  "main",
  "master",
  "develop",
  "development",
  "dev",
  "staging",
  "stage",
  "trunk",
  "next",
  "beta",
  "alpha",
  "canary",
  "nightly",
)}|${words(
  "release",
  "hotfix",
  "feature",
  "feat",
  "fix",
  "bugfix",
  "integration",
  "chore",
  "epic",
)}/[\\w./-]+|(?:release|hotfix)-[\\w.-]*\\d[\\w.-]*)${AFTER_BRANCH}`;
const LANDING = `\\b${words("merg\\w*", "ship", "land", "rebase", "fusion\\w*", "prs?", "pull requests?", PULL_REQUEST)}\\b[^;!?\\n]{0,60}?`;
/** Order: the most exact form first. The branch name keeps its case. */
export const BASE_PATTERNS = [
  `\\b(?:target|base) branch(?: is| should be| to| of|:| =)? (?:the )?${FREE_BRANCH}`,
  `\\bbase(?::| =) ?${FREE_BRANCH}`,
  `\\brama (?:destino|objetivo|base)(?: es|:)? (?:la )?${FREE_BRANCH}`,
  `${LANDING} (?:into|onto|to|against|a|en|hacia|contra) (?:the branch|la rama) ${FREE_BRANCH}`,
  `${LANDING} (?:into|onto|to|against|targeting) (?:the |our |my )?${FREE_BRANCH} branch\\b`,
  `\\b(?:into|onto|against|targeting|target|base)(?: is| to|:| =)? (?:the )?${KNOWN_BRANCH}`,
  `${LANDING} (?:to|a|en|hacia|contra) (?:the |la )?${KNOWN_BRANCH}`,
].map((source) => new RegExp(source, "iu"));
export const DEFAULT_BRANCH =
  /\b(?:into|to|against|onto|a|en) (?:the |la )?(?:default branch|rama (?:por defecto|principal|predeterminada))\b/iu;
export const NOT_BRANCH = new RegExp(
  `^${words(
    "the",
    "an?",
    "its?",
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
    "current",
    "same",
    "new",
    "right",
    "correct",
    "wrong",
    "other",
    "another",
    "outdated",
    "behind",
    "old",
    "missing",
    "protected",
    "protection",
    "not",
    "now",
    "still",
    "feature",
    "working",
    "work",
    "topic",
    "production",
    "prod",
    "produccion",
    "github",
    "review",
    "and",
    "or",
    "when",
    "if",
    "once",
    "after",
    "before",
    "la",
    "el",
    "un",
    "una",
    "mi",
    "tu",
    "que",
    "actual",
    "prs?",
    "repo",
    "repository",
    PULL_REQUEST,
    REPOSITORY,
    WEB_PAGE,
    QUOTED,
  )}$`,
  "iu",
);

/** The end of an instruction, so "do not commit" is not "do not commit the secrets". */
const END =
  "(?=\\s*(?:$|[,;!?)\\n]|\\.(?!\\w)|(?:yet|for now|and|or|but|just|please|todavia|aun|por ahora|y|ni|pero)\\b))";
const NOT = "\\b(?:do not|don'?t|never|without|not)";
const PULL = "(?:prs?|pull requests?)";
const MERGING =
  "(?:auto-?)?(?:merg\\w*|land(?:ing)?|ship(?:ping)?|fusion\\w*)\\b(?!-| (?:buttons?|conflicts?|queue|commits?|page)\\b)";
const ASK =
  "(?:ask|tell|show|ping|notify|message|check with|confirm with|let) me(?: know)?|(?:preguntame|avisame|consultame|confirmame|dime|muestrame)";
const SAY_SO = "(?:approval|review|ok(?:ay)?|go-?ahead|green light|sign-?off|confirmation|permission|feedback)";
const I_DECIDE = "(?:approve|review|say|confirm|agree|accept|check|look|test|sign off|give)\\w*";
const PULL_OBJECT = `(?:it|this|that|them|the (?:${PULL}|changes?|code|diff|work|branch|result))`;

/** "Merge it, don't wait for my review": the person gives the approval away. */
export const NO_ASKING =
  /\b(?:(?:do not|don'?t|never|no need to|without) (?:ask|wait|tell|ping|check with|confirm with)(?:ing)?\b|no (?:me )?(?:preguntes|esperes|avises|consultes)\b|sin (?:preguntar|esperar))[^,.;!?\n]*/giu;
/** "Do not deploy until I say so" is about the deployment, not about the merge. */
export const DEPLOY_ONLY =
  /\b(?:do not|don'?t|never) (?:deploy|release|publish|install)\b(?![^,.;!?\n]*\bmerg)[^,.;!?\n]*|(?:^|[,.;!?\n])[^,.;!?\n]*\bbefore (?:you )?(?:deploy|releas|publish)\w*/giu;
/** The person approves or does the merge, so the work ends with an open pull request. */
export const PERSON_MERGES = new RegExp(
  words(
    // The person does it.
    "\\bi(?:'ll| will| want to| would like to|'d like to| can)(?: then)? (?:(?:do the |hit |click |review and |review it and |press )?merge|land it|ship it)\\b",
    `\\bi(?:'ll| will)? (?:merge ${PULL_OBJECT}|(?:do|approve|handle) the merge)\\b`,
    "\\blet me (?:merge|do the merge|review)\\b",
    "\\bleave the merge to me\\b",
    "\\bi (?:(?:will|want to) )?(?:press|hit|click|push) the merge button\\b",
    "\\byo (?:lo |la )?(?:mergeo|fusiono|hago (?:el )?merge)\\b",
    `\\b(?:it|this|nothing|the ${PULL}) (?:(?:must|should|may|can|shall)(?: not|n'?t)|cannot) be merged\\b`,
    `\\bnothing (?:should|must|can|may) be merged\\b`,
    // The person reviews or approves it first.
    `\\b(?:let me|i(?:'d| would) like to|i(?:'ll| will)|i (?:want|need|have) to|i must) (?:first )?(?:see|look|check|review|test|try|verify|approve|read|inspect|take a look)(?: (?:at|${PULL_OBJECT}|how it looks|myself|everything))* (?:first|before)\\b`,
    `(?<!\\b(?:you|it|that|github|host) )\\bwill (?:review|approve|merge)(?: (?:it )?and merge)? ${PULL_OBJECT}\\b`,
    `\\b${PULL} (?:to|for me to) (?:review|approve)\\b`,
    `\\b${MERGING}[^.;!?\\n]{0,20}\\b(?:once|when|after|if) (?!i\\b|it\\b|ci\\b|github\\b)\\w+ (?:approves|reviews|has (?:approved|reviewed))\\b`,
    `\\b(?:show (?:it to )?me|muestra(?:me(?:l[oa])?)|ensena(?:me(?:l[oa])?))(?: ${PULL_OBJECT})? (?:first|before|primero|antes)\\b`,
    `\\b(?:dejame|quiero|necesito|tengo que|voy a) (?:ver|revisar|probar|mirar|checar|aprobar)(?:l[oa]s?)?(?: (?:el ${PULL}|los cambios|el resultado|como queda))? (?:primero|antes)\\b`,
    `\\bi(?:'ll| will| want to| would like to|'d like to| need to| must| have to) (?:then |first )?(?:review|approve) (?:${PULL_OBJECT}|before|first|myself)\\b(?! (?:later|afterwards?|after|tomorrow))`,
    `(?<!\\b(?:have|got|with|given|is) )\\bmy (?:approval|ok(?:ay)?|go-?ahead|green light|sign-?off)\\b`,
    `\\b(?:for|awaiting|needs?|after|until|before|without|get) (?:my|me to) ${SAY_SO}\\b`,
    `\\b(?:${ASK})\\b[^.;!?\\n]{0,30}\\b(?:before|prior to|antes de)(?: you| que| hacer(?: el)?)? ${MERGING}`,
    `\\b(?:before|prior to|antes de)(?: you| hacer(?: el)?)? ${MERGING}[^.;!?\\n]{0,20}?,? (?:${ASK})\\b`,
    `\\b${MERGING}[^.;!?\\n]{0,40}\\b(?:${ASK}) (?:first|primero|antes)\\b`,
    `\\b(?:${ASK}) (?:first|primero|antes),? [^.;!?\\n]{0,20}\\b${MERGING}`,
    `\\bwait(?:ing)? for me\\b(?=\\s*(?:$|[,.;!?\\n]|and\\b|before\\b|to (?:review|approve|merge|check|confirm|test|look|say)\\b))`,
    `\\b(?:until|before) i(?:'ve| have)? ${I_DECIDE}`,
    `\\b${MERGING}[^.;!?\\n]{0,40}\\b(?:once|when|after|if|as soon as|only if) i(?:'ve| have)? ${I_DECIDE}`,
    `\\b(?:once|when|after|if|as soon as) i(?:'ve| have)? ${I_DECIDE}[^.;!?\\n]{0,20}\\b${MERGING}`,
    "\\bso (?:that )?i can (?:review|merge|check|look|approve)\\b",
    "\\b(?:for me|for us|for someone|for the team) to (?:review|merge|approve)\\b",
    "\\b(?:yo (?:mismo )?(?:lo |la )?(?:reviso|revisare|apruebo|aprobare|voy a revisar)|(?:lo |la )(?:reviso|revisare|apruebo) yo)\\b",
    "\\b(?:quiero|voy a|dejame|tengo que) (?:revisarl[oa]|aprobarl[oa])\\b",
    "\\bpara que (?:yo )?(?:lo |la )?(?:pueda )?(?:revis(?:e|ar(?:lo)?)|mergee|apruebe)\\b",
    "\\bmi (?:revision|aprobacion|visto bueno|permiso|confirmacion)\\b",
    "\\bsin mi ok\\b",
    "\\besperame\\b",
    "\\b(?:hasta|espera(?:r)? a) que (?:yo )?(?:lo |la |te )?(?:revise|apruebe|diga|confirme|avise)\\b",
    `\\b${MERGING}[^.;!?\\n]{0,20}\\b(?:cuando|si|despues de que|una vez que) (?:yo )?(?:lo |la |te )?(?:revise|apruebe|diga|confirme|avise)\\b`,
    // The pull request stays open.
    `\\bleave (?:it|the ${PULL}|that|them)(?: as)? (?:open|unmerged|a draft|draft)\\b`,
    `\\bkeep (?:it|the ${PULL}) (?:open|as a draft|unmerged|a draft)\\b`,
    `\\bdeja(?:lo|la)?(?: el ${PULL})? (?:abierto|abierta|sin mergear|en borrador)\\b`,
  ),
  "iu",
);
/** "I'll test it" asks for an open pull request, but not when the text also asks for the merge. */
export const PERSON_CHECKS = new RegExp(
  `\\bi(?:'ll| will| want to|'d like to) (?:then |first )?(?:check|test|verify|look at|take a look at|try) ${PULL_OBJECT}\\b`,
  "iu",
);

/** The person wants no code now. */
const HOLDS_CODE = words(
  "\\b(?:do not|don'?t|never|without) (?:write|writing) (?:any |the )?code\\b",
  "\\b(?:do not|don'?t) (?:start |begin )?(?:cod(?:e|ing)|implement(?:ing)?|build(?:ing)?)(?: (?:it|anything|this|that|yet|now|any of (?:it|this)))*(?=\\s*(?:$|[,.;!?\\n]))",
  "\\b(?:do not|don'?t) (?:change|edit|modify|touch) (?:anything|any code|any files?|the code|code)(?! else| other)(?=\\s*(?:$|[,.;!?\\n]|yet|for now))",
  "\\b(?:do not|don'?t) make (?:any )?changes(?=\\s*(?:$|[,.;!?\\n]|yet))",
  "\\bno (?:code|code changes|changes)(?=\\s*(?:$|[,.;!?\\n]|yet|for now))",
  "\\bplan only\\b",
  "\\b(?:only|just) (?:give me |make |write |want )*(?:an? |the )?plan\\b",
  "\\b(?:no|sin) (?:lo )?(?:implement(?:es|ar(?:lo)?)|codifi(?:ques|car)|program(?:es|ar))(?: (?:nada|todavia|aun|esto))*(?=\\s*(?:$|[,.;!?\\n]))",
  "\\b(?:no|sin) (?:cambi(?:es|ar)|toqu?(?:es|ar)|modifi(?:ques|car)) (?:nada|el codigo)\\b",
  "\\bsolo (?:dame |haz |quiero )?(?:un plan|planifica)\\b",
);
const LOCALLY = "(?:locally only|only locally|local only|just locally|solo (?:en )?local(?:mente)?|solamente en local)";
/** The work stays on this computer, so GitHub can never prove it. */
const LOCAL = words(
  `${NOT} push(?:ing)?(?: (?:it|this|that|them|anything|code|the (?:code|changes?|branch)|changes))*(?: to (?:github|gitlab|(?:the )?(?:remote|origin|repo|repository)))?${END}`,
  `${NOT} commit(?:ting)?(?: (?:it|this|that|them|anything|the (?:code|changes?)|changes))*${END}`,
  `\\b(?:no|sin)(?: hagas| hacer)?(?: el| un| ningun)? (?:push(?:es|ees|ear)?|commits?|commitees|commitear)(?: (?:nada|a github))*${END}`,
  `\\bno (?:lo |la )?subas(?: (?:nada|los cambios|el codigo|esto))?(?: a github)?${END}`,
  "\\b(?:keep|leave) (?:it|this|that|them|everything|the (?:changes?|work|code)) (?:only |just )?(?:local(?:ly)?|uncommitted|unpushed|on (?:my|this) (?:machine|computer|mac|laptop))(?=\\s*(?:$|[,.;!?)\\n]|and\\b|for now\\b))",
  `(?:^|[,.;!?(\\n])\\s*(?:and |but |y )?${LOCALLY}(?=\\s*(?:$|[,.;!?)\\n]))`,
  `\\b(?:fix|do|change|make|add|build|implement|update|work|test|keep|arregla\\w*|haz\\w*|cambia\\w*|trabaja)\\b(?:(?!\\b(?:that|which|when|where|que|cuando|fails?|happens?)\\b)[^,.;!?\\n]){0,60} ${LOCALLY}(?=\\s*(?:$|[,.;!?)\\n]))`,
  `(?<!\\b(?:is|was|are|has|have|had|got|see|there's|hay) (?:still )?)\\bno ${PULL}${END}`,
  `\\b(?:sin|no quiero)(?: un| ningun)? ${PULL}${END}`,
  `\\b(?:do not|don'?t|without) (?:open(?:ing)?|creat(?:e|ing)|mak(?:e|ing)) (?:a |any |the )?${PULL}${END}`,
  `\\b(?:no|sin) (?:abr(?:as|ir)|cre(?:es|ar)) (?:un |ningun |el )?${PULL}\\b`,
);
/** A push without a pull request leaves nothing that the host can follow. */
const DIRECT_PUSH = words(
  `(?<!\\b(?:do not|don'?t|never|not|without|no|nunca) )\\b(?:push(?:ing)?|commit(?:ting)?)(?: (?:it|this|that|them|everything|the (?:fix|changes?|code)|changes))? (?:directly|straight|direct) (?:to|on|onto|into) (?:the )?(?:origin/)?(?:main|master|default branch|develop|trunk)\\b`,
  `(?<!\\b(?:do not|don'?t|never|not|without|no|nunca) )\\b(?:push(?:ing)?|commit(?:ting)?)(?: (?:it|this|that|them))? to (?:main|master|develop|trunk) directly\\b`,
  "(?<!\\b(?:no|nunca|sin) (?:hagas |hacer |lo )?)\\b(?:push|subelo|sube los cambios|commit) (?:directo|directamente) (?:a|en) (?:la )?(?:rama )?(?:main|master|develop|trunk)\\b",
);
/** No tracked work, also when the text asks for a change of code. */
export const HOLDS = new RegExp(words(HOLDS_CODE, LOCAL, DIRECT_PUSH), "iu");
/** The text asks for no code, but open work goes on after the answer. */
export const NO_CODE = new RegExp(
  words(
    HOLDS_CODE,
    LOCAL,
    DIRECT_PUSH,
    "\\bwithout (?:changing|editing|touching) (?:anything|any code|the code|code|any files?)(?! else)",
    "\\b(?:review|research|analysis|explanation) only\\b",
    "\\b(?:only|just) (?:a )?(?:review|explain|research|propose|analy[sz]e|look)\\b",
    "\\bread-?only (?:task|review|request)\\b",
    "\\bsolo (?:revisa|explica(?:me)?|analiza|investiga)\\b",
  ),
  "iu",
);

const STOP_END = "(?=\\s*(?:$|[,.;!\\n]))";
/** The person stops the work or takes it over. "Stop the spinner from flickering" is no such text. */
export const STOPS = new RegExp(
  words(
    `(?:^|[.!\\n])\\s*(?:(?:${LEAD}|no|wait|espera)[\\s,.!]+)*(?:stop(?: (?:working|coding|now|here|there|please|everything|for now|this|that|it|the work|doing (?:this|that|it)))*|pause(?: (?:it|this|that|the work|for now))*|hold off(?: for now)?|detente|pausa(?:lo)?|para(?: (?:ya|todo|esto|el trabajo))*|deja de (?:trabajar|programar))${STOP_END}`,
    `\\b(?:do not|don'?t) (?:do|continue|proceed|start|go on|keep going|work on)(?: (?:it|this|that|(?:with )?(?:the )?implementation|with (?:it|this|that)|any ?more|yet|now|for now))*${STOP_END}`,
    `\\bno (?:lo |la )?(?:hagas|sigas|continues|empieces)(?: (?:nada|esto|eso|todavia|aun|mas|ya|por ahora))*${STOP_END}`,
  ),
  "iu",
);
/** "I will do it myself". With "merge" in the text it is about the merge only. */
export const TAKES_OVER = new RegExp(
  words(
    "\\bi(?:'ll| will|'m going to| am going to| want to| can|'d rather) (?:do|fix|handle|finish|implement|build|code|write|make) (?:it|this|that|the rest|them) (?:by )?myself\\b",
    "\\bi(?:'ll| will) take it from here\\b",
    "\\b(?:yo (?:mismo )?(?:lo|la) (?:hago|hare|arreglo|termino|implemento)|(?:lo|la) (?:hago|hare|arreglo|termino|implemento) yo)\\b",
  ),
  "iu",
);
/** Work that the person held with words goes on after one of these. */
export const GOES_ON = new RegExp(
  `^(?:${LEAD}[\\s,.!]+)*(?:yes|yep|si|go(?: ahead)?|continue|resume|proceed|start|do it|keep going|carry on|dale|sigue|continua|adelante|hazlo|procede|empieza)(?=\\s*(?:$|[,.!\\n]|(?:with|on|now|please|and|con|ya|ahora|y)\\b))`,
  "iu",
);

/** Parts of a pull request. "Fix the checks of <url>" is about the pull request itself. */
const PULL_PARTS = `(?:the|this|that|these|those|both|all|my|our|your|any|open|failing|failed|red|remaining|merge conflicts|review comments|of|in|on|for|${PULL}|checks?|ci|tests?|builds?|bugs?|errors?|issues?|conflicts?|comments?|feedback|typecheck|lint|branch(?:es)?|el|la|los|las|de|del|en|este|esta|errores|error|conflictos|pruebas|comentarios|rama|:)`;
const LINK = `${PULL_REQUEST_MARK}(\\d+)`;
/** The links of a merge clause, right after the verb: "merge the changes in <url>". */
export const LANDS_LINK = new RegExp(
  `^(?:\\s+(?:${PULL_PARTS}|changes?|fix|work|cambios?))*((?:\\s+${PULL_REQUEST})+)\\b`,
  "iu",
);
const HANDLES =
  "(?:fix|apply|repair|rebase|update|review|check|look at|address|resolve|unblock|take over|finish|complete|continue|test|arregl\\w+|corrig\\w+|revis\\w+|actuali\\w+|termin\\w+|resuelv\\w+)";
/** A link that a later "merge it" is about: "fix the checks of <url> and merge it". */
export const HANDLES_LINK = new RegExp(`^${HANDLES}(?:\\s+${PULL_PARTS})*\\s+${LINK}\\b`, "iu");
export const HANDLES_NUMBER = new RegExp(`\\b${HANDLES}(?:\\s+${PULL_PARTS})*\\s+#?(\\d+)\\b`, "giu");
export const MARKS = new RegExp(LINK, "gu");
export const FINISHES = /^(?:finish|complete|termin)/iu;
/** "<url>" alone, or "<url> is approved". */
export const ONLY_LINK = new RegExp(
  `^(?:${PULL_PARTS}\\s+)*${LINK}(?:\\s+(?:has|needs|fails|is (?:ready|green|approved|failing|red|blocked|behind|stuck|good|done)|tiene|necesita|falla|esta (?:listo|lista|aprobado))\\b.*)?$`,
  "iu",
);
/** "fix it", "fix the checks": it says nothing about another thing than the link before it. */
export const SAME_THING = new RegExp(`^\\S+(?:\\s+(?:it|them|lo|${PULL_PARTS}))*$`, "iu");
/** The object of a build clause that points back: "fix it". */
export const POINTS_BACK = /^\S+(?:\s+(?:it|this|that|them|esto|eso))?$/iu;
/** A repository that the person names without its owner: "in the pokebots repo". */
export const REPOSITORY_NAME =
  /\b([\w.-]{2,100}) (?:repo|repository)\b|\b(?:repo|repository|repositorio) ([\w.-]{2,100})/giu;
/** A yes to a question. */
export const CONFIRMS =
  /^(?:yes|yep|yeah|sure|ok(?:ay)?|correct|right|go ahead|do it|replace it|drop it|add it|si|dale|claro|correcto|adelante|hazlo|reemplaza(?:lo|la)?|agrega(?:lo|la)?)\b/iu;

const NO_PERSON = "(?![^.;!?\\n]*\\b(?:i|i'll|me|my|yo|mi)\\b)";
const LIMIT = `\\b${words("do not", "don'?t", "no", "never", "without", "cancel\\w*", "stop\\w*", "merg\\w*", "ship\\w*", "deploy\\w*", "releas\\w*", "publi\\w+", "approv\\w+", "(?:review|local|plan)[ -]only", "keep it local", "solo local", "despl\\w+", "aprob\\w+")}\\b`;
const PRODUCT = words(
  "agents?",
  "workers?",
  "bots?",
  "hosts?",
  "engine",
  "app",
  "server",
  "client",
  "users?",
  "viewers?",
  "managers?",
  "members?",
  "chats?",
  "system",
  "service",
  "agentes?",
  "usuarios?",
  "clientes?",
  "servidor",
  "sistema",
);
/**
 * Parts that tell how a feature works. Their "do not merge" or "deploy" is no wish about this work, unless
 * the person speaks of themselves. The first group stays.
 */
export const DESCRIBES: readonly RegExp[] = [
  // "messages such as do not merge, keep it local"
  `(\\b(?:such as|like|e\\.g\\.|for example|como|por ejemplo) )${NO_PERSON}(?=${LIMIT})[^.;!?\\n]*`,
  // "when a person says don't code yet"
  `(\\b(?:when|if|after|until|unless|where|that|cuando|si|que) (?:(?:the|an?|el|la|un|una|some|another) )?\\w+ (?:says?|asks?(?= (?:\\w+ )?(?:to|not to)\\b)|writes?|wants?|tells?|requests?|dice|pide|escribe|quiere) )${NO_PERSON}[^,.;!?\\n]*`,
  // "Respect review-only, no-merge and other limits", but not "handle the errors and do not merge"
  `(\\b(?:respect|honou?r|support(?: for)?|handle|detect|recogni[sz]e|parse|obey|respet\\w+|soport\\w+(?: para)?|detect\\w+|manej\\w+) )${NO_PERSON}(?=[^.:;!?\\n]*${LIMIT})[^.:;!?\\n]*?(?=$|[.:;!?\\n]|,? (?:and|but|then|y|pero|luego) (?:do not|don'?t|no|keep|leave|deploy it|ask|wait|show|let|haz|abre)\\b|(?:,| and| but| then) (?:merge|ship|open) (?:it|this|the|an?|to|into|when|once)\\b|, (?:do not|don'?t|no) )`,
  // "workers must not merge pull requests of other chats"
  `(\\b${PRODUCT} )${NO_PERSON}(?![^.;!?\\n]*\\b(?:(?:this|the) ${PULL}|merge(?: it)?\\s*(?:$|[.,;!?\\n])))(?:(?:must|should|can|may|shall)(?: not|n'?t| never| only)?|cannot|no (?:debe|puede)n?|(?:debe|puede)n?) [^.;!?\\n]*`,
].map((source) => new RegExp(source, "giu"));
export const DESCRIBED = "DESCRIBEDTEXT";
