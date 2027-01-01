// The page of `scripts/composer-caret-e2e.ts`: the real desktop app, or the real web client with `?surface=web`,
// on the preview data.
import { installPointerFocusGuard } from "@pokebots/ui/pointer-focus";
import { render } from "@solidjs/web";
import { WebWorkspace } from "../src/renderer/src/features/web-client/WebWorkspace";
import { StaticI18nProvider } from "../src/renderer/src/i18n-context";
import { createMockWebRuntime } from "../src/renderer/src/preview/mock-web-runtime";
import { PokebotsPlayground } from "../src/renderer/src/preview/PokebotsPlayground";
import "../src/renderer/src/styles.css";
import "../src/renderer/src/features/web-client/web-client.css";

const root = document.querySelector<HTMLElement>("#root");
if (!root) throw new Error("The page has no root.");
const web = new URLSearchParams(location.search).get("surface") === "web";
document.documentElement.dataset.pokebotsColorScheme = "dark";
installPointerFocusGuard();

render(
  () => (
    <StaticI18nProvider locale="en">
      {web ? (
        <div class="web-app">
          <WebWorkspace
            accountId="preview-account"
            accountEmail="you@example.com"
            accountName="Preview User"
            accountSwitcher={{ listSavedAccounts: async () => [], switchAccount: async () => {}, addAccount: () => {} }}
            accountFetch={async () => new Response("{}", { status: 404 })}
            onSessionCheck={async () => {}}
            onLogout={async () => {}}
            createRuntime={createMockWebRuntime}
            language="system"
            onChangeLanguage={() => {}}
          />
        </div>
      ) : (
        <PokebotsPlayground />
      )}
    </StaticI18nProvider>
  ),
  root,
);
