import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  // Status lines of the WebRTC host.
  "status.host.registered": "이 Pokebots을 WebRTC 접속용으로 등록했어요.",
  "status.host.keyRotated": "서버 키가 바뀌었어요. 페어링된 기기는 그대로 유지돼요.",
  "status.host.identityUpdated": "서버 ID를 업데이트했어요.",
  "status.host.starting": "WebRTC 호스트를 시작하는 중…",
  "status.host.ready": "이 Pokebots은 WebRTC 연결을 받을 준비가 됐어요.",
  "status.host.signalLost": "지금은 다른 기기에서 이 Pokebots에 연결할 수 없어요. 다시 연결하는 중이에요.",
  "status.host.stopping": "이 Pokebots을 비공개로 전환하는 중…",
  "status.host.private": "이 Pokebots은 비공개예요.",
  "status.host.removed": "이 Pokebots이 계정에서 삭제되었어요. 공유하려면 다시 게시하세요.",
  "status.host.bridgeRoomNotice": "Pokebots 서버들이 공유하는 채널입니다. 각 메시지에 서버 이름이 붙습니다.",
  "status.host.bridgeJoinedNote": "{person}님이 {server}에 #{channel}을(를) 추가했습니다.",
  "status.host.bridgeLeftNote": "{server}이(가) 이 방을 나갔습니다.",
  "status.host.bridgeLinkedNote":
    "{person}님이 이 채널을 {room} 방에 연결했습니다. 이제 여기의 메시지는 방의 모든 서버로 갑니다.",
  "status.host.bridgeUnlinkedNote": "{person}님이 이 채널과 {room} 방의 연결을 해제했습니다.",
  "status.host.sharedRoomStopped": "봇이 한도에서 멈췄습니다. 계속하려면 메시지를 보내세요.",
  "status.host.sharedRoomNoToolFree":
    "아직 여기서 답할 수 없습니다. 제 소유자가 바꿀 수 있습니다. 설정에서 제공자를 열고 Claude, ChatGPT, DeepSeek 또는 OpenRouter를 연결하세요.",
  "status.host.sharedRoomGuestBusy": "여기 봇에 대한 요청이 너무 많습니다. 나중에 다시 시도하세요.",
  "status.host.sharedRoomAskedOwner": "소유자에게 물어봤습니다.",
  "status.host.sharedRoomOwnerWaiting": "아직 소유자의 답을 기다리고 있습니다. 나중에 다시 물어봐 주세요.",
  "status.host.sharedRoomActionStarted": "{agent}이(가) 승인한 작업을 하고 있습니다. 결과는 나에게만 전달됩니다.",
  "status.host.sharedRoomActionFailed":
    "{agent}이(가) 승인한 작업을 끝내지 못했습니다. 세션에서 이유를 볼 수 있습니다.",
  "status.host.sharedRoomActionNotStarted":
    "{agent}이(가) 승인한 작업을 시작하지 못했습니다. 열린 세션이 너무 많거나 더 이상 이 방에 없을 수 있습니다.",
  "status.host.sharedRoomActionKept":
    "{agent}이(가) 승인한 작업을 끝냈지만 지금은 이 방에서 답할 수 없습니다. 결과는 해당 세션에 있습니다.",
  "status.host.sharedRoomUnreadable": "그 질문에는 답하지 못했습니다. 다른 방식으로 다시 물어봐 주세요.",
  "status.host.sharedRoomFileUnavailable": "파일을 사용할 수 없음: {name}",
  "status.host.sharedRoomJoined": "{person}님이 방에 참여했습니다.",
  "status.host.sharedRoomLeft": "{person}님이 방에서 나갔습니다.",
  "status.host.sharedRoomMemberRemoved": "{person}님이 방에서 제거되었습니다.",
  "status.host.sharedRoomRenamed": "방 이름이 {name}(으)로 바뀌었습니다.",
  "status.host.sharedRoomNewOwner": "{person}님이 이제 방 소유자입니다.",
} as const satisfies PartialTranslation<typeof source>;
