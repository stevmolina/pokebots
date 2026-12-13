import { r as translateFor, t as DOWNLOAD_URL, u as resolveLocale } from "./chunks/download-url-CjL-6Ol9.js";
import { app, dialog, shell } from "electron";
// src/main/start.ts
/**
* True when `error` shows that a file of the installed app cannot load: a package manifest that is
* not JSON, a module that is not there, or a module that is not JavaScript. A release build has none
* of these unless a file changed after the install. A development build reports them as they are.
*/
function isDamagedInstallation(error) {
	if (!app.isPackaged || !(error instanceof Error)) return false;
	if (error instanceof SyntaxError) return true;
	const code = "code" in error ? error.code : void 0;
	return code === "ERR_INVALID_PACKAGE_CONFIG" || code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND";
}
/**
* A server has no screen, so a dialog there would wait forever (see `server-mode.ts` and
* `hosted-server-bootstrap.ts`). It exits, and its service log has the reason.
*/
function runsAsServer() {
	return process.platform === "linux" && (process.env.OPENBOT_SERVER === "1" || process.env.OPENBOT_HOSTED_SERVER === "1");
}
/**
* `@pokebots/logging` needs an installed package, so this writes the line itself. The error names
* only program files.
*/
function report(message, error) {
	process.stderr.write(`${message} ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
}
async function showDamagedInstallation() {
	const translate = translateFor(resolveLocale("system", app.getLocale()));
	const { response } = await dialog.showMessageBox({
		type: "error",
		message: translate("startup.failedTitle"),
		detail: translate("startup.filesDamagedBody"),
		buttons: [translate("startup.archiveChangedDownload"), translate("common.close")],
		defaultId: 0,
		cancelId: 1
	});
	if (response === 0) await shell.openExternal(DOWNLOAD_URL);
}
try {
	await import("./index.js");
} catch (error) {
	if (!isDamagedInstallation(error)) throw error;
	report("Pokebots cannot start: a program file is damaged or missing.", error);
	if (runsAsServer()) app.exit(1);
	else app.whenReady().then(showDamagedInstallation).catch((dialogError) => report("Could not show the damaged installation dialog.", dialogError)).finally(() => app.exit(1));
}
export {};
