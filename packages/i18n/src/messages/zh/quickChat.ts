import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "快速聊天",
  "quickChat.agent.switch": "切换智能体。当前：{name}",
  "quickChat.agent.search": "搜索智能体",
  "quickChat.agent.noMatch": "没有名为“{query}”的智能体",
  "quickChat.agent.none": "此服务器还没有智能体",
  "quickChat.agent.nonePlaceholder": "给你的智能体发消息",
  "quickChat.openInApp": "在 Pokebots 中打开",
  "quickChat.point.start": "指向并聊天",
  "quickChat.point.stop": "停止指向",
  "quickChat.picks.label": "从屏幕选取",
  "quickChat.picks.remove": "移除{name}",
  "quickChat.picks.region": "屏幕的一部分",
  "quickChat.picks.pending": "正在截取图片…",
  "quickChat.picks.sendsWith": "随消息一起发送：{parts}",
  "quickChat.picks.picture": "这一部分的图片",
  "quickChat.picks.appName": "应用名称",
  "quickChat.picks.windowTitle": "窗口标题",
  "quickChat.picks.page": "页面标题和地址",
  "quickChat.picks.selectedText": "选中的文本",
  "quickChat.pickError.failed": "无法从屏幕选取。请重试。",
  "quickChat.pickError.limit": { other: "最多可以选取屏幕上的 {count} 处。" },
  "quickChat.permission.screen": "Pokebots 需要“屏幕录制”权限才能截取你选取的内容。",
  "quickChat.permission.accessibility": "Pokebots 需要“辅助功能”权限才能找到指针下的项目。",
  "quickChat.permission.open": "打开系统设置",
} as const satisfies PartialTranslation<typeof source>;
