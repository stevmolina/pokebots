import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "빠른 채팅",
  "quickChat.agent.switch": "에이전트 변경. 현재: {name}",
  "quickChat.agent.search": "에이전트 검색",
  "quickChat.agent.noMatch": "이름이 ‘{query}’인 에이전트가 없습니다",
  "quickChat.agent.none": "이 서버에는 아직 에이전트가 없습니다",
  "quickChat.agent.nonePlaceholder": "에이전트에게 메시지 보내기",
  "quickChat.openInApp": "Pokebots에서 열기",
  "quickChat.point.start": "가리키고 채팅하기",
  "quickChat.point.stop": "가리키기 중지",
  "quickChat.picks.label": "화면에서 선택한 부분",
  "quickChat.picks.remove": "{name} 제거",
  "quickChat.picks.region": "화면의 일부",
  "quickChat.picks.pending": "사진을 찍는 중…",
  "quickChat.picks.sendsWith": "메시지와 함께 전송: {parts}",
  "quickChat.picks.picture": "이 부분의 사진",
  "quickChat.picks.appName": "앱 이름",
  "quickChat.picks.windowTitle": "창 제목",
  "quickChat.picks.page": "페이지 제목과 주소",
  "quickChat.picks.selectedText": "선택한 텍스트",
  "quickChat.pickError.failed": "화면에서 선택하지 못했습니다. 다시 시도하세요.",
  "quickChat.pickError.limit": { other: "화면에서 최대 {count}곳까지 선택할 수 있습니다." },
  "quickChat.sendFailed": "{name}에게 보낸 메시지가 전송되지 않았습니다.",
  "quickChat.permission.screen": "선택한 부분의 사진을 찍으려면 Pokebots에 화면 기록 권한이 필요합니다.",
  "quickChat.permission.accessibility":
    "버튼, 이미지, 텍스트를 하나씩 선택하려면 손쉬운 사용을 켜세요. 켜지 않으면 윈도우 전체를 선택합니다.",
  "quickChat.permission.restart": "켠 후에도 작동하지 않으면 Pokebots를 다시 시작하세요.",
  "quickChat.permission.open": "시스템 설정 열기",
} as const satisfies PartialTranslation<typeof source>;
