import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "Esta versão do Pokebots não tem um GitHub App.",
  "error.connector.githubDenied": "O login no GitHub foi recusado.",
  "error.connector.githubCodeExpired": "O código do GitHub expirou. Conecte o GitHub novamente.",
  "error.connector.githubDeviceFlowDisabled": "O GitHub App não permite login por dispositivo.",
  "error.connector.githubClientUnknown": "O GitHub não reconhece o Client ID deste GitHub App.",
  "error.connector.githubUnexpected": "O GitHub enviou uma resposta inesperada: {detail}",
  "error.connector.githubUnreachable": "O Pokebots não consegue acessar o GitHub: {detail}",
  "error.connector.githubExpired": "A conexão com o GitHub expirou. Conecte o GitHub novamente.",
  "error.connector.githubFileUnreadable": "O arquivo de conexão com o GitHub não pode ser lido.",
  "error.connector.githubFileTooLarge": "O arquivo de conexão com o GitHub é muito grande.",
  "error.connector.agentComputerMemberSignInNeeded":
    "O Agent Computer não está conectado. Peça ao proprietário do servidor ou a um administrador para entrar no Pokebots ou adicionar uma chave de API em Configurações do servidor > Computadores na nuvem.",
  "error.connector.agentComputerSignInNeeded":
    "O Agent Computer não está conectado. Entre no Pokebots ou adicione uma chave de API em Configurações do servidor > Computadores na nuvem.",
  "error.connector.onePasswordCliMissing":
    "O Pokebots não encontrou a CLI do 1Password. Instale-a e ative a integração no app do 1Password, ou use um token de conta de serviço.",
  "error.connector.onePasswordCliInstallFailed":
    "O Pokebots não conseguiu instalar a CLI do 1Password. Verifique a conexão com a internet e tente novamente.",
  "error.connector.onePasswordCliSignedOut":
    "A CLI do 1Password não está conectada. Ative a integração no app do 1Password e conecte novamente.",
  "error.connector.onePasswordAppUnreachable":
    "O Pokebots não consegue acessar o app do 1Password. Abra o 1Password e desbloqueie-o. Em Ajustes > Desenvolvedor, confira se “Integrar com a CLI do 1Password” está ativado. Depois tente novamente.",
  "error.connector.onePasswordCliFailed": "A CLI do 1Password falhou: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Sua conta do 1Password não permite que você crie o cofre compartilhado nem uma conta de serviço. Peça essa permissão a um proprietário ou administrador da conta, ou peça um token de conta de serviço e clique em “Usar token”.",
  "error.connector.onePasswordUnexpected": "O 1Password enviou uma resposta inesperada: {detail}",
  "error.connector.onePasswordTokenRejected": "O 1Password não aceitou o token da conta de serviço.",
  "error.connector.onePasswordUnreachable":
    "O Pokebots não conseguiu se conectar ao 1Password. Verifique a conexão com a internet e tente novamente.",
  "error.connector.onePasswordRateLimited":
    "O 1Password recebeu solicitações demais. Aguarde alguns minutos e tente novamente.",
  "error.connector.onePasswordNoVault":
    "A conta de serviço não consegue ler nenhum cofre. Dê acesso a um cofre e tente novamente.",
  "error.connector.onePasswordFileUnreadable": "O arquivo de conexão com o 1Password não pode ser lido.",
  "error.connector.onePasswordFileTooLarge": "O arquivo de conexão com o 1Password é muito grande.",
  "error.connector.onePasswordMachineNeedsConnection": "Conecte o 1Password neste computador primeiro.",
  "error.connector.onePasswordMachineChooseAccount":
    "A CLI do 1Password está conectada a mais de uma conta. Desconecte o 1Password neste computador, conecte de novo com a CLI e escolha uma conta.",
  "error.connector.onePasswordMachineUnreachable":
    "O Pokebots não consegue acessar o servidor. Verifique se ele está online e tente de novo.",
  "error.connector.onePasswordMachineNotConnected": "O servidor não se conectou ao 1Password.",
  "error.connector.bitwardenFailed":
    "Não foi possível ler o Bitwarden. Instale a CLI bw, entre, desbloqueie e crie uma pasta chamada Shared with Pokebots. Conecte com uma nova chave de sessão.",
  "error.connector.bitwardenCliMissing":
    "O Pokebots não encontra a CLI do Bitwarden. Instale o bw, confirme que ele funciona em um novo terminal e conecte novamente.",
  "error.connector.bitwardenFolderMissing":
    "O Bitwarden precisa ter exatamente uma pasta chamada Shared with Pokebots. Crie a pasta ou remova a pasta extra e conecte novamente.",
  "error.connector.bitwardenHostInput":
    "Informe um endereço de servidor HTTPS, o client_id e o client_secret da chave de API e a senha mestra.",
  "error.connector.bitwardenHostFailed":
    "Não foi possível abrir o Bitwarden neste servidor. Verifique o endereço do servidor, a chave de API e a senha mestra, e confirme que uma pasta se chama Shared with Pokebots. Depois, conecte de novo.",
  "error.connector.bitwardenCliInstallFailed":
    "Não foi possível instalar a CLI do Bitwarden neste servidor. Verifique a conexão de rede dele e conecte de novo.",
  "error.connector.bitwardenFileUnreadable": "O arquivo de conexão do Bitwarden não pode ser lido.",
  "error.connector.passwordManagerUnknown": "O Pokebots não conhece este gestor de senhas.",
  "error.connector.passwordManagerMethod": "Este gestor de senhas não pode se conectar desta forma.",
  "error.connector.passwordManagerNoSignIn": "Nenhuma página de login está aberta. Conecte novamente.",
  "error.connector.protonPassFailed": "Não foi possível conectar o Proton Pass. Conecte novamente.",
  "error.connector.protonPassCliInstallFailed":
    "Não foi possível instalar a CLI do Proton Pass. Verifique a conexão de rede e conecte novamente.",
  "error.connector.protonPassPlan":
    "Seu plano Proton não permite a CLI do Proton Pass. Mude o plano e conecte novamente.",
  "error.connector.protonPassPlanMissing":
    "Seu plano Proton não inclui a CLI do Proton Pass. Ela precisa de um plano do Proton que inclua o Pass Plus. Mude o plano e conecte novamente.",
  "error.connector.protonPassExpired": "O acesso ao Proton Pass terminou. Conecte novamente.",
  "error.connector.protonPassKeyInvalid": "Insira uma chave de acesso do Proton Pass que comece com pst_.",
  "error.connector.protonPassExtraPassword": "A senha adicional não está correta. Insira-a novamente.",
  "error.connector.protonPassExtraPasswordNotAsked": "O Proton Pass não pediu uma senha adicional.",
  "error.connector.protonPassFileUnreadable": "O arquivo de conexão do Proton Pass não pode ser lido.",
  "error.connector.protonPassSignInTimeout": "O login no Proton demorou demais. Conecte novamente.",
  "error.connector.protonPassSetupFailed":
    "Não foi possível criar o cofre Shared with Pokebots ou a chave de acesso dele no Proton Pass. Conecte novamente.",
  "error.connector.keeperFailed": "Não foi possível conectar o Keeper. Conecte novamente.",
  "error.connector.keeperCliInstallFailed":
    "Não foi possível instalar o Keeper Commander. Verifique a conexão de rede e conecte novamente.",
  "error.connector.keeperPassword": "O e-mail ou a senha mestra não está correto.",
  "error.connector.keeperCode": "O código não está correto. Digite-o novamente.",
  "error.connector.keeperCodeNotAsked": "O Keeper não pediu um código.",
  "error.connector.keeperNotApproved": "O Keeper ainda não aprovou este dispositivo. Aprove-o e selecione Continuar.",
  "error.connector.keeperExpired": "A sessão do Keeper neste computador terminou. Conecte novamente.",
  "error.connector.keeperPlan":
    "Seu administrador do Keeper não permite o Keeper Commander nesta conta. Peça que ele permita e conecte novamente.",
  "error.connector.keeperSso": "Contas do Keeper que entram com SSO ainda não podem ser conectadas.",
  "error.connector.keeperTwoFactorUnsupported":
    "O método de duas etapas desta conta não aceita um código digitado. Adicione um app autenticador ou mensagens de texto no Keeper e conecte novamente.",
  "error.connector.keeperLocked":
    "O Keeper bloqueou esta conta ou este dispositivo. Abra o Keeper para desbloqueá-lo e conecte novamente.",
  "error.connector.keeperThrottled":
    "O Keeper pede para esperar alguns minutos antes do próximo login. Conecte de novo mais tarde.",
  "error.connector.keeperPersistentLogin":
    'O administrador do Keeper desativou "Stay logged in", que o Pokebots precisa. Peça para permitir e conecte de novo.',
  "error.connector.keeperSignInTimeout": "O login no Keeper demorou demais. Conecte novamente.",
  "error.connector.keeperFileUnreadable": "O arquivo de conexão do Keeper não pode ser lido.",
  "error.connector.keeperKsmToken":
    "Isto não é um token de acesso único do Keeper Secrets Manager. Crie um token novo para esta máquina e cole-o.",
  "error.connector.keeperKsmTokenRejected":
    "O Keeper não aceitou o token de acesso único. Um token funciona uma vez e expira após 60 minutos. Crie um token novo para esta máquina.",
  "error.connector.keeperKsmRevoked":
    "O Keeper Secrets Manager removeu o acesso desta máquina. Crie um token novo para ela no computador que configurou o Keeper.",
  "error.connector.keeperKsmFailed": "O Keeper Secrets Manager não respondeu. Tente novamente mais tarde.",
  "error.connector.keeperKsmOff":
    "O Keeper Secrets Manager não está ativo nesta conta. Um administrador do Keeper ativa o complemento Secrets Manager no Admin Console. Depois tente novamente.",
  "error.connector.keeperKsmPrivateFolder":
    "Seu cofre tem uma pasta privada chamada “{folder}”. Renomeie-a e tente novamente: o Pokebots cria uma pasta compartilhada com esse nome.",
  "error.connector.keeperAccountNeeded": "Primeiro entre no Keeper com sua conta neste computador.",
} as const satisfies PartialTranslation<typeof source>;
