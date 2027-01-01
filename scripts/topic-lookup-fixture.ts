// Synthetic memories and questions for the memory lookup check in `brain-start-context-e2e.ts`. None of
// this is real user data. The questions were written before the related-word table, and they do not
// copy the words of their memory on purpose.

export const MEMORIES = {
  analytics:
    "Sample analytics: Pokebots uses OpenPanel Cloud for usage and error tracking across desktop, web and the mobile app.",
  usageLimits: "Pokebots usage limits: when a provider limit is reached, the chat retries with the backup model.",
  usageBar: "The usage bar in Pokebots settings shows the plan limit of each provider account.",
  usageRecovery: "Recovery of usage limits: do not send a stopped message again while a retry is scheduled.",
  deploy: "Pokebots deploy: a push to main publishes the account service to Cloudflare Workers.",
  release: "Mac releases of Pokebots are notarized in GitHub Actions and then appear on the download page.",
  testflight: "iPhone builds go to internal TestFlight first; the store review comes later.",
  website: "The public website pokebots.example is served from apps/site with Astro.",
  payments: "Billing: paid plans are charged through Stripe; the webhook lives in the account service.",
  serverCost: "The VPS costs 14 euros a month at Contabo and renews on the 3rd.",
  signin: "Sign-in to the account service uses email codes and Google OAuth; sessions last 30 days.",
  database: "Pokebots keeps chats in SQLite (openbot.db); migrations are append-only and there is no backup.",
  d1: "The account service stores members in Cloudflare D1, a second database.",
  crash: "Crash seen on Android: the app closes when a push notification opens a deleted thread.",
  mainCi: "When CI on main is red, repair only the errors that earlier merged PRs reported.",
  prProof: "Every PR needs real proof: a screenshot or the output of a test run.",
  releaseNotes: "Release notes go in changelog.d, one file per branch.",
  testing: "Tests: use end-to-end scripts in scripts/; no new unit tests for user flows.",
  language: "Dana writes in English and Spanish and prefers short answers in plain words.",
  schedule: "Dana works in two blocks, from 08:00 to 11:00 and from 14:00 to 18:00.",
  bank: "The company bank account is at Sample Bank; invoices are uploaded on the first Friday.",
  domain: "DNS for pokebots.example is managed in Cloudflare; the registrar is Sample Registrar.",
  apiKeys: "API keys of the providers are kept in the Vault on the host, never in the repository.",
  translations: "Interface text must exist in all 15 catalogs of packages/i18n.",
  slack: "Slack app: connect each bot to its own agent and test a mention in the same thread.",
  emails: "Transactional mail is sent with Resend from hello@pokebots.example.",
  demo: "The demo video is published at a fixed public link and the slide deck points to it.",
  competitors: "Main competitors: Sample Agent Desk and Example Crew; neither has a phone app.",
  pricingIdea: "Pricing idea: free for one machine, 12 dollars a month for more machines.",
  users: "Pokebots has about 40 beta users; most of them came from a launch post in November.",
  feedback: "Beta feedback: people want voice messages and a faster first answer in the app.",
  design: "Design rule: cards are minimal, with light and dark themes checked side by side.",
  meeting: "Demo Day is on Friday the 15th; the talk is three minutes with no live coding.",
  browser: "The shared browser on the server keeps third-party sign-ins; never paste cookies in chat.",
  computer: "Computer Use on the Mac needs the screen recording permission after each new signature.",
  worktree: "Agent worktrees are created with a lock so cleanup does not remove them.",
  voice: "Live voice uses Gemini Live; check model access before turning it on.",
  room: "Rooms app: answer only when mentioned in a room with several people.",
  performance: "Startup of the desktop app must stay under two seconds on an 8 GB Mac.",
  privacy: "Privacy: conversation text never leaves the computer except to the chosen provider.",
  runner: "A second machine can run sessions as a runner; the host keeps the queue.",
  marketplace: "Marketplace apps are added with a suggestion card; the person accepts the install.",
  backup: "Backups of the VPS run every night at 03:00 and keep seven copies.",
  referral: "A referral program was discussed and put on hold until January.",
  legal: "The terms of service page was last reviewed by a lawyer in October.",
  // Ordinary words of a question ("using", "people", "application") that say nothing about its topic.
  windowSize: "The desktop application opens at the last size, using the position of the previous screen.",
  guests: "Guests in a room are real people; the bots answer them using the rules of that room.",
} as const;

export type MemoryKey = keyof typeof MEMORIES;

export const QUESTIONS: readonly (readonly [string, MemoryKey])[] = [
  ["Do we have any stats about how the people are using the application, do we know?", "analytics"],
  ["¿Tenemos métricas de cuánta gente abre la app?", "analytics"],
  ["Where can I see the numbers on crashes and what our users do?", "analytics"],
  ["How does a new version of the backend get to production?", "deploy"],
  ["¿Cómo publicamos la versión para Mac?", "release"],
  ["What do we charge customers with?", "payments"],
  ["¿Cuánto pagamos al mes por el servidor?", "serverCost"],
  ["How do people log in to their account?", "signin"],
  ["Which database holds the conversations?", "database"],
  ["Is there a known bug when tapping a notification on the phone?", "crash"],
  ["¿Dónde guardamos las claves de los proveedores?", "apiKeys"],
  ["Who handles the DNS records of our domain?", "domain"],
  ["What service sends our emails?", "emails"],
  ["¿Cuántos usuarios tenemos ahora mismo?", "users"],
  ["What are testers asking us to build next?", "feedback"],
  ["How much would a subscription cost for several computers?", "pricingIdea"],
  ["When is the presentation and how long can I talk?", "meeting"],
  ["¿Cuál es el horario de trabajo de Dana?", "schedule"],
  ["The build on main is failing again, what is the rule?", "mainCi"],
  ["What happens when we run out of quota on a provider?", "usageLimits"],
  ["¿Quién es nuestra competencia?", "competitors"],
];

/** Messages that must add no memory. */
export const NOTHING: readonly string[] = [
  "ok thanks",
  "yes do it",
  "sí, hazlo por favor",
  "great, what do you think?",
  "Can you write a short poem about the sea in autumn?",
  "¿Qué receta de cena puedo hacer con lentejas y zanahorias?",
  "Translate this sentence to French: the cat sleeps on the chair.",
  "continue please",
  "vale, perfecto, gracias",
];

/**
 * Written after the table and the floor were fixed, and never used to tune them. It shows how the
 * lookup does on words that nobody chose it for.
 */
export const HELD_OUT: readonly (readonly [string, MemoryKey])[] = [
  ["Which tool tells us how often each screen is opened?", "analytics"],
  ["¿Qué pasa si se rompe la app en un teléfono Android?", "crash"],
  ["Where do I write what changed for users in this branch?", "releaseNotes"],
  ["How do I install a test build on my iPhone?", "testflight"],
  ["¿Cada cuánto se hacen copias de seguridad?", "backup"],
  ["Can the agent answer every message in a group room?", "room"],
  ["How fast does the Mac app have to open?", "performance"],
  ["Who checked our terms of service?", "legal"],
  ["¿En qué idiomas hay que traducir los textos?", "translations"],
  ["What should I attach to a pull request?", "prProof"],
];

export const HELD_OUT_NOTHING: readonly string[] = [
  "that looks good to me",
  "no, try the other one",
  "¿puedes explicarlo otra vez?",
  "What is the capital of Australia?",
  "Make it shorter and friendlier",
  "My cat keeps knocking my coffee over",
];
