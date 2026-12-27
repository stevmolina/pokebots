import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "编码跟进",
  "status.coding.ask.noPullRequest":
    "智能体已停止，但这项工作没有拉取请求。主机唤醒了它 {attempts} 次，没有进展。请告诉它下一步做什么，或取消这项工作。",
  "status.coding.ask.notMerged":
    "{pullRequests} 尚未合并到{base}。主机唤醒了智能体 {attempts} 次，没有进展。你可以在 GitHub 上合并，或告诉智能体是什么在阻碍。",
  "status.coding.ask.draft":
    "{pullRequests} 仍是草稿。主机唤醒了智能体 {attempts} 次，没有进展。请告诉它还缺什么，或在 GitHub 上把拉取请求标记为就绪。",
  "status.coding.ask.checksFailed":
    "{pullRequests} 的检查失败，智能体尝试 {attempts} 次仍未修复。请告诉它如何继续，或在 GitHub 上修复检查。",
  "status.coding.ask.conflict":
    "{pullRequests} 有合并冲突，智能体尝试 {attempts} 次仍未解决。请告诉它保留哪些更改，或在 GitHub 上解决。",
  "status.coding.ask.changesRequested":
    "审阅者要求修改 {pullRequests}，智能体尝试 {attempts} 次没有进展。请告诉它如何回应审阅。",
  "status.coding.ask.closed":
    "{pullRequests} 未合并就已关闭。请在 GitHub 上重新打开，让智能体新开一个，或取消这项工作。",
  "status.coding.ask.wrongBase":
    "{pullRequests} 的目标不是{base}，所以工作还不在那里。请告诉智能体工作应该在哪个分支。",
  "status.coding.ask.waitingChecks":
    "超过 {hours} 小时后，GitHub 仍在等待 {pullRequests} 的检查。请在 GitHub 上查看检查，或告诉智能体该做什么。",
  "status.coding.ask.waitingReview":
    "GitHub 需要批准的审阅才能合并 {pullRequests}。智能体不能批准自己的工作。请在 GitHub 上批准，主机会继续，无需在这里回答。",
  "status.coding.ask.githubUnreadable":
    "主机有 {minutes} 分钟无法在 GitHub 上读取 {pullRequests}。请检查 GitHub 是否已连接并能打开此仓库。主机会自动重试。",
  "status.coding.ask.deployment":
    "{pullRequests} 的代码已合并，但没有证据表明已部署。请检查正在运行的版本，然后在这里回答。",
  "status.coding.ask.report":
    "GitHub 上的工作已完成：{pullRequests}。智能体没有向你报告结果。请再问一次，或关闭这项工作。",
  "status.coding.ask.tooManyTurns":
    "自你上一条消息以来，主机唤醒了智能体 {attempts} 次，工作仍未完成。目前缺少：{pullRequests}。请告诉智能体如何继续，或取消这项工作。",
  "status.coding.answer.tryAgain": "重试",
  "status.coding.answer.checkAgain": "再次检查",
  "status.coding.answer.leaveOpen": "保持拉取请求打开",
  "status.coding.answer.cancel": "取消这项工作",
  "status.coding.answer.itIsLive": "已上线",
  "status.coding.answer.markDone": "将这项工作标为完成并关闭",
  "status.coding.value.defaultBranch": "默认分支",
  "status.coding.value.noPullRequest": "拉取请求",
} as const satisfies PartialTranslation<typeof source>;
