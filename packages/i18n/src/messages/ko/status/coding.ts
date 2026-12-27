import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "코딩 추적",
  "status.coding.ask.noPullRequest":
    "에이전트가 멈췄지만 이 작업의 풀 리퀘스트가 없습니다. 호스트가 {attempts}번 깨웠지만 진전이 없었습니다. 다음에 할 일을 알려 주거나 작업을 취소하세요.",
  "status.coding.ask.notMerged":
    "{pullRequests}이(가) {base}에 병합되지 않았습니다. 호스트가 에이전트를 {attempts}번 깨웠지만 진전이 없었습니다. GitHub에서 병합하거나 무엇이 막고 있는지 에이전트에게 알려 주세요.",
  "status.coding.ask.draft":
    "{pullRequests}은(는) 아직 초안입니다. 호스트가 에이전트를 {attempts}번 깨웠지만 진전이 없었습니다. 무엇이 부족한지 알려 주거나 GitHub에서 풀 리퀘스트를 준비 완료로 표시하세요.",
  "status.coding.ask.checksFailed":
    "{pullRequests}의 검사가 실패하고, 에이전트가 {attempts}번 시도해도 고치지 못했습니다. 계속할 방법을 알려 주거나 GitHub에서 검사를 고치세요.",
  "status.coding.ask.conflict":
    "{pullRequests}에 병합 충돌이 있고, 에이전트가 {attempts}번 시도해도 해결하지 못했습니다. 어떤 변경을 유지할지 알려 주거나 GitHub에서 해결하세요.",
  "status.coding.ask.changesRequested":
    "리뷰어가 {pullRequests}의 변경을 요청했지만, 에이전트가 {attempts}번 시도해도 진전이 없었습니다. 리뷰에 어떻게 답할지 알려 주세요.",
  "status.coding.ask.closed":
    "{pullRequests}이(가) 병합 없이 닫혔습니다. GitHub에서 다시 열거나, 에이전트에게 새로 열라고 하거나, 작업을 취소하세요.",
  "status.coding.ask.wrongBase":
    "{pullRequests}의 병합 대상이 {base}이(가) 아니므로 작업이 아직 그곳에 없습니다. 어느 브랜치에 작업이 있어야 하는지 에이전트에게 알려 주세요.",
  "status.coding.ask.waitingChecks":
    "GitHub이 {hours}시간 넘게 {pullRequests}의 검사를 기다리고 있습니다. GitHub에서 검사를 확인하거나 에이전트에게 할 일을 알려 주세요.",
  "status.coding.ask.waitingReview":
    "{pullRequests}을(를) 병합하려면 GitHub에서 승인 리뷰가 필요합니다. 에이전트는 자신의 작업을 승인할 수 없습니다. GitHub에서 승인하면 여기서 답하지 않아도 호스트가 계속합니다.",
  "status.coding.ask.githubUnreadable":
    "호스트가 {minutes}분 동안 GitHub에서 {pullRequests}을(를) 읽지 못했습니다. GitHub이 연결되어 있고 이 저장소를 열 수 있는지 확인하세요. 호스트가 스스로 다시 시도합니다.",
  "status.coding.ask.deployment":
    "{pullRequests}의 코드는 병합되었지만 배포되었다는 증거가 없습니다. 실행 중인 버전을 확인한 뒤 여기에 답하세요.",
  "status.coding.ask.report":
    "GitHub에서 작업이 완료되었습니다: {pullRequests}. 에이전트가 결과를 알리지 않았습니다. 다시 물어보거나 이 작업을 닫으세요.",
  "status.coding.ask.tooManyTurns":
    "마지막 메시지 이후 호스트가 에이전트를 {attempts}번 깨웠지만 작업이 아직 완료되지 않았습니다. 지금 부족한 것: {pullRequests}. 에이전트에게 계속할 방법을 알려 주거나 작업을 취소하세요.",
  "status.coding.answer.tryAgain": "다시 시도",
  "status.coding.answer.checkAgain": "다시 확인",
  "status.coding.answer.leaveOpen": "풀 리퀘스트를 열어 두기",
  "status.coding.answer.cancel": "이 작업 취소",
  "status.coding.answer.itIsLive": "배포되었습니다",
  "status.coding.answer.markDone": "이 작업을 완료로 닫기",
  "status.coding.value.defaultBranch": "기본 브랜치",
  "status.coding.value.noPullRequest": "풀 리퀘스트",
} as const satisfies PartialTranslation<typeof source>;
