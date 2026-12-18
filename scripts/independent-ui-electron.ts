import { join } from "node:path";
import { app, BrowserWindow } from "electron";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { independentIpcHandlers } from "../src/main/ipc/independent-handlers";

const url = process.env.ELECTRON_RENDERER_URL;
if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Missing test URL");
registerIpcGroup("independent", independentIpcHandlers().independent);
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 1050,
    height: 760,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: join(app.getAppPath(), "preload.cjs"),
    },
  });
  await window.loadURL(url);
});
