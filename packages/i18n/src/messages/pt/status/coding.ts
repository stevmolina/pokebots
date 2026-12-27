import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Acompanhamento de código",
  "status.coding.ask.noPullRequest":
    "O agente parou, mas não há pull request para este trabalho. O host o acordou {attempts} vezes sem progresso. Diga a ele o que fazer agora ou cancele o trabalho.",
  "status.coding.ask.notMerged":
    "{pullRequests} não foi mesclado em {base}. O host acordou o agente {attempts} vezes sem progresso. Você pode mesclar no GitHub ou dizer ao agente o que está bloqueando.",
  "status.coding.ask.draft":
    "{pullRequests} ainda é um rascunho. O host acordou o agente {attempts} vezes sem progresso. Diga a ele o que falta ou marque o pull request como pronto no GitHub.",
  "status.coding.ask.checksFailed":
    "As verificações de {pullRequests} falham, e o agente não conseguiu corrigi-las em {attempts} tentativas. Diga a ele como continuar ou corrija as verificações no GitHub.",
  "status.coding.ask.conflict":
    "{pullRequests} tem conflitos de merge, e o agente não conseguiu resolvê-los em {attempts} tentativas. Diga a ele quais alterações manter ou resolva-os no GitHub.",
  "status.coding.ask.changesRequested":
    "Um revisor pediu alterações em {pullRequests}, e o agente não avançou em {attempts} tentativas. Diga a ele como responder à revisão.",
  "status.coding.ask.closed":
    "{pullRequests} foi fechado sem merge. Reabra-o no GitHub, peça ao agente para abrir um novo ou cancele o trabalho.",
  "status.coding.ask.wrongBase":
    "{pullRequests} não vai para {base}, então o trabalho ainda não está lá. Diga ao agente qual branch deve ter o trabalho.",
  "status.coding.ask.waitingChecks":
    "O GitHub ainda espera as verificações de {pullRequests} depois de mais de {hours} horas. Veja as verificações no GitHub ou diga ao agente o que fazer.",
  "status.coding.ask.waitingReview":
    "O GitHub precisa de uma revisão de aprovação antes de mesclar {pullRequests}. O agente não pode aprovar o próprio trabalho. Aprove no GitHub, e o host continua sem uma resposta aqui.",
  "status.coding.ask.githubUnreadable":
    "O host não conseguiu ler {pullRequests} no GitHub por {minutes} minutos. Verifique se o GitHub está conectado e pode abrir este repositório. O host tenta de novo sozinho.",
  "status.coding.ask.deployment":
    "O código de {pullRequests} foi mesclado, mas nada comprova que ele foi implantado. Verifique a versão em execução e responda aqui.",
  "status.coding.ask.report":
    "O trabalho está concluído no GitHub: {pullRequests}. O agente não informou o resultado a você. Pergunte de novo ou encerre este trabalho.",
  "status.coding.ask.tooManyTurns":
    "O host acordou o agente {attempts} vezes desde a sua última mensagem, e o trabalho ainda não está concluído. Falta agora: {pullRequests}. Diga ao agente como continuar ou cancele o trabalho.",
  "status.coding.answer.tryAgain": "Tentar novamente",
  "status.coding.answer.checkAgain": "Verificar novamente",
  "status.coding.answer.leaveOpen": "Deixar o pull request aberto",
  "status.coding.answer.cancel": "Cancelar este trabalho",
  "status.coding.answer.itIsLive": "Já está no ar",
  "status.coding.answer.markDone": "Encerrar este trabalho como concluído",
  "status.coding.value.defaultBranch": "a branch padrão",
  "status.coding.value.noPullRequest": "um pull request",
} as const satisfies PartialTranslation<typeof source>;
