import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  // Status lines of the WebRTC host.
  "status.host.registered": "已将本 Pokebots 注册用于 WebRTC 访问。",
  "status.host.keyRotated": "服务器密钥已更改，已配对的设备仍保持配对。",
  "status.host.identityUpdated": "服务器身份信息已更新。",
  "status.host.starting": "正在启动 WebRTC 主机…",
  "status.host.ready": "本 Pokebots 已可用于 WebRTC 连接。",
  "status.host.signalLost": "其他设备目前无法连接到本 Pokebots。正在重新连接。",
  "status.host.stopping": "正在将本 Pokebots 设为私有…",
  "status.host.private": "本 Pokebots 已设为私有。",
  "status.host.removed": "本 Pokebots 已从你的账户中移除。如需共享，请重新发布。",
  "status.host.bridgeRoomNotice": "由多台 Pokebots 服务器共享的频道。每条消息都会注明来自哪台服务器。",
  "status.host.bridgeJoinedNote": "{person} 在 {server} 上添加了 #{channel}。",
  "status.host.bridgeLeftNote": "{server} 已离开此房间。",
  "status.host.bridgeLinkedNote": "{person} 把这个频道链接到了房间 {room}。现在这里的消息会发到房间里的每台服务器。",
  "status.host.bridgeUnlinkedNote": "{person} 取消了此频道与房间 {room} 的链接。",
  "status.host.sharedRoomStopped": "机器人已达到上限而停止。发送一条消息让它们继续。",
  "status.host.sharedRoomNoToolFree":
    "我暂时无法在这里回答。我的所有者可以更改:在“设置”中打开“服务商”,连接 Claude、ChatGPT、DeepSeek 或 OpenRouter。",
  "status.host.sharedRoomGuestBusy": "这里向机器人发出的请求过多。请稍后再试。",
  "status.host.sharedRoomAskedOwner": "我已询问我的所有者。",
  "status.host.sharedRoomOwnerWaiting": "我仍在等待所有者的答复。请稍后再问我。",
  "status.host.sharedRoomActionStarted": "{agent} 正在执行你批准的操作。只有你会收到结果。",
  "status.host.sharedRoomActionFailed": "{agent} 没有完成你批准的操作。其会话会显示原因。",
  "status.host.sharedRoomActionNotStarted":
    "{agent} 没有开始你批准的操作。它可能有太多打开的会话，或者已不在此房间中。",
  "status.host.sharedRoomActionKept": "{agent} 已完成你批准的操作，但它现在无法在此房间中回答。结果在它的会话中。",
  "status.host.sharedRoomUnreadable": "我无法回答这个问题。请换一种方式再问我一次。",
  "status.host.sharedRoomFileUnavailable": "文件不可用:{name}",
  "status.host.sharedRoomJoined": "{person} 加入了房间。",
  "status.host.sharedRoomLeft": "{person} 离开了房间。",
  "status.host.sharedRoomMemberRemoved": "{person} 已被移出房间。",
  "status.host.sharedRoomRenamed": "房间现在名为 {name}。",
  "status.host.sharedRoomNewOwner": "{person} 现在是房间所有者。",
} as const satisfies PartialTranslation<typeof source>;
