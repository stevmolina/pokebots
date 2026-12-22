import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "来自其他应用的聊天无法使用设备。",
  "error.shiply.agentNotLinked": "提出请求的人没有关联 Shiply 账户。可以在“设备”中关联。",
  "error.shiply.agentSeveralPeople": "本轮有多人提出请求，因此代理无法使用 Shiply 账户。请由一个人发送请求。",
  "error.shiply.badAnswer": "Shiply 返回了此应用无法读取的响应。",
  "error.shiply.codeExpired": "关联代码已过期。请重新开始关联。",
  "error.shiply.costChanged": "设备费用已变化。请在批准前重新查看。",
  "error.shiply.failed": "Shiply 操作失败。",
  "error.shiply.linkDenied": "关联在 Shiply 页面上被拒绝。",
  "error.shiply.linkExpired": "Shiply 关联已结束。请重新关联你的账户。",
  "error.shiply.linkFailed": "无法在此电脑上保存 Shiply 关联。",
  "error.shiply.linkRevoked": "此关联已在 Shiply 中移除。请重新关联你的账户。",
  "error.shiply.notLinked": "尚未关联 Shiply 账户。",
  "error.shiply.offerOff": "此电脑未提供其设备。请在“设备”中开启。",
  "error.shiply.offerUnsupported": "此电脑没有可提供的模拟器。",
  "error.shiply.offline": "无法连接 Shiply。请稍后再试。",
  "error.shiply.ownerOnly": "只有此电脑的所有者可以提供其设备。",
  "error.shiply.refused": "Shiply 拒绝了请求（{code}）。",
  "error.shiply.replayNotReady": "录像尚未就绪。",
  "error.shiply.requestEnded": "此批准请求已结束。请重新启动设备。",
  "error.shiply.requestNotFound": "未找到此批准请求。",
  "error.shiply.unavailable": "此服务器上无法使用 Shiply。",
} as const satisfies PartialTranslation<typeof source>;
