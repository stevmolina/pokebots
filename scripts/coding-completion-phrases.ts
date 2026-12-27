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
  { text: "Make a plan to add the endpoint, do not code", kind: "none" },
  { text: "Look at the repo and propose a fix. Don't change anything.", kind: "none" },
  { text: "Did you merge the PR?", kind: "none" },
  { text: "What does this component do?", kind: "none" },
  { text: "Revisa el PR 12 y dime qué opinas", kind: "none" },
  { text: "¿Cómo arreglamos el bug del login?", kind: "none" },
  { text: "Haz un plan para la API, no implementes nada", kind: "none" },
  { text: "Don't open a PR yet, just fix the bug locally", kind: "none" },
  // Not code.
  { text: "Create an issue in acme/app about the bug", kind: "none" },
  { text: "Build a spreadsheet of our expenses", kind: "none" },
  { text: "Write an email about the bug to the client", kind: "none" },
  { text: "Fix the wording of my email about the API", kind: "none" },
  { text: "Add milk to the shopping list", kind: "none" },
  { text: "Create a presentation about the new feature", kind: "none" },
  { text: "I fixed the bug yesterday", kind: "none" },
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
];
