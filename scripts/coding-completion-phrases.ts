import type { CodingIntent } from "../src/backend/coding-completion/types";

/** What `readCodingIntent` must say for one message. `prs` are the numbers of the required pull requests. */
export interface PhraseCase {
  text: string;
  kind: CodingIntent["kind"];
  finish?: "merged" | "pull-request";
  base?: string | null;
  deployment?: boolean;
  explicit?: boolean;
  prs?: number[];
}

const ACME = "https://github.com/acme/app";
const merged = { kind: "implement", finish: "merged", base: null, deployment: false } as const;
const review = { ...merged, finish: "pull-request" } as const;

export const PHRASES: readonly PhraseCase[] = [
  {
    text: "We want to see in here not the latest Opus but rather just Opus and we don't want to see auto on pace. We need to see it much smaller: maybe just the server icon and that's it or maybe the server icon and a small mark that shows that it's auto, something like that. We don't need the name under\\nThis is not behavior. I don't want you to change behavior, only the UI",
    ...merged,
  },
  { text: "Implement a live database migration", ...review },
  { text: "We want only the UI. Keep it local.", kind: "pause" },
  { text: "We want only the UI. Can you explain the options?", kind: "none" },
  // Implement, default finish.
  { text: "Implement dark mode in the settings page", ...merged, explicit: false },
  { text: "Fix the login bug", ...merged, explicit: false },
  { text: "Can you please add an endpoint that lists invoices?", ...merged },
  { text: "I want you to refactor src/backend/agent-store.ts", ...merged },
  { text: "Add a logout button to the settings page", ...merged },
  { text: "Build a CSV export feature and open a PR", ...merged, explicit: true },
  { text: `Fix the flaky test in ${ACME}`, ...merged, explicit: true },
  { text: "Add retry support in acme/app", ...merged, explicit: true },
  { text: "The app crashes when I click save. Fix the bug and merge it.", ...merged, explicit: true },
  { text: "- Rename the API route\n- Update the tests", ...merged },
  { text: "Review PR 12 and fix what you find", ...merged, explicit: true },
  { text: "Tell me what broke in the API, then fix it", ...merged },
  { text: "Don't merge until the checks pass. Fix the bug in parser.ts", ...merged },
  { text: "Don't forget to merge the PR", ...merged, explicit: true },
  { text: "Fix the email template component", ...merged },
  { text: "Fix the merge conflicts in the PR", ...merged },
  { text: "Fix the deploy script in the repo", ...merged },
  { text: "Fix the bug in production", ...merged },
  { text: 'Fix the bug where the page says "do not merge"', ...merged },
  { text: "Implementa el modo oscuro en la aplicación", ...merged },
  { text: "Arregla el bug del login y haz merge", ...merged, explicit: true },
  { text: "¿Puedes agregar un endpoint para las facturas?", ...merged },
  { text: "Necesito que corrijas el error en la pantalla de inicio de la aplicación", ...merged },
  { text: "Añade pruebas unitarias al módulo de pagos", ...merged },
  { text: "Quiero que refactorices el código del servidor", ...merged },
  { text: "Implement the export button and ship it.", ...merged, explicit: true },
  { text: "Implement the export button", ...merged, explicit: false },
  { text: "Add a toggle for compact mode", ...merged, explicit: false },
  { text: "Go ahead and implement it", ...merged, explicit: false },
  { text: "ok, implement the plan", ...merged, explicit: false },
  { text: "Impleméntalo", ...merged, explicit: false },
  { text: "Refactor the settings screen", ...merged, explicit: false },
  { text: "Implement the new search and don't merge it", ...review },
  // Merge, ship and finish an existing pull request.
  { text: `Merge ${ACME}/pull/41`, ...merged, explicit: true, prs: [41] },
  { text: `Finish ${ACME}/pull/42 and ship it`, ...merged, explicit: true, prs: [42] },
  { text: `Fix the checks of ${ACME}/pull/43 and merge it`, ...merged, prs: [43] },
  { text: `Add a table component like ${ACME}/pull/5 and merge it`, ...merged, prs: [] },
  { text: `Fix the bug from ${ACME}/pull/6`, ...merged, prs: [] },
  // The person merges.
  { text: "Fix the bug in the parser, but do not merge", ...review },
  { text: "Implement the feature and open a PR for my review", ...review },
  { text: "Add a test for the parser. I will merge it.", ...review },
  { text: "Fix the crash in the importer. I press the merge button myself tomorrow.", ...review },
  { text: "Refactor the API client, draft PR only", ...review },
  { text: "Fix the bug, no merge", ...review },
  { text: "Add the endpoint and leave the PR open", ...review },
  { text: "Fix the bug and don't merge or deploy it", ...review },
  { text: "Build the feature and open a draft PR", ...review },
  { text: "Fix the UI bug and don't merge it until I approve", ...review },
  { text: "Arregla el bug pero no hagas merge", ...review },
  { text: "Implementa la funcionalidad y abre un PR para que lo revise", ...review },
  { text: "Corrige el código y solo abre un PR", ...review },
  // Another target branch.
  { text: "Fix the bug and merge it into develop", ...merged, base: "develop", explicit: true },
  { text: "Add the endpoint, target branch staging", ...merged, base: "staging" },
  { text: "Fix the API and merge to release/1.2.", ...merged, base: "release/1.2" },
  { text: "Open a PR against `next` with the new component", ...merged, base: "next" },
  { text: "Fix the bug. Don't merge into main, merge into develop", ...merged, base: "develop" },
  { text: "Merge main into my branch and fix the tests", ...merged },
  { text: "Fix the bug and merge to the default branch", ...merged },
  { text: "Arregla el bug y haz merge a la rama develop", ...merged, base: "develop" },
  { text: "Never merge into main directly, open a PR and merge it", ...merged },
  // Deployment.
  { text: "Fix the bug, merge it and deploy it", ...merged, deployment: true },
  { text: "Implement the feature and release a new version", ...merged, deployment: true },
  { text: "Add the endpoint and make it live", ...merged, deployment: true },
  { text: "Fix the bug in the app and install the new build", ...merged, deployment: true },
  { text: "Fix the bug and merge it, but don't deploy", ...merged },
  { text: "Arregla el bug y despliégalo", ...merged, deployment: true },
  { text: "Implementa la funcionalidad y súbelo a producción", ...merged, deployment: true },
  { text: "Corrige el bug sin desplegar", ...merged },
  // Review, questions and plans.
  { text: "Review PR 12", kind: "none" },
  { text: `Review ${ACME}/pull/12 and tell me what to fix`, kind: "none" },
  { text: "Audit the API code for security problems", kind: "none" },
  { text: "How would we fix the login bug?", kind: "none" },
  { text: "Explain how to build and ship the app from the repo", kind: "none" },
  { text: "Should we refactor the API?", kind: "none" },
  { text: "Make a plan to add the endpoint, do not code", kind: "pause" },
  { text: "Look at the repo and propose a fix. Don't change anything.", kind: "pause" },
  { text: "Did you merge the PR?", kind: "none" },
  { text: "What does this component do?", kind: "none" },
  { text: "Revisa el PR 12 y dime qué opinas", kind: "none" },
  { text: "¿Cómo arreglamos el bug del login?", kind: "none" },
  { text: "Haz un plan para la API, no implementes nada", kind: "pause" },
  { text: "Don't open a PR yet, just fix the bug locally", kind: "pause" },
  // Not code.
  { text: "Create an issue in acme/app about the bug", kind: "none" },
  { text: "Build a spreadsheet of our expenses", kind: "none" },
  { text: "Write an email about the bug to the client", kind: "none" },
  { text: "Fix the wording of my email about the API", kind: "none" },
  { text: "Add milk to the shopping list", kind: "none" },
  { text: "Create a presentation about the new feature", kind: "none" },
  { text: "I fixed the bug yesterday", kind: "none" },
  { text: "How do we implement the plan?", kind: "none" },
  { text: "Implement the new hiring process with Ana", kind: "none" },
  { text: "Create a menu for the dinner on Friday", kind: "none" },
  { text: "Make a page with my travel dates", kind: "none" },
  { text: "The build fails", kind: "none" },
  { text: "> Fix the bug in the repo\nWhat did they mean here?", kind: "none" },
  { text: "```\nfix the bug in the repo\n```", kind: "none" },
  { text: "Escribe un correo sobre el bug", kind: "none" },
  { text: "Crea una presentación para el cliente", kind: "none" },
  { text: "Thanks, that looks good", kind: "none" },
  { text: "Make the discount code easier to remember", kind: "none" },
  { text: "Ship the order to Madrid", kind: "none" },
  // Cancel.
  { text: "Cancel", kind: "cancel" },
  { text: "never mind", kind: "cancel" },
  { text: "Stop working on this, please.", kind: "cancel" },
  { text: "Forget it, thanks", kind: "cancel" },
  { text: "Cancel this work", kind: "cancel" },
  { text: "Olvídalo", kind: "cancel" },
  { text: "Cancela el trabajo", kind: "cancel" },
  { text: "The cancel button in the dialog component is broken, fix it", ...merged },
  { text: "Cancel the meeting with Ana", kind: "none" },
  // Amend.
  { text: "ok merge it", kind: "amend", finish: "merged" },
  { text: "don't merge yet", kind: "amend", finish: "pull-request" },
  { text: "merge it to develop instead", kind: "amend", finish: "merged", base: "develop" },
  { text: "also deploy it", kind: "amend", deployment: true },
  { text: "I'll merge it myself", kind: "amend", finish: "pull-request" },
  { text: "Leave the pull request open", kind: "amend", finish: "pull-request" },
  { text: "Forget it, just merge it", kind: "amend", finish: "merged" },
  { text: "Don't deploy it", kind: "amend", deployment: false },
  { text: "dale, mergéalo", kind: "amend", finish: "merged" },
  { text: "no lo mergees todavía", kind: "amend", finish: "pull-request" },
  { text: "también despliégalo", kind: "amend", deployment: true },
  // A branch needs a known name, a prefix or the word "branch".
  { text: "Open a PR to improve the search page", ...merged },
  { text: "Open a PR to update the docs", ...merged },
  { text: "Open a PR to develop the search page", ...merged },
  { text: "Open a PR to the backend repo with the fix", ...merged },
  { text: "Fix the bug and merge it to unblock Maria", ...merged },
  { text: "Merge it to unblock Maria", kind: "amend", finish: "merged" },
  { text: "Fix the bug and merge it into origin/develop", ...merged, base: "develop" },
  { text: "Open a PR to upstream/release/2.1 with the fix", ...merged, base: "release/2.1" },
  { text: "Add the endpoint and merge it into the branch payments", ...merged, base: "payments" },
  { text: "Add the endpoint and merge it to the payments branch", ...merged, base: "payments" },
  { text: "Fix the bug. Base: payments", ...merged, base: "payments" },
  { text: "The base branch is wrong, fix the PR", ...merged },
  { text: "Arregla el bug y haz merge a develop", ...merged, base: "develop" },
  // The person approves the merge.
  { text: "Fix the login bug. Open a PR but ask me before merging", ...review },
  { text: "Open a PR but ask me before merging", ...review },
  { text: "Arregla el bug y pregúntame antes de mergear", ...review },
  { text: "pregúntame antes de mergear", kind: "amend", finish: "pull-request" },
  { text: "Arregla el bug y espera mi aprobación", ...review },
  { text: "Fix the login bug, then wait for me", ...review },
  { text: "Arregla el bug, yo lo reviso", ...review },
  { text: "yo lo reviso", kind: "amend", finish: "pull-request" },
  { text: "Merge the PR once I approve it", ...review },
  { text: `Merge ${ACME}/pull/41 once I approve it`, ...review, prs: [41] },
  { text: "Fix the login bug. I'll review it", ...review },
  { text: "I'll review it", kind: "amend", finish: "pull-request" },
  { text: "Fix the bug and don't merge without my approval", ...review },
  { text: "Fix the bug and show me the PR before you merge", ...review },
  { text: "Fix the API bug and merge it, I'll test it later", ...merged },
  { text: "Fix the bug and merge it, don't wait for my review", ...merged },
  { text: "You have my approval, merge the PR", ...merged },
  { text: "The page crashes when I approve an invoice. Fix the bug", ...merged },
  { text: "Fix the bug and run the tests before merging", ...merged },
  // The work stays on this computer, or gets no pull request.
  { text: "Fix the login bug. Don't push to GitHub, keep it local", kind: "pause" },
  { text: "Don't push to GitHub, keep it local", kind: "pause" },
  { text: "Fix the login bug, locally only, no PR", kind: "pause" },
  { text: "Fix the login bug but do not commit", kind: "pause" },
  { text: "Fix the login bug, no push", kind: "pause" },
  { text: "Arregla el bug del login, solo local", kind: "pause" },
  { text: "Fix the login bug and push directly to main", kind: "pause" },
  { text: "Fix the bug. Don't push directly to main, open a PR and merge it", ...merged },
  { text: "Don't commit the .env file. Fix the login bug", ...merged },
  { text: "Fix the test that fails only locally", ...merged },
  { text: "There is no PR for the login bug. Fix it", ...merged },
  { text: "Fix the bug in the push notifications API", ...merged },
  // A link that is only a reference.
  { text: `Implement the same fix as ${ACME}/pull/7 in the mobile app and merge it`, ...merged, prs: [] },
  { text: `The regression came with ${ACME}/pull/7. Fix it and merge it`, ...merged, prs: [] },
  { text: `Fix the sidebar and merge it. It supersedes ${ACME}/pull/7`, ...merged, prs: [] },
  { text: `Merge ${ACME}/pull/8. It supersedes ${ACME}/pull/7`, ...merged, prs: [8] },
  { text: `Merge these PRs:\n- ${ACME}/pull/8\n- ${ACME}/pull/9`, ...merged, prs: [8, 9] },
  { text: `Merge ${ACME}/pull/8 and ${ACME}/pull/9`, ...merged, prs: [8, 9] },
  { text: `${ACME}/pull/8 is approved, merge it`, ...merged, prs: [8] },
  { text: `Review ${ACME}/pull/8, fix the comments and merge it`, ...merged, prs: [8] },
  { text: `Ship the changes in ${ACME}/pull/8`, ...merged, prs: [8] },
  { text: `Haz merge de ${ACME}/pull/8`, ...merged, prs: [8] },
  // The person stops the work.
  { text: "Actually don't code yet, just give me a plan", kind: "pause" },
  { text: "Stop, I will do it myself", kind: "pause" },
  { text: "don't do it anymore", kind: "pause" },
  { text: "no lo hagas", kind: "pause" },
  { text: "yo lo hago", kind: "pause" },
  { text: "Stop the spinner from flickering in the sidebar", ...merged },
  { text: "Cancel button does nothing, fix it", ...merged },
  { text: "Stop. Fix the bug in the parser instead", ...merged },
  // Things with the words of software.
  { text: "Update the API key in my password manager", kind: "none" },
  { text: "Add Maria to the GitHub team", kind: "none" },
  // A build and a merge need no other word of software.
  { text: "Implement approved fix. Ship it.", ...merged, explicit: true },
  { text: "Implementa lo que hablamos y mergealo", ...merged, explicit: true },
  { text: "Build what we discussed yesterday and merge it", ...merged, explicit: true },
  { text: "Arregla lo que te dije y haz merge", ...merged, explicit: true },
  { text: "Pack the order and ship it to Madrid", kind: "none" },
  { text: "Write an email to Ana and ship it", kind: "amend", finish: "merged" },
  // "Implement" is about code, but not for a process of people.
  { text: "Implement the approval flow for rooms", ...merged, explicit: false },
  { text: "Proceed with the implementation", ...merged, explicit: false },
  { text: "procede con la implementación", ...merged, explicit: false },
  { text: "Go ahead with the implementation", ...merged, explicit: false },
  { text: "Implementa las notificaciones para los canales", ...merged, explicit: false },
  { text: "Implement keyboard shortcuts for rooms", ...merged, explicit: false },
  { text: "Implement a new vacation policy", kind: "none" },
  { text: "Implement a morning routine for me", kind: "none" },
  { text: "Implement the marketing plan with Luis", kind: "none" },
  { text: "Implementa una estrategia de ventas para el trimestre", kind: "none" },
  { text: "How would you implement approvals for rooms?", kind: "none" },
  // Another pull request that must stay as it is.
  {
    text: "Implement runtime enforcement. Do not merge the unrelated PR https://github.com/a/b/pull/784",
    ...merged,
    prs: [],
  },
  {
    text: "Incident #784 is evidence only, do not merge that unrelated PR. Implement the fix.",
    ...merged,
    prs: [],
  },
  { text: "Fix the login bug. Don't merge #784, it belongs to Renzo", ...merged, prs: [] },
  { text: "Fix the login bug and don't merge the other PR", ...merged },
  { text: "Arregla el bug del login. No hagas merge de ese PR viejo", ...merged },
  { text: `Merge ${ACME}/pull/8 but do not merge ${ACME}/pull/9`, ...merged, prs: [8] },
  { text: "Implement the fix. Do not merge the PR", ...review },
  { text: "Implement the fix. Don't merge the PR until #784 lands", ...review },
  { text: `Fix the checks of ${ACME}/pull/43 but do not merge ${ACME}/pull/43`, ...review },
  { text: "Rebase PR #12 and fix the tests, but don't merge PR #12", ...review },
  // The person looks first.
  { text: "Fix the crash in the sidebar but let me look at it first", ...review },
  { text: "Fix the crash in the sidebar and let me check it before", ...review },
  { text: "Add the export button. I want to see it first", ...review },
  { text: "Arregla el bug del login, déjame verlo primero", ...review },
  { text: "Fix the login bug and show me before you merge", ...review },
  { text: "Please implement it but nothing goes live without my ok", ...review },
  { text: "Implement the export page. Nothing gets merged until I say so", ...review },
  { text: "Implementa el botón pero quiero probarlo antes", ...review },
  { text: "Fix the parser bug. The PR must not be merged", ...review },
  { text: "Fix the dashboard page so I can see the total first", ...merged },
  { text: "Add a loading state to the dashboard page. I want to see a spinner first and then the data", ...merged },
  // A feature that is about limits sets none.
  { text: "Add a no-merge mode to the settings page", ...merged },
  { text: "Implement review-only requests in the engine", ...merged },
  { text: "Handle messages such as do not merge, keep it local and don't open a PR in the parser", ...merged },
  { text: "Implement the hold: when a person says don't code yet, the chat pauses", ...merged },
  { text: "Fix the bug where the agent does not merge without my approval setting", ...review },
  { text: "Add buttons for merge and deploy to the PR page", ...merged },
  { text: "Add support for cancel, merge and deploy to the CLI", ...merged },
  { text: "Fix the cancel, merge and deploy buttons in the UI", ...merged },
  { text: "Implement the rule that workers must not merge pull requests of other chats", ...merged },
  { text: "Agrega al parser del backend soporte para frases como no hagas merge y solo local", ...merged },
  { text: "Fix the deploy page: it shows the wrong commit", ...merged },
  { text: "Refactor the code that stops the agent when the user presses Cancel", ...merged },
  { text: "Handle API errors in the client and do not merge it", ...review },
  { text: "Fix the login bug, merge and deploy", ...merged, deployment: true },
  { text: "Fix the login bug in the app and ship it to TestFlight", ...merged, deployment: true },
  { text: "Fix the login bug in the app, merge it and put it on TestFlight", ...merged, deployment: true },
  { text: "Arregla el bug de la app y súbelo a TestFlight", ...merged, deployment: true },
  { text: "Fix the TestFlight link in the settings page", ...merged },
  { text: "Implement the export. When green, deploy it", ...merged, deployment: true },
  { text: "Workers must never merge their own PR. Add that rule to the backend", ...merged },
  { text: "The bot must not merge this PR. Fix the login bug", ...review },
  { text: "Handle the empty state in the sidebar. Do not merge.", ...review },
  { text: "Respect: do not merge. Implement the feature", ...review },
  { text: "Fix the login bug like we said, don't merge it", ...review },
  { text: "Fix the bug and merge it. Don't deploy until I say so", ...merged },
  { text: "Build the report page, Ana will review and merge it", ...review },
  { text: "Build the report page for the client and send me the PR to review", ...review },
  { text: "Implement the fix and merge it once Vic approves", ...review },
  { text: "The implementation is done", kind: "none" },
  { text: "Do not proceed with the implementation", kind: "pause" },
  { text: "Merge #12", ...merged, explicit: true },
  { text: "Don't merge #12", kind: "none" },
  { text: `Apply the review comments on ${ACME}/pull/5 and merge`, ...merged, prs: [5] },
  { text: "When Ana asks for changes don't merge, fix them. Implement the page", ...review },
  { text: "Never merge a red PR. Implement the queue and merge it", ...merged },
  { text: "Do not merge with failing checks. Implement the queue", ...merged },
  { text: "Do not merge unrelated changes. Implement the queue", ...merged },
  { text: "Do not merge anything. Implement the queue", ...review },
  { text: "The client wants to approve invoices. Implement it and merge", ...merged },
  { text: "Corrige el bug del PR #31 y no lo mergees", ...review },
  { text: "Corrige el bug del parser y no mergees otros PRs", ...merged },
  { text: "Implementa la pantalla de salas y muéstramela antes", ...review },
  { text: "Crea el endpoint y despliega a staging", ...merged, deployment: true },
  // Long briefs.
  {
    text: `Steven approved implementation and shipping of runtime enforcement for coding requests.

Goal: a chat must not read as done until GitHub proves the merge. Store the criteria before the first turn, keep the chat in Working and wake the owner when a turn ends early.

Respect explicit review-only, no-merge, other target branches, cancellations, approvals and repo safety. Default ordinary implementation to verified merge of all required PRs into main via GitHub.

Incident #784 (https://github.com/a/b/pull/784) is evidence only: do not merge that unrelated PR.`,
    ...merged,
    base: "main",
    explicit: true,
    prs: [],
  },
  {
    text: `Context: people report that Stop does nothing while a message waits in the queue.

- Find the cause in src/backend/mailbox-store.ts
- Fix it with the smallest change
- Add an E2E script, no unit tests
- Do not touch the migration files

Constraints:
- The web client must keep its behavior, also when the user cancels
- Do not run broad checks
- Open the PR against main and turn on auto-merge`,
    ...merged,
    base: "main",
    prs: [],
  },
  {
    text: `Build the billing export for the dashboard.

The export has three states: draft, approved and released. A manager can approve a draft before it is released, and a viewer never publishes it.

When you finish, open a PR and leave it for my review. Do not deploy.`,
    ...review,
  },
  {
    text: `Necesito que implementes el flujo de aprobación de facturas.

El usuario puede cancelar, aprobar o publicar una factura. Si el cliente dice que no la publique, queda en borrador.

Haz merge a develop cuando pasen las pruebas. No despliegues nada.`,
    ...merged,
    base: "develop",
  },
  {
    text: `Hey! Two things for today.

1. The sidebar flickers when a chat finishes. Fix it.
2. The old PR https://github.com/acme/app/pull/12 had the same idea but was closed; use it only as a reference.

Merge when CI is green. Thanks!`,
    ...merged,
    prs: [],
  },
  {
    text: `Look into why the worker report is lost after a restart.

Reproduce it first, then fix the bug and add a test. Keep the change small. I want to look at the PR before it goes in, so don't merge it.`,
    ...review,
  },
  {
    text: `We only need a plan for now.

The API must support cancel, deploy and release. Write down the steps and the risks. Do not write code yet.`,
    kind: "pause",
  },
  {
    text: `Fix the crash in the mobile app when the user opens a room without messages.

Do not push to main directly, use a branch and a PR. Never use --admin. Don't skip the checks. Merge it when everything passes and then release a new version.`,
    ...merged,
    deployment: true,
  },
  {
    text: `Actualiza la página de ajustes para que muestre el estado de cada integración.

Ojo: el PR #55 de Vic no está relacionado, no lo mergees. Cuando esté listo, abre un PR y mergéalo.`,
    ...merged,
  },
];
