import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/update";

export const messages = {
  // Updater state the user reads.
  "error.update.unsupported": "仅已安装的桌面版本支持更新。",
  "error.update.notReady": "更新尚未准备好安装。",
  "error.update.restartFailed": "Pokebots 无法重启以安装更新。",
  "error.update.restartRequired": "请重试，或在任务完成后退出 Pokebots 以安装更新。",
  "error.update.downloadStalled": "更新下载停止响应，请重试。",
  "error.update.installFailed": "无法安装更新。请退出并重新打开 Pokebots 后重试。",
  "error.update.jobOff": "更新已关闭。",
  "error.update.jobStartFailed": "无法重新开启更新。请在 Pokebots 检出目录中运行 scripts/custom-auto-update-setup.sh。",
  "error.update.buildRetrying": "无法连接网络。Pokebots 将自动重试。",
  "error.update.buildFailed": "更新构建失败。已安装的应用未更改。",
  "error.update.launchFailed": "新版本未能启动，已恢复之前的版本。",
  "error.update.notInstalled": "上次重启未能安装更新。请重启以重试。",
  "error.update.downloadFailed": "无法下载更新，请重试。",
  "error.update.checkFailed": "无法检查更新，请重试。",
  "error.update.checkStalled": "更新检查停止响应，请重试。",
  "error.update.checkOffline": "无法连接更新服务，请检查网络后重试。",
  "error.update.checkUnavailable": "更新服务没有响应，Pokebots 会在几分钟后自动重试。",
  "error.update.checkNoRelease": "未找到适用于该平台的已发布更新，Pokebots 会在几分钟后自动重试。",
  "error.update.managedByNix": "该 Pokebots 副本的更新由 Nix 安装。请用 Nix 更新。",
  "error.update.managedByHost": "这台 Mac 的更新由主机安装。更新会保持就绪，等主机维护运行时安装。",
  "error.update.siblingSession":
    "该应用还有另一个 Pokebots 会话在运行。请先在其他所有 macOS 用户账号中停止 Pokebots，然后重新安装更新。",
  "error.update.siblingSessionSameAccount": "该用户账号下还有另一个 Pokebots 进程在运行，请退出后重新安装更新。",
  "error.update.siblingCheckFailed": "无法确认其他 Pokebots 会话，请在安装前重试。",
  "error.update.readOnlyLocation":
    "Pokebots 无法从此位置安装更新。请退出 Pokebots。在“访达”中，将 Pokebots 拖到“应用程序”文件夹（如果它已经在那里，请先拖出来再拖回去）。然后打开 Pokebots，再次安装更新。",
  "error.update.appImageMissing":
    "Pokebots 无法安装更新，因为它的 AppImage 文件已被移动、重命名或替换。请退出 Pokebots，然后重新打开该 AppImage 文件。",
  "error.update.appImageReadOnly":
    "Pokebots 无法在其 AppImage 文件所在的文件夹中安装更新。请退出 Pokebots，将 AppImage 文件移到主文件夹中的某个文件夹，然后打开它并重新安装更新。",
  // A joined server's admin reads these from the host.
  "error.update.remoteDisabled": "这台电脑已关闭“允许服务器成员触发更新”。",
  "error.update.restartStarted": "Pokebots 已在重启以安装更新。",
  "error.update.alreadyRestarting": "Pokebots 已在重启。",
} as const satisfies PartialTranslation<typeof source>;
