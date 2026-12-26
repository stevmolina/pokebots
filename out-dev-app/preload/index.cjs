let electron = require("electron");
// packages/contracts/src/input-limits.ts
var INPUT_LIMITS = {
	identifier: 128,
	vaultLoginId: 520,
	email: 254,
	accountName: 120,
	profileNameMin: 3,
	profileName: 20,
	serverNameMin: 6,
	serverName: 32,
	inviteUrl: 4096,
	hostname: 253,
	browserUrl: 8192,
	avatarUrl: 2048,
	browserActionText: 5e4,
	agentName: 80,
	modelName: 160,
	serviceTier: 64,
	agentTitle: 120,
	agentDescription: 2e3,
	storedChannelInstructions: 32e3,
	agentInstructionsFile: 32e3,
	agentMemories: 64,
	agentSkills: 32,
	sharedTables: 64,
	sharedTableName: 64,
	channelMemories: 32,
	messagingMemories: 32,
	agentMemoryText: 500,
	agentRoutines: 64,
	routineName: 80,
	routineInstruction: 1e5,
	routineRunsPage: 100,
	routineFlowLinks: 50,
	workflowNodes: 200,
	workflowEdges: 400,
	workflowNodeFields: 32,
	workflowNodeText: 2e4,
	workflowStrokes: 500,
	workflowStrokePoints: 2e3,
	workflowTitle: 160,
	workflowGraphBytes: 1048576,
	workflowRunsPage: 50,
	workflowStepInput: 32e3,
	workflowWebhookPayload: 64e3,
	routineFailureReason: 500,
	agentWaits: 20,
	agentWaitNote: 500,
	agentTasks: 50,
	agentTaskTitle: 120,
	agentTaskProgress: 500,
	agentTaskError: 2e3,
	automationPayload: 4e3,
	routineCalendarDays: 44,
	routineCron: 255,
	messageText: 1e5,
	pastedText: 4e3,
	directMessageText: 2e4,
	sideQuestionTurns: 20,
	sideQuestionAnswer: 32e3,
	/** The start of each earlier side question and answer that the prompt reads. */
	sideQuestionEarlierText: 4e3,
	promptQuestions: 32,
	promptOptions: 5,
	promptHeader: 120,
	promptQuestion: 2e3,
	promptOptionLabel: 120,
	promptOptionDescription: 2e3,
	promptAnswersPerQuestion: 32,
	promptAnswerText: 1e5,
	promptAnswersTotalText: 1e5,
	attachments: 10,
	draftAttachments: 50,
	messageRecipients: 32,
	queueReorder: 100,
	attachmentName: 255,
	mimeType: 255,
	path: 4096,
	agents: 100,
	sidebarSections: 100,
	sidebarSectionName: 40,
	browserTabs: 25,
	browserCoordinate: 1e5,
	browserDimension: 16384,
	mcpServers: 100,
	mcpServerName: 80,
	mcpCommand: 4096,
	mcpArgs: 64,
	mcpArgValue: 4096,
	mcpEnvVariables: 64,
	mcpEnvName: 255,
	mcpEnvValue: 8192,
	mcpHeaders: 32,
	mcpHeaderValue: 8192,
	mcpUrl: 2048,
	mcpToolCount: 1e4,
	mcpErrorText: 2e3,
	mcpClientId: 1024,
	mcpClientSecret: 4096,
	mcpScope: 2048,
	signInRelayAddress: 8192,
	teamMembers: 100,
	activeInvites: 100,
	maxPermanentInvites: 5,
	sessionsPerMember: 10
};
var ATTACHMENT_LIMITS = {
	fileBytes: 104857600,
	totalBytes: 262144e3
};
// packages/contracts/src/runtime-values.ts
function runtimeTag(value) {
	return Object.prototype.toString.call(value);
}
function isUnboxedPrimitive(value) {
	return Object(value) !== value;
}
function isString(value) {
	return isUnboxedPrimitive(value) && runtimeTag(value) === "[object String]";
}
function isNumber(value) {
	return isUnboxedPrimitive(value) && runtimeTag(value) === "[object Number]";
}
function isBoolean(value) {
	return isUnboxedPrimitive(value) && runtimeTag(value) === "[object Boolean]";
}
function isFunction(value) {
	return value instanceof Function;
}
function isObjectValue(value) {
	return value === null || Object(value) === value && !isFunction(value);
}
function isDynamicRecord(value) {
	return value !== null && isObjectValue(value) && !Array.isArray(value);
}
/** A string that parses as an `https:` URL. */
function isHttpsUrl(value) {
	if (!isString(value)) return false;
	try {
		return new URL(value).protocol === "https:";
	} catch {
		return false;
	}
}
function isOneOf$1(values, value) {
	return values.some((candidate) => candidate === value);
}
// packages/contracts/src/agent-providers.ts
/**
* The coding agents OpenBot can drive, and everything about one that is the same wherever it is
* named. A provider used to be written out by hand about twenty times - five copies of the same
* literal chain, four renderer lists, a preload destructure that threw on an id it did not know,
* an analytics regex - so adding one meant finding every copy, and missing one was silent.
*
* This is the list. A new provider is one row here plus one driver in
* `src/backend/provider-drivers.ts`: the row carries the identity, the driver carries the
* behaviour. Contracts owns the row because it is the only package the renderer, the main process,
* the backend, the preload bridge, mobile and the account Worker all reach.
*
* Deliberately not here: the frozen Team API validators in `team-protocol/v1.ts` and the shipped
* SQL `CHECK` lists, which are released vocabulary and must never move when this table moves; and
* the per-provider argv, palette tokens and runtime-lock schemas, which belong to the driver, the
* stylesheet and the lock file.
*/
var AGENT_PROVIDERS = [
	"codex",
	"claude",
	"grok",
	"opencode",
	"antigravity",
	"cursor",
	"cline",
	"pi",
	"muse",
	"inception",
	"deepseek",
	"openrouter",
	"hermes",
	"acp",
	"kimi",
	"devin",
	"copilot",
	"mistral"
];
function isAgentProvider(value) {
	return isOneOf$1(AGENT_PROVIDERS, value);
}
/** The form of every provider id, including one that a newer host adds. */
var PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
function isForeignProviderId(value) {
	return isString(value) && PROVIDER_ID_PATTERN.test(value) && !isAgentProvider(value);
}
function isAgentProviderRef(value) {
	return isAgentProvider(value) || isForeignProviderId(value);
}
/**
* `satisfies Record<AgentProviderId, …>` is the coverage check: an id added to the union without a
* row here is a `TS2741` naming the id, before anything runs and with no test to keep in step.
*/
var AGENT_PROVIDER_DESCRIPTOR_TABLE = {
	codex: {
		id: "codex",
		displayName: "ChatGPT",
		cliName: "Codex CLI",
		onboardingDescription: "Included with Pokebots",
		signInMessage: "Connect ChatGPT to continue.",
		installGuideLink: null,
		defaultModel: "gpt-6-luna",
		legacyModelPrefix: null,
		authKind: "chatgpt",
		pickerOrder: 1,
		localCodeSignIn: "device",
		accountCodeSignIn: "device",
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "command-sandbox",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	claude: {
		id: "claude",
		displayName: "Claude",
		cliName: "Claude Code",
		onboardingDescription: "Included with Pokebots",
		signInMessage: "Connect Claude to continue.",
		installGuideLink: "claude-install",
		defaultModel: "claude-haiku-5-5",
		legacyModelPrefix: "claude-",
		authKind: "claude",
		pickerOrder: 0,
		localCodeSignIn: "paste",
		accountCodeSignIn: "paste",
		signInPageEnd: "callback",
		skillFolders: [".claude/skills"],
		homeSkills: "plugin",
		workspaceInstructionFiles: ["CLAUDE.md"],
		workspaceEnforcement: "tool-sandbox",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: false,
		foldersInFullAccess: false
	},
	grok: {
		id: "grok",
		displayName: "Grok",
		cliName: "Grok CLI",
		onboardingDescription: "Included with Pokebots",
		signInMessage: "Run `grok login` or set XAI_API_KEY to use Grok.",
		installGuideLink: null,
		defaultModel: "grok-4.7",
		legacyModelPrefix: "grok-",
		authKind: "grok",
		pickerOrder: 2,
		localCodeSignIn: "device",
		accountCodeSignIn: "device",
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: [],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	opencode: {
		id: "opencode",
		displayName: "OpenCode",
		cliName: "OpenCode CLI",
		onboardingDescription: "Free models, no account needed",
		signInMessage: "OpenCode listed no model. Add an OpenCode Go key to continue.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "opencode",
		pickerOrder: 3,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [
			".opencode/skills",
			".agents/skills",
			".claude/skills"
		],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	antigravity: {
		id: "antigravity",
		displayName: "Gemini",
		cliName: "Antigravity CLI",
		onboardingDescription: "Google AI Pro or Ultra plan",
		signInMessage: "Sign in with Google to use Gemini.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "antigravity",
		pickerOrder: 4,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [".gemini/skills", ".agents/skills"],
		homeSkills: "instructions",
		workspaceInstructionFiles: [],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: true
	},
	cursor: {
		id: "cursor",
		displayName: "Cursor",
		cliName: "Cursor CLI",
		onboardingDescription: "Cursor plan or API key",
		signInMessage: "Sign in with Cursor or set CURSOR_API_KEY to use Cursor.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "cursor",
		accountSignIn: "key",
		pickerOrder: 5,
		localCodeSignIn: "device",
		signInPageEnd: "callback",
		skillFolders: [
			".cursor/skills",
			".claude/skills",
			".agents/skills"
		],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "deferred",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	cline: {
		id: "cline",
		displayName: "Cline",
		cliName: "Cline CLI",
		onboardingDescription: "Free models with a Cline account",
		signInMessage: "Sign in with Cline or set CLINE_API_KEY to use Cline.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "cline",
		pickerOrder: 6,
		localCodeSignIn: "device",
		signInPageEnd: "callback",
		skillFolders: [
			".cline/skills",
			".clinerules/skills",
			".agents/skills"
		],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "confined-process",
		steer: "deferred",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	kimi: {
		id: "kimi",
		displayName: "Kimi",
		cliName: "Kimi Code CLI",
		onboardingDescription: "Kimi models with a Kimi Code account",
		signInMessage: "Sign in with Kimi to use Kimi.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "kimi",
		pickerOrder: 7,
		localCodeSignIn: "device",
		signInPageEnd: "page",
		mainlandChinaSignInSite: "kimi.com",
		skillFolders: [
			".kimi/skills",
			".claude/skills",
			".codex/skills",
			".agents/skills"
		],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "confined-process",
		steer: "deferred",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	devin: {
		id: "devin",
		displayName: "Devin",
		cliName: "Devin CLI",
		onboardingDescription: "Many models with a Devin account",
		signInMessage: "Sign in with Devin to use Devin.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "devin",
		pickerOrder: 8,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [
			".devin/skills",
			".claude/skills",
			".agents/skills"
		],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	copilot: {
		id: "copilot",
		displayName: "GitHub Copilot",
		cliName: "GitHub Copilot CLI",
		onboardingDescription: "Many models with a Copilot plan",
		signInMessage: "Sign in with GitHub or set COPILOT_GITHUB_TOKEN to use GitHub Copilot.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "copilot",
		pickerOrder: 9,
		localCodeSignIn: "device",
		signInPageEnd: "callback",
		skillFolders: [
			".github/skills",
			".agents/skills",
			".claude/skills"
		],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "deferred",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	mistral: {
		id: "mistral",
		displayName: "Mistral",
		cliName: "Mistral Vibe",
		onboardingDescription: "Mistral models with a Mistral account",
		signInMessage: "Sign in with Mistral or set MISTRAL_API_KEY to use Mistral.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "mistral",
		pickerOrder: 10,
		localCodeSignIn: null,
		signInPageEnd: "page",
		skillFolders: [".vibe/skills", ".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "confined-process",
		steer: "deferred",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	pi: {
		id: "pi",
		displayName: "Pi",
		cliName: "Pi CLI",
		onboardingDescription: "Included with Pokebots",
		signInMessage: "Use /login in Pi on the host computer. Close Pi when sign-in is complete.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "pi",
		pickerOrder: 11,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	muse: {
		id: "muse",
		displayName: "Muse",
		cliName: "Muse CLI",
		onboardingDescription: "Included with Pokebots",
		signInMessage: "Sign in to Muse on the host computer to continue.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "muse",
		pickerOrder: 12,
		localCodeSignIn: "device",
		signInPageEnd: "page",
		skillFolders: [".agents/skills"],
		homeSkills: "instructions",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: true,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	inception: {
		id: "inception",
		displayName: "Inception",
		cliName: "Pi CLI",
		onboardingDescription: "Mercury models with an Inception API key",
		signInMessage: "Add an Inception API key to continue.",
		installGuideLink: null,
		defaultModel: "mercury-3",
		legacyModelPrefix: null,
		authKind: "inception",
		pickerOrder: 13,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	deepseek: {
		id: "deepseek",
		displayName: "DeepSeek",
		cliName: "Pi CLI",
		onboardingDescription: "DeepSeek models with a DeepSeek API key",
		signInMessage: "Add a DeepSeek API key to continue.",
		installGuideLink: null,
		defaultModel: "deepseek-v4-pro",
		legacyModelPrefix: null,
		authKind: "deepseek",
		pickerOrder: 14,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	openrouter: {
		id: "openrouter",
		displayName: "OpenRouter",
		cliName: "Pi CLI",
		onboardingDescription: "Many models with an OpenRouter API key",
		signInMessage: "Add an OpenRouter API key to continue.",
		installGuideLink: null,
		defaultModel: "anthropic/claude-sonnet-5.5",
		legacyModelPrefix: null,
		authKind: "openrouter",
		pickerOrder: 15,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "native",
		workspaceInstructionFiles: ["AGENTS.md", "CLAUDE.md"],
		workspaceEnforcement: "confined-process",
		steer: "native",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	hermes: {
		id: "hermes",
		displayName: "Hermes",
		cliName: "Hermes Agent",
		onboardingDescription: "Nous Portal plan or your Hermes setup",
		signInMessage: "Sign in with Nous Portal or run `hermes setup` to use Hermes.",
		installGuideLink: "hermes-install",
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "hermes",
		pickerOrder: 16,
		localCodeSignIn: "device",
		signInPageEnd: "page",
		skillFolders: [".agents/skills"],
		homeSkills: "instructions",
		workspaceInstructionFiles: ["AGENTS.md"],
		workspaceEnforcement: "confined-process",
		steer: "deferred",
		concurrentTurns: true,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	},
	acp: {
		id: "acp",
		displayName: "Custom agent",
		cliName: "ACP agent",
		onboardingDescription: "An agent you run by command",
		signInMessage: "Sign in with the agent's own command, then try again.",
		installGuideLink: null,
		defaultModel: "",
		legacyModelPrefix: null,
		authKind: "acp",
		pickerOrder: 7,
		localCodeSignIn: null,
		signInPageEnd: "callback",
		skillFolders: [".agents/skills"],
		homeSkills: "instructions",
		workspaceInstructionFiles: [],
		workspaceEnforcement: "confined-process",
		steer: "reported",
		concurrentTurns: false,
		reportsUsage: false,
		approvalsInFullAccess: true,
		foldersInFullAccess: false
	}
};
AGENT_PROVIDERS.map((provider) => AGENT_PROVIDER_DESCRIPTOR_TABLE[provider]).filter((descriptor) => descriptor.id !== "acp").sort((left, right) => left.pickerOrder - right.pickerOrder).map((descriptor) => descriptor.id);
/**
* The providers whose CLI OpenBot downloads and pins itself, as a literal tuple rather than a
* filter over the descriptors: `ManagedProviderId` is what makes `ProviderRuntimeSnapshot.providers`
* a total record, so every reader gets a status without a guard, and a managed provider that has no
* runtime entry is a compile error instead of an empty download card.
*/
var MANAGED_RUNTIME_PROVIDERS = [
	"codex",
	"claude",
	"grok",
	"opencode",
	"antigravity",
	"cursor",
	"cline",
	"kimi",
	"devin",
	"copilot",
	"mistral",
	"pi",
	"muse"
];
/**
* A custom agent id: the first segment of its model ids. No `_`, which `isAgentModel` refuses, and
* no `/`, which separates the agent from its model.
*/
var CUSTOM_AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
/**
* The ids no custom agent could have when custom agents shipped: a provider id or `custom` would read
* as another provider's model. Frozen: a provider added later is refused only for a new agent
* (`isNewCustomAgentId`), so an agent saved under that name before the upgrade stays readable,
* routable and removable.
*/
var AGENT_IDS_RESERVED_AT_RELEASE = [
	"codex",
	"claude",
	"grok",
	"opencode",
	"antigravity",
	"acp",
	"custom"
];
/** A saved custom agent id: what the list decoders, a delete and the model router accept. */
function isCustomAgentId(value) {
	return CUSTOM_AGENT_ID_PATTERN.test(value) && !isOneOf$1(AGENT_IDS_RESERVED_AT_RELEASE, value);
}
/** The id of an agent to save or of a found agent. It must not be the name of a built-in provider. */
function isNewCustomAgentId(value) {
	return isCustomAgentId(value) && !isAgentProvider(value);
}
// packages/contracts/src/ipc-bounded-values.ts
function isBoundedString(value, maximum) {
	return isString(value) && value.length <= maximum;
}
function isNullableBoundedString(value, maximum) {
	return value === null || isBoundedString(value, maximum);
}
function isIdentifier(value) {
	return isBoundedString(value, INPUT_LIMITS.identifier) && value.length > 0;
}
function isRequestId(value) {
	return isNumber(value) || isIdentifier(value);
}
function isFiniteNumber(value) {
	return isNumber(value) && Number.isFinite(value);
}
function integerInRange(value, minimum, maximum) {
	return isNumber(value) && Number.isInteger(value) && value >= minimum && value <= maximum;
}
// packages/contracts/src/ipc-acp-registry.ts
var ACP_REGISTRY_DISTRIBUTIONS = [
	"binary",
	"npx",
	"uvx"
];
function isAcpRegistryEntry(value) {
	return isDynamicRecord(value) && isBoundedString(value.id, 128) && isBoundedString(value.name, 160) && isBoundedString(value.version, 128) && isBoundedString(value.description, 4096) && isNullableBoundedString(value.website, 2048) && isNullableBoundedString(value.license, 128) && Array.isArray(value.distributions) && value.distributions.every((item) => isOneOf$1(ACP_REGISTRY_DISTRIBUTIONS, item)) && isNullableBoundedString(value.installedVersion, 128) && (value.customAgentId === null || typeof value.customAgentId === "string" && isCustomAgentId(value.customAgentId));
}
function isAcpRegistryInstallation(value) {
	return isDynamicRecord(value) && isBoundedString(value.registryId, 128) && typeof value.customAgentId === "string" && isCustomAgentId(value.customAgentId) && isBoundedString(value.version, 128) && isOneOf$1(ACP_REGISTRY_DISTRIBUTIONS, value.distribution);
}
function isAcpRegistryOperation(value) {
	return isDynamicRecord(value) && isBoundedString(value.registryId, 128) && (value.state === "installing" || value.state === "failed") && isNullableBoundedString(value.message, 2048);
}
// packages/contracts/src/ipc-custom-providers.ts
/**
* A custom provider is served by the OpenCode CLI, so its bounds are OpenCode's config shape rather
* than an OpenBot object: the id becomes a `provider` key, and `<id>/<model id>` becomes the model id
* OpenCode reports back. `INPUT_LIMITS` has no entry for a key or an endpoint because no other
* OpenBot payload has ever carried one.
*/
var CUSTOM_PROVIDER_LIMITS = {
	apiKey: 4096,
	baseUrl: 2048,
	models: 64,
	headers: 32,
	/**
	* The context window of one model, in tokens. OpenCode's own prompt and tools take about 12K
	* tokens, so a smaller window compacts on every turn.
	*/
	contextWindowMin: 1024,
	contextWindowMax: 1e8,
	/**
	* The largest completion of one model, in tokens. No model returns a million, so the ceiling only
	* stops a typo from reaching the endpoint as `max_completion_tokens`.
	*/
	maxOutputMin: 256,
	maxOutputMax: 1e6
};
/** A `provider` key in OpenCode's config, so lowercase and free of separators. */
var CUSTOM_PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
/** RFC 9110 field-name token characters. */
var CUSTOM_PROVIDER_HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
/** The providers that can run a custom endpoint. The first one is the default and the released one. */
var CUSTOM_PROVIDER_HARNESSES = ["opencode", "pi"];
function isCustomProviderHarness(value) {
	return isOneOf$1(CUSTOM_PROVIDER_HARNESSES, value);
}
/** The input kinds that a custom model can declare: the `modalities.input` values of OpenCode beside text. */
var CUSTOM_PROVIDER_INPUT_KINDS = ["image", "pdf"];
/** A list of input kinds, maybe empty, each one time, in `CUSTOM_PROVIDER_INPUT_KINDS` order. */
function isCustomProviderInputs(value) {
	return Array.isArray(value) && value.length === 0 || isOrderedSubset(CUSTOM_PROVIDER_INPUT_KINDS, value);
}
/**
* The efforts that a custom model can declare: the `reasoning_effort` values of OpenAI-compatible
* endpoints, and Pi's thinking levels, with `none` for Pi's `off`.
*/
var CUSTOM_PROVIDER_REASONING_EFFORTS = [
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max"
];
/** A non-empty list of efforts, each one time, in `CUSTOM_PROVIDER_REASONING_EFFORTS` order. */
function isCustomProviderReasoningEfforts(value) {
	return isOrderedSubset(CUSTOM_PROVIDER_REASONING_EFFORTS, value);
}
/** A non-empty list of known values, each one time, in the order of `known`. */
function isOrderedSubset(known, value) {
	if (!Array.isArray(value) || value.length === 0) return false;
	let previous = -1;
	for (const item of value) {
		const index = known.indexOf(item);
		if (index <= previous) return false;
		previous = index;
	}
	return true;
}
/** A context window that OpenCode can use for a model. */
function isCustomProviderContextWindow(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= CUSTOM_PROVIDER_LIMITS.contextWindowMin && value <= CUSTOM_PROVIDER_LIMITS.contextWindowMax;
}
/** A completion cap that OpenCode can use for a model. */
function isCustomProviderMaxOutput(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= CUSTOM_PROVIDER_LIMITS.maxOutputMin && value <= CUSTOM_PROVIDER_LIMITS.maxOutputMax;
}
/**
* Why a saved endpoint's models may not have appeared yet. One `opencode acp` process serves every
* OpenCode agent, and it reads the config only at spawn, so a change needs a respawn that OpenBot
* will not force through a turn in progress.
*/
var CUSTOM_PROVIDER_RESTARTS = [
	"restarted",
	"skipped-busy",
	"not-running"
];
/**
* The provider ids that no endpoint could have when endpoints shipped. A provider added later is
* refused only for a new endpoint (`isNewCustomProviderId`): an endpoint saved under that name
* before the upgrade must stay readable and removable, because one bad row empties the whole list.
*/
var RESERVED_AT_RELEASE = [
	"codex",
	"claude",
	"grok",
	"opencode"
];
/** A saved endpoint id: what the list decoders and a delete accept. */
function isCustomProviderId(value) {
	return isBoundedString(value, INPUT_LIMITS.identifier) && CUSTOM_PROVIDER_ID_PATTERN.test(value) && !isOneOf$1(RESERVED_AT_RELEASE, value);
}
/** The id of an endpoint to save. It must not be the name of a built-in provider. */
function isNewCustomProviderId(value) {
	return isCustomProviderId(value) && !isOneOf$1(AGENT_PROVIDERS, value);
}
/**
* Rejects a record that carries an `apiKey` key at all, not merely one whose key is a string. That
* makes "the renderer never sees the key" a fact the boundary checks rather than a habit the main
* process is trusted to keep, and it costs one assertion to prove. Like `isAgentModelOption`, it
* fails closed: one bad row empties the whole list rather than hiding itself.
*/
function isCustomProviderSummary(value) {
	return isDynamicRecord(value) && !("apiKey" in value) && !("headers" in value) && isCustomProviderId(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.baseUrl, CUSTOM_PROVIDER_LIMITS.baseUrl) && typeof value.hasApiKey === "boolean" && (value.headerNames === void 0 || isHeaderNames(value.headerNames)) && (value.harness === void 0 || isCustomProviderHarness(value.harness)) && Array.isArray(value.models) && value.models.length <= CUSTOM_PROVIDER_LIMITS.models && value.models.every(isCustomProviderModel);
}
function isHeaderNames(value) {
	return Array.isArray(value) && value.length <= CUSTOM_PROVIDER_LIMITS.headers && value.every((name) => isCustomProviderHeaderName(name) && name.length <= INPUT_LIMITS.identifier);
}
function isCustomProviderModel(value) {
	return isDynamicRecord(value) && isBoundedString(value.id, INPUT_LIMITS.identifier) && isBoundedString(value.name, INPUT_LIMITS.modelName) && (value.contextWindow === void 0 || isCustomProviderContextWindow(value.contextWindow)) && (value.maxOutput === void 0 || isCustomProviderMaxOutput(value.maxOutput)) && (value.reasoningEfforts === void 0 || isCustomProviderReasoningEfforts(value.reasoningEfforts)) && (value.inputs === void 0 || isCustomProviderInputs(value.inputs));
}
function isCustomProviderResult(value) {
	return isDynamicRecord(value) && Array.isArray(value.providers) && value.providers.every(isCustomProviderSummary) && isOneOf$1(CUSTOM_PROVIDER_RESTARTS, value.restart);
}
/** A header name is compared case-insensitively, the way HTTP does. */
function isCustomProviderHeaderName(value) {
	return isString(value) && value.length > 0 && CUSTOM_PROVIDER_HEADER_NAME_PATTERN.test(value);
}
// packages/contracts/src/ipc-custom-agents.ts
var CUSTOM_AGENT_LIMITS = {
	agents: 16,
	command: 1024,
	args: 32,
	arg: 1024,
	env: 16,
	envValue: 4096,
	capabilities: 32,
	checkModels: 256,
	usagePrompt: 256,
	usageAnswer: 4e3
};
/** A POSIX environment variable name. */
var CUSTOM_AGENT_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
function isArgs(value) {
	return Array.isArray(value) && value.length <= CUSTOM_AGENT_LIMITS.args && value.every((arg) => isBoundedString(arg, CUSTOM_AGENT_LIMITS.arg));
}
/** One line: the prompt goes to the agent as it is, so a line break would send a second instruction. */
function isCustomAgentUsagePrompt(value) {
	return isBoundedString(value, CUSTOM_AGENT_LIMITS.usagePrompt) && value.trim().length > 0 && !/[\0\r\n]/.test(value);
}
function isCustomAgentEnvName(value) {
	return isBoundedString(value, INPUT_LIMITS.identifier) && CUSTOM_AGENT_ENV_NAME_PATTERN.test(value);
}
/** Fails closed: a row with an `env`, `secret` or `value` key is refused, and so is the whole list. */
function isCustomAgentSummary(value) {
	return isDynamicRecord(value) && !("env" in value) && !("secret" in value) && !("value" in value) && isString(value.id) && isCustomAgentId(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.command, CUSTOM_AGENT_LIMITS.command) && isArgs(value.args) && Array.isArray(value.envNames) && value.envNames.length <= CUSTOM_AGENT_LIMITS.env && value.envNames.every(isCustomAgentEnvName) && (value.usagePrompt === void 0 || value.usagePrompt === null || isCustomAgentUsagePrompt(value.usagePrompt)) && isNullableBoundedString(value.resolvedCommand, CUSTOM_AGENT_LIMITS.command);
}
function isCustomAgentResult(value) {
	return isDynamicRecord(value) && Array.isArray(value.agents) && value.agents.length <= CUSTOM_AGENT_LIMITS.agents && value.agents.every(isCustomAgentSummary) && isOneOf$1(CUSTOM_PROVIDER_RESTARTS, value.restart);
}
function isCustomAgentUsage(value) {
	return isDynamicRecord(value) && isString(value.id) && isCustomAgentId(value.id) && isBoundedString(value.text, CUSTOM_AGENT_LIMITS.usageAnswer);
}
function isCustomAgentCheckResult(value) {
	return isDynamicRecord(value) && isBoundedString(value.agentName, INPUT_LIMITS.agentName) && isNullableBoundedString(value.version, 160) && typeof value.protocolVersion === "number" && Number.isInteger(value.protocolVersion) && Array.isArray(value.capabilities) && value.capabilities.length <= CUSTOM_AGENT_LIMITS.capabilities && value.capabilities.every((name) => isBoundedString(name, INPUT_LIMITS.identifier)) && Array.isArray(value.models) && value.models.length <= CUSTOM_AGENT_LIMITS.checkModels && value.models.every((name) => isBoundedString(name, INPUT_LIMITS.modelName));
}
function isDetectedAcpAgent(value) {
	return isDynamicRecord(value) && !("env" in value) && isString(value.id) && isNewCustomAgentId(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.command, CUSTOM_AGENT_LIMITS.command) && isArgs(value.args);
}
// packages/contracts/src/acp-registry-boundary.ts
function decodeRegistryEntries(value) {
	if (!Array.isArray(value) || value.length > 4096 || !value.every(isAcpRegistryEntry)) throw new Error("Invalid registry response.");
	return value;
}
function decodeRegistryInstallations(value) {
	if (!Array.isArray(value) || value.length > 4096 || !value.every(isAcpRegistryInstallation)) throw new Error("Invalid registry installations.");
	return value;
}
function decodeRegistryOperations(value) {
	if (!Array.isArray(value) || value.length > 4096 || !value.every(isAcpRegistryOperation)) throw new Error("Invalid registry operations.");
	return value;
}
function decodeRegistryInstallResult(value) {
	if (!isCustomAgentResult(value)) throw new Error("Invalid registry installation response.");
	return value;
}
// packages/contracts/src/ipc-agent-identity.ts
/** From the least reasoning to the most. Each provider lists the levels that a model takes. */
var AGENT_REASONING_EFFORTS = [
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
	"ultra"
];
/**
* The hues that released apps and Team API peers know. Do not change this list: released decoders
* refuse another value. A new agent colour is an `AvatarColor`, not a new hue.
*/
var AVATAR_HUES = [
	0,
	30,
	55,
	100,
	150,
	185,
	215,
	245,
	280,
	320
];
var AVATAR_COLOR_PATTERN = /^#[0-9a-f]{6}$/;
function isAvatarColor(value) {
	return isString(value) && AVATAR_COLOR_PATTERN.test(value);
}
function isAgentModel(value) {
	return isString(value) && value.length > 0 && value.length <= 160 && /^[A-Za-z0-9][A-Za-z0-9._:/[\],=-]*$/.test(value);
}
function isReasoningEffort(value) {
	return isOneOf$1(AGENT_REASONING_EFFORTS, value);
}
var AVATAR_SEED_PATTERN = /^[a-z0-9:-]{1,128}$/;
function isAvatarSeed(value) {
	return isString(value) && AVATAR_SEED_PATTERN.test(value);
}
function isAvatarHue(value) {
	return isOneOf$1(AVATAR_HUES, value);
}
/**
* How the model picker of a server lists a model. `new`: the model came out in the last days, and the
* picker labels it. `older`: the server shows a newer model in its place, so the picker folds it
* under Older models. Absent: a plain row.
*/
var AGENT_MODEL_LISTINGS = ["new", "older"];
function isAgentModelOption(value) {
	return isDynamicRecord(value) && isAgentProvider(value.provider) && hasAgentModelOptionFields(value);
}
function isClientAgentModelOption(value) {
	return isDynamicRecord(value) && isAgentProviderRef(value.provider) && hasAgentModelOptionFields(value);
}
function hasAgentModelOptionFields(value) {
	return isAgentModel(value.id) && isBoundedString(value.name, INPUT_LIMITS.modelName) && isBoundedString(value.description, INPUT_LIMITS.agentDescription) && isReasoningEffort(value.defaultReasoningEffort) && Array.isArray(value.supportedReasoningEfforts) && value.supportedReasoningEfforts.every(isReasoningEffort) && (value.reasoningEffortConfigurable === void 0 || isBoolean(value.reasoningEffortConfigurable)) && (value.fastServiceTier === void 0 || isBoundedString(value.fastServiceTier, INPUT_LIMITS.serviceTier)) && (value.ultrafastServiceTier === void 0 || isBoundedString(value.ultrafastServiceTier, INPUT_LIMITS.serviceTier)) && (value.listing === void 0 || isOneOf$1(AGENT_MODEL_LISTINGS, value.listing)) && (value.steersTurns === void 0 || isBoolean(value.steersTurns));
}
// packages/contracts/src/app-appearance.ts
/**
* The color scheme the user picks for the desktop app: follow the system, or always light or dark.
* The main process holds it, and each OpenBot window applies it. Visited websites and the native
* menus follow the computer, as they did before the choice existed, unless the window is transparent.
*
* The identifiers cross the IPC boundary and are saved as written. Add one, never rename one: a
* renamed identifier reads back as the default on the next launch. The order is the Settings order.
*/
var APP_APPEARANCES = [
	"system",
	"light",
	"dark"
];
/**
* The colors that a theme palette file gives. Each is a `#rrggbb` or `#rrggbbaa` hex color. The
* renderer makes the other tokens from them, over the light or dark palette that `scheme` names.
*
* The keys are the file format that other programs write, such as the Omarchy theme template. Add a
* key only as optional, and never rename one: a file that an older template wrote must still read.
*/
var APP_THEME_PALETTE_COLORS = [
	"canvas",
	"frame",
	"sidebar",
	"surface",
	"text",
	"textMuted",
	"border",
	"accent",
	"accentForeground",
	"success",
	"warning",
	"danger"
];
/** The same rule as an agent color, because the same color picker gives both. */
var isChatBackgroundColor = isAvatarColor;
/**
* 1 to 128 characters, with no control character and nothing that can end the quoted CSS string or
* the property: no quote, backslash, semicolon, brace or angle bracket. Font names do not use them.
*/
var APP_FONT_FAMILY_PATTERN = /^[^\p{Cc}"\\;{}<>]{1,128}$/u;
/** A font name that can go into a CSS font list. See `APP_FONT_FAMILY_PATTERN`. */
function isAppFontFamily(value) {
	return typeof value === "string" && value.trim() === value && APP_FONT_FAMILY_PATTERN.test(value);
}
/** The file name stem of a theme palette file, which is also its saved identifier. */
var APP_THEME_PALETTE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
/** `#rrggbb` or `#rrggbbaa`. Nothing else reaches a CSS property. */
var APP_THEME_PALETTE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/u;
function isAppAppearance(value) {
	return APP_APPEARANCES.some((appearance) => appearance === value);
}
function isAppThemePaletteId(value) {
	return typeof value === "string" && APP_THEME_PALETTE_ID_PATTERN.test(value);
}
/** A palette with a valid id, a light or dark scheme, a name, and a hex value for every color. */
function isAppThemePalette(value) {
	if (!isDynamicRecord(value)) return false;
	const { id, name, scheme, colors } = value;
	if (!isAppThemePaletteId(id) || typeof name !== "string" || scheme !== "light" && scheme !== "dark") return false;
	if (!isDynamicRecord(colors)) return false;
	return APP_THEME_PALETTE_COLORS.every((key) => {
		const color = colors[key];
		return typeof color === "string" && APP_THEME_PALETTE_COLOR_PATTERN.test(color);
	});
}
// packages/contracts/src/app-interface-size.ts
/**
* The size of the desktop interface, as a percent of the default: the zoom factor of the main
* window. Settings and the zoom shortcuts move through these steps, which are the browser zoom
* steps. The value crosses IPC and is saved as written, so remove a step only with a read that
* maps the old value to a near step.
*/
var APP_INTERFACE_SIZES = [
	67,
	75,
	80,
	90,
	100,
	110,
	125,
	150,
	175,
	200
];
function isAppInterfaceSize(value) {
	return isOneOf$1(APP_INTERFACE_SIZES, value);
}
// packages/contracts/src/app-language.ts
/**
* The language the app draws its interface in, and the identifiers a saved preference holds.
*
* `"system"` follows the language of the computer. It is the default, so a fresh install reads in
* the user's language before anyone opens Settings, and an explicit choice is only the override.
*
* The identifiers are BCP 47 tags and cross the IPC boundary as written. Add a language, never
* rename a tag: a renamed tag reads back as an unknown language on the next launch.
*/
var APP_LANGUAGES = [
	"system",
	"en",
	"ar",
	"de",
	"es",
	"fr",
	"he",
	"it",
	"ja",
	"ko",
	"nl",
	"pl",
	"pt",
	"ru",
	"tr",
	"zh"
];
function isAppLanguage(value) {
	return APP_LANGUAGES.some((language) => language === value);
}
// packages/contracts/src/app-logo-color.ts
/**
* The color the user picks for the OpenBot logo: the Dock or taskbar icon, the Dynamic Island and
* the logos in the app. Only a release build shows it. A dev or preview build keeps its own color,
* so two OpenBot apps that are open at the same time stay easy to tell apart.
*
* The identifiers cross the IPC boundary and are saved as written. Add a color, never rename one:
* a renamed identifier reads back as the default on the next launch. The order is the Settings
* order: the first row goes around the color wheel, and the second ends with the neutral colors.
*/
var APP_LOGO_COLORS = [
	"rose",
	"terracotta",
	"gold",
	"green",
	"blue",
	"lavender",
	"pink",
	"beige",
	"gray",
	"white"
];
function isAppLogoColor(value) {
	return APP_LOGO_COLORS.some((color) => color === value);
}
// packages/contracts/src/ipc-agent-access.ts
/** What a member can do with one agent. Each level includes the levels before it. */
var AGENT_ACCESS_LEVELS = [
	"none",
	"view",
	"chat",
	"manage"
];
var AGENT_LIMIT$2 = 1e3;
var MEMBER_LIMIT = 1e3;
function isRevision$2(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function isLevels$1(value) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	return entries.length <= AGENT_LIMIT$2 && entries.every(([agentId, level]) => isIdentifier(agentId) && isOneOf$1(AGENT_ACCESS_LEVELS, level));
}
function isRole(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, 100) && value.name.trim().length > 0 && isLevels$1(value.agents) && Array.isArray(value.memberIds) && value.memberIds.length <= MEMBER_LIMIT && value.memberIds.every(isIdentifier);
}
function isRoles(value) {
	return Array.isArray(value) && value.length <= 100 && value.every(isRole) && new Set(value.map((role) => role.id)).size === value.length;
}
function copyRole(role) {
	return {
		id: role.id,
		name: role.name.trim(),
		agents: { ...role.agents },
		memberIds: [...new Set(role.memberIds)]
	};
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeAgentAccessSnapshot(value) {
	if (!isDynamicRecord(value) || !isRevision$2(value.revision) || !isLevels$1(value.mine) || value.everyone !== void 0 && !isLevels$1(value.everyone) || value.roles !== void 0 && !isRoles(value.roles)) throw new Error("Invalid agent access.");
	return {
		revision: value.revision,
		mine: { ...value.mine },
		...value.everyone === void 0 ? {} : { everyone: { ...value.everyone } },
		...value.roles === void 0 ? {} : { roles: value.roles.map(copyRole) }
	};
}
// node_modules/emoji-regex/index.mjs
var emoji_regex_default = () => {
	return /[#*0-9]\uFE0F?\u20E3|[\xA9\xAE\u203C\u2049\u2122\u2139\u2194-\u2199\u21A9\u21AA\u231A\u231B\u2328\u23CF\u23ED-\u23EF\u23F1\u23F2\u23F8-\u23FA\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB\u25FC\u25FE\u2600-\u2604\u260E\u2611\u2614\u2615\u2618\u2620\u2622\u2623\u2626\u262A\u262E\u262F\u2638-\u263A\u2640\u2642\u2648-\u2653\u265F\u2660\u2663\u2665\u2666\u2668\u267B\u267E\u267F\u2692\u2694-\u2697\u2699\u269B\u269C\u26A0\u26A7\u26AA\u26B0\u26B1\u26BD\u26BE\u26C4\u26C8\u26CF\u26D1\u26E9\u26F0-\u26F5\u26F7\u26F8\u26FA\u2702\u2708\u2709\u270F\u2712\u2714\u2716\u271D\u2721\u2733\u2734\u2744\u2747\u2757\u2763\u27A1\u2934\u2935\u2B05-\u2B07\u2B1B\u2B1C\u2B55\u3030\u303D\u3297\u3299]\uFE0F?|[\u261D\u270C\u270D](?:\uD83C[\uDFFB-\uDFFF]|\uFE0F)?|[\u270A\u270B](?:\uD83C[\uDFFB-\uDFFF])?|[\u23E9-\u23EC\u23F0\u23F3\u25FD\u2693\u26A1\u26AB\u26C5\u26CE\u26D4\u26EA\u26FD\u2705\u2728\u274C\u274E\u2753-\u2755\u2795-\u2797\u27B0\u27BF\u2B50]|\u26D3\uFE0F?(?:\u200D\uD83D\uDCA5)?|\u26F9(?:\uD83C[\uDFFB-\uDFFF]|\uFE0F)?(?:\u200D[\u2640\u2642]\uFE0F?)?|\u2764\uFE0F?(?:\u200D(?:\uD83D\uDD25|\uD83E\uDE79))?|\uD83C(?:[\uDC04\uDD70\uDD71\uDD7E\uDD7F\uDE02\uDE37\uDF21\uDF24-\uDF2C\uDF36\uDF7D\uDF96\uDF97\uDF99-\uDF9B\uDF9E\uDF9F\uDFCD\uDFCE\uDFD4-\uDFDF\uDFF5\uDFF7]\uFE0F?|[\uDF85\uDFC2\uDFC7](?:\uD83C[\uDFFB-\uDFFF])?|[\uDFC4\uDFCA](?:\uD83C[\uDFFB-\uDFFF])?(?:\u200D[\u2640\u2642]\uFE0F?)?|[\uDFCB\uDFCC](?:\uD83C[\uDFFB-\uDFFF]|\uFE0F)?(?:\u200D[\u2640\u2642]\uFE0F?)?|[\uDCCF\uDD8E\uDD91-\uDD9A\uDE01\uDE1A\uDE2F\uDE32-\uDE36\uDE38-\uDE3A\uDE50\uDE51\uDF00-\uDF20\uDF2D-\uDF35\uDF37-\uDF43\uDF45-\uDF4A\uDF4C-\uDF7C\uDF7E-\uDF84\uDF86-\uDF93\uDFA0-\uDFC1\uDFC5\uDFC6\uDFC8\uDFC9\uDFCF-\uDFD3\uDFE0-\uDFF0\uDFF8-\uDFFF]|\uDDE6\uD83C[\uDDE8-\uDDEC\uDDEE\uDDF1\uDDF2\uDDF4\uDDF6-\uDDFA\uDDFC\uDDFD\uDDFF]|\uDDE7\uD83C[\uDDE6\uDDE7\uDDE9-\uDDEF\uDDF1-\uDDF4\uDDF6-\uDDF9\uDDFB\uDDFC\uDDFE\uDDFF]|\uDDE8\uD83C[\uDDE6\uDDE8\uDDE9\uDDEB-\uDDEE\uDDF0-\uDDF7\uDDFA-\uDDFF]|\uDDE9\uD83C[\uDDEA\uDDEC\uDDEF\uDDF0\uDDF2\uDDF4\uDDFF]|\uDDEA\uD83C[\uDDE6\uDDE8\uDDEA\uDDEC\uDDED\uDDF7-\uDDFA]|\uDDEB\uD83C[\uDDEE-\uDDF0\uDDF2\uDDF4\uDDF7]|\uDDEC\uD83C[\uDDE6\uDDE7\uDDE9-\uDDEE\uDDF1-\uDDF3\uDDF5-\uDDFA\uDDFC\uDDFE]|\uDDED\uD83C[\uDDF0\uDDF2\uDDF3\uDDF7\uDDF9\uDDFA]|\uDDEE\uD83C[\uDDE8-\uDDEA\uDDF1-\uDDF4\uDDF6-\uDDF9]|\uDDEF\uD83C[\uDDEA\uDDF2\uDDF4\uDDF5]|\uDDF0\uD83C[\uDDEA\uDDEC-\uDDEE\uDDF2\uDDF3\uDDF5\uDDF7\uDDFC\uDDFE\uDDFF]|\uDDF1\uD83C[\uDDE6-\uDDE8\uDDEE\uDDF0\uDDF7-\uDDFB\uDDFE]|\uDDF2\uD83C[\uDDE6\uDDE8-\uDDED\uDDF0-\uDDFF]|\uDDF3\uD83C[\uDDE6\uDDE8\uDDEA-\uDDEC\uDDEE\uDDF1\uDDF4\uDDF5\uDDF7\uDDFA\uDDFF]|\uDDF4\uD83C\uDDF2|\uDDF5\uD83C[\uDDE6\uDDEA-\uDDED\uDDF0-\uDDF3\uDDF7-\uDDF9\uDDFC\uDDFE]|\uDDF6\uD83C\uDDE6|\uDDF7\uD83C[\uDDEA\uDDF4\uDDF8\uDDFA\uDDFC]|\uDDF8\uD83C[\uDDE6-\uDDEA\uDDEC-\uDDF4\uDDF7-\uDDF9\uDDFB\uDDFD-\uDDFF]|\uDDF9\uD83C[\uDDE6\uDDE8\uDDE9\uDDEB-\uDDED\uDDEF-\uDDF4\uDDF7\uDDF9\uDDFB\uDDFC\uDDFF]|\uDDFA\uD83C[\uDDE6\uDDEC\uDDF2\uDDF3\uDDF8\uDDFE\uDDFF]|\uDDFB\uD83C[\uDDE6\uDDE8\uDDEA\uDDEC\uDDEE\uDDF3\uDDFA]|\uDDFC\uD83C[\uDDEB\uDDF8]|\uDDFD\uD83C\uDDF0|\uDDFE\uD83C[\uDDEA\uDDF9]|\uDDFF\uD83C[\uDDE6\uDDF2\uDDFC]|\uDF44(?:\u200D\uD83D\uDFEB)?|\uDF4B(?:\u200D\uD83D\uDFE9)?|\uDFC3(?:\uD83C[\uDFFB-\uDFFF])?(?:\u200D(?:[\u2640\u2642]\uFE0F?(?:\u200D\u27A1\uFE0F?)?|\u27A1\uFE0F?))?|\uDFF3\uFE0F?(?:\u200D(?:\u26A7\uFE0F?|\uD83C\uDF08))?|\uDFF4(?:\u200D\u2620\uFE0F?|\uDB40\uDC67\uDB40\uDC62\uDB40(?:\uDC65\uDB40\uDC6E\uDB40\uDC67|\uDC73\uDB40\uDC63\uDB40\uDC74|\uDC77\uDB40\uDC6C\uDB40\uDC73)\uDB40\uDC7F)?)|\uD83D(?:[\uDC3F\uDCFD\uDD49\uDD4A\uDD6F\uDD70\uDD73\uDD76-\uDD79\uDD87\uDD8A-\uDD8D\uDDA5\uDDA8\uDDB1\uDDB2\uDDBC\uDDC2-\uDDC4\uDDD1-\uDDD3\uDDDC-\uDDDE\uDDE1\uDDE3\uDDE8\uDDEF\uDDF3\uDDFA\uDECB\uDECD-\uDECF\uDEE0-\uDEE5\uDEE9\uDEF0\uDEF3]\uFE0F?|[\uDC42\uDC43\uDC46-\uDC50\uDC66\uDC67\uDC6B-\uDC6D\uDC72\uDC74-\uDC76\uDC78\uDC7C\uDC83\uDC85\uDC8F\uDC91\uDCAA\uDD7A\uDD95\uDD96\uDE4C\uDE4F\uDEC0\uDECC](?:\uD83C[\uDFFB-\uDFFF])?|[\uDC6E-\uDC71\uDC73\uDC77\uDC81\uDC82\uDC86\uDC87\uDE45-\uDE47\uDE4B\uDE4D\uDE4E\uDEA3\uDEB4\uDEB5](?:\uD83C[\uDFFB-\uDFFF])?(?:\u200D[\u2640\u2642]\uFE0F?)?|[\uDD74\uDD90](?:\uD83C[\uDFFB-\uDFFF]|\uFE0F)?|[\uDC00-\uDC07\uDC09-\uDC14\uDC16-\uDC25\uDC27-\uDC3A\uDC3C-\uDC3E\uDC40\uDC44\uDC45\uDC51-\uDC65\uDC6A\uDC79-\uDC7B\uDC7D-\uDC80\uDC84\uDC88-\uDC8E\uDC90\uDC92-\uDCA9\uDCAB-\uDCFC\uDCFF-\uDD3D\uDD4B-\uDD4E\uDD50-\uDD67\uDDA4\uDDFB-\uDE2D\uDE2F-\uDE34\uDE37-\uDE41\uDE43\uDE44\uDE48-\uDE4A\uDE80-\uDEA2\uDEA4-\uDEB3\uDEB7-\uDEBF\uDEC1-\uDEC5\uDED0-\uDED2\uDED5-\uDED8\uDEDC-\uDEDF\uDEEB\uDEEC\uDEF4-\uDEFC\uDFE0-\uDFEB\uDFF0]|\uDC08(?:\u200D\u2B1B)?|\uDC15(?:\u200D\uD83E\uDDBA)?|\uDC26(?:\u200D(?:\u2B1B|\uD83D\uDD25))?|\uDC3B(?:\u200D\u2744\uFE0F?)?|\uDC41\uFE0F?(?:\u200D\uD83D\uDDE8\uFE0F?)?|\uDC68(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?\uDC68|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDC68\uDC69]\u200D\uD83D(?:\uDC66(?:\u200D\uD83D\uDC66)?|\uDC67(?:\u200D\uD83D[\uDC66\uDC67])?)|[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC66(?:\u200D\uD83D\uDC66)?|\uDC67(?:\u200D\uD83D[\uDC66\uDC67])?)|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]))|\uD83C(?:\uDFFB(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?\uDC68\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC68\uD83C[\uDFFC-\uDFFF])|\uD83E(?:[\uDD1D\uDEEF]\u200D\uD83D\uDC68\uD83C[\uDFFC-\uDFFF]|[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3])))?|\uDFFC(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?\uDC68\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC68\uD83C[\uDFFB\uDFFD-\uDFFF])|\uD83E(?:[\uDD1D\uDEEF]\u200D\uD83D\uDC68\uD83C[\uDFFB\uDFFD-\uDFFF]|[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3])))?|\uDFFD(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?\uDC68\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC68\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])|\uD83E(?:[\uDD1D\uDEEF]\u200D\uD83D\uDC68\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF]|[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3])))?|\uDFFE(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?\uDC68\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC68\uD83C[\uDFFB-\uDFFD\uDFFF])|\uD83E(?:[\uDD1D\uDEEF]\u200D\uD83D\uDC68\uD83C[\uDFFB-\uDFFD\uDFFF]|[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3])))?|\uDFFF(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?\uDC68\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC68\uD83C[\uDFFB-\uDFFE])|\uD83E(?:[\uDD1D\uDEEF]\u200D\uD83D\uDC68\uD83C[\uDFFB-\uDFFE]|[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3])))?))?|\uDC69(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:\uDC8B\u200D\uD83D)?[\uDC68\uDC69]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC66(?:\u200D\uD83D\uDC66)?|\uDC67(?:\u200D\uD83D[\uDC66\uDC67])?|\uDC69\u200D\uD83D(?:\uDC66(?:\u200D\uD83D\uDC66)?|\uDC67(?:\u200D\uD83D[\uDC66\uDC67])?))|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]))|\uD83C(?:\uDFFB(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:[\uDC68\uDC69]|\uDC8B\u200D\uD83D[\uDC68\uDC69])\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC69\uD83C[\uDFFC-\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]|\uDD1D\u200D\uD83D[\uDC68\uDC69]\uD83C[\uDFFC-\uDFFF]|\uDEEF\u200D\uD83D\uDC69\uD83C[\uDFFC-\uDFFF])))?|\uDFFC(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:[\uDC68\uDC69]|\uDC8B\u200D\uD83D[\uDC68\uDC69])\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC69\uD83C[\uDFFB\uDFFD-\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]|\uDD1D\u200D\uD83D[\uDC68\uDC69]\uD83C[\uDFFB\uDFFD-\uDFFF]|\uDEEF\u200D\uD83D\uDC69\uD83C[\uDFFB\uDFFD-\uDFFF])))?|\uDFFD(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:[\uDC68\uDC69]|\uDC8B\u200D\uD83D[\uDC68\uDC69])\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC69\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]|\uDD1D\u200D\uD83D[\uDC68\uDC69]\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF]|\uDEEF\u200D\uD83D\uDC69\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])))?|\uDFFE(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:[\uDC68\uDC69]|\uDC8B\u200D\uD83D[\uDC68\uDC69])\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC69\uD83C[\uDFFB-\uDFFD\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]|\uDD1D\u200D\uD83D[\uDC68\uDC69]\uD83C[\uDFFB-\uDFFD\uDFFF]|\uDEEF\u200D\uD83D\uDC69\uD83C[\uDFFB-\uDFFD\uDFFF])))?|\uDFFF(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D\uD83D(?:[\uDC68\uDC69]|\uDC8B\u200D\uD83D[\uDC68\uDC69])\uD83C[\uDFFB-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83D\uDC69\uD83C[\uDFFB-\uDFFE])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3]|\uDD1D\u200D\uD83D[\uDC68\uDC69]\uD83C[\uDFFB-\uDFFE]|\uDEEF\u200D\uD83D\uDC69\uD83C[\uDFFB-\uDFFE])))?))?|\uDD75(?:\uD83C[\uDFFB-\uDFFF]|\uFE0F)?(?:\u200D[\u2640\u2642]\uFE0F?)?|\uDE2E(?:\u200D\uD83D\uDCA8)?|\uDE35(?:\u200D\uD83D\uDCAB)?|\uDE36(?:\u200D\uD83C\uDF2B\uFE0F?)?|\uDE42(?:\u200D[\u2194\u2195]\uFE0F?)?|\uDEB6(?:\uD83C[\uDFFB-\uDFFF])?(?:\u200D(?:[\u2640\u2642]\uFE0F?(?:\u200D\u27A1\uFE0F?)?|\u27A1\uFE0F?))?)|\uD83E(?:[\uDD0C\uDD0F\uDD18-\uDD1F\uDD30-\uDD34\uDD36\uDD77\uDDB5\uDDB6\uDDBB\uDDD2\uDDD3\uDDD5\uDEC3-\uDEC5\uDEF0\uDEF2-\uDEF8](?:\uD83C[\uDFFB-\uDFFF])?|[\uDD26\uDD35\uDD37-\uDD39\uDD3C-\uDD3E\uDDB8\uDDB9\uDDCD\uDDCF\uDDD4\uDDD6-\uDDDD](?:\uD83C[\uDFFB-\uDFFF])?(?:\u200D[\u2640\u2642]\uFE0F?)?|[\uDDDE\uDDDF](?:\u200D[\u2640\u2642]\uFE0F?)?|[\uDD0D\uDD0E\uDD10-\uDD17\uDD20-\uDD25\uDD27-\uDD2F\uDD3A\uDD3F-\uDD45\uDD47-\uDD76\uDD78-\uDDB4\uDDB7\uDDBA\uDDBC-\uDDCC\uDDD0\uDDE0-\uDDFF\uDE70-\uDE7C\uDE80-\uDE8A\uDE8E-\uDEC2\uDEC6\uDEC8\uDECD-\uDEDC\uDEDF-\uDEEA\uDEEF]|\uDDCE(?:\uD83C[\uDFFB-\uDFFF])?(?:\u200D(?:[\u2640\u2642]\uFE0F?(?:\u200D\u27A1\uFE0F?)?|\u27A1\uFE0F?))?|\uDDD1(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\uD83C[\uDF3E\uDF73\uDF7C\uDF84\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3\uDE70]|\uDD1D\u200D\uD83E\uDDD1|\uDDD1\u200D\uD83E\uDDD2(?:\u200D\uD83E\uDDD2)?|\uDDD2(?:\u200D\uD83E\uDDD2)?))|\uD83C(?:\uDFFB(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D(?:\uD83D\uDC8B\u200D)?\uD83E\uDDD1\uD83C[\uDFFC-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF84\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83E\uDDD1\uD83C[\uDFFC-\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3\uDE70]|\uDD1D\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFF]|\uDEEF\u200D\uD83E\uDDD1\uD83C[\uDFFC-\uDFFF])))?|\uDFFC(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D(?:\uD83D\uDC8B\u200D)?\uD83E\uDDD1\uD83C[\uDFFB\uDFFD-\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF84\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83E\uDDD1\uD83C[\uDFFB\uDFFD-\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3\uDE70]|\uDD1D\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFF]|\uDEEF\u200D\uD83E\uDDD1\uD83C[\uDFFB\uDFFD-\uDFFF])))?|\uDFFD(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D(?:\uD83D\uDC8B\u200D)?\uD83E\uDDD1\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF84\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83E\uDDD1\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3\uDE70]|\uDD1D\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFF]|\uDEEF\u200D\uD83E\uDDD1\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])))?|\uDFFE(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D(?:\uD83D\uDC8B\u200D)?\uD83E\uDDD1\uD83C[\uDFFB-\uDFFD\uDFFF]|\uD83C[\uDF3E\uDF73\uDF7C\uDF84\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFD\uDFFF])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3\uDE70]|\uDD1D\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFF]|\uDEEF\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFD\uDFFF])))?|\uDFFF(?:\u200D(?:[\u2695\u2696\u2708]\uFE0F?|\u2764\uFE0F?\u200D(?:\uD83D\uDC8B\u200D)?\uD83E\uDDD1\uD83C[\uDFFB-\uDFFE]|\uD83C[\uDF3E\uDF73\uDF7C\uDF84\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D(?:[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uDC30\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFE])|\uD83E(?:[\uDDAF\uDDBC\uDDBD](?:\u200D\u27A1\uFE0F?)?|[\uDDB0-\uDDB3\uDE70]|\uDD1D\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFF]|\uDEEF\u200D\uD83E\uDDD1\uD83C[\uDFFB-\uDFFE])))?))?|\uDEF1(?:\uD83C(?:\uDFFB(?:\u200D\uD83E\uDEF2\uD83C[\uDFFC-\uDFFF])?|\uDFFC(?:\u200D\uD83E\uDEF2\uD83C[\uDFFB\uDFFD-\uDFFF])?|\uDFFD(?:\u200D\uD83E\uDEF2\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])?|\uDFFE(?:\u200D\uD83E\uDEF2\uD83C[\uDFFB-\uDFFD\uDFFF])?|\uDFFF(?:\u200D\uD83E\uDEF2\uD83C[\uDFFB-\uDFFE])?))?)/g;
};
// packages/contracts/src/ipc-agent-instructions.ts
/**
* The instruction files at the root of an agent's workspace, in the order OpenBot reads them. The
* first one that exists holds the agent's instructions; with none, OpenBot writes `AGENTS.md`.
* `CLAUDE.md` is read for workspaces that an agent set up before OpenBot read `AGENTS.md`.
*/
var AGENT_INSTRUCTION_FILE_NAMES = ["AGENTS.md", "CLAUDE.md"];
/**
* The largest file, in bytes, that main reads. An agent can write a file longer than the editor
* saves, and the editor shows all of it so that the user can shorten it.
*/
var AGENT_INSTRUCTIONS_READ_LIMIT = INPUT_LIMITS.agentInstructionsFile * 8;
function isAgentInstructionsFile(value) {
	return isDynamicRecord(value) && isOneOf$1(AGENT_INSTRUCTION_FILE_NAMES, value.fileName) && typeof value.exists === "boolean" && isBoundedString(value.text, AGENT_INSTRUCTIONS_READ_LIMIT);
}
function decodeAgentInstructionsFileFromMain(value) {
	if (!isAgentInstructionsFile(value)) throw new Error("Invalid agent instructions.");
	return {
		fileName: value.fileName,
		exists: value.exists,
		text: value.text
	};
}
function isAgentInstructionsChange(value) {
	return isDynamicRecord(value) && isBoundedString(value.before, INPUT_LIMITS.agentInstructionsFile) && isBoundedString(value.after, INPUT_LIMITS.agentInstructionsFile);
}
// packages/contracts/src/attachment-files.ts
var IMAGE_ATTACHMENT_EXTENSIONS = [
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"avif"
];
var MEDIA_ATTACHMENT_EXTENSIONS = ["mp3", "mov"];
/**
* Audio that a host with `any-file-attachments` takes as an opaque file, and that the chat still plays
* by its name. They are not in `MEDIA_ATTACHMENT_EXTENSIONS`: an older remote host refuses them.
* Telegram and WhatsApp voice notes are OGG (#9880).
*/
var NAMED_AUDIO_EXTENSIONS = [
	"m4a",
	"wav",
	"aac",
	"ogg",
	"oga",
	"opus",
	"flac"
];
var ARCHIVE_ATTACHMENT_EXTENSIONS = ["zip"];
/** MP4 came after `media-attachments`, so a remote host advertises it with its own capability. */
var MP4_ATTACHMENT_EXTENSIONS = ["mp4"];
/**
* SVG came after the other types, so a remote host advertises it with its own capability. An SVG is
* a `file` attachment, not an `image` one: providers take only raster image blocks, so the agent gets
* the path and reads the SVG text.
*/
var SVG_ATTACHMENT_EXTENSIONS = ["svg"];
var CONTEXT_ATTACHMENT_EXTENSIONS = [
	"pdf",
	"doc",
	"docx",
	"odt",
	"rtf",
	"xls",
	"xlsx",
	"ods",
	"ppt",
	"pptx",
	"odp",
	"txt",
	"md",
	"markdown",
	"csv",
	"json",
	"jsonl",
	"log",
	"xml",
	"yaml",
	"yml",
	"bash",
	"c",
	"cc",
	"conf",
	"cpp",
	"cs",
	"css",
	"cts",
	"env",
	"eml",
	"fish",
	"go",
	"gradle",
	"h",
	"hpp",
	"htm",
	"html",
	"ini",
	"ipynb",
	"java",
	"js",
	"jsx",
	"kt",
	"kts",
	"lock",
	"mjs",
	"mts",
	"php",
	"properties",
	"ps1",
	"py",
	"rb",
	"rs",
	"scala",
	"sh",
	"sql",
	"svelte",
	"swift",
	"toml",
	"ts",
	"tsx",
	"tex",
	"vue",
	"zsh"
];
var ATTACHMENT_FILE_EXTENSIONS = [
	...IMAGE_ATTACHMENT_EXTENSIONS,
	...MEDIA_ATTACHMENT_EXTENSIONS,
	...ARCHIVE_ATTACHMENT_EXTENSIONS,
	...MP4_ATTACHMENT_EXTENSIONS,
	...SVG_ATTACHMENT_EXTENSIONS,
	...CONTEXT_ATTACHMENT_EXTENSIONS
];
/**
* The attachment types that the desktop app opens with the default app of the operating system:
* images, audio, video, documents and plain text. The operating system can run other types when
* it opens them, for example a script on Windows, or a page in a browser. The old Office formats
* (doc, xls, ppt) can hold macros. The desktop app shows those files in the file manager and does
* not open them. The file name can come from another member or from a remote host, so it is not
* trusted.
*/
var OPENABLE_ATTACHMENT_EXTENSIONS = [
	...IMAGE_ATTACHMENT_EXTENSIONS,
	...MEDIA_ATTACHMENT_EXTENSIONS,
	...NAMED_AUDIO_EXTENSIONS,
	...MP4_ATTACHMENT_EXTENSIONS,
	"pdf",
	"docx",
	"odt",
	"rtf",
	"xlsx",
	"ods",
	"pptx",
	"odp",
	"eml",
	"txt",
	"md",
	"markdown",
	"csv",
	"log"
];
ATTACHMENT_FILE_EXTENSIONS.map((extension) => `.${extension}`).join(",");
new Set(ATTACHMENT_FILE_EXTENSIONS);
new Set(OPENABLE_ATTACHMENT_EXTENSIONS);
// packages/contracts/src/ipc-decoding.ts
function decodeRecord(value, label) {
	if (!isDynamicRecord(value)) throw new Error(`Invalid ${label}.`);
	return value;
}
function requiredString(record, field) {
	const value = record[field];
	if (!isString(value)) throw new Error(`Invalid ${field}.`);
	return value;
}
function requiredNumber(record, field) {
	const value = record[field];
	if (!isNumber(value)) throw new Error(`Invalid ${field}.`);
	return value;
}
function requiredBoolean(record, field) {
	const value = record[field];
	if (!isBoolean(value)) throw new Error(`Invalid ${field}.`);
	return value;
}
function nullableBoolean(record, field) {
	const value = record[field];
	if (value === null || isBoolean(value)) return value;
	throw new Error(`Invalid ${field}.`);
}
function nullableString$2(record, field) {
	const value = record[field];
	if (value === null || isString(value)) return value;
	throw new Error(`Invalid ${field}.`);
}
function nullableNumber$1(record, field) {
	const value = record[field];
	if (value === null || isNumber(value)) return value;
	throw new Error(`Invalid ${field}.`);
}
/** The optional unloaded length of a history page: its older message count and oldest time. */
function optionalHistoryExtent(record) {
	const { olderCount, oldestAt } = record;
	if (olderCount !== void 0 && !(isNumber(olderCount) && Number.isSafeInteger(olderCount) && olderCount >= 0)) throw new Error("Invalid olderCount.");
	if (oldestAt !== void 0 && !isString(oldestAt)) throw new Error("Invalid oldestAt.");
	return {
		...olderCount === void 0 ? {} : { olderCount },
		...oldestAt === void 0 ? {} : { oldestAt }
	};
}
/** Decodes an array whose items are each records, with one decoder for every item. */
function decodeList$1(value, label, decodeItem) {
	if (!Array.isArray(value)) throw new Error(`Invalid ${label}.`);
	return value.map((item) => decodeItem(decodeRecord(item, label)));
}
function guardedDecoder(guard, label) {
	return (value) => {
		if (!guard(value)) throw new Error(`Invalid ${label}.`);
		return value;
	};
}
function guardedListDecoder(guard, label) {
	return (value) => {
		if (!Array.isArray(value) || !value.every(guard)) throw new Error(`Invalid ${label}.`);
		return value;
	};
}
function emptyDecoder(message) {
	return (value) => {
		if (value !== void 0 && value !== null) throw new Error(message);
	};
}
// packages/contracts/src/ipc-attachments.ts
function isAttachmentSummary(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.attachmentName) && isNumber(value.size) && value.size >= 0 && isOneOf$1(["image", "file"], value.kind) && isBoundedString(value.mimeType, INPUT_LIMITS.mimeType) && isOneOf$1([
		"image",
		"pdf",
		"text",
		"none"
	], value.previewKind) && (value.previewUrl === null || isBoundedString(value.previewUrl, INPUT_LIMITS.avatarUrl));
}
var WORKSPACE_DIRECTORY_ENTRY_KINDS = ["file", "directory"];
function isWorkspaceDirectoryEntry(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, 1024) && isBoundedString(value.path, INPUT_LIMITS.path) && isOneOf$1(WORKSPACE_DIRECTORY_ENTRY_KINDS, value.kind) && isNumber(value.size) && isNumber(value.modifiedAt);
}
/** The folder a host or the main process answers, checked where it enters the renderer or the client. */
function isWorkspaceDirectory(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, 1024) && isBoundedString(value.path, INPUT_LIMITS.path) && isBoundedString(value.root, INPUT_LIMITS.path) && isNullableBoundedString(value.parentPath, INPUT_LIMITS.path) && Array.isArray(value.entries) && value.entries.length <= 500 && value.entries.every(isWorkspaceDirectoryEntry) && isBoolean(value.truncated);
}
/** The same check at the preload and the remote host client: the shape has one producer. */
var decodeWorkspaceDirectory = guardedDecoder(isWorkspaceDirectory, "workspace directory");
var FILE_PREVIEW_KINDS = [
	"markdown",
	"text",
	"image",
	"pdf",
	"audio",
	"video",
	"spreadsheet",
	"none"
];
function isFilePreviewKind(value) {
	return isOneOf$1(FILE_PREVIEW_KINDS, value);
}
function isFilePreviewPageUrl(value) {
	return typeof value === "string" && /^openbot-visual:\/\/preview\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(value);
}
// packages/contracts/src/ipc-conversation-memory-changes.ts
var CONVERSATION_MEMORY_CHANGE_ACTIONS = [
	"saved",
	"updated",
	"forgotten",
	"notChanged"
];
function isConversationMemoryChanges(value) {
	return Array.isArray(value) && value.length <= 50 && value.every(isConversationMemoryChange);
}
function isConversationMemoryChange(value) {
	return isDynamicRecord(value) && isIdentifier(value.memoryId) && isOneOf$1(CONVERSATION_MEMORY_CHANGE_ACTIONS, value.action) && isBoundedString(value.text, INPUT_LIMITS.agentMemoryText) && (value.previousText === void 0 || isBoundedString(value.previousText, INPUT_LIMITS.agentMemoryText));
}
// packages/contracts/src/ipc-conversation-plan.ts
var CONVERSATION_PLAN_STEP_STATUSES = [
	"pending",
	"inProgress",
	"completed"
];
var STEP_TEXT_LIMIT$1 = INPUT_LIMITS.promptQuestion;
var EXPLANATION_LIMIT = INPUT_LIMITS.promptQuestion;
function isConversationPlan(value) {
	return isDynamicRecord(value) && (value.explanation === null || isBoundedString(value.explanation, EXPLANATION_LIMIT)) && Array.isArray(value.steps) && value.steps.length <= 100 && value.steps.every(isConversationPlanStep);
}
function isConversationPlanStep(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.text, STEP_TEXT_LIMIT$1) && (value.activeText === void 0 || isBoundedString(value.activeText, STEP_TEXT_LIMIT$1)) && isOneOf$1(CONVERSATION_PLAN_STEP_STATUSES, value.status);
}
// packages/contracts/src/ipc-conversation-subagents.ts
var CONVERSATION_SUBAGENT_STATUSES = [
	"running",
	"completed",
	"failed",
	"stopped"
];
/**
* What one step of a subagent did. The text is what the provider sent: the thought, the search, the
* path, the command or the answer. The screen gives each kind its icon and its label.
*/
var CONVERSATION_SUBAGENT_STEP_KINDS = [
	"thinking",
	"text",
	"search",
	"read",
	"edit",
	"command",
	"web",
	"tool"
];
var AGENT_TYPE_LIMIT = 80;
var PROMPT_LIMIT = 2e3;
var STEP_TEXT_LIMIT = 500;
var ERROR_LIMIT = 500;
var TIME_LIMIT$2 = 160;
function isConversationSubagents(value) {
	return Array.isArray(value) && value.length <= 24 && value.every(isConversationSubagent);
}
function isConversationSubagent(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.title, 300) && isNullableBoundedString(value.agentType, AGENT_TYPE_LIMIT) && isNullableBoundedString(value.prompt, PROMPT_LIMIT) && isOneOf$1(CONVERSATION_SUBAGENT_STATUSES, value.status) && isBoundedString(value.startedAt, TIME_LIMIT$2) && isNullableBoundedString(value.endedAt, TIME_LIMIT$2) && Array.isArray(value.steps) && value.steps.length <= 40 && value.steps.every(isConversationSubagentStep) && isNullableBoundedString(value.error, ERROR_LIMIT) && (value.background === void 0 || value.background === true);
}
function isConversationSubagentStep(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(CONVERSATION_SUBAGENT_STEP_KINDS, value.kind) && isBoundedString(value.text, STEP_TEXT_LIMIT);
}
// packages/contracts/src/ipc-conversation-trace.ts
/**
* The timing of one finished turn, as the host saw it. The host stamps each time when it gets the
* provider event, because the providers send no times. It is stored on one message of the turn (its
* last answer, or its thinking when it has no answer) and it stays on this computer: the Team API
* projections do not send it.
*/
var CONVERSATION_TRACE_STEP_KINDS = [
	"reasoning",
	"tool",
	"message"
];
var TIME_LIMIT$1 = 160;
function isConversationTurnTrace(value) {
	return isDynamicRecord(value) && isBoundedString(value.startedAt, TIME_LIMIT$1) && isNullableBoundedString(value.endedAt, TIME_LIMIT$1) && Array.isArray(value.steps) && value.steps.length <= 500 && value.steps.every(isConversationTraceStep) && (value.tokens === void 0 || isCount$4(value.tokens)) && (value.costUsd === void 0 || value.costUsd === null || isCost(value.costUsd));
}
function isConversationTraceStep(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(CONVERSATION_TRACE_STEP_KINDS, value.kind) && (value.text === void 0 || isBoundedString(value.text, 500)) && (value.command === void 0 || isBoundedString(value.command, 500)) && (value.error === void 0 || isBoundedString(value.error, 500)) && (value.recipientAgentIds === void 0 || Array.isArray(value.recipientAgentIds) && value.recipientAgentIds.length <= INPUT_LIMITS.messageRecipients && value.recipientAgentIds.every(isIdentifier)) && isBoundedString(value.startedAt, TIME_LIMIT$1) && isNullableBoundedString(value.endedAt, TIME_LIMIT$1) && (value.failed === void 0 || value.failed === true);
}
function isCount$4(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function isCost(value) {
	return isNumber(value) && Number.isFinite(value) && value >= 0;
}
// packages/contracts/src/ipc-queue.ts
var QUEUE_DELIVERY_STATUSES = [
	"queued",
	"starting",
	"running",
	"completed",
	"failed",
	"interrupted",
	"cancelled"
];
/**
* What a message sent to a busy agent does. `queue` waits behind the running turn; `steer` joins
* that turn at the provider's next step. Idle agents start every message the same way.
*
* `steer` is the default. A stored `queue`, for the app or for one agent, stays `queue`, and a
* provider that cannot steer queues the message in either mode.
*/
var BUSY_MESSAGE_MODES = ["queue", "steer"];
function isBusyMessageMode(value) {
	return isOneOf$1(BUSY_MESSAGE_MODES, value);
}
/** Why a message sent in `steer` mode waits in the queue instead. */
var QUEUE_STEER_FALLBACKS = ["provider-unsupported", "steer-failed"];
function isQueueDelivery(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.messageId) && isIdentifier(value.recipientAgentId) && isQueueSender(value.sender) && isBoundedString(value.text, INPUT_LIMITS.messageText) && Array.isArray(value.attachments) && value.attachments.length <= INPUT_LIMITS.attachments && value.attachments.every(isAttachmentSummary) && (value.replyToMessageId === null || isIdentifier(value.replyToMessageId)) && isOneOf$1(QUEUE_DELIVERY_STATUSES, value.status) && (value.position === null || isNumber(value.position) && Number.isInteger(value.position) && value.position >= 1) && (value.turnId === null || isIdentifier(value.turnId)) && (value.error === null || isBoundedString(value.error, INPUT_LIMITS.messageText)) && isBoundedString(value.createdAt, 160) && (value.createArtifact === void 0 || isBoolean(value.createArtifact)) && (value.editing === void 0 || isBoolean(value.editing)) && (value.expectsReply === void 0 || isBoolean(value.expectsReply)) && (value.steerFallback === void 0 || isOneOf$1(QUEUE_STEER_FALLBACKS, value.steerFallback));
}
function isQueueSender(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "user") return true;
	if (value.kind === "agent") return isIdentifier(value.agentId);
	return value.kind === "routine" && isIdentifier(value.routineId) && isIdentifier(value.runId) && isBoundedString(value.routineName, INPUT_LIMITS.routineName) && isBoundedString(value.scheduledFor, 160);
}
var QUEUE_HOLD_REASONS = ["channel-task"];
function isQueueHold(value) {
	return isDynamicRecord(value) && isOneOf$1(QUEUE_HOLD_REASONS, value.reason) && isIdentifier(value.channelId) && isBoundedString(value.channelName, INPUT_LIMITS.agentTitle) && isIdentifier(value.agentId);
}
function isQueueSnapshot(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && Array.isArray(value.deliveries) && value.deliveries.every(isQueueDelivery) && (value.hold === void 0 || value.hold === null || isQueueHold(value.hold)) && (value.welcome === void 0 || value.welcome === true);
}
function isQueuedMessageReceipt(value) {
	return isDynamicRecord(value) && isIdentifier(value.messageId) && Array.isArray(value.deliveries) && value.deliveries.every((delivery) => isDynamicRecord(delivery) && isIdentifier(delivery.id) && isIdentifier(delivery.recipientAgentId) && isOneOf$1(QUEUE_DELIVERY_STATUSES, delivery.status) && (delivery.position === null || isNumber(delivery.position) && Number.isInteger(delivery.position) && delivery.position >= 1));
}
function isConversationSkillSuggestion(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, 200) && value.name.trim().length > 0;
}
// packages/contracts/src/ipc-vault.ts
var VAULT_CARD_BRANDS = [
	"visa",
	"mastercard",
	"amex",
	"discover"
];
/** An environment variable name, which is also the file name of an API key. */
var API_KEY_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/u;
var UI_BLOCK_LIMITS = {
	/** The spec as `JSON.stringify` writes it, in UTF-16 code units. */
	specJson: 64e3,
	/** A response as `JSON.stringify` writes it, in UTF-16 code units. */
	responseJson: 16e3,
	id: 64,
	title: 200,
	label: 120,
	meta: 60,
	text: 2e3,
	preview: 8e3,
	/** A text the person types: a form field, a free-text reply. */
	fieldValue: 8e3,
	outcome: 300,
	actions: 4,
	quickReplies: 8,
	choiceOptions: 20,
	confirmFields: 8,
	formFields: 20,
	selectOptions: 50,
	segmentedOptions: 6,
	holdMinMs: 400,
	holdMaxMs: 3e3,
	timestamp: 160
};
/** Letters, digits, `_ . : -`; 1 to 64 characters. See `isUiBlockId` for the reserved ids. */
var UI_BLOCK_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/u;
/** `actionId` of the submit button of a `choice` or a `form`. */
var UI_BLOCK_SUBMIT_ACTION_ID = "submit";
/** The key of the selected option ids in a `choice` response's `values`. */
var UI_CHOICE_VALUES_KEY = "selected";
/** The fallback question id that carries the chosen action of a `confirm`. */
var UI_CONFIRM_ACTION_QUESTION_ID = "action";
var LEGACY_KEY_IDS = /* @__PURE__ */ new Set([
	"botId",
	"recipientBotId",
	"recipientBotIds",
	"senderBotId"
]);
var UI_ACTION_STYLES = [
	"primary",
	"secondary",
	"ghost",
	"danger"
];
var UI_BLOCK_TYPES = [
	"confirm",
	"quick_replies",
	"choice",
	"form"
];
var UI_BLOCK_STATUSES = [
	"pending",
	"answered",
	"expired",
	"closed"
];
var UI_VAULT_REQUEST_KINDS = [
	"login",
	"card",
	"contact"
];
/**
* An id an agent may give. Ids that start with `_` are OpenBot's own (`_text`, and `__proto__` can never
* become a record key), and the legacy `bot*` key names are refused because the stored tree renames them.
*/
function isUiBlockId(value) {
	return isString(value) && UI_BLOCK_ID_PATTERN.test(value) && !value.startsWith("_") && !LEGACY_KEY_IDS.has(value);
}
var InvalidUiBlock = class extends Error {};
function fail() {
	throw new InvalidUiBlock();
}
function check(condition) {
	if (!condition) fail();
}
function attempt(read) {
	try {
		return read();
	} catch (error) {
		if (error instanceof InvalidUiBlock) return null;
		throw error;
	}
}
function jsonLength(value) {
	try {
		return JSON.stringify(value)?.length ?? Number.POSITIVE_INFINITY;
	} catch {
		return Number.POSITIVE_INFINITY;
	}
}
function readRecord(value) {
	check(isDynamicRecord(value));
	return value;
}
/** A string within `max`; `nonBlank` also refuses an empty or all-space one. */
function readString(value, max, nonBlank = true) {
	check(isBoundedString(value, max) && (!nonBlank || value.trim().length > 0));
	return value;
}
function readOptionalString(value, max) {
	return value === void 0 ? void 0 : readString(value, max);
}
function readId(value) {
	check(isUiBlockId(value));
	return value;
}
function readOptionalBoolean(value) {
	if (value === void 0) return void 0;
	check(isBoolean(value));
	return value;
}
function readNumber(value, min, max, integer = false) {
	check(isNumber(value) && Number.isFinite(value) && value >= min && value <= max);
	check(!integer || Number.isInteger(value));
	return value;
}
function readOptionalNumber(value, min, max, integer = false) {
	return value === void 0 ? void 0 : readNumber(value, min, max, integer);
}
function readArray(value, max, min = 0) {
	check(Array.isArray(value) && value.length >= min && value.length <= max);
	return value;
}
function readOneOf(values, value) {
	check(isOneOf$1(values, value));
	return value;
}
function readOptionalOneOf(values, value) {
	return value === void 0 ? void 0 : readOneOf(values, value);
}
function checkUnique(values) {
	check(new Set(values).size === values.length);
}
function readAction(value) {
	const record = readRecord(value);
	const action = {
		id: readId(record.id),
		label: readString(record.label, UI_BLOCK_LIMITS.label)
	};
	const style = readOptionalOneOf(UI_ACTION_STYLES, record.style);
	if (style !== void 0) action.style = style;
	const confirm = readOptionalBoolean(record.confirm);
	if (confirm !== void 0) action.confirm = confirm;
	return action;
}
function readActions(value, min) {
	const actions = readArray(value, UI_BLOCK_LIMITS.actions, min).map(readAction);
	checkUnique(actions.map((action) => action.id));
	return actions;
}
function readOption(value) {
	const record = readRecord(value);
	return {
		id: readId(record.id),
		label: readString(record.label, UI_BLOCK_LIMITS.label)
	};
}
/** Option labels must be unique too: an answer from a client that only saw the fallback names the label. */
function checkUniqueOptions(options) {
	checkUnique(options.map((option) => option.id));
	checkUnique(options.map((option) => option.label.trim().toLowerCase()));
}
function readStringOptions(value, max) {
	const options = readArray(value, max, 1).map((option) => readString(option, UI_BLOCK_LIMITS.label));
	checkUnique(options.map((option) => option.trim().toLowerCase()));
	return options;
}
function readConfirmField(value) {
	const record = readRecord(value);
	const label = readString(record.label, UI_BLOCK_LIMITS.label);
	if (record.select !== void 0) {
		const select = readId(record.select);
		check(select !== UI_CONFIRM_ACTION_QUESTION_ID);
		return {
			label,
			select,
			options: readStringOptions(record.options, UI_BLOCK_LIMITS.selectOptions)
		};
	}
	return {
		label,
		value: readString(record.value, UI_BLOCK_LIMITS.text, false)
	};
}
function readConfirm(record) {
	const block = {
		type: "confirm",
		title: readString(record.title, UI_BLOCK_LIMITS.title),
		actions: readActions(record.actions, 1)
	};
	const danger = readOptionalBoolean(record.danger);
	if (danger !== void 0) block.danger = danger;
	const hold = readOptionalNumber(record.confirmHold, UI_BLOCK_LIMITS.holdMinMs, UI_BLOCK_LIMITS.holdMaxMs, true);
	if (hold !== void 0) block.confirmHold = hold;
	if (record.fields !== void 0) {
		const fields = readArray(record.fields, UI_BLOCK_LIMITS.confirmFields).map(readConfirmField);
		checkUnique(fields.flatMap((field) => "select" in field ? [field.select] : []));
		block.fields = fields;
	}
	const preview = readOptionalString(record.preview, UI_BLOCK_LIMITS.preview);
	if (preview !== void 0) block.preview = preview;
	checkUnique(block.actions.map((action) => action.label.trim().toLowerCase()));
	return block;
}
function readQuickReplies(record) {
	const options = readArray(record.options, UI_BLOCK_LIMITS.quickReplies, 1).map(readOption);
	checkUniqueOptions(options);
	const block = {
		type: "quick_replies",
		options
	};
	const title = readOptionalString(record.title, UI_BLOCK_LIMITS.title);
	if (title !== void 0) block.title = title;
	const allowText = readOptionalBoolean(record.allowText);
	if (allowText !== void 0) block.allowText = allowText;
	return block;
}
function readChoiceOption(value) {
	const record = readRecord(value);
	const option = readOption(record);
	const meta = readOptionalString(record.meta, UI_BLOCK_LIMITS.meta);
	if (meta !== void 0) option.meta = meta;
	const selected = readOptionalBoolean(record.selected);
	if (selected !== void 0) option.selected = selected;
	return option;
}
function readChoice(record) {
	const options = readArray(record.options, UI_BLOCK_LIMITS.choiceOptions, 1).map(readChoiceOption);
	checkUniqueOptions(options);
	const block = {
		type: "choice",
		title: readString(record.title, UI_BLOCK_LIMITS.title),
		options
	};
	const multiple = readOptionalBoolean(record.multiple);
	if (multiple !== void 0) block.multiple = multiple;
	check(multiple === true || options.filter((option) => option.selected).length <= 1);
	const submit = readOptionalString(record.submit, UI_BLOCK_LIMITS.label);
	if (submit !== void 0) block.submit = submit;
	return block;
}
/** A form field whose value OpenBot does not store. See `UiFormTextField.secret`. */
function isSecretFormField(field) {
	return field.kind === "text" && field.secret === true;
}
var DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
function isUiDate(value) {
	if (!isString(value) || !DATE_PATTERN.test(value)) return false;
	const date = /* @__PURE__ */ new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function readFormField(value) {
	const record = readRecord(value);
	const id = readId(record.id);
	const kind = readOneOf([
		"text",
		"textarea",
		"select",
		"segmented",
		"date"
	], record.kind);
	const required = readOptionalBoolean(record.required);
	let field;
	if (kind === "select" || kind === "segmented") {
		const options = readStringOptions(record.options, kind === "select" ? UI_BLOCK_LIMITS.selectOptions : UI_BLOCK_LIMITS.segmentedOptions);
		const optionsField = {
			id,
			kind,
			options
		};
		const label = readOptionalString(record.label, UI_BLOCK_LIMITS.label);
		if (label !== void 0) optionsField.label = label;
		if (record.value !== void 0) {
			check(isOneOf$1(options, record.value));
			optionsField.value = record.value;
		}
		field = optionsField;
	} else if (kind === "date") {
		const dateField = {
			id,
			kind,
			label: readString(record.label, UI_BLOCK_LIMITS.label)
		};
		if (record.value !== void 0) {
			check(isUiDate(record.value));
			dateField.value = record.value;
		}
		field = dateField;
	} else {
		const textField = {
			id,
			kind,
			label: readString(record.label, UI_BLOCK_LIMITS.label)
		};
		const placeholder = readOptionalString(record.placeholder, UI_BLOCK_LIMITS.label);
		if (placeholder !== void 0) textField.placeholder = placeholder;
		if (record.value !== void 0) textField.value = readString(record.value, UI_BLOCK_LIMITS.fieldValue, false);
		const secret = readOptionalBoolean(record.secret);
		if (secret === true) check(kind === "text" && textField.value === void 0);
		if (secret !== void 0) textField.secret = secret;
		field = textField;
	}
	if (required !== void 0) field.required = required;
	return field;
}
function readForm(record) {
	const fields = readArray(record.fields, UI_BLOCK_LIMITS.formFields, 1).map(readFormField);
	checkUnique(fields.map((field) => field.id));
	const block = {
		type: "form",
		title: readString(record.title, UI_BLOCK_LIMITS.title),
		fields
	};
	const submit = readOptionalString(record.submit, UI_BLOCK_LIMITS.label);
	if (submit !== void 0) block.submit = submit;
	return block;
}
function readSpec(value) {
	check(jsonLength(value) <= UI_BLOCK_LIMITS.specJson);
	const record = readRecord(value);
	switch (readOneOf(UI_BLOCK_TYPES, record.type)) {
		case "confirm": return readConfirm(record);
		case "quick_replies": return readQuickReplies(record);
		case "choice": return readChoice(record);
		case "form": return readForm(record);
	}
}
function actionsOf(spec) {
	return spec.type === "confirm" ? spec.actions : [];
}
/** The entries of a response's `values`, with every key a valid id. The values are checked by the caller. */
function readValues(value, max) {
	const entries = Object.entries(readRecord(value));
	check(entries.length <= max);
	return new Map(entries.map(([key, entry]) => [readId(key), entry]));
}
function readResponseValues(spec, record, actionId, stored) {
	if (actionId === "_text") {
		check(record.values === void 0);
		return;
	}
	switch (spec.type) {
		case "confirm": {
			if (record.values === void 0) return void 0;
			const selects = new Map((spec.fields ?? []).flatMap((field) => "select" in field ? [[field.select, field.options]] : []));
			const raw = readValues(record.values, selects.size);
			const values = {};
			for (const [key, entry] of raw) {
				const options = selects.get(key);
				check(options !== void 0 && isOneOf$1(options, entry));
				values[key] = entry;
			}
			return values;
		}
		case "choice": {
			const selected = readValues(record.values, 1).get(UI_CHOICE_VALUES_KEY);
			const ids = spec.options.map((option) => option.id);
			const chosen = readArray(selected, spec.multiple ? ids.length : 1, 1).map((id) => {
				check(isOneOf$1(ids, id));
				return id;
			});
			checkUnique(chosen);
			return { [UI_CHOICE_VALUES_KEY]: chosen };
		}
		case "form": {
			const raw = record.values === void 0 ? /* @__PURE__ */ new Map() : readValues(record.values, spec.fields.length);
			const values = {};
			const fields = new Map(spec.fields.map((field) => [field.id, field]));
			for (const key of raw.keys()) check(fields.has(key));
			for (const field of spec.fields) {
				const secret = isSecretFormField(field);
				const entry = stored && secret ? void 0 : raw.get(field.id);
				if (entry === void 0 || entry === "") {
					check(field.required !== true || stored && secret);
					if (entry === "") values[field.id] = "";
					continue;
				}
				if (field.kind === "select" || field.kind === "segmented") {
					check(isOneOf$1(field.options, entry));
					values[field.id] = entry;
				} else if (field.kind === "date") {
					check(isUiDate(entry));
					values[field.id] = entry;
				} else values[field.id] = readString(entry, UI_BLOCK_LIMITS.fieldValue, false);
			}
			return values;
		}
		default:
			check(record.values === void 0);
			return;
	}
}
function checkActionId(spec, actionId) {
	if (actionId === "_text") return;
	switch (spec.type) {
		case "quick_replies":
			check(spec.options.some((option) => option.id === actionId));
			break;
		case "choice":
		case "form":
			check(actionId === UI_BLOCK_SUBMIT_ACTION_ID);
			break;
		case "confirm": check(spec.actions.some((action) => action.id === actionId));
	}
}
/** `stored` reads a response from a stored state, which leaves out the value of a secret field. */
function readResponse(spec, value, stored = false) {
	check(jsonLength(value) <= UI_BLOCK_LIMITS.responseJson);
	const record = readRecord(value);
	check(isString(record.actionId));
	const actionId = record.actionId;
	checkActionId(spec, actionId);
	const response = { actionId };
	const values = readResponseValues(spec, record, actionId, stored);
	if (values !== void 0) response.values = values;
	if (actionId === "_text") response.text = readString(record.text, UI_BLOCK_LIMITS.fieldValue);
	else check(record.text === void 0);
	return response;
}
function readSender(value) {
	const record = readRecord(value);
	check(isIdentifier(record.id) && isBoundedString(record.name, INPUT_LIMITS.accountName));
	return {
		id: record.id,
		name: record.name
	};
}
function readAutoAnswer(spec, value) {
	const record = readRecord(value);
	const actionId = readId(record.actionId);
	check(actionsOf(spec).some((action) => action.id === actionId));
	const at = readString(record.at, UI_BLOCK_LIMITS.timestamp);
	check(Number.isFinite(Date.parse(at)));
	const autoAnswer = {
		actionId,
		at
	};
	const done = readOptionalBoolean(record.done);
	if (done !== void 0) autoAnswer.done = done;
	return autoAnswer;
}
function readState(spec, value) {
	const record = readRecord(value);
	const state = { status: readOneOf(UI_BLOCK_STATUSES, record.status) };
	if (record.response !== void 0) state.response = readResponse(spec, record.response, true);
	check(state.status !== "answered" || state.response !== void 0);
	if (record.respondedBy !== void 0) state.respondedBy = readSender(record.respondedBy);
	const respondedAt = readOptionalString(record.respondedAt, UI_BLOCK_LIMITS.timestamp);
	if (respondedAt !== void 0) state.respondedAt = respondedAt;
	const outcome = readOptionalString(record.outcome, UI_BLOCK_LIMITS.outcome);
	if (outcome !== void 0) state.outcome = outcome;
	if (record.autoAnswer !== void 0) state.autoAnswer = readAutoAnswer(spec, record.autoAnswer);
	return state;
}
function readVaultRequest(spec, value) {
	const record = readRecord(value);
	check(spec.type === "form");
	const request = { kind: readOneOf(UI_VAULT_REQUEST_KINDS, record.kind) };
	if (record.saved === void 0) return request;
	const saved = readRecord(record.saved);
	check(isIdentifier(saved.id));
	const item = {
		id: saved.id,
		name: readString(saved.name, 512, false)
	};
	if (saved.brand !== void 0) item.brand = readOneOf(VAULT_CARD_BRANDS, saved.brand);
	if (saved.last4 !== void 0) {
		check(isString(saved.last4) && /^\d{4}$/u.test(saved.last4));
		item.last4 = saved.last4;
	}
	request.saved = item;
	return request;
}
function readConversationUiBlock(value) {
	const record = readRecord(value);
	check(record.version === 1);
	const spec = readSpec(record.spec);
	const block = {
		version: 1,
		blockId: readId(record.blockId),
		spec,
		state: readState(spec, record.state)
	};
	if (record.vault !== void 0) block.vault = readVaultRequest(spec, record.vault);
	if (record.apiKey === true && spec.type === "form") block.apiKey = true;
	return block;
}
/**
* The block with only known keys, or null when any part of it is malformed. The response leaves out the
* value of a secret form field. The backend stores what this returns, so a stored block always reads.
*/
function normalizeConversationUiBlock(value) {
	return attempt(() => readConversationUiBlock(value));
}
/** The guard `isConversationMessage` uses. A malformed block fails the whole message. */
function isConversationUiBlock(value) {
	return normalizeConversationUiBlock(value) !== null;
}
// packages/contracts/src/ipc-conversation-messages.ts
var IMAGE_GENERATION_ASPECT_RATIOS = [
	"square",
	"portrait",
	"landscape"
];
function isImageGenerationAspectRatio(value) {
	return isOneOf$1(IMAGE_GENERATION_ASPECT_RATIOS, value);
}
function isImageGenerationInfo(value) {
	return isDynamicRecord(value) && (value.prompt === void 0 || isString(value.prompt)) && isString(value.resolution) && isImageGenerationAspectRatio(value.aspectRatio) && (value.error === void 0 || isString(value.error));
}
function isVideoGenerationInfo(value) {
	return isDynamicRecord(value) && (value.prompt === void 0 || isString(value.prompt)) && isImageGenerationAspectRatio(value.aspectRatio) && (value.durationSeconds === void 0 || isNumber(value.durationSeconds) && Number.isFinite(value.durationSeconds) && value.durationSeconds > 0) && (value.resolution === void 0 || isBoundedString(value.resolution, 40)) && (value.error === void 0 || isString(value.error));
}
function isAgentPromptQuestion(value) {
	if (!isDynamicRecord(value)) return false;
	return isBoundedString(value.id, INPUT_LIMITS.identifier) && isBoundedString(value.header, INPUT_LIMITS.promptHeader) && isBoundedString(value.question, INPUT_LIMITS.promptQuestion) && (value.detail === void 0 || isBoundedString(value.detail, INPUT_LIMITS.promptQuestion)) && isBoolean(value.isSecret) && (value.multiSelect === void 0 || isBoolean(value.multiSelect)) && (value.options === null || Array.isArray(value.options) && value.options.length <= INPUT_LIMITS.promptOptions && value.options.every((option) => isDynamicRecord(option) && isBoundedString(option.label, INPUT_LIMITS.promptOptionLabel) && isBoundedString(option.description, INPUT_LIMITS.promptOptionDescription)));
}
function isAgentPromptResolution(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.status === "cancelled" || value.status === "expired") return true;
	if (value.status !== "answered" || !isDynamicRecord(value.responses)) return false;
	return Object.values(value.responses).every((response) => isDynamicRecord(response) && (response.status === "skipped" || response.status === "answered" && (response.answers === void 0 || Array.isArray(response.answers) && response.answers.every(isString))));
}
function isConversationQuestionPrompt(value) {
	if (!isDynamicRecord(value)) return false;
	return isRequestId(value.requestId) && Array.isArray(value.questions) && value.questions.length <= INPUT_LIMITS.promptQuestions && value.questions.every(isAgentPromptQuestion) && (value.resolution === null || isAgentPromptResolution(value.resolution));
}
var RGI_EMOJI_PATTERN = emoji_regex_default();
function isMessageReaction(value) {
	if (!isString(value)) return false;
	const matches = value.match(RGI_EMOJI_PATTERN);
	return matches?.length === 1 && matches[0] === value;
}
function isConversationReaction(value) {
	if (!isDynamicRecord(value) || !isMessageReaction(value.emoji) || !isDynamicRecord(value.actor)) return false;
	return value.actor.kind === "user" || value.actor.kind === "agent" && isString(value.actor.agentId) && value.actor.agentId.length > 0;
}
function isAgentExchangeSummary(value) {
	return isDynamicRecord(value) && isOneOf$1(["incoming", "outgoing"], value.direction) && isIdentifier(value.messageId) && isIdentifier(value.senderAgentId) && Array.isArray(value.recipientAgentIds) && value.recipientAgentIds.length <= INPUT_LIMITS.messageRecipients && value.recipientAgentIds.every(isIdentifier) && (value.replyToMessageId === null || isIdentifier(value.replyToMessageId)) && Array.isArray(value.deliveries) && value.deliveries.length <= INPUT_LIMITS.messageRecipients && value.deliveries.every((delivery) => isDynamicRecord(delivery) && isIdentifier(delivery.id) && isIdentifier(delivery.recipientAgentId) && isOneOf$1(QUEUE_DELIVERY_STATUSES, delivery.status) && (delivery.position === null || isNumber(delivery.position) && Number.isInteger(delivery.position) && delivery.position >= 1) && (delivery.error === null || isBoundedString(delivery.error, INPUT_LIMITS.messageText))) && (value.expectsReply === void 0 || isBoolean(value.expectsReply)) && (value.senderTaskId === void 0 || isIdentifier(value.senderTaskId));
}
function isConversationMessageSender(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.accountName);
}
function isConversationMessage(value) {
	if (!isDynamicRecord(value)) return false;
	const author = value.author;
	const status = value.status;
	return isIdentifier(value.id) && isString(value.text) && isBoundedString(value.createdAt, 160) && (author === "user" || author === "assistant" || author === "agent" || author === "system") && (status === "streaming" || status === "completed" || status === "failed" || status === "interrupted") && (value.turnId === void 0 || isIdentifier(value.turnId)) && (value.itemType === void 0 || isBoundedString(value.itemType, INPUT_LIMITS.identifier)) && (value.source === void 0 || value.source === "user" || value.source === "assistant" || value.source === "agent" || value.source === "system" || value.source === "routine") && (value.senderAgentId === void 0 || isIdentifier(value.senderAgentId)) && (value.senderMember === void 0 || isConversationMessageSender(value.senderMember)) && (value.replyToMessageId === void 0 || value.replyToMessageId === null || isIdentifier(value.replyToMessageId)) && (value.attachments === void 0 || Array.isArray(value.attachments) && value.attachments.length <= INPUT_LIMITS.attachments && value.attachments.every(isAttachmentSummary)) && (value.voiceRecording === void 0 || isAttachmentSummary(value.voiceRecording)) && (value.delivery === void 0 || isConversationDelivery(value.delivery)) && (value.steered === void 0 || value.steered === true) && (value.exchange === void 0 || isAgentExchangeSummary(value.exchange)) && (value.reaction === void 0 || value.reaction === null || isMessageReaction(value.reaction)) && (value.reactions === void 0 || Array.isArray(value.reactions) && value.reactions.length <= INPUT_LIMITS.teamMembers && value.reactions.every(isConversationReaction)) && (value.routine === void 0 || isDynamicRecord(value.routine) && isIdentifier(value.routine.routineId) && isIdentifier(value.routine.runId) && isBoundedString(value.routine.name, INPUT_LIMITS.routineName) && isBoundedString(value.routine.scheduledFor, 160)) && (value.imageGeneration === void 0 || isImageGenerationInfo(value.imageGeneration)) && (value.videoGeneration === void 0 || isVideoGenerationInfo(value.videoGeneration)) && (value.questionPrompt === void 0 || isConversationQuestionPrompt(value.questionPrompt)) && (value.plan === void 0 || isConversationPlan(value.plan)) && (value.subagents === void 0 || isConversationSubagents(value.subagents)) && (value.memoryChanges === void 0 || isConversationMemoryChanges(value.memoryChanges)) && (value.instructionsChange === void 0 || isAgentInstructionsChange(value.instructionsChange)) && (value.skillSuggestion === void 0 || isConversationSkillSuggestion(value.skillSuggestion)) && (value.uiBlock === void 0 || isConversationUiBlock(value.uiBlock)) && (value.trace === void 0 || isConversationTurnTrace(value.trace));
}
function isConversationDelivery(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(QUEUE_DELIVERY_STATUSES, value.status) && (value.position === null || isNumber(value.position) && Number.isInteger(value.position) && value.position >= 1);
}
// packages/contracts/src/ipc-conversations.ts
function isConversationSnapshot(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && (value.threadId === null || isIdentifier(value.threadId)) && (value.activeTurnId === null || isIdentifier(value.activeTurnId)) && isNumber(value.revision) && Number.isInteger(value.revision) && value.revision >= 0 && Array.isArray(value.messages) && value.messages.every(isConversationMessage);
}
function isConversationReadState(value) {
	return isDynamicRecord(value) && isNumber(value.unreadCount) && Number.isInteger(value.unreadCount) && value.unreadCount >= 0 && (value.firstUnreadMessageId === null || isIdentifier(value.firstUnreadMessageId)) && (value.throughMessageId === null || isIdentifier(value.throughMessageId));
}
function isConversationWithReadState(value) {
	return isDynamicRecord(value) && isConversationSnapshot(value) && (value.readState === void 0 || isConversationReadState(value.readState));
}
/**
* What became of a withdrawal: the report is off GitHub; nobody is signed in; another account sent it;
* the account service cannot remove an issue now; too many tries; the card is not a sent report; or the
* issue moved to another public repository.
*/
var WITHDRAW_FEEDBACK_STATUSES = [
	"withdrawn",
	"signedOut",
	"notYours",
	"unavailable",
	"limited",
	"notFound",
	"moved"
];
function isAgentTaskLimit(value) {
	return integerInRange(value, 1, 4);
}
/** A host default task limit, or a limit that follows it. */
function isHostAgentTaskLimit(value) {
	return integerInRange(value, 1, 64);
}
var AGENT_TASK_STATES = [
	"running",
	"queued",
	"idle",
	"closed"
];
var AGENT_TASK_ACTIVITIES = [
	"thinking",
	"testing",
	"reading",
	"editing",
	"running",
	"searching",
	"working"
];
function isAgentTaskActivity(value) {
	return isOneOf$1(AGENT_TASK_ACTIVITIES, value);
}
/**
* Why the next message of a task waits:
* - `task-limit`: the agent already runs as many tasks as the limit that a person set allows.
* - `agent-restarting`: the agent's provider process restarts after another turn ends.
* - `usage-limit`: the provider plan refused a turn, and the agent waits for the reset.
* - `server-busy`: the computer runs as many turns as its memory allows.
* - `agent-busy`: other agent work holds the agent, for example a profile save or a routine.
* - `one-turn`: the provider runs one turn at a time, and another turn of the agent runs.
*/
var AGENT_TASK_HOLDS = [
	"task-limit",
	"agent-restarting",
	"usage-limit",
	"server-busy",
	"agent-busy",
	"one-turn"
];
var AGENT_TASK_OUTCOMES = [
	"completed",
	"failed",
	"interrupted"
];
/** The states of a request whose answer has not come back yet. */
var AGENT_TASK_AWAITED_STATES = [
	"queued",
	"starting",
	"running"
];
function isAgentTaskAwaitedReply(value) {
	return isDynamicRecord(value) && isIdentifier(value.messageId) && isIdentifier(value.recipientAgentId) && isOneOf$1(AGENT_TASK_AWAITED_STATES, value.status);
}
function isAgentTaskPage(value) {
	return isDynamicRecord(value) && isConversationSnapshot(value.conversation) && typeof value.hasOlder === "boolean";
}
function isAgentTaskWindow(value) {
	return isAgentTaskPage(value) && isDynamicRecord(value) && typeof value.hasNewer === "boolean";
}
function isAgentTaskReadState(value) {
	return isDynamicRecord(value) && isIdentifier(value.taskId) && isConversationReadState(value);
}
function isAgentTaskQueuedMessage(value) {
	return isDynamicRecord(value) && isIdentifier(value.deliveryId) && isBoundedString(value.text, 500) && isBoundedString(value.createdAt, 160);
}
function isAgentTask(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.agentId) && isIdentifier(value.threadId) && (value.worker == null || isDynamicRecord(value.worker) && isIdentifier(value.worker.parentAgentId) && isIdentifier(value.worker.parentThreadId) && Number.isSafeInteger(value.worker.step) && Number.isSafeInteger(value.worker.total)) && (value.parent == null || isAgentTaskParent(value.parent)) && (value.origin === "user" || value.origin === "agent") && isBoundedString(value.title, INPUT_LIMITS.agentTaskTitle) && isOneOf$1(AGENT_TASK_STATES, value.state) && (value.outcome === null || isOneOf$1(AGENT_TASK_OUTCOMES, value.outcome)) && (value.hold === null || isOneOf$1(AGENT_TASK_HOLDS, value.hold)) && (value.activeTurnId === null || isIdentifier(value.activeTurnId)) && (value.activity === void 0 || isAgentTaskActivity(value.activity)) && (value.progress === null || isBoundedString(value.progress, INPUT_LIMITS.agentTaskProgress)) && (value.error === null || isBoundedString(value.error, INPUT_LIMITS.agentTaskError)) && Array.isArray(value.queuedMessages) && value.queuedMessages.every(isAgentTaskQueuedMessage) && (value.queue === void 0 || Array.isArray(value.queue) && value.queue.every(isQueueDelivery)) && (value.awaitedReplies === void 0 || Array.isArray(value.awaitedReplies) && value.awaitedReplies.every(isAgentTaskAwaitedReply)) && isBoundedString(value.createdAt, 160) && isBoundedString(value.updatedAt, 160) && (value.closedAt === null || isBoundedString(value.closedAt, 160)) && (value.branch === void 0 || value.branch === null || isAgentTaskBranch(value.branch)) && (value.routineId === void 0 || value.routineId === null || isIdentifier(value.routineId)) && (value.runtime === void 0 || value.runtime === null || isDynamicRecord(value.runtime)) && (value.runOn === void 0 || value.runOn === null || isIdentifier(value.runOn)) && (value.firstMessageId === void 0 || isIdentifier(value.firstMessageId));
}
function isAgentTaskParent(value) {
	return isDynamicRecord(value) && isIdentifier(value.parentAgentId) && (value.parentTaskId === null || isIdentifier(value.parentTaskId)) && isIdentifier(value.parentThreadId) && isNullableBoundedString(value.parentTitle, INPUT_LIMITS.agentTaskTitle);
}
function isAgentTaskBranch(value) {
	return isDynamicRecord(value) && (value.sourceTaskId === null || isIdentifier(value.sourceTaskId)) && isNullableBoundedString(value.sourceTitle, INPUT_LIMITS.agentTaskTitle) && isIdentifier(value.sourceMessageId) && isIdentifier(value.throughMessageId);
}
function isAgentTasksSnapshot(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && Array.isArray(value.tasks) && value.tasks.length <= INPUT_LIMITS.agentTasks && value.tasks.every(isAgentTask) && isHostAgentTaskLimit(value.limit);
}
/** Why a folder adds no access: a folder that the agent can already change holds it. */
var AGENT_FOLDER_COVERAGE_REASONS = [
	"already-added",
	"in-workspace",
	"in-shared",
	"in-folder"
];
/**
* Why main refused a folder. `protected` is a folder that holds OpenBot data or other agents, the
* home folder or a disk root. `missing` is not an existing folder.
*/
var AGENT_FOLDER_REFUSALS = [
	"protected",
	"missing",
	"limit"
];
/**
* Why main refused an excluded folder. `outside` is not in a folder the agent can change; `root` is
* one of those folders itself.
*/
var AGENT_EXCLUSION_REFUSALS = [
	"outside",
	"root",
	"missing",
	"limit"
];
function isAgentAdditionalFolders(value) {
	return Array.isArray(value) && value.length <= 32 && value.every((path) => isBoundedString(path, INPUT_LIMITS.path) && path.length > 0);
}
function isFolderPaths(value) {
	return Array.isArray(value) && value.length <= 32 && value.every((path) => isBoundedString(path, INPUT_LIMITS.path));
}
function isAgentFolder(value) {
	return isDynamicRecord(value) && isBoundedString(value.path, INPUT_LIMITS.path) && isBoolean(value.found);
}
function isAgentFolderList(value) {
	return isDynamicRecord(value) && isBoundedString(value.workspace, INPUT_LIMITS.path) && isBoundedString(value.shared, INPUT_LIMITS.path) && Array.isArray(value.folders) && value.folders.length <= 32 && value.folders.every(isAgentFolder) && isFolderPaths(value.excluded);
}
function isCoverage(value) {
	return isDynamicRecord(value) && isOneOf$1(AGENT_FOLDER_COVERAGE_REASONS, value.reason) && isBoundedString(value.folder, INPUT_LIMITS.path);
}
function isAgentFolderChange(value) {
	if (!isAgentFolderList(value.list)) return false;
	if (value.outcome === "cancelled") return true;
	if (!isBoundedString(value.path, INPUT_LIMITS.path)) return false;
	if (value.outcome === "added") return isFolderPaths(value.replaced);
	if (value.outcome === "replaced" || value.outcome === "removed") return true;
	if (value.outcome === "covered") return isCoverage(value.coverage);
	return value.outcome === "refused" && isOneOf$1(AGENT_FOLDER_REFUSALS, value.refusal);
}
function isAgentExclusionChange(value) {
	if (!isAgentFolderList(value.list)) return false;
	if (value.outcome === "cancelled") return true;
	if (!isBoundedString(value.path, INPUT_LIMITS.path)) return false;
	if (value.outcome === "excluded") return isFolderPaths(value.replaced);
	if (value.outcome === "included") return true;
	if (value.outcome === "covered") return isBoundedString(value.folder, INPUT_LIMITS.path);
	return value.outcome === "refused" && isOneOf$1(AGENT_EXCLUSION_REFUSALS, value.refusal);
}
function decodeAgentFolderListFromMain(value) {
	if (!isAgentFolderList(value)) throw new Error("Invalid agent folders.");
	return value;
}
function decodeAgentFolderChangeFromMain(value) {
	if (!isDynamicRecord(value) || !isAgentFolderChange(value)) throw new Error("Invalid agent folder change.");
	return value;
}
function decodeAgentExclusionChangeFromMain(value) {
	if (!isDynamicRecord(value) || !isAgentExclusionChange(value)) throw new Error("Invalid agent folder change.");
	return value;
}
function isAgentFolderBrowseEntry(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, INPUT_LIMITS.path) && isBoundedString(value.path, INPUT_LIMITS.path);
}
function isAgentFolderBrowse(value) {
	return isDynamicRecord(value) && isBoundedString(value.path, INPUT_LIMITS.path) && (value.parentPath === null || isBoundedString(value.parentPath, INPUT_LIMITS.path)) && Array.isArray(value.entries) && value.entries.length <= 500 && value.entries.every(isAgentFolderBrowseEntry) && isBoolean(value.truncated) && isBoundedString(value.home, INPUT_LIMITS.path) && Array.isArray(value.volumes) && value.volumes.length <= 32 && value.volumes.every(isAgentFolderBrowseEntry);
}
function decodeAgentFolderBrowse(value) {
	if (!isAgentFolderBrowse(value)) throw new Error("Invalid agent folder browse.");
	return {
		path: value.path,
		parentPath: value.parentPath,
		entries: value.entries,
		truncated: value.truncated,
		home: value.home,
		volumes: value.volumes
	};
}
// packages/contracts/src/ipc-agent-session-settings.ts
function isAgentSessionSettingOverrides(value) {
	return isDynamicRecord(value) && Object.keys(value).length <= 32 && Object.entries(value).every(([identity, values]) => nonempty(identity, 160) && isDynamicRecord(values) && Object.keys(values).length <= 64 && Object.entries(values).every(([key, entry]) => nonempty(key, 256) && (typeof entry === "boolean" || isBoundedString(entry, 4096))));
}
function nonempty(value, maximum) {
	return isBoundedString(value, maximum) && value.length > 0;
}
function validValue(value) {
	return typeof value === "boolean" || typeof value === "string" && value.length <= 4096;
}
function validChoice(value) {
	return isDynamicRecord(value) && isBoundedString(value.value, 4096) && isBoundedString(value.name, 4096) && (value.description === void 0 || typeof value.description === "string" && value.description.length <= 16384) && (value.group === void 0 || isBoundedString(value.group, 4096));
}
function validOption(value) {
	return isDynamicRecord(value) && nonempty(value.id, 256) && isBoundedString(value.name, 4096) && (value.description === void 0 || typeof value.description === "string" && value.description.length <= 16384) && (value.category === void 0 || isBoundedString(value.category, 256)) && (value.type === "boolean" ? typeof value.currentValue === "boolean" : value.type === "select" && typeof value.currentValue === "string" && value.currentValue.length <= 4096 && Array.isArray(value.options) && value.options.length <= 4096 && value.options.every(validChoice));
}
function isAgentSessionSettings(value) {
	return isDynamicRecord(value) && nonempty(value.agentId, 128) && nonempty(value.providerIdentity, 160) && typeof value.pending === "boolean" && Array.isArray(value.options) && value.options.length <= 64 && value.options.every(validOption) && isDynamicRecord(value.overrides) && Object.keys(value.overrides).length <= 64 && Object.entries(value.overrides).every(([id, entry]) => nonempty(id, 256) && validValue(entry));
}
function isAgentSessionSettingResets(value) {
	return Array.isArray(value) && value.length <= 32 && value.every((identity) => nonempty(identity, 160));
}
// packages/contracts/src/ipc-agent-status.ts
var AGENT_PHASES = [
	"idle",
	"starting",
	"ready",
	"restarting",
	"blocked",
	"stopped"
];
var CAPABILITY_STATES = [
	"ready",
	"setup-required",
	"unavailable"
];
function isProviderModelSource(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "catalog") return true;
	return value.kind === "provider" && isBoundedString(value.name, 80) && value.name.trim().length > 0;
}
var PROVIDER_ACCOUNT_ID = /^(?:default|a[0-9a-f]{16})$/u;
/** The provider's own sign-in, or an account after the first as the account store names it. */
function isProviderAccountId(value) {
	return typeof value === "string" && PROVIDER_ACCOUNT_ID.test(value);
}
function isProviderAccountStatus(value) {
	return isDynamicRecord(value) && isProviderAccountId(value.id) && isNullableBoundedString(value.label, 60) && isNullableBoundedString(value.email, INPUT_LIMITS.email) && isBoundedString(value.state, INPUT_LIMITS.identifier) && isNullableBoundedString(value.message, INPUT_LIMITS.messageText) && (value.models === void 0 || Array.isArray(value.models) && value.models.every(isAgentModelOption));
}
function isAgentProviderStatus(value) {
	return isDynamicRecord(value) && isBoundedString(value.id, INPUT_LIMITS.identifier) && isBoundedString(value.state, INPUT_LIMITS.identifier) && (value.displayName === void 0 || isBoundedString(value.displayName, 80)) && isNullableBoundedString(value.version, 160) && isNullableBoundedString(value.message, INPUT_LIMITS.messageText) && (value.email === void 0 || isNullableBoundedString(value.email, INPUT_LIMITS.email)) && (value.connectionState === void 0 || isBoundedString(value.connectionState, INPUT_LIMITS.identifier)) && (value.signInPending === void 0 || typeof value.signInPending === "boolean") && (value.checkError === void 0 || isNullableBoundedString(value.checkError, INPUT_LIMITS.messageText)) && (value.cliSource === void 0 || isBoundedString(value.cliSource, INPUT_LIMITS.identifier)) && (value.cliIncomplete === void 0 || typeof value.cliIncomplete === "boolean") && (value.otherCliVersion === void 0 || isBoundedString(value.otherCliVersion, 160)) && (value.off === void 0 || typeof value.off === "boolean") && (value.restartPending === void 0 || typeof value.restartPending === "boolean") && (value.endpointsPending === void 0 || typeof value.endpointsPending === "boolean") && (value.apiKeyInUse === void 0 || typeof value.apiKeyInUse === "boolean") && (value.lastError === void 0 || isNullableBoundedString(value.lastError, INPUT_LIMITS.messageText)) && (value.lastErrorAt === void 0 || isFiniteNumber(value.lastErrorAt)) && (value.accounts === void 0 || Array.isArray(value.accounts) && value.accounts.length <= 10 && value.accounts.every(isProviderAccountStatus)) && (value.accountPool === void 0 || isProviderAccountPool(value.accountPool)) && (value.modelSource === void 0 || isProviderModelSource(value.modelSource));
}
function isProviderAccountPool(value) {
	return isDynamicRecord(value) && Array.isArray(value.leftOut) && value.leftOut.length <= 10 && value.leftOut.every(isProviderAccountId) && (value.inUse === null || isProviderAccountId(value.inUse));
}
function isAccountUsageWindow(value) {
	return isDynamicRecord(value) && isFiniteNumber(value.usedPercent) && (value.windowDurationMins === null || isFiniteNumber(value.windowDurationMins) && Number.isInteger(value.windowDurationMins) && value.windowDurationMins >= 0) && (value.resetsAt === null || isFiniteNumber(value.resetsAt));
}
function isAccountUsage(value) {
	return isDynamicRecord(value) && Array.isArray(value.limits) && value.limits.every((limit) => isDynamicRecord(limit) && isBoundedString(limit.id, INPUT_LIMITS.identifier) && (limit.accountId === void 0 || isProviderAccountId(limit.accountId)) && (limit.primary === null || isAccountUsageWindow(limit.primary)) && (limit.secondary === null || isAccountUsageWindow(limit.secondary)) && (limit.tertiary === void 0 || isAccountUsageWindow(limit.tertiary)) && (limit.groups === void 0 || Array.isArray(limit.groups) && limit.groups.length <= 16 && limit.groups.every(isAccountUsageGroup)) && (limit.sharedQuotaWith === void 0 || isAgentProvider(limit.sharedQuotaWith)) && (limit.creditsAvailable === void 0 || typeof limit.creditsAvailable === "boolean"));
}
function isAccountUsageGroup(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, INPUT_LIMITS.identifier) && Array.isArray(value.models) && value.models.length <= 16 && value.models.every((model) => isBoundedString(model, INPUT_LIMITS.identifier)) && (value.primary === null || isAccountUsageWindow(value.primary)) && (value.secondary === null || isAccountUsageWindow(value.secondary));
}
function isAgentStatus(value) {
	if (!isDynamicRecord(value) || !isDynamicRecord(value.auth) || !isDynamicRecord(value.capabilities)) return false;
	return isOneOf$1(AGENT_PHASES, value.phase) && isNullableBoundedString(value.cliVersion, 160) && isBoundedString(value.auth.kind, INPUT_LIMITS.identifier) && isOneOf$1(CAPABILITY_STATES, value.capabilities.chat) && isOneOf$1(CAPABILITY_STATES, value.capabilities.browser) && isOneOf$1(CAPABILITY_STATES, value.capabilities.computerUse) && (value.providers === void 0 || Array.isArray(value.providers) && value.providers.every(isAgentProviderStatus)) && isNullableBoundedString(value.message, INPUT_LIMITS.messageText) && value.fullAccess === true;
}
/**
* What the provider did with a reset. `nothingToReset` and `alreadyRedeemed` spend no new credit;
* `noCredit` means the account had none left.
*/
var PROVIDER_USAGE_RESET_OUTCOMES = [
	"reset",
	"nothingToReset",
	"noCredit",
	"alreadyRedeemed"
];
var BROWSER_PROFILE_ID = /^[0-9a-f]{32}$/u;
function isBrowserProfileId(value) {
	return isString(value) && BROWSER_PROFILE_ID.test(value);
}
/** The trimmed name, or null when it is empty or too long. */
function browserProfileName(value) {
	if (!isString(value)) return null;
	const name = value.trim();
	return name.length > 0 && name.length <= 60 ? name : null;
}
function isAgentBrowserProfile(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "shared" || value.kind === "agent") return Object.keys(value).length === 1;
	return value.kind === "profile" && isBrowserProfileId(value.profileId) && Object.keys(value).length === 2;
}
function decodeBrowserProfileSummary(value) {
	const name = isDynamicRecord(value) ? browserProfileName(value.name) : null;
	if (!isDynamicRecord(value) || !isBrowserProfileId(value.id) || name === null || !isAvatarHue(value.hue) || !Array.isArray(value.agentIds) || !value.agentIds.every(isIdentifier) || !integerInRange(value.tabCount, 0, Number.MAX_SAFE_INTEGER)) throw new Error("Invalid browser profile.");
	return {
		id: value.id,
		name,
		hue: value.hue,
		agentIds: [...value.agentIds],
		tabCount: value.tabCount
	};
}
function decodeBrowserProfileList(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.profiles) || value.profiles.length > 100 || !Array.isArray(value.sharedAgentIds) || !value.sharedAgentIds.every(isIdentifier)) throw new Error("Invalid browser profiles.");
	return {
		profiles: value.profiles.map(decodeBrowserProfileSummary),
		sharedAgentIds: [...value.sharedAgentIds]
	};
}
function decodeAgentBrowserProfile(value) {
	if (!isAgentBrowserProfile(value)) throw new Error("Invalid browser profile.");
	return value.kind === "profile" ? {
		kind: "profile",
		profileId: value.profileId
	} : { kind: value.kind };
}
function decodeBrowserTabProfiles(value) {
	if (!Array.isArray(value)) throw new Error("Invalid browser tab profiles.");
	return value.map((entry) => {
		if (!isDynamicRecord(entry) || !isIdentifier(entry.tabId)) throw new Error("Invalid browser tab profile.");
		if (entry.name === null && entry.hue === null) return {
			tabId: entry.tabId,
			name: null,
			hue: null
		};
		const name = browserProfileName(entry.name);
		if (name === null || !isAvatarHue(entry.hue)) throw new Error("Invalid browser tab profile.");
		return {
			tabId: entry.tabId,
			name,
			hue: entry.hue
		};
	});
}
// packages/contracts/src/ipc-hidden-agents.ts
function isHiddenAt(value) {
	return isBoundedString(value, 64) && value.length > 0 && !Number.isNaN(Date.parse(value));
}
function isHiddenAgent(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => key === "agentId" || key === "hiddenAt") && isIdentifier(value.agentId) && isHiddenAt(value.hiddenAt);
}
function isHiddenAgentsSnapshot(value) {
	return isDynamicRecord(value) && Array.isArray(value.agents) && value.agents.length <= INPUT_LIMITS.agents && value.agents.every(isHiddenAgent) && new Set(value.agents.map((agent) => agent.agentId)).size === value.agents.length;
}
// packages/contracts/src/ipc-agents.ts
/**
* How far an agent may reach on this computer. `workspace` limits writes to the agent's workspace, the
* shared folder and the temporary folders; `full` is the unrestricted access every agent had before the setting existed.
*/
var AGENT_ACCESS_MODES = ["full", "workspace"];
function isAgentAccess(value) {
	return isOneOf$1(AGENT_ACCESS_MODES, value);
}
/** The agent settings that have an account default. An agent with no value of its own follows it. */
var AGENT_DEFAULT_KEYS = [
	"allowAutomation",
	"allowNewChat",
	"quickAcknowledgement"
];
/** Off, which is what every agent had before the defaults existed. The commit co-author is on. */
var DEFAULT_AGENT_DEFAULTS = {
	allowAutomation: false,
	allowNewChat: false,
	quickAcknowledgement: false,
	planStartAfterMs: 1e4,
	automationRunsPerHour: 30,
	commitCoAuthor: true
};
function isAutomationRunsPerHour(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 1e4;
}
function isPlanStartAfterMs(value) {
	return value === null || typeof value === "number" && Number.isSafeInteger(value) && value % 1e3 === 0 && value >= 5e3 && value <= 2147483647;
}
function isAgentDefaults(value) {
	return isDynamicRecord(value) && AGENT_DEFAULT_KEYS.every((key) => isBoolean(value[key])) && isPlanStartAfterMs(value.planStartAfterMs) && isAutomationRunsPerHour(value.automationRunsPerHour) && isBoolean(value.commitCoAuthor);
}
function isAgentModelChoice(value) {
	return isDynamicRecord(value) && isAgentProvider(value.provider) && isAgentModel(value.model) && (value.providerAccountId === void 0 || isProviderAccountId(value.providerAccountId));
}
function isAgentUsageLimitReturn(value) {
	return isDynamicRecord(value) && isAgentModelChoice(value) && isReasoningEffort(value.reasoningEffort) && (value.cause === void 0 || isString(value.cause)) && (value.fastMode === void 0 || isBoolean(value.fastMode)) && (value.ultrafast === void 0 || isBoolean(value.ultrafast));
}
function isAgentPendingRuntime(value) {
	return isDynamicRecord(value) && isAgentModelChoice(value) && isReasoningEffort(value.reasoningEffort);
}
function isAgentBackupModels(value) {
	return isDynamicRecord(value) && isBoolean(value.automatic) && Array.isArray(value.order) && value.order.length <= 8 && value.order.every(isAgentModelChoice);
}
/** The listing an agent was added from, as the host sends it. Clients read it to show what is installed. */
function isAgentMarketplaceSource(value) {
	return isDynamicRecord(value) && isIdentifier(value.listingId) && isIdentifier(value.versionId) && isNumber(value.version) && Number.isInteger(value.version) && Array.isArray(value.skillIds) && value.skillIds.length <= INPUT_LIMITS.agents && value.skillIds.every(isIdentifier) && Array.isArray(value.routineIds) && value.routineIds.length <= INPUT_LIMITS.agentRoutines && value.routineIds.every(isIdentifier);
}
function isAgentSummary(value) {
	return isDynamicRecord(value) && isAgentProvider(value.provider) && hasAgentSummaryFields(value);
}
function isClientAgentSummary(value) {
	return isDynamicRecord(value) && isAgentProviderRef(value.provider) && hasAgentSummaryFields(value);
}
function hasAgentSummaryFields(value) {
	return isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.title, INPUT_LIMITS.agentTitle) && isBoundedString(value.description, INPUT_LIMITS.agentDescription) && isBoolean(value.notifications) && isAgentModel(value.model) && isReasoningEffort(value.reasoningEffort) && (value.sessionSettingOverrides === void 0 || isAgentSessionSettingOverrides(value.sessionSettingOverrides)) && (value.sessionSettingResets === void 0 || isAgentSessionSettingResets(value.sessionSettingResets)) && (value.access === void 0 || isAgentAccess(value.access)) && (value.additionalFolders === void 0 || isAgentAdditionalFolders(value.additionalFolders)) && (value.excludedFolders === void 0 || isAgentAdditionalFolders(value.excludedFolders)) && (value.computerUse === void 0 || isBoolean(value.computerUse)) && (value.allowAutomation === void 0 || isBoolean(value.allowAutomation)) && (value.allowNewChat === void 0 || isBoolean(value.allowNewChat)) && (value.quickAcknowledgement === void 0 || isBoolean(value.quickAcknowledgement)) && (value.ownBrowserSession === void 0 || isBoolean(value.ownBrowserSession)) && (value.browserProfileId === void 0 || isBrowserProfileId(value.browserProfileId)) && (value.fastMode === void 0 || isBoolean(value.fastMode)) && (value.ultrafast === void 0 || isBoolean(value.ultrafast)) && (value.busyMessageMode === void 0 || isBusyMessageMode(value.busyMessageMode)) && (value.taskLimit === void 0 || isAgentTaskLimit(value.taskLimit)) && (value.providerAccountId === void 0 || isProviderAccountId(value.providerAccountId)) && (value.backupModels === void 0 || isAgentBackupModels(value.backupModels)) && (value.usageLimitReturn === void 0 || isAgentUsageLimitReturn(value.usageLimitReturn)) && (value.pendingRuntime === void 0 || isAgentPendingRuntime(value.pendingRuntime)) && (value.pinnedAccountId === void 0 || isProviderAccountId(value.pinnedAccountId)) && (value.hiddenAt === void 0 || isHiddenAt(value.hiddenAt)) && (value.threadId === null || isIdentifier(value.threadId)) && isBoundedString(value.workspacePath, INPUT_LIMITS.path) && isBoundedString(value.preview, INPUT_LIMITS.messageText) && (value.updatedAt === null || isBoundedString(value.updatedAt, 160)) && isAvatarSeed(value.avatarSeed) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && (value.avatarColor === void 0 || value.avatarColor === null || isAvatarColor(value.avatarColor)) && (value.chatColor === void 0 || isAvatarColor(value.chatColor)) && (value.avatarUrl === null || isBoundedString(value.avatarUrl, INPUT_LIMITS.avatarUrl)) && (value.marketplaceSource === void 0 || isAgentMarketplaceSource(value.marketplaceSource));
}
// packages/contracts/src/team-protocol/agent-defaults-v1.ts
var AGENT_DEFAULTS_ROUTES = {
	settings: "/v1/admin/agents/defaults",
	update: "/v1/admin/agents/defaults/update",
	choice: "/v1/admin/agents/defaults/choice"
};
AGENT_DEFAULTS_ROUTES.settings, AGENT_DEFAULTS_ROUTES.update, AGENT_DEFAULTS_ROUTES.choice;
// packages/contracts/src/ipc-agent-admin.ts
function isAgentAdminSettings(value) {
	return isDynamicRecord(value) && isAgentAccess(value.access) && isBoolean(value.autoApprove) && isBoolean(value.autoApproveLocked);
}
function decodeAgentAdminSettings(value) {
	if (!isAgentAdminSettings(value)) throw new Error("Invalid agent settings response.");
	return value;
}
function isAgentHostSettings(value) {
	return isDynamicRecord(value) && isBoolean(value.computerUse) && isBoolean(value.allowAutomation) && (value.busyMessageMode === null || isBusyMessageMode(value.busyMessageMode)) && isBusyMessageMode(value.defaultBusyMessageMode);
}
function copyModelChoice({ provider, model, providerAccountId }) {
	return {
		provider,
		model,
		...providerAccountId === void 0 ? {} : { providerAccountId }
	};
}
/**
* Refuses a provider that this OpenBot does not know, so the client hides the setting instead of
* saving an order without it. Copies only the known fields.
*/
function decodeBackupModels(value) {
	if (value === null) return null;
	if (!isAgentBackupModels(value)) throw new Error("Invalid backup models.");
	return {
		automatic: value.automatic,
		order: value.order.map(copyModelChoice)
	};
}
function decodeAgentBackupModelSettings(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid backup models.");
	const back = value.usageLimitReturn;
	if (back !== null && !isAgentUsageLimitReturn(back)) throw new Error("Invalid backup models.");
	return {
		backupModels: decodeBackupModels(value.backupModels),
		usageLimitReturn: back && {
			...copyModelChoice(back),
			reasoningEffort: back.reasoningEffort
		}
	};
}
function decodeAgentNewChatSettings(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.allowNewChat)) throw new Error("Invalid new chat setting.");
	return { allowNewChat: value.allowNewChat };
}
function decodeAgentPlanCardSettings(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.quickAcknowledgement)) throw new Error("Invalid plan card setting.");
	return { quickAcknowledgement: value.quickAcknowledgement };
}
function decodeAgentFastModeSettings(value) {
	if (!isDynamicRecord(value) || value.fastMode !== null && !isBoolean(value.fastMode) || value.ultrafast !== void 0 && !isBoolean(value.ultrafast)) throw new Error("Invalid fast mode setting.");
	return {
		fastMode: value.fastMode,
		...value.fastMode === true && value.ultrafast === true ? { ultrafast: true } : {}
	};
}
function decodeAddedAgent(value) {
	if (!isDynamicRecord(value) || !isIdentifier(value.id) || typeof value.name !== "string") throw new Error("Invalid added agent response.");
	return {
		id: value.id,
		name: value.name
	};
}
function decodeOwnFlag(value) {
	if (value === null || isBoolean(value)) return value;
	throw new Error("Invalid agent defaults.");
}
function decodeAgentDefaultsOverview(value) {
	if (!isDynamicRecord(value) || !isAgentDefaults(value.defaults) || !isBusyMessageMode(value.busyMessageMode) || !Array.isArray(value.agents)) throw new Error("Invalid agent defaults.");
	const { defaults } = value;
	return {
		defaults: {
			allowAutomation: defaults.allowAutomation,
			allowNewChat: defaults.allowNewChat,
			quickAcknowledgement: defaults.quickAcknowledgement,
			planStartAfterMs: defaults.planStartAfterMs,
			automationRunsPerHour: defaults.automationRunsPerHour,
			commitCoAuthor: defaults.commitCoAuthor
		},
		busyMessageMode: value.busyMessageMode,
		agents: value.agents.map((agent) => {
			if (!isDynamicRecord(agent) || !isIdentifier(agent.agentId) || agent.busyMessageMode !== null && !isBusyMessageMode(agent.busyMessageMode)) throw new Error("Invalid agent defaults.");
			return {
				agentId: agent.agentId,
				allowAutomation: decodeOwnFlag(agent.allowAutomation),
				allowNewChat: decodeOwnFlag(agent.allowNewChat),
				quickAcknowledgement: decodeOwnFlag(agent.quickAcknowledgement),
				busyMessageMode: agent.busyMessageMode
			};
		})
	};
}
// packages/contracts/src/ipc-agent-analytics.ts
var AnalyticsInputError = class extends Error {};
function dateValue(value) {
	if (!isString(value) || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new AnalyticsInputError("Invalid analytics date.");
	return value;
}
function parseAnalyticsRange(value) {
	if (!isDynamicRecord(value) || !isString(value.timeZone) || value.timeZone.length > 100) throw new AnalyticsInputError("Invalid analytics request.");
	const startDate = dateValue(value.startDate);
	const endDate = dateValue(value.endDate);
	if (startDate > endDate || Date.parse(endDate) - Date.parse(startDate) > 316224e5) throw new AnalyticsInputError("Choose an analytics range of at most 367 days.");
	try {
		new Intl.DateTimeFormat("en", { timeZone: value.timeZone }).format();
	} catch {
		throw new AnalyticsInputError("Invalid analytics time zone.");
	}
	return {
		startDate,
		endDate,
		timeZone: value.timeZone
	};
}
function parseAgentAnalyticsInput(value) {
	if (!isDynamicRecord(value) || !isString(value.agentId) || !value.agentId || value.agentId.length > 256) throw new AnalyticsInputError("Invalid analytics request.");
	return {
		...parseAnalyticsRange(value),
		agentId: value.agentId
	};
}
function number$2(value) {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Invalid analytics number.");
	return value;
}
function nullableNumber(value) {
	return value === null ? null : number$2(value);
}
function token(value) {
	const parsed = nullableNumber(value);
	if (parsed !== null && !Number.isSafeInteger(parsed)) throw new Error("Invalid analytics token count.");
	return parsed;
}
function decodeUsageTokens(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid usage tokens.");
	return {
		uncachedInput: token(value.uncachedInput),
		cachedInput: token(value.cachedInput),
		cacheCreation: token(value.cacheCreation),
		output: token(value.output)
	};
}
function totals(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid analytics totals.");
	return {
		...decodeUsageTokens(value),
		processedTokens: number$2(value.processedTokens),
		estimatedCostUsd: nullableNumber(value.estimatedCostUsd),
		sessions: number$2(value.sessions),
		userMessages: number$2(value.userMessages),
		assistantMessages: number$2(value.assistantMessages),
		turns: number$2(value.turns),
		missingUsageTurns: number$2(value.missingUsageTurns),
		unpricedRecords: number$2(value.unpricedRecords),
		incompleteRecords: number$2(value.incompleteRecords)
	};
}
function timestamp(value) {
	if (!isString(value) || !Number.isFinite(Date.parse(value))) throw new Error("Invalid analytics timestamp.");
	return value;
}
function decodeAnalyticsReport(value) {
	const input = parseAnalyticsRange(value);
	if (!isDynamicRecord(value) || !Array.isArray(value.daily) || !Array.isArray(value.models)) throw new Error("Invalid agent analytics.");
	return {
		...input,
		collectionStartedAt: timestamp(value.collectionStartedAt),
		updatedAt: value.updatedAt === null ? null : timestamp(value.updatedAt),
		totals: totals(value.totals),
		daily: value.daily.map((day) => {
			if (!isDynamicRecord(day)) throw new Error("Invalid daily analytics.");
			return {
				...totals(day),
				date: dateValue(day.date)
			};
		}),
		models: value.models.map((model) => {
			if (!isDynamicRecord(model) || !isString(model.provider) || !isString(model.model) || model.model.length > 256 || model.provider.length > 100 || number$2(model.share) > 1) throw new Error("Invalid model analytics.");
			return {
				...totals(model),
				provider: model.provider,
				model: model.model,
				share: number$2(model.share)
			};
		})
	};
}
function decodeAnalyticsAgents(value) {
	if (!Array.isArray(value)) throw new Error("Invalid agent analytics rows.");
	return value.map((agent) => {
		if (!isDynamicRecord(agent) || !isString(agent.agentId) || !agent.agentId || agent.agentId.length > 256) throw new Error("Invalid agent analytics row.");
		if (number$2(agent.share) > 1) throw new Error("Invalid agent analytics row.");
		return {
			...totals(agent),
			agentId: agent.agentId,
			share: number$2(agent.share)
		};
	});
}
function decodeAnalyticsProviderDays(value) {
	if (!Array.isArray(value)) throw new Error("Invalid provider analytics rows.");
	return value.map((cell) => {
		if (!isDynamicRecord(cell) || !isString(cell.provider) || cell.provider.length > 100) throw new Error("Invalid provider analytics row.");
		return {
			date: dateValue(cell.date),
			provider: cell.provider,
			processedTokens: number$2(cell.processedTokens),
			...cell.cachedInput === void 0 ? {} : { cachedInput: token(cell.cachedInput) },
			estimatedCostUsd: nullableNumber(cell.estimatedCostUsd)
		};
	});
}
function decodeAgentAnalytics(value) {
	return {
		...decodeAnalyticsReport(value),
		...parseAgentAnalyticsInput(value)
	};
}
function decodeOptionalAgentAnalytics(value) {
	return value === null ? null : decodeAgentAnalytics(value);
}
// packages/contracts/src/ipc-agent-colors.ts
/** The `agent-colors-v1` list bound. A server can keep more agents than one IPC agent list. */
var AGENT_COLORS_LIMIT = 1e3;
function isAgentColorEntry(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => key === "agentId" || key === "color") && isIdentifier(value.agentId) && isAvatarColor(value.color);
}
function isAgentColors(value) {
	return isDynamicRecord(value) && Array.isArray(value.agents) && value.agents.length <= AGENT_COLORS_LIMIT && value.agents.every(isAgentColorEntry) && new Set(value.agents.map((agent) => agent.agentId)).size === value.agents.length;
}
// packages/contracts/src/ipc-agent-computer.ts
function decodeAgentComputerAccountAllowance(value) {
	if (!isDynamicRecord(value) || !isNumber(value.seconds_remaining) || !isNumber(value.minutes_remaining) || !Number.isSafeInteger(value.seconds_remaining) || value.seconds_remaining < 0 || !Number.isSafeInteger(value.minutes_remaining) || value.minutes_remaining < 0 || !isString(value.resets_at) || !Number.isFinite(Date.parse(value.resets_at))) throw new Error("Invalid Computer allowance.");
	return {
		seconds_remaining: value.seconds_remaining,
		minutes_remaining: value.minutes_remaining,
		resets_at: value.resets_at
	};
}
// packages/contracts/src/ipc-browser-secret.ts
function isBrowserSecretRequest(value) {
	if (!isDynamicRecord(value) || value.requiresReload !== void 0 && value.requiresReload !== true) return false;
	if (value.method !== "password" && value.method !== "otp" && value.method !== "authenticator") return false;
	if (!Number.isInteger(value.digits) || typeof value.digits !== "number" || value.digits < 4 || value.digits > 12) return false;
	if (!isString(value.origin) || value.origin.length > 2048) return false;
	try {
		const url = new URL(value.origin);
		return url.protocol === "https:" && url.origin === value.origin;
	} catch {
		return false;
	}
}
// packages/contracts/src/ipc-approvals.ts
function isAgentApprovalPermissions(value) {
	return isDynamicRecord(value) && isDynamicRecord(value.fileSystem) && isPathList(value.fileSystem.read) && isPathList(value.fileSystem.write) && isBoolean(value.network);
}
function isPathList(value) {
	return Array.isArray(value) && value.length <= INPUT_LIMITS.agents && value.every((path) => isBoundedString(path, INPUT_LIMITS.path));
}
function isAgentApproval(value) {
	if (!isDynamicRecord(value)) return false;
	return isRequestId(value.requestId) && isIdentifier(value.agentId) && isIdentifier(value.threadId) && isIdentifier(value.turnId) && isOneOf$1([
		"command",
		"file-change",
		"permissions"
	], value.kind) && isNullableBoundedString(value.command, INPUT_LIMITS.messageText) && isNullableBoundedString(value.cwd, INPUT_LIMITS.path) && isNullableBoundedString(value.reason, INPUT_LIMITS.messageText) && isNullableBoundedString(value.grantRoot, INPUT_LIMITS.path) && (value.permissions === null || isAgentApprovalPermissions(value.permissions));
}
function isApprovalAutomationPreference(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.defaultAutoApprove)) return false;
	if (!isDynamicRecord(value.autoApproveOverrides)) return false;
	const entries = Object.entries(value.autoApproveOverrides);
	return entries.length <= INPUT_LIMITS.agents && entries.every(([id, enabled]) => isIdentifier(id) && isBoolean(enabled));
}
/** `sign-in-blocked`: the site refused the sign-in from the host's address. */
var BROWSER_TAKEOVER_REASONS = ["sign-in-blocked"];
/**
* Why OpenBot did not fill a saved login, so a password or code card asks the user:
* - `agent-script`: a script that the agent ran can still run in a page of this site.
* - `field-kind`: the agent's target is not a password field, or not a code field.
* - `login-choice`: several logins fit and the agent named none, or it named one that this site does not have.
* - `no-secret`: the login has no password, or no authenticator key.
* - `vault-unreadable`: the password manager could not be read.
*/
var BROWSER_VAULT_SKIP_REASONS = [
	"agent-script",
	"field-kind",
	"login-choice",
	"no-secret",
	"vault-unreadable"
];
function isBrowserTakeoverRequest(value) {
	return isDynamicRecord(value) && isRequestId(value.requestId) && isIdentifier(value.agentId) && isIdentifier(value.threadId) && isIdentifier(value.turnId) && isIdentifier(value.tabId) && (value.secret === void 0 || isBrowserSecretRequest(value.secret)) && (value.reason === void 0 || isOneOf$1(BROWSER_TAKEOVER_REASONS, value.reason)) && (value.vaultSkip === void 0 || isOneOf$1(BROWSER_VAULT_SKIP_REASONS, value.vaultSkip));
}
// packages/contracts/src/ipc-mcp-servers.ts
/**
* The MCP server configuration the settings panel edits, the pure rules around it, and the wire
* shapes the renderer and the main process share.
*
* "Server" in this repository means a joined team server or the local Team API host. An MCP server
* is an unrelated thing, so every name here carries `mcp` and nothing here touches `ServerSummary`.
*
* The presentation-only helpers - a blank draft, the badge text, the badge variant - stay in
* `src/renderer/src/features/servers/mcp-servers.ts`, which re-exports these types. What lives here
* is what the main process must not re-implement: a second copy of `normalizeMcpConfig` would let
* the row hold something the form never previewed.
*/
var MCP_TRANSPORTS = ["stdio", "http"];
function isMcpServerConfig(value) {
	return isDynamicRecord(value) && isBounded(value.id, INPUT_LIMITS.identifier) && isBounded(value.name, INPUT_LIMITS.mcpServerName) && isOneOf$1(MCP_TRANSPORTS, value.transport) && isBoolean(value.enabled) && isBounded(value.command, INPUT_LIMITS.mcpCommand) && isBoundedList(value.args, INPUT_LIMITS.mcpArgs, INPUT_LIMITS.mcpArgValue) && isPairList(value.env, INPUT_LIMITS.mcpEnvVariables, INPUT_LIMITS.mcpEnvValue) && isBoundedList(value.envPassthrough, INPUT_LIMITS.mcpEnvVariables, INPUT_LIMITS.mcpEnvName) && isBounded(value.workingDirectory, INPUT_LIMITS.path) && isBounded(value.url, INPUT_LIMITS.mcpUrl) && isPairList(value.headers, INPUT_LIMITS.mcpHeaders, INPUT_LIMITS.mcpHeaderValue);
}
function isMcpTestResult(value) {
	return isDynamicRecord(value) && isToolCount(value.toolCount) && isErrorText(value.error);
}
function decodeMcpServerConfigs(value) {
	if (!Array.isArray(value) || value.length > INPUT_LIMITS.mcpServers || !value.every(isMcpServerConfig)) throw new Error("Invalid MCP server response.");
	return value;
}
function decodeMcpTestResult(value) {
	if (!isMcpTestResult(value)) throw new Error("Invalid MCP server response.");
	return value;
}
function decodeMcpSignInStates(value) {
	if (!Array.isArray(value) || value.length > INPUT_LIMITS.mcpServers || !value.every(isMcpSignInState)) throw new Error("Invalid MCP server response.");
	return value;
}
/** The page of a relayed sign-in that waits on this computer, or `null`. */
function decodeMcpSignInRelayPage(value) {
	if (value === null) return null;
	if (!isDynamicRecord(value) || !isBounded(value.authorizeHost, INPUT_LIMITS.mcpUrl) || value.url !== null && !isBounded(value.url, INPUT_LIMITS.signInRelayAddress) || !isBoolean(value.listening) || !isBoolean(value.pasteable)) throw new Error("Invalid MCP server response.");
	return {
		authorizeHost: value.authorizeHost,
		url: value.url,
		listening: value.listening,
		pasteable: value.pasteable
	};
}
/** The host tab that shows a remote sign-in page, or `null` while there is none. */
function decodeMcpSignInPage(value) {
	if (value !== null && !isBounded(value, INPUT_LIMITS.identifier)) throw new Error("Invalid MCP server response.");
	return value;
}
function decodeMcpSignInAppState(value) {
	if (!isDynamicRecord(value) || value.redirectUrl !== null && !isBounded(value.redirectUrl, INPUT_LIMITS.mcpUrl) || value.app !== null && !isMcpSignInApp(value.app)) throw new Error("Invalid MCP server response.");
	return {
		redirectUrl: value.redirectUrl,
		app: value.app
	};
}
function isMcpSignInApp(value) {
	return isDynamicRecord(value) && isBounded(value.clientId, INPUT_LIMITS.mcpClientId) && value.clientId.length > 0 && isBoolean(value.secretSaved) && isBounded(value.scope, INPUT_LIMITS.mcpScope);
}
function isMcpSignInState(value) {
	return isDynamicRecord(value) && isBounded(value.mcpServerId, INPUT_LIMITS.identifier) && isBoolean(value.signedIn) && (value.needsSignIn === void 0 || isBoolean(value.needsSignIn));
}
/** Empty is allowed everywhere here: an unused transport's fields are cleared, not absent. */
function isBounded(value, maximum) {
	return isString(value) && value.length <= maximum;
}
function isBoundedList(value, count, each) {
	return Array.isArray(value) && value.length <= count && value.every((item) => isBounded(item, each));
}
function isPair(value, each) {
	return isDynamicRecord(value) && isBounded(value.key, INPUT_LIMITS.mcpEnvName) && isBounded(value.value, each);
}
function isPairList(value, count, each) {
	return Array.isArray(value) && value.length <= count && value.every((item) => isPair(item, each));
}
function isToolCount(value) {
	return isNumber(value) && Number.isInteger(value) && value >= 0 && value <= INPUT_LIMITS.mcpToolCount;
}
function isErrorText(value) {
	return value === null || isBounded(value, INPUT_LIMITS.mcpErrorText);
}
// packages/contracts/src/ipc-skills.ts
/** In the order that the Marketplace shows them: most users are not developers, so Coding comes late. */
var SKILL_CATEGORIES = [
	"productivity",
	"documents",
	"design",
	"research",
	"data-analytics",
	"automation",
	"coding",
	"other"
];
/**
* `workspace` is a skill folder in `.agents/skills`, `.claude/skills` or `.opencode/skills` of the
* agent workspace that OpenBot did not install. OpenBot lists it read-only and never writes to it.
*/
var INSTALLED_SKILL_ORIGINS = [
	"marketplace",
	"managed",
	"local",
	"workspace"
];
function isSkillCategory(value) {
	return isOneOf$1(SKILL_CATEGORIES, value);
}
/** A valid `location` or `problem` of an {@link InstalledSkill}. */
function isSkillNote(value) {
	return isString(value) && value.length > 0 && value.length <= 1024;
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeHostSkillLearning(value) {
	if (!isDynamicRecord(value) || !isString(value.mode) || !Array.isArray(value.choices) || !value.choices.every(isString)) throw new Error("Invalid skill learning setting.");
	return {
		mode: value.mode,
		choices: [...value.choices]
	};
}
function decodeSaveSkillSuggestionResult(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.saved)) throw new Error("Invalid skill suggestion result.");
	return { saved: value.saved };
}
// packages/contracts/src/ipc-browser-dock.ts
/** The bounds of one presentation and one frame. A larger value is not valid, so main rejects the whole value. */
var BROWSER_DOCK_LIMITS = {
	skills: 500,
	/** A skill id, slug, name or description. A host does not bound all of them, so this bound is generous. */
	skillText: 4096,
	deliveries: 200,
	/** The glass shapes that the overlay reports. The dock has far fewer. */
	glass: 16,
	/** The largest size, in CSS pixels, of the dock frame and of each glass shape. */
	frameSize: 16384,
	/** The largest blur radius, in CSS pixels. */
	blur: 64,
	replyBody: INPUT_LIMITS.messageText,
	label: 600
};
function isBrowserDockPresentation(value) {
	return isDynamicRecord(value) && isBrowserDockAgent(value.agent) && isList$1(value.agents, INPUT_LIMITS.agents, isBrowserDockAgent) && isList$1(value.skills, BROWSER_DOCK_LIMITS.skills, isBrowserDockSkill) && isList$1(value.mcpServers, INPUT_LIMITS.mcpServers, isBrowserDockMcpServer) && isDraft(value.draft) && isCount$3(value.focusRequest) && isOneOf$1([
		"enter",
		"meta-enter",
		"ctrl-enter"
	], value.sendShortcut) && isBoolean(value.working) && isList$1(value.deliveries, BROWSER_DOCK_LIMITS.deliveries, isQueueDelivery) && (value.hold === null || isQueueHold(value.hold)) && (value.editingDeliveryId === null || isIdentifier(value.editingDeliveryId)) && isBoolean(value.canSteer) && isBoolean(value.steerSupported) && isBoolean(value.canRunAsTask) && (value.island === null || isBrowserDockIsland(value.island)) && isBoolean(value.handoffPending) && isBoolean(value.canHandoff);
}
function isBrowserDockAction(value) {
	if (!isDynamicRecord(value) || !isString(value.type)) return false;
	switch (value.type) {
		case "value-change":
		case "send": return isBoundedString(value.text, INPUT_LIMITS.messageText);
		case "steer":
		case "run-as-task":
		case "cancel":
		case "edit": return isIdentifier(value.deliveryId);
		case "reorder": return isList$1(value.deliveryIds, BROWSER_DOCK_LIMITS.deliveries, isIdentifier);
		case "dismiss-reply": return isIdentifier(value.id);
		case "answer-prompt": return isRequestId(value.requestId) && isPromptAnswers(value.answers);
		case "respond-approval": return isRequestId(value.requestId) && isOneOf$1(["accept", "decline"], value.decision);
		case "select-agent": return isIdentifier(value.agentId);
		case "open-link": return isBoundedString(value.url, INPUT_LIMITS.browserUrl) && value.url.length > 0;
		case "stop":
		case "cancel-edit":
		case "handoff":
		case "open-chat": return true;
		default: return false;
	}
}
function isCount$3(value) {
	return integerInRange(value, 0, Number.MAX_SAFE_INTEGER);
}
function isList$1(value, maximum, isItem) {
	return Array.isArray(value) && value.length <= maximum && value.every(isItem);
}
function isDraft(value) {
	return isDynamicRecord(value) && isBoundedString(value.text, INPUT_LIMITS.messageText) && isCount$3(value.revision);
}
/**
* The answers of a question card: no entry when the user cancels, and no answer for a skipped question. Main
* checks them again when the main renderer sends them on.
*/
function isPromptAnswers(value) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	if (entries.length > INPUT_LIMITS.promptQuestions) return false;
	let total = 0;
	for (const [questionId, answers] of entries) {
		if (!isBoundedString(questionId, INPUT_LIMITS.identifier) || !Array.isArray(answers) || answers.length > INPUT_LIMITS.promptAnswersPerQuestion) return false;
		for (const answer of answers) {
			if (!isBoundedString(answer, INPUT_LIMITS.promptAnswerText)) return false;
			total += answer.length;
		}
	}
	return total <= INPUT_LIMITS.promptAnswersTotalText;
}
function isBrowserDockAgent(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.title, INPUT_LIMITS.agentTitle) && isBoundedString(value.description, INPUT_LIMITS.agentDescription) && isBoundedString(value.avatarSeed, INPUT_LIMITS.identifier) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && isNullableBoundedString(value.avatarUrl, INPUT_LIMITS.avatarUrl);
}
function isBrowserDockSkill(value) {
	return isDynamicRecord(value) && isBoundedString(value.skillId, BROWSER_DOCK_LIMITS.skillText) && isBoundedString(value.slug, BROWSER_DOCK_LIMITS.skillText) && isBoundedString(value.name, BROWSER_DOCK_LIMITS.skillText) && isOneOf$1([
		"installed",
		"update-available",
		"modified",
		"needs-repair"
	], value.state) && (value.enabled === void 0 || isBoolean(value.enabled)) && (value.origin === void 0 || isOneOf$1(INSTALLED_SKILL_ORIGINS, value.origin)) && (value.description === void 0 || isBoundedString(value.description, BROWSER_DOCK_LIMITS.skillText));
}
function isBrowserDockMcpServer(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.mcpServerName) && isBoolean(value.enabled) && isOneOf$1(MCP_TRANSPORTS, value.transport) && isBoundedString(value.command, INPUT_LIMITS.mcpCommand) && Array.isArray(value.args) && value.args.length <= INPUT_LIMITS.mcpArgs && value.args.every((arg) => isBoundedString(arg, INPUT_LIMITS.mcpArgValue)) && isBoundedString(value.url, INPUT_LIMITS.mcpUrl);
}
function isBrowserDockIsland(value) {
	if (!isDynamicRecord(value)) return false;
	switch (value.kind) {
		case "activity":
			if (value.control === "agent") return isBoundedString(value.label, BROWSER_DOCK_LIMITS.label);
			return value.control === "user" || value.control === "request";
		case "secret": return isBrowserTakeoverRequest(value.request);
		case "prompt": return isRequestId(value.requestId) && isList$1(value.questions, INPUT_LIMITS.promptQuestions, isAgentPromptQuestion) && value.questions.length > 0 && isCount$3(value.attempt);
		case "approval": return isAgentApproval(value.approval) && isCount$3(value.attempt);
		case "reply": return isIdentifier(value.id) && isBoundedString(value.body, BROWSER_DOCK_LIMITS.replyBody) && (value.question === void 0 || isBoolean(value.question)) && (value.answerInChat === void 0 || isBoolean(value.answerInChat));
		default: return false;
	}
}
var NAME_LIMIT$1 = 80;
var ROOM_ID_LIMIT = 128;
var ROOM_NAME_LIMIT = 100;
/** A link key, or `rooms` for the people and agents that write in Rooms itself. */
var KEY = /^(?:[0-9a-f]{12}|rooms)$/u;
function channelBridgeView(bridge) {
	return {
		roomId: bridge.roomId,
		roomName: bridge.roomName,
		servers: bridge.servers,
		paused: bridge.paused
	};
}
function isChannelBridgeServer(value) {
	return isDynamicRecord(value) && isString(value.key) && KEY.test(value.key) && isBoundedString(value.name, NAME_LIMIT$1) && Array.isArray(value.members) && value.members.length <= 24 && value.members.every((member) => isBoundedString(member, NAME_LIMIT$1));
}
function isServers$1(value) {
	return Array.isArray(value) && value.length <= 16 && value.every(isChannelBridgeServer);
}
function isChannelBridgeView(value) {
	return isDynamicRecord(value) && isIdentifier(value.roomId) && value.roomId.length <= ROOM_ID_LIMIT && isBoundedString(value.roomName, ROOM_NAME_LIMIT) && typeof value.paused === "boolean" && isServers$1(value.servers);
}
/** A link this version cannot read is left out: the channel stays readable, and unlinked. */
function readableBridge(channel) {
	if (!channel || channel.bridge === void 0 || isChannelBridgeView(channel.bridge)) return channel;
	const { bridge: _unreadable, ...rest } = channel;
	return rest;
}
var INVITE_LIMIT = 2048;
function decodeChannelBridgeResult(value) {
	if (!isDynamicRecord(value) || typeof value.connected !== "boolean") throw new Error("Invalid channel bridge result.");
	const result = { connected: value.connected };
	if (value.rooms !== void 0) {
		if (!Array.isArray(value.rooms) || value.rooms.length > 500 || !value.rooms.every((room) => isDynamicRecord(room) && isIdentifier(room.id) && room.id.length <= ROOM_ID_LIMIT && isBoundedString(room.name, ROOM_NAME_LIMIT))) throw new Error("Invalid channel bridge result.");
		result.rooms = value.rooms.map((room) => ({
			id: String(room.id),
			name: String(room.name)
		}));
	}
	if (value.bridge !== void 0) {
		if (value.bridge !== null && !isChannelBridgeView(value.bridge)) throw new Error("Invalid channel bridge result.");
		result.bridge = value.bridge === null ? null : channelBridgeView(value.bridge);
	}
	if (value.invite !== void 0) {
		if (!isBoundedString(value.invite, INVITE_LIMIT)) throw new Error("Invalid channel bridge result.");
		result.invite = value.invite;
	}
	if (value.channelId !== void 0) {
		if (!isIdentifier(value.channelId)) throw new Error("Invalid channel bridge result.");
		result.channelId = value.channelId;
	}
	return result;
}
// packages/contracts/src/ipc-chat-channels.ts
function isChannelBrowser(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "members" || value.kind === "none") return Object.keys(value).length === 1;
	return value.kind === "member" && isIdentifier(value.agentId) && Object.keys(value).length === 2;
}
/**
* A channel used to hold one `purpose`. It now holds a `title` and `instructions`, the way an agent
* does, and the guards below are strict about both - so every row written before the rename has to
* pass through here on the way in. This is the only place that knows the old key: the store reads
* `channel_json` through `decodeChannel` (`channel-store.ts`), and a strict guard at the call sites
* would make every one of those rows unreadable instead.
*/
function normalizeChannelDraft(value) {
	if (!isDynamicRecord(value)) return void 0;
	if (!("purpose" in value)) return value;
	const { purpose, ...rest } = value;
	return {
		title: "",
		instructions: isString(purpose) ? purpose : "",
		...rest
	};
}
/**
* A saved channel, read back. An icon this version cannot read is left out, so a channel that a later
* version saved shows its member faces after a downgrade and does not become unreadable. A command
* with such an icon is still refused.
*/
function normalizeSavedChannel(value) {
	const channel = readableBridge(readableLead(readableBrowser(normalizeChannelDraft(value))));
	if (!channel || channel.icon === void 0 || channel.icon === null || isChannelIcon(channel.icon)) return channel;
	const { icon: _unreadable, ...rest } = channel;
	return rest;
}
/**
* A lead that is not a member reads as the first member, as `removeDeletedMembers` moves it, or as no
* lead when no member is left. Such a row made the channel unreadable, and startup reads every
* channel, so no provider started (#9141). A command with such a lead is still refused.
*/
function readableLead(channel) {
	if (!channel || !isIdentifier(channel.leadAgentId) || !Array.isArray(channel.members)) return channel;
	const members = channel.members.filter(isChannelMember);
	if (members.some((member) => member.agentId === channel.leadAgentId)) return channel;
	return {
		...channel,
		leadAgentId: members[0]?.agentId ?? null
	};
}
/**
* A browser setting that this version cannot read, or that names an agent that is not a member, reads
* as `none`. The setting limits access, so a value that cannot be read must not give every member the
* browser.
*/
function readableBrowser(channel) {
	if (!channel || channel.browser === void 0) return channel;
	const members = Array.isArray(channel.members) ? channel.members.filter(isChannelMember) : [];
	if (isChannelBrowser(channel.browser) && browserIsMember(channel.browser, members)) return channel;
	return {
		...channel,
		browser: { kind: "none" }
	};
}
/**
* `instructionsLimit` is `storedChannelInstructions` where the instructions can be the stored ones
* unchanged: a read, and a save, which sends the whole draft. The backend refuses a save that
* changes them to more than `agentDescription`.
*/
function isChannelDraft(value, instructionsLimit = INPUT_LIMITS.agentDescription) {
	return isDynamicRecord(value) && isBoundedString(value.name, INPUT_LIMITS.agentName) && value.name.trim().length > 0 && isBoundedString(value.title, INPUT_LIMITS.agentTitle) && isBoundedString(value.instructions, instructionsLimit) && (value.isolated === void 0 || typeof value.isolated === "boolean") && (value.browser === void 0 || isChannelBrowser(value.browser)) && Array.isArray(value.members) && value.members.length <= INPUT_LIMITS.agents && value.members.every(isChannelMember) && new Set(value.members.map((member) => member.agentId)).size === value.members.length && (value.leadAgentId === null || isIdentifier(value.leadAgentId) && value.members.some((member) => member.agentId === value.leadAgentId)) && (value.icon === void 0 || value.icon === null || isChannelIcon(value.icon)) && browserIsMember(value.browser, value.members);
}
/** The browser member of a draft, like its lead, is one of its members. */
function browserIsMember(browser, members) {
	return !isChannelBrowser(browser) || browser.kind !== "member" || members.some((member) => member.agentId === browser.agentId);
}
var CHANNEL_ICON_NAME = /^[a-z][a-z0-9-]{0,39}$/;
function isChannelIcon(value) {
	return isDynamicRecord(value) && isString(value.name) && CHANNEL_ICON_NAME.test(value.name) && typeof value.hue === "number" && Number.isInteger(value.hue) && value.hue >= 0 && value.hue < 360;
}
function isChannelMember(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId);
}
function identifiers(value) {
	return Array.isArray(value) && value.length <= INPUT_LIMITS.agents && value.every(isIdentifier) && new Set(value).size === value.length;
}
function sequence(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isChannel$1(value) {
	return isDynamicRecord(value) && isChannelDraft(value, INPUT_LIMITS.storedChannelInstructions) && isIdentifier(value.id) && typeof value.archived === "boolean" && sequence(value.revision) && isBoundedString(value.createdAt, 80) && (value.imageUrl === void 0 || value.imageUrl === null || isBoundedString(value.imageUrl, 2048)) && (value.bridge === void 0 || isChannelBridgeView(value.bridge));
}
function isChannelTask(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.channelId) && isIdentifier(value.rootTaskId) && (value.parentTaskId === null || isIdentifier(value.parentTaskId)) && (value.ownerAgentId === null || isIdentifier(value.ownerAgentId)) && isIdentifier(value.requestMessageId) && identifiers(value.attachmentDraftIds) && isBoundedString(value.instruction, INPUT_LIMITS.messageText) && isBoundedString(value.expectedResult, INPUT_LIMITS.messageText) && identifiers(value.sourceMessageIds) && identifiers(value.dependencies) && Array.isArray(value.resources) && value.resources.length <= 64 && value.resources.every((resource) => isBoundedString(resource, INPUT_LIMITS.path)) && isOneOf$1([
		"queued",
		"running",
		"waiting",
		"paused",
		"completed",
		"failed",
		"cancelled"
	], value.state) && sequence(value.revision) && sequence(value.assignmentCount) && (value.error === null || isBoundedString(value.error, INPUT_LIMITS.messageText)) && (value.seenDependencies === void 0 || identifiers(value.seenDependencies));
}
function isChannelMessage(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.channelId) && sequence(value.sequence) && isDynamicRecord(value.author) && isOneOf$1([
		"member",
		"agent",
		"coordinator"
	], value.author.kind) && isIdentifier(value.author.id) && isBoundedString(value.author.name, INPUT_LIMITS.accountName) && (value.taskId === null || isIdentifier(value.taskId)) && typeof value.superseded === "boolean" && isConversationMessage(value.message);
}
function decodeChannel(value) {
	const channel = normalizeSavedChannel(value);
	if (!isChannel$1(channel)) throw new Error("Invalid channel response.");
	return channel;
}
function decodeChannelPage(value) {
	const channel = isDynamicRecord(value) ? normalizeSavedChannel(value.channel) : void 0;
	if (!isDynamicRecord(value) || !isChannel$1(channel) || !Array.isArray(value.messages) || !value.messages.every(isChannelMessage) || !Array.isArray(value.tasks) || !value.tasks.every(isChannelTask) || !(value.olderCursor === null || sequence(value.olderCursor)) || !sequence(value.throughSequence) || !(value.waits === void 0 || Array.isArray(value.waits) && value.waits.length <= value.tasks.length && value.waits.every(isChannelTaskWait))) throw new Error("Invalid channel conversation response.");
	return {
		channel,
		messages: value.messages,
		tasks: value.tasks,
		olderCursor: value.olderCursor,
		throughSequence: value.throughSequence,
		...optionalHistoryExtent(value),
		...value.waits === void 0 ? {} : { waits: value.waits }
	};
}
function isChannelTaskWait(value) {
	if (!isDynamicRecord(value) || !isIdentifier(value.taskId) || !isIdentifier(value.agentId)) return false;
	if (value.reason === "channel-full") return true;
	return value.reason === "agent-busy" && isIdentifier(value.channelId) && isBoundedString(value.channelName, INPUT_LIMITS.agentName);
}
function decodeChannelSummaries(value) {
	if (!Array.isArray(value)) throw new Error("Invalid channel list response.");
	const summaries = value.map(normalizeSavedChannel);
	if (!summaries.every(isChannelSummary)) throw new Error("Invalid channel list response.");
	return summaries;
}
function isChannelSummary(value) {
	return isDynamicRecord(value) && isChannel$1(value) && sequence(value.unreadCount) && sequence(value.activeTasks) && (value.openTasks === void 0 || sequence(value.openTasks)) && (value.lastMessage === null || isChannelPreview(value.lastMessage)) && (value.threads === void 0 || Array.isArray(value.threads) && value.threads.length <= INPUT_LIMITS.agents && value.threads.every(isChannelThread));
}
function isChannelThread(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && isIdentifier(value.threadId);
}
function isChannelPreview(value) {
	return isDynamicRecord(value) && isBoundedString(value.authorName, INPUT_LIMITS.accountName) && (value.author === void 0 || isDynamicRecord(value.author) && (value.author.kind === "member" || value.author.kind === "agent" || value.author.kind === "coordinator") && isIdentifier(value.author.id)) && (value.status === void 0 || value.status === "streaming" || value.status === "completed" || value.status === "failed" || value.status === "interrupted") && isBoundedString(value.text, 160) && isBoundedString(value.at, 80);
}
// packages/contracts/src/ipc-agent-dock.ts
/** The bounds of one presentation. A larger value is not valid, so main rejects the whole presentation. */
var AGENT_DOCK_LIMITS = {
	seats: 24,
	/** The panel shows the newest text messages of each seat; the main window has the full history. */
	messages: 60,
	count: 1e4,
	displays: 16,
	displayLabel: 200,
	/** The finished-work shelf shows only the newest results; the seats keep the unread count. */
	results: 24,
	resultLabel: 200,
	/** The add menu offers at most this many channels; the renderer sends the first ones. */
	channels: 100,
	/** The bound of a channel image URL, the same as the channel contract. */
	channelImageUrl: 2048,
	/** The parts of a dock window that take the pointer on Linux: the dock, the panel, the shelf and the edge strip. */
	inputRects: 8,
	/** The largest window side, in px. */
	inputExtent: 1e5,
	/** The models that the usage-limit card of a chat offers. */
	backupModels: 64,
	backupModelKey: 400,
	backupModelLabel: 200,
	/** The page title and the origin that a browser takeover card shows. */
	pageTitle: 500,
	pageOrigin: 2048
};
var AGENT_DOCK_MOODS = [
	"idle",
	"working",
	"waiting",
	"failed",
	"responded",
	"connecting",
	"asleep"
];
var AGENT_DOCK_WAIT_REASONS = [
	"question",
	"approval",
	"takeover"
];
/**
* The size of the dock above the other apps, in percent of its normal size. In the main window, the
* dock follows the interface size.
*/
var AGENT_DOCK_SIZE_LIMITS = {
	min: 70,
	max: 140,
	step: 1,
	default: 100
};
function isAgentDockPresentation(value) {
	return isDynamicRecord(value) && isIdentifier(value.serverId) && isAgentDockDisplay(value.display) && (value.edge === "left" || value.edge === "right") && isBoolean(value.autoHide) && isBoolean(value.edgeStrip) && isBoolean(value.peekOnAttention) && integerInRange(value.sizePercent, AGENT_DOCK_SIZE_LIMITS.min, AGENT_DOCK_SIZE_LIMITS.max) && isList(value.offsets, AGENT_DOCK_LIMITS.displays, isAgentDockOffset) && isList(value.seats, AGENT_DOCK_LIMITS.seats, isSeat) && isList(value.available, INPUT_LIMITS.agents, isAgent) && isList(value.availableChannels, AGENT_DOCK_LIMITS.channels, isChannel) && isList(value.agents, INPUT_LIMITS.agents, isAgent) && isList(value.chats, AGENT_DOCK_LIMITS.seats, isChat) && isList(value.results, AGENT_DOCK_LIMITS.results, isResult);
}
function isAgentDockAction(value) {
	if (!isDynamicRecord(value) || !isString(value.type)) return false;
	if (value.type === "open-link") return isBoundedString(value.url, INPUT_LIMITS.browserUrl) && value.url.length > 0;
	if (value.type === "open-settings" || value.type === "hide") return true;
	if (!isIdentifier(value.serverId)) return false;
	switch (value.type) {
		case "open-chat": return value.seat === null || isSeatRef(value.seat);
		case "add":
		case "remove": return isSeatRef(value.seat);
		case "move": return isSeatRef(value.seat) && (value.before === null || isSeatRef(value.before));
		case "open-agent":
		case "open-window": return isIdentifier(value.agentId);
		case "open-channel": return isIdentifier(value.channelId);
		case "respond-approval": return isIdentifier(value.agentId) && isRequestId(value.requestId) && isOneOf$1(["accept", "decline"], value.decision);
		case "answer-prompt": return isIdentifier(value.agentId) && (value.threadId === null || isIdentifier(value.threadId)) && isRequestId(value.requestId) && isPromptAnswers(value.answers);
		case "respond-takeover": return isIdentifier(value.agentId) && (value.threadId === null || isIdentifier(value.threadId)) && isRequestId(value.requestId) && isOneOf$1(["complete", "cancel"], value.decision);
		case "usage-limit-send": return isIdentifier(value.agentId) && isBoundedString(value.optionKey, AGENT_DOCK_LIMITS.backupModelKey) && value.optionKey.length > 0 && isBoolean(value.remember);
		case "usage-limit-wait": return isIdentifier(value.agentId);
		case "send": return isSeatRef(value.seat) && isBoundedString(value.text, INPUT_LIMITS.messageText) && value.text.trim().length > 0 && isIdentifier(value.clientMessageId);
		default: return false;
	}
}
function isAgentDockOffset(value) {
	return isDynamicRecord(value) && isDisplayId(value.displayId) && isFiniteNumber(value.offset) && value.offset >= 0 && value.offset <= 1;
}
function isDisplayId(value) {
	return integerInRange(value, 0, Number.MAX_SAFE_INTEGER);
}
function isAgentDockDisplay(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "window" || value.kind === "primary" || value.kind === "all") return true;
	return value.kind === "display" && isDisplayId(value.id);
}
function isAgentDockDisplayInfoList(value) {
	return isList(value, AGENT_DOCK_LIMITS.displays, (display) => isDynamicRecord(display) && isDisplayId(display.id) && isBoundedString(display.label, AGENT_DOCK_LIMITS.displayLabel) && isBoolean(display.primary) && isBoolean(display.internal));
}
function isAgent(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.title, INPUT_LIMITS.agentTitle) && isBoundedString(value.description, INPUT_LIMITS.agentDescription) && isBoundedString(value.avatarSeed, INPUT_LIMITS.identifier) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && (value.avatarColor === null || isAvatarColor(value.avatarColor)) && isNullableBoundedString(value.avatarUrl, INPUT_LIMITS.avatarUrl) && (value.chatColor === void 0 || isAvatarColor(value.chatColor));
}
function isChannel(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.title, INPUT_LIMITS.agentTitle) && isList(value.members, INPUT_LIMITS.agents, isIdentifier) && (value.icon === null || isChannelIcon(value.icon)) && isNullableBoundedString(value.imageUrl, AGENT_DOCK_LIMITS.channelImageUrl);
}
function isSeatRef(value) {
	return isDynamicRecord(value) && (value.kind === "agent" || value.kind === "channel") && isIdentifier(value.id);
}
function isSeat(value) {
	if (!isDynamicRecord(value) || !(value.state === null || isSeatState(value.state)) || !isBoolean(value.temporary)) return false;
	if (value.kind === "agent") return isAgent(value.agent) && isOneOf$1(AGENT_DOCK_MOODS, value.mood);
	return value.kind === "channel" && isChannel(value.channel);
}
function isSeatState(value) {
	if (!isDynamicRecord(value)) return false;
	switch (value.kind) {
		case "waiting": return isOneOf$1(AGENT_DOCK_WAIT_REASONS, value.reason) && isNullableBoundedString(value.detail, INPUT_LIMITS.directMessageText);
		case "working":
		case "responded": return true;
		case "unread": return isCount$2(value.count);
		case "routine": return isOneOf$1([
			"running",
			"queued",
			"failed"
		], value.phase) && isCount$2(value.count);
		case "limited": return value.resetsAt === null || integerInRange(value.resetsAt, 0, Number.MAX_SAFE_INTEGER);
		default: return false;
	}
}
function isChat(value) {
	return isDynamicRecord(value) && isSeatRef(value.seat) && isList(value.messages, AGENT_DOCK_LIMITS.messages, isMessage) && isBoolean(value.working) && (value.wait === null || isOneOf$1(AGENT_DOCK_WAIT_REASONS, value.wait)) && (value.approval === null || isApproval$1(value.approval)) && (value.prompt === null || isPrompt(value.prompt)) && (value.takeover === null || isTakeover(value.takeover)) && (value.usageLimit === null || isUsageLimit(value.usageLimit));
}
function isApproval$1(value) {
	return isDynamicRecord(value) && isAgentApproval(value.approval) && isCount$2(value.attempt) && isBoolean(value.cut);
}
function isPrompt(value) {
	return isDynamicRecord(value) && isRequestId(value.requestId) && isIdentifier(value.agentId) && (value.threadId === null || isIdentifier(value.threadId)) && isIdentifier(value.turnId) && Array.isArray(value.questions) && value.questions.length > 0 && isList(value.questions, INPUT_LIMITS.promptQuestions, isAgentPromptQuestion) && isCount$2(value.attempt);
}
function isTakeover(value) {
	return isDynamicRecord(value) && isBrowserTakeoverRequest(value.request) && (value.page === null || isTakeoverPage(value.page)) && isBoundedString(value.agentName, INPUT_LIMITS.agentName) && (value.vault === null || isSecretVault(value.vault)) && isCount$2(value.attempt);
}
function isTakeoverPage(value) {
	return isDynamicRecord(value) && isBoundedString(value.title, AGENT_DOCK_LIMITS.pageTitle) && isBoundedString(value.origin, AGENT_DOCK_LIMITS.pageOrigin);
}
function isSecretVault(value) {
	return isDynamicRecord(value) && isNullableBoundedString(value.server, INPUT_LIMITS.agentName) && (value.blocked === void 0 || isOneOf$1(["role", "version"], value.blocked));
}
function isUsageLimit(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && isAgentProvider(value.provider) && isNullableBoundedString(value.model, AGENT_DOCK_LIMITS.backupModelLabel) && isNullableBoundedString(value.agentName, INPUT_LIMITS.agentName) && (value.resetsAt === null || integerInRange(value.resetsAt, 0, Number.MAX_SAFE_INTEGER)) && Array.isArray(value.options) && value.options.length > 0 && isList(value.options, AGENT_DOCK_LIMITS.backupModels, isBackupModel) && isBoolean(value.rememberable) && isCount$2(value.attempt);
}
function isBackupModel(value) {
	return isDynamicRecord(value) && isBoundedString(value.key, AGENT_DOCK_LIMITS.backupModelKey) && value.key.length > 0 && isAgentModelChoice(value.choice) && isBoundedString(value.model, AGENT_DOCK_LIMITS.backupModelLabel) && isNullableBoundedString(value.account, AGENT_DOCK_LIMITS.backupModelLabel) && isOneOf$1([
		"ready",
		"limit",
		"unavailable"
	], value.state);
}
function isMessage(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(["you", "agent"], value.author) && (value.senderAgentId === null || isIdentifier(value.senderAgentId)) && (value.senderMember === null || isConversationMessageSender(value.senderMember)) && isOneOf$1(["text", "error"], value.kind) && isBoundedString(value.body, INPUT_LIMITS.messageText) && isList(value.attachments, INPUT_LIMITS.attachments, isAttachmentSummary);
}
function isResult(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.agentId) && isOneOf$1(["file", "message"], value.kind) && isBoundedString(value.label, AGENT_DOCK_LIMITS.resultLabel) && value.label.length > 0 && integerInRange(value.at, 0, Number.MAX_SAFE_INTEGER);
}
function isCount$2(value) {
	return integerInRange(value, 0, AGENT_DOCK_LIMITS.count);
}
function isList(value, maximum, isItem) {
	return Array.isArray(value) && value.length <= maximum && value.every(isItem);
}
var SERVER_NOTIFICATION_LEVELS = [
	"all",
	"needs-me",
	"nothing"
];
var REMOTE_DESKTOP_ERROR_CODES = [
	"host_unavailable",
	"host_permissions_required",
	"session_capacity_reached",
	"session_expired",
	"session_revoked",
	"protocol_mismatch",
	"connection_failed"
];
/**
* Who may control this computer through remote desktop. `members` is every member, as before the
* setting existed; `admins` is the owner and the admins; `owner` is only the owner.
*/
var REMOTE_CONTROL_ACCESS_LEVELS = [
	"owner",
	"admins",
	"members"
];
function isRemoteControlAccess(value) {
	return isOneOf$1(REMOTE_CONTROL_ACCESS_LEVELS, value);
}
function isServerNotificationLevel(value) {
	return typeof value === "string" && SERVER_NOTIFICATION_LEVELS.some((level) => level === value);
}
function isAgentNotificationLevelEntry(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => key === "agentId" || key === "level") && isIdentifier(value.agentId) && isServerNotificationLevel(value.level);
}
function isAgentNotificationLevelsSnapshot(value) {
	return isDynamicRecord(value) && (value.server === null || isServerNotificationLevel(value.server)) && Array.isArray(value.agents) && value.agents.length <= 1e3 && value.agents.every(isAgentNotificationLevelEntry) && new Set(value.agents.map((agent) => agent.agentId)).size === value.agents.length;
}
function isAgentRuntimeRosterEntry(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoolean(value.notifications) && isBoundedString(value.preview, 240) && (value.updatedAt === null || isBoundedString(value.updatedAt, 160)) && isAvatarSeed(value.avatarSeed) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && (value.avatarUrl === null || isBoundedString(value.avatarUrl, INPUT_LIMITS.avatarUrl));
}
function isRuntimeWorkItem(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.agentId) && (value.turnId === null || isIdentifier(value.turnId)) && isOneOf$1([
		"starting",
		"running",
		"failed"
	], value.status) && isBoundedString(value.text, 240) && isNullableBoundedString(value.error, 240);
}
function isRuntimePromptQuestion(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.header, 80) && isBoundedString(value.question, 240) && (value.detail === void 0 || isBoundedString(value.detail, 240)) && isBoolean(value.isSecret) && (value.multiSelect === void 0 || isBoolean(value.multiSelect)) && (value.options === null || Array.isArray(value.options) && value.options.length <= INPUT_LIMITS.promptOptions && value.options.every((option) => isDynamicRecord(option) && isBoundedString(option.label, INPUT_LIMITS.promptOptionLabel) && isBoundedString(option.description, 120)));
}
function isRuntimeApproval(value) {
	if (!isDynamicRecord(value)) return false;
	return isRequestId(value.requestId) && isIdentifier(value.agentId) && isIdentifier(value.threadId) && isIdentifier(value.turnId) && isOneOf$1([
		"command",
		"file-change",
		"permissions"
	], value.kind) && isNullableBoundedString(value.command, 240) && isNullableBoundedString(value.cwd, 240) && isNullableBoundedString(value.reason, 240) && isNullableBoundedString(value.grantRoot, 240) && isBoolean(value.truncated) && (value.permissions === null || isRuntimeApprovalPermissions(value.permissions));
}
function isRuntimeApprovalPermissions(value) {
	return isDynamicRecord(value) && isDynamicRecord(value.fileSystem) && isRuntimePathList(value.fileSystem.read) && isRuntimePathList(value.fileSystem.write) && isBoolean(value.network);
}
function isRuntimePathList(value) {
	return Array.isArray(value) && value.length <= 3 && value.every((path) => isBoundedString(path, 240));
}
/** What fills a part of the context window, in the order the popover lists it. */
var AGENT_CONTEXT_CATEGORIES = [
	"systemPrompt",
	"memoryFiles",
	"tools",
	"skills",
	"toolResults",
	"messages",
	"other"
];
function isContextCount(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
/** One row per category at most, each a token count. */
function isAgentContextCategories(value) {
	return Array.isArray(value) && value.length <= AGENT_CONTEXT_CATEGORIES.length && value.every((row) => isDynamicRecord(row) && isOneOf$1(AGENT_CONTEXT_CATEGORIES, row.category) && isContextCount(row.tokens)) && new Set(value.map((row) => row.category)).size === value.length;
}
function isAgentContextState(value) {
	if (!isDynamicRecord(value) || !isIdentifier(value.agentId) || !isIdentifier(value.threadId)) return false;
	const usage = value.usage;
	const compaction = value.compaction;
	return (usage === null || isDynamicRecord(usage) && isContextCount(usage.usedTokens) && isContextCount(usage.windowTokens) && usage.windowTokens > 0 && isBoolean(usage.nativeManaged) && (usage.estimated === void 0 || isBoolean(usage.estimated)) && (usage.categories === void 0 || isAgentContextCategories(usage.categories)) && (usage.autoCompactAt === null || isContextCount(usage.autoCompactAt) && usage.autoCompactAt <= 1)) && (compaction === null || isDynamicRecord(compaction) && isIdentifier(compaction.id) && isContextCount(compaction.startedAt) && isOneOf$1([
		"running",
		"completed",
		"failed"
	], compaction.status) && (compaction.beforeTokens === void 0 || isContextCount(compaction.beforeTokens)) && (compaction.afterTokens === void 0 || isContextCount(compaction.afterTokens)) && (compaction.expectedMs === void 0 || isContextCount(compaction.expectedMs)));
}
function isAgentRuntimeSnapshot(value) {
	if (!isDynamicRecord(value)) return false;
	return (value.contextStates === void 0 || Array.isArray(value.contextStates) && value.contextStates.length <= INPUT_LIMITS.agents && value.contextStates.every(isAgentContextState)) && (value.threadContextStates === void 0 || Array.isArray(value.threadContextStates) && value.threadContextStates.length <= INPUT_LIMITS.agents * INPUT_LIMITS.agentTasks && value.threadContextStates.every(isAgentContextState)) && Array.isArray(value.agents) && value.agents.length <= INPUT_LIMITS.agents && value.agents.every(isAgentRuntimeRosterEntry) && Array.isArray(value.activeTurns) && value.activeTurns.length <= INPUT_LIMITS.agents && value.activeTurns.every((turn) => isDynamicRecord(turn) && isIdentifier(turn.agentId) && isIdentifier(turn.threadId) && isIdentifier(turn.turnId)) && Array.isArray(value.work) && value.work.length <= 7 && value.work.every(isRuntimeWorkItem) && Array.isArray(value.latestMessages) && value.latestMessages.length <= INPUT_LIMITS.agents && value.latestMessages.every((message) => isDynamicRecord(message) && isIdentifier(message.agentId) && isIdentifier(message.id) && isBoundedString(message.text, 240) && isBoundedString(message.createdAt, 160)) && isBoolean(value.attentionComplete) && Array.isArray(value.pendingPrompts) && value.pendingPrompts.length <= 4 && value.pendingPrompts.every(isRuntimePrompt) && Array.isArray(value.pendingApprovals) && value.pendingApprovals.length <= 4 && value.pendingApprovals.every(isRuntimeApproval) && Array.isArray(value.pendingBrowserTakeovers) && value.pendingBrowserTakeovers.length <= 4 && value.pendingBrowserTakeovers.every(isBrowserTakeoverRequest) && value.pendingPrompts.length + value.pendingApprovals.length + value.pendingBrowserTakeovers.length <= 4 && Array.isArray(value.failedTurns) && value.failedTurns.length <= INPUT_LIMITS.agents && value.failedTurns.every((turn) => isDynamicRecord(turn) && isIdentifier(turn.agentId) && isIdentifier(turn.turnId)) && (value.usageLimits === void 0 || Array.isArray(value.usageLimits) && value.usageLimits.length <= INPUT_LIMITS.agents && value.usageLimits.every((limit) => isDynamicRecord(limit) && isIdentifier(limit.agentId) && (limit.resetsAt === null || isNumber(limit.resetsAt) && Number.isFinite(limit.resetsAt)))) && (value.usageLimitedModels === void 0 || Array.isArray(value.usageLimitedModels) && value.usageLimitedModels.length <= INPUT_LIMITS.agents && value.usageLimitedModels.every(isAgentModelChoice)) && (value.failedModels === void 0 || Array.isArray(value.failedModels) && value.failedModels.length <= INPUT_LIMITS.agents && value.failedModels.every(isAgentModelChoice)) && (value.subagentTurns === void 0 || Array.isArray(value.subagentTurns) && value.subagentTurns.length <= INPUT_LIMITS.agents && value.subagentTurns.every((turn) => isDynamicRecord(turn) && isIdentifier(turn.agentId) && isIdentifier(turn.turnId))) && (value.backgroundWork === void 0 || Array.isArray(value.backgroundWork) && value.backgroundWork.length <= INPUT_LIMITS.agents && value.backgroundWork.every((work) => isDynamicRecord(work) && isIdentifier(work.agentId) && (work.taskId === null || isIdentifier(work.taskId)) && typeof work.since === "number" && Number.isFinite(work.since)));
}
function isRuntimePrompt(value) {
	return isDynamicRecord(value) && isRequestId(value.requestId) && isIdentifier(value.agentId) && isIdentifier(value.threadId) && isIdentifier(value.turnId) && Array.isArray(value.questions) && value.questions.length <= INPUT_LIMITS.promptQuestions && value.questions.every(isRuntimePromptQuestion) && (value.detached === void 0 || value.detached === true);
}
// packages/contracts/src/ipc-agent-waits.ts
function isAgentWait(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.agentId) && isBoundedString(value.note, INPUT_LIMITS.agentWaitNote) && isIdentifier(value.requestMessageId) && isBoundedString(value.requestText, INPUT_LIMITS.messageText) && (value.routineId === null || isIdentifier(value.routineId)) && isBoundedString(value.createdAt, 160) && (value.wokenAt === null || isBoundedString(value.wokenAt, 160)) && (value.wakeDeliveryId === null || isIdentifier(value.wakeDeliveryId));
}
function isAgentWaitsSnapshot(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && Array.isArray(value.waits) && value.waits.length <= INPUT_LIMITS.agentWaits && value.waits.every(isAgentWait);
}
// packages/contracts/src/ipc-chat-colors.ts
/** The `chat-colors-v1` agent list bound. A server can keep more agents than one IPC agent list. */
var CHAT_COLOR_AGENTS_LIMIT = 1e3;
function hasOnlyKeys(value, keys) {
	return Object.keys(value).every((key) => keys.includes(key));
}
function isAgentChatColorEntry(value) {
	return isDynamicRecord(value) && hasOnlyKeys(value, ["agentId", "color"]) && isIdentifier(value.agentId) && isAvatarColor(value.color);
}
function isMemberChatColorEntry(value) {
	return isDynamicRecord(value) && hasOnlyKeys(value, ["memberId", "color"]) && isIdentifier(value.memberId) && isAvatarColor(value.color);
}
function isChatColors(value) {
	return isDynamicRecord(value) && Array.isArray(value.agents) && value.agents.length <= CHAT_COLOR_AGENTS_LIMIT && value.agents.every(isAgentChatColorEntry) && new Set(value.agents.map((agent) => agent.agentId)).size === value.agents.length && Array.isArray(value.members) && value.members.length <= INPUT_LIMITS.teamMembers && value.members.every(isMemberChatColorEntry) && new Set(value.members.map((member) => member.memberId)).size === value.members.length;
}
// packages/contracts/src/ipc-sidebar-layout.ts
var SIDEBAR_PEOPLE_SECTION_ID = "people";
var SIDEBAR_UNASSIGNED_SECTION_ID = "unassigned";
/**
* True when `order` names the people section, the unassigned section and each of `sectionIds` exactly
* once, and nothing else.
*
* The renderer draws the sidebar by walking `order` and looking each section up, so a section that
* `order` leaves out is not drawn -- and every agent assigned to it is off the screen while its
* roster row, its thread and every message in it are untouched. That reads to the user as history
* that disappeared. `order` is therefore not a hint about arrangement that a consumer may complete;
* it is the whole section set in the user's chosen sequence, and a layout that does not carry all of
* it is invalid rather than partial.
*
* Exported because two places hold the same invariant and must agree: this module decodes a layout a
* remote host sends, and `SidebarLayoutStore` validates the JSON file it wrote itself. One of them
* checking is not enough -- an agent hidden by a layout from either source looks the same.
*/
function isCompleteSectionOrder(order, sectionIds) {
	const expected = /* @__PURE__ */ new Set([
		SIDEBAR_PEOPLE_SECTION_ID,
		SIDEBAR_UNASSIGNED_SECTION_ID,
		...sectionIds
	]);
	return order.length === expected.size && order.every((sectionId) => isString(sectionId) && expected.has(sectionId)) && new Set(order).size === order.length;
}
function isSidebarLayoutSnapshot(value) {
	if (!isDynamicRecord(value) || !isNumber(value.revision) || !Number.isInteger(value.revision) || value.revision < 0) return false;
	if (!Array.isArray(value.sections) || !Array.isArray(value.order) || !isDynamicRecord(value.agentAssignments) || !Array.isArray(value.agentOrder)) return false;
	const sectionIds = /* @__PURE__ */ new Set();
	for (const section of value.sections) {
		if (!isDynamicRecord(section) || !isString(section.id) || !isString(section.name)) return false;
		if (section.parentId !== void 0 && !isString(section.parentId)) return false;
		if (sectionIds.has(section.id)) return false;
		sectionIds.add(section.id);
	}
	return isCompleteSectionOrder(value.order, sectionIds) && Object.values(value.agentAssignments).every(isString) && value.agentOrder.every(isString) && new Set(value.agentOrder).size === value.agentOrder.length;
}
// packages/contracts/src/ipc-sidebar-pins.ts
/** The kinds of chat that a user pins. A workflow pin stays on each phone. */
var SIDEBAR_PIN_KINDS = ["agent", "channel"];
function isSidebarPinKind(value) {
	return SIDEBAR_PIN_KINDS.some((kind) => kind === value);
}
function isSidebarPin(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => key === "kind" || key === "id") && isSidebarPinKind(value.kind) && isIdentifier(value.id);
}
function sidebarPinKey(pin) {
	return `${pin.kind}:${pin.id}`;
}
function isSidebarPinList(value) {
	return Array.isArray(value) && value.length <= 1e3 && value.every(isSidebarPin) && new Set(value.map(sidebarPinKey)).size === value.length;
}
function isUpdatedAt(value) {
	return value === null || isString(value) && value.length > 0 && value.length <= 64 && !Number.isNaN(Date.parse(value));
}
function isSidebarPinsSnapshot(value) {
	return isDynamicRecord(value) && isSidebarPinList(value.items) && isUpdatedAt(value.updatedAt);
}
/** Why a chat is settled: the user did it, the host did it after the idle time, or a linked pull request merged. */
var THREAD_SETTLED_BY = [
	"user",
	"idle",
	"merged"
];
var MAX_TIME = 864e13;
function isTime(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_TIME;
}
function isSnooze(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => key === "at" || key === "until") && isTime(value.at) && isTime(value.until);
}
function isSettledBy(value) {
	return THREAD_SETTLED_BY.some((reason) => reason === value);
}
var STATE_KEYS = /* @__PURE__ */ new Set([
	"agentId",
	"threadId",
	"pinned",
	"settledAt",
	"settledBy",
	"reopenedAt",
	"snoozed",
	"wokeAt"
]);
function isThreadSettlementState(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => STATE_KEYS.has(key)) && isIdentifier(value.agentId) && isIdentifier(value.threadId) && (value.pinned === void 0 || typeof value.pinned === "boolean") && (value.settledAt === void 0 || isTime(value.settledAt)) && (value.settledBy === void 0 || isSettledBy(value.settledBy)) && (value.reopenedAt === void 0 || isTime(value.reopenedAt)) && (value.snoozed === void 0 || isSnooze(value.snoozed)) && (value.wokeAt === void 0 || isTime(value.wokeAt));
}
function isThreadSettlementSnapshot(value) {
	return isDynamicRecord(value) && Array.isArray(value.threads) && value.threads.length <= 5e3 && value.threads.every(isThreadSettlementState) && (value.updatedAt === null || typeof value.updatedAt === "string" && value.updatedAt.length > 0 && value.updatedAt.length <= 64 && !Number.isNaN(Date.parse(value.updatedAt)));
}
// packages/contracts/src/ipc-agent-events.ts
function isAgentTurnOrigin(value) {
	return value === "user" || value === "routine" || value === "agent" || value === "unknown";
}
function isAgentEvent(value) {
	if (!isDynamicRecord(value) || !isString(value.type)) return false;
	switch (value.type) {
		case "channels-changed": return isIdentifier(value.channelId) && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0;
		case "status": return isDynamicRecord(value.status);
		case "usage-changed": return isDynamicRecord(value.usage);
		case "agents-changed": return Array.isArray(value.agents) && value.agents.length <= INPUT_LIMITS.agents && value.agents.every(isClientAgentSummary);
		case "memories-changed": return isString(value.agentId) && value.agentId.length > 0 && value.agentId.length <= INPUT_LIMITS.identifier;
		case "routines-changed": return isString(value.agentId) && value.agentId.length > 0 && value.agentId.length <= INPUT_LIMITS.identifier;
		case "agent-session-settings-changed":
		case "message-pins-changed":
		case "skills-changed":
		case "routine-flows-changed": return isIdentifier(value.agentId);
		case "workflows-changed": return isIdentifier(value.workflowId) && (value.agentId === void 0 || isIdentifier(value.agentId));
		case "crm-changed":
		case "vault-changed":
		case "browser-profiles-changed":
		case "library-folders-changed":
		case "usage-credits-changed": return true;
		case "channel-memories-changed":
		case "channel-routines-changed": return isIdentifier(value.channelId);
		case "sidebar-layout-changed": return isSidebarLayoutSnapshot(value.layout);
		case "hidden-agents-changed": return isHiddenAgentsSnapshot({ agents: value.agents });
		case "agent-colors-changed": return isAgentColors({ agents: value.agents });
		case "chat-colors-changed": return isChatColors({
			agents: value.agents,
			members: value.members
		});
		case "agent-notification-levels-changed": return isAgentNotificationLevelsSnapshot({
			server: value.server,
			agents: value.agents
		});
		case "sidebar-pins-changed": return isSidebarPinsSnapshot({
			items: value.items,
			updatedAt: value.updatedAt
		});
		case "thread-settlement-changed": return isThreadSettlementSnapshot({
			threads: value.threads,
			updatedAt: value.updatedAt
		});
		case "agent-access-changed": return isNumber(value.revision) && Number.isSafeInteger(value.revision) && value.revision >= 0;
		case "conversation": return isConversationSnapshot(value.snapshot);
		case "conversation-invalidated": return isIdentifier(value.agentId) && isNumber(value.revision) && Number.isInteger(value.revision) && value.revision >= 0;
		case "conversation-page": {
			const page = value.page;
			if (!isDynamicRecord(page)) return false;
			const references = page.references;
			const pageInfo = page.pageInfo;
			const readState = page.readState;
			return isConversationSnapshot(page) && page.messages.length <= 100 && isDynamicRecord(references) && Object.values(references).every(isConversationMessage) && isDynamicRecord(pageInfo) && isBoolean(pageInfo.hasOlder) && (pageInfo.olderCursor === null || isString(pageInfo.olderCursor)) && (readState === void 0 || isConversationReadState(readState));
		}
		case "conversation-delta": return isString(value.agentId) && isString(value.threadId) && isString(value.turnId) && isString(value.messageId) && isString(value.delta) && isString(value.createdAt) && isNumber(value.revision);
		case "queue-invalidated": return isIdentifier(value.agentId);
		case "queue-changed": return isQueueSnapshot(value.snapshot);
		case "waits-changed": return isAgentWaitsSnapshot(value.snapshot);
		case "agent-tasks-changed": return isAgentTasksSnapshot(value.snapshot);
		case "agent-task-conversation": return isIdentifier(value.taskId) && isConversationSnapshot(value.snapshot);
		case "agent-task-conversation-delta": return isIdentifier(value.taskId) && isString(value.agentId) && isString(value.threadId) && isString(value.turnId) && isString(value.messageId) && isString(value.delta) && isString(value.createdAt) && isNumber(value.revision);
		case "turn-progress": return isIdentifier(value.agentId) && isIdentifier(value.threadId) && isIdentifier(value.turnId) && isString(value.detail) && value.detail.length > 0 && value.detail.length <= INPUT_LIMITS.promptQuestion && (value.running === void 0 || typeof value.running === "boolean") && (value.activity === void 0 || isBoundedString(value.activity, INPUT_LIMITS.identifier)) && (value.error === void 0 || isBoundedString(value.error, 500));
		case "thread-turn-completed": return isIdentifier(value.taskId) && typeof value.routine === "boolean" && isDynamicRecord(value.turn) && value.turn.type === "turn-completed" && isAgentEvent(value.turn);
		case "turn-started":
		case "turn-completed": return isString(value.agentId) && isString(value.threadId) && isString(value.turnId) && (value.origin === void 0 || isAgentTurnOrigin(value.origin)) && (value.quiet === void 0 || value.quiet === true) && (value.continues === void 0 || value.continues === true);
		case "prompt": return (isString(value.requestId) || isNumber(value.requestId)) && isString(value.agentId) && isString(value.threadId) && isString(value.turnId) && Array.isArray(value.questions) && value.questions.length <= INPUT_LIMITS.promptQuestions && value.questions.every(isAgentPromptQuestion) && (value.detached === void 0 || value.detached === true);
		case "agent-input-resolved": return (value.kind === "prompt" || value.kind === "approval") && (isString(value.requestId) || isNumber(value.requestId)) && isString(value.agentId);
		case "browser-takeover-requested": return isBrowserTakeoverRequest(value.request);
		case "browser-takeover-resolved": return (isString(value.requestId) || isNumber(value.requestId)) && isString(value.agentId);
		case "approval": return isAgentApproval(value.approval);
		case "runtime-snapshot": return isAgentRuntimeSnapshot(value.snapshot);
		case "browser-changed": return Array.isArray(value.tabs) && (value.activeTabId === null || isString(value.activeTabId));
		case "browser-control-changed": return isDynamicRecord(value.state);
		case "browser-user-control-changed": return Array.isArray(value.tabIds) && value.tabIds.every(isString);
		case "browser-page-state-changed": return Array.isArray(value.tabs) && value.tabs.every((tab) => isDynamicRecord(tab) && isString(tab.tabId) && isBoolean(tab.canGoBack) && isBoolean(tab.canGoForward));
		case "error": return isString(value.code) && isString(value.message) && (value.provider === void 0 || isAgentProvider(value.provider)) && (value.model === void 0 || isString(value.model)) && (value.link === void 0 || isString(value.link));
		case "subagent-failed": return isIdentifier(value.agentId) && isIdentifier(value.threadId) && isIdentifier(value.turnId) && isIdentifier(value.subagentId) && isBoundedString(value.title, 300);
		case "usage-limit-reached": return isIdentifier(value.agentId) && isAgentProvider(value.provider) && (value.resetsAt === null || isNumber(value.resetsAt) && Number.isFinite(value.resetsAt)) && isNumber(value.agentCount) && Number.isSafeInteger(value.agentCount) && value.agentCount >= 0;
		default: return false;
	}
}
// packages/contracts/src/ipc-agent-import.ts
/**
* Agent import: agents exported from another app as one `.zip`, read by the local host.
*
* The main process reads and checks the archive, keeps it under a token, and answers a preview.
* The renderer never receives a path or the archive bytes: it names the token and the agents and
* channels to import. A remote host is reached with `agent-import-v1`: its preview has no avatars
* and its result names the new agents only, so the client reads them with the agent list.
*/
var AGENT_IMPORT_LIMITS = {
	/**
	* Files in a local import. The archive is streamed from disk, so it has no size limit: an agent is
	* skipped when the disk has less free space than its files need.
	*/
	files: 2e5,
	/** One key names one agent in the archive: lowercase letters, digits and hyphens. */
	key: 64,
	sourceApp: 64,
	/** Group chats in one export. Each becomes a channel. */
	channels: 100,
	message: 500,
	warnings: 200
};
function invalid$4(label) {
	throw new Error(`Invalid ${label}.`);
}
function record$3(value, label) {
	if (!isDynamicRecord(value)) invalid$4(label);
	return value;
}
function isAgentImportKey(value) {
	return isBoundedString(value, AGENT_IMPORT_LIMITS.key) && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(value);
}
function count$3(value, label) {
	if (!isNumber(value) || !Number.isSafeInteger(value) || value < 0) invalid$4(label);
	return value;
}
function messages$1(value, label) {
	if (!Array.isArray(value) || value.length > AGENT_IMPORT_LIMITS.warnings || !value.every((item) => isBoundedString(item, AGENT_IMPORT_LIMITS.message))) invalid$4(label);
	return value;
}
function isKeyList(value, maximum) {
	return Array.isArray(value) && value.length <= maximum && value.every(isAgentImportKey) && new Set(value).size === value.length;
}
function decodePreviewChannel(value) {
	const channel = record$3(value, "imported channel");
	if (!isAgentImportKey(channel.key) || !isBoundedString(channel.name, INPUT_LIMITS.agentName) || !isBoundedString(channel.title, INPUT_LIMITS.agentTitle) || !isKeyList(channel.memberKeys, INPUT_LIMITS.agents) || channel.leadKey !== null && !(isString(channel.leadKey) && channel.memberKeys.includes(channel.leadKey))) invalid$4("imported channel");
	return {
		key: channel.key,
		name: channel.name,
		title: channel.title,
		memberKeys: channel.memberKeys,
		leadKey: channel.leadKey,
		memoryCount: count$3(channel.memoryCount, "imported channel"),
		routineCount: count$3(channel.routineCount, "imported channel")
	};
}
function decodeAgentImportSkipped(value, label) {
	if (!Array.isArray(value)) invalid$4("import result");
	return value.map((item) => {
		const entry = record$3(item, label);
		if (!isAgentImportKey(entry.key) || !isBoundedString(entry.name, INPUT_LIMITS.agentName) || !isBoundedString(entry.reason, AGENT_IMPORT_LIMITS.message)) invalid$4(label);
		return {
			key: entry.key,
			name: entry.name,
			reason: entry.reason
		};
	});
}
function decodeAgentImportPreviewAgent(value) {
	const agent = record$3(value, "imported agent");
	if (!isAgentImportKey(agent.key) || !isBoundedString(agent.name, INPUT_LIMITS.agentName) || !isBoundedString(agent.title, INPUT_LIMITS.agentTitle) || !isBoundedString(agent.description, INPUT_LIMITS.agentDescription) || agent.avatarUrl !== null && !(isString(agent.avatarUrl) && agent.avatarUrl.startsWith("data:image/")) || !isBoolean(agent.nameExists)) invalid$4("imported agent");
	return {
		key: agent.key,
		name: agent.name,
		title: agent.title,
		description: agent.description,
		avatarUrl: agent.avatarUrl,
		skillCount: count$3(agent.skillCount, "imported agent"),
		routineCount: count$3(agent.routineCount, "imported agent"),
		memoryCount: count$3(agent.memoryCount, "imported agent"),
		fileCount: count$3(agent.fileCount, "imported agent"),
		fileBytes: count$3(agent.fileBytes, "imported agent"),
		nameExists: agent.nameExists
	};
}
function decodeAgentImportPreview(value) {
	if (value === null) return null;
	const preview = record$3(value, "import preview");
	if (!isIdentifier(preview.token) || !isBoundedString(preview.sourceApp, AGENT_IMPORT_LIMITS.sourceApp) || !isNullableBoundedString(preview.exportedAt, 64) || !Array.isArray(preview.agents) || preview.agents.length > INPUT_LIMITS.agents || !Array.isArray(preview.channels) || preview.channels.length > AGENT_IMPORT_LIMITS.channels) invalid$4("import preview");
	return {
		token: preview.token,
		sourceApp: preview.sourceApp,
		exportedAt: preview.exportedAt,
		agents: preview.agents.map(decodeAgentImportPreviewAgent),
		channels: preview.channels.map(decodePreviewChannel),
		warnings: messages$1(preview.warnings, "import warnings")
	};
}
function decodeAgentImportResult(value) {
	const result = record$3(value, "import result");
	if (!Array.isArray(result.agents) || !result.agents.every(isClientAgentSummary)) invalid$4("import result");
	if (!Array.isArray(result.channels)) invalid$4("import result");
	const channels = result.channels.map((item) => {
		const entry = record$3(item, "imported channel");
		if (!isIdentifier(entry.id) || !isBoundedString(entry.name, INPUT_LIMITS.agentName)) invalid$4("imported channel");
		return {
			id: entry.id,
			name: entry.name
		};
	});
	return {
		agents: result.agents,
		skipped: decodeAgentImportSkipped(result.skipped, "skipped agent"),
		channels,
		skippedChannels: decodeAgentImportSkipped(result.skippedChannels, "skipped channel"),
		warnings: messages$1(result.warnings, "import warnings")
	};
}
function isMemoryEntry(value) {
	return isDynamicRecord(value) && isString(value.id) && value.id.length > 0 && value.id.length <= INPUT_LIMITS.identifier && isString(value.text) && value.text.length > 0 && value.text.length <= INPUT_LIMITS.agentMemoryText && isOneOf$1(["automatic", "manual"], value.origin) && (value.sourceTurnId === null || isString(value.sourceTurnId) && value.sourceTurnId.length > 0 && value.sourceTurnId.length <= INPUT_LIMITS.identifier) && isString(value.createdAt) && isString(value.updatedAt) && (value.site === void 0 || isString(value.site) && value.site.length > 0 && value.site.length <= 253);
}
function isAgentMemory(value) {
	return isDynamicRecord(value) && isMemoryEntry(value) && isString(value.agentId) && value.agentId.length > 0 && value.agentId.length <= INPUT_LIMITS.identifier;
}
/**
* The choices for how many memories one agent can hold on this computer. The first was the only cap
* before the setting existed. A lower cap never deletes memories: an agent over it keeps them and
* only cannot add another.
*/
var AGENT_MEMORY_LIMITS = [
	INPUT_LIMITS.agentMemories,
	128,
	256,
	512
];
function isAgentMemoryLimit(value) {
	return isOneOf$1(AGENT_MEMORY_LIMITS, value);
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeHostMemoryReview(value) {
	const count = (item) => typeof item === "number" && Number.isSafeInteger(item) && item >= 0;
	if (!isDynamicRecord(value) || !count(value.interval) || !Array.isArray(value.choices) || !value.choices.every(count)) throw new Error("Invalid memory review setting.");
	return {
		interval: value.interval,
		choices: [...value.choices]
	};
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeHostAgentMemoryLimit(value) {
	const count = (item) => typeof item === "number" && Number.isSafeInteger(item) && item > 0;
	if (!isDynamicRecord(value) || !count(value.limit) || !Array.isArray(value.choices) || !value.choices.every(count)) throw new Error("Invalid agent memory limit.");
	return {
		limit: value.limit,
		choices: [...value.choices]
	};
}
function isAgentMemorySelection(value) {
	return isDynamicRecord(value) && isString(value.memoryId) && value.memoryId.length > 0 && value.memoryId.length <= INPUT_LIMITS.identifier && isOneOf$1(["essential", "searchable"], value.inclusion) && typeof value.userControlled === "boolean" && typeof value.revision === "number" && Number.isSafeInteger(value.revision) && value.revision >= 0;
}
function isAgentMemorySelectionState(value) {
	return isDynamicRecord(value) && Array.isArray(value.selections) && value.selections.every(isAgentMemorySelection) && new Set(value.selections.map((entry) => entry.memoryId)).size === value.selections.length && typeof value.usedBytes === "number" && Number.isSafeInteger(value.usedBytes) && value.usedBytes >= 0 && value.budgetBytes === 8192 && value.usedBytes <= value.budgetBytes;
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeHostBrowsingMemory(value) {
	if (!isDynamicRecord(value) || typeof value.enabled !== "boolean") throw new Error("Invalid browsing memory setting.");
	return { enabled: value.enabled };
}
// packages/contracts/src/ipc-agent-profile.ts
function isBoundedProfileDraft(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.title, INPUT_LIMITS.agentTitle) && isBoundedString(value.description, INPUT_LIMITS.agentDescription) && isAvatarSeed(value.avatarSeed) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && (value.sectionId === null || isIdentifier(value.sectionId));
}
function isAgentProfileDraft(value) {
	return isBoundedProfileDraft(value) && value.name.trim().length > 0 && value.description.trim().length > 0;
}
function decodeAgentProfileDraft(value) {
	if (!isAgentProfileDraft(value)) throw new Error("The generated profile is invalid. Try revising your prompt.");
	return {
		name: value.name.trim(),
		title: value.title.trim(),
		description: value.description.trim(),
		avatarSeed: value.avatarSeed,
		avatarHue: value.avatarHue,
		sectionId: value.sectionId
	};
}
function decodeSaveAgentProfileResult(value) {
	if (!isDynamicRecord(value) || !isAgentSummary(value.agent) || !isSidebarLayoutSnapshot(value.layout)) throw new Error("Invalid saved agent profile.");
	return {
		agent: value.agent,
		layout: value.layout
	};
}
// packages/contracts/src/agent-template-links.ts
/**
* The addresses one agent template has: the page a person shares, the link that opens that template in
* the app, and the browser client's entry for it.
*
* ```
* https://openbot.run/agents/<id>    the link a person shares and the app copies
* openbot://agents/<id>              the link the page button opens
* /app?agent=<id>                    the page's link to the browser client, on the same origin
* ```
*
* This follows `plugin-links.ts`: the host gives the kind, one path segment gives the id, and a
* query is refused, so the shape cannot grow an `?install=1`. A link opens a preview in the app;
* installing is still a press of Install there.
*/
var OPENBOT_AGENT_TEMPLATE_ORIGIN = "https://openbot.run";
var OPENBOT_AGENT_TEMPLATE_PATH_PREFIX = "/agents/";
/** The Worker makes ids from 16 random bytes in base64url, which is 22 characters. */
var AGENT_TEMPLATE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/u;
function isAgentTemplateId(value) {
	return AGENT_TEMPLATE_ID_PATTERN.test(value);
}
/**
* The site a share link names: `openbot.run`, or a loopback origin while a developer runs the Account
* Worker on this computer. Nothing else passes, so a configured address cannot turn the copied link
* into another site.
*/
function isAgentTemplateShareOrigin(origin) {
	if (origin === "https://openbot.run") return true;
	try {
		const url = new URL(origin);
		return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost") && url.origin === origin;
	} catch {
		return false;
	}
}
function createAgentTemplateShareUrl(id, origin = OPENBOT_AGENT_TEMPLATE_ORIGIN) {
	assertAgentTemplateId(id);
	if (!isAgentTemplateShareOrigin(origin)) throw new Error("The Pokebots agent link origin is invalid.");
	return `${origin}${OPENBOT_AGENT_TEMPLATE_PATH_PREFIX}${id}`;
}
function assertAgentTemplateId(id) {
	if (!isAgentTemplateId(id)) throw new Error("The Pokebots agent link is invalid.");
}
// packages/contracts/src/ipc-routines.ts
function isRoutineSchedule(value) {
	if (!isDynamicRecord(value) || !isString(value.kind)) return false;
	switch (value.kind) {
		case "hourly": return integerInRange(value.minute, 0, 59);
		case "daily":
		case "weekdays": return isRoutineTime(value.time);
		case "weekly": return integerInRange(value.weekday, 0, 6) && isRoutineTime(value.time);
		case "monthly": return integerInRange(value.day, 1, 31) && isRoutineTime(value.time);
		case "interval": return integerInRange(value.amount, 1, 1e5) && isOneOf$1([
			"minutes",
			"hours",
			"days"
		], value.unit) && isString(value.anchorAt) && !Number.isNaN(Date.parse(value.anchorAt));
		case "advanced": return Array.isArray(value.months) && value.months.length > 0 && value.months.every((month) => integerInRange(month, 1, 12)) && isRoutineDaySelection(value.days) && isRoutineTimeSelection(value.time);
		case "custom": return isString(value.expression) && value.expression.length > 0 && value.expression.length <= INPUT_LIMITS.routineCron;
		case "once": return isRoutineDate(value.date) && isRoutineTime(value.time);
		default: return false;
	}
}
function isRoutineTime(value) {
	return isString(value) && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
/**
* A schedule that the released Team API, channel, event, canvas and template formats can carry.
* Their frozen decoders reject the whole list for an unknown kind, so a `once` schedule stays off
* them: a joined host sends it only on the `routines-once-v1` routes.
*/
function isReleasedRoutineSchedule(value) {
	return isRoutineSchedule(value) && value.kind !== "once";
}
/** A calendar date as "YYYY-MM-DD" that exists, such as 2028-02-29 but not 2027-02-29. */
function isRoutineDate(value) {
	if (!isString(value)) return false;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return false;
	const [year, month, day] = [
		Number(match[1]),
		Number(match[2]),
		Number(match[3])
	];
	const date = new Date(Date.UTC(year, month - 1, day));
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function isRoutineDaySelection(value) {
	if (!isDynamicRecord(value) || !isString(value.kind)) return false;
	if (value.kind === "every-day") return true;
	if (!Array.isArray(value.days) || value.days.length === 0) return false;
	if (value.kind === "days-of-week") return value.days.every((day) => integerInRange(day, 0, 6));
	if (value.kind === "days-of-month") return value.days.every((day) => integerInRange(day, 1, 31));
	return false;
}
function isRoutineTimeSelection(value) {
	if (!isDynamicRecord(value) || !isString(value.kind)) return false;
	if (value.kind === "at-time") return isRoutineTime(value.time);
	return value.kind === "every" && integerInRange(value.amount, 1, 1e5) && isOneOf$1(["minutes", "hours"], value.unit);
}
function isRoutineTrigger(value) {
	return isDynamicRecord(value) && isString(value.id) && isString(value.routineId) && isRoutineSchedule(value.schedule) && isString(value.nextRunAt) && isString(value.createdAt) && isString(value.updatedAt);
}
/**
* What a run does while the provider plan of its agent is spent: `wait` stays in the queue until the
* reset, `skip` is dropped, for a routine whose result is no use when late.
*/
var ROUTINE_LIMIT_POLICIES = ["wait", "skip"];
/**
* What a routine does with the occurrences that came due while OpenBot was closed: `skip` records
* them and drops them, `run-once` runs the newest one when OpenBot opens and records the others.
*/
var ROUTINE_MISSED_POLICIES = ["skip", "run-once"];
/**
* Where the runs of an agent routine run: `chat` in the agent's own chat, `thread` in the routine's
* own side thread, beside the chat. A channel routine runs in its channel and has no such place.
*/
var ROUTINE_RUN_PLACES = ["chat", "thread"];
function isRoutinePausedByRun(value) {
	return isDynamicRecord(value) && isString(value.scheduledFor) && !Number.isNaN(Date.parse(value.scheduledFor));
}
function isRoutineFields(value) {
	return isDynamicRecord(value) && isString(value.id) && isString(value.name) && isString(value.instruction) && isBoolean(value.active) && isString(value.timezone) && isRoutineTrigger(value.trigger) && (value.limitPolicy === void 0 || isOneOf$1(ROUTINE_LIMIT_POLICIES, value.limitPolicy)) && (value.missedPolicy === void 0 || isOneOf$1(ROUTINE_MISSED_POLICIES, value.missedPolicy)) && (value.runIn === void 0 || isOneOf$1(ROUTINE_RUN_PLACES, value.runIn)) && (value.pausedByRun === void 0 || isRoutinePausedByRun(value.pausedByRun)) && isString(value.createdAt) && isString(value.updatedAt);
}
function isRoutine(value) {
	return isDynamicRecord(value) && isRoutineFields(value) && isString(value.agentId);
}
/**
* What started a run with no trigger. A run from before the source was stored has none, and a host
* that does not store it leaves it out; read both as a test run.
*/
var ROUTINE_RUN_SOURCES = [
	"test",
	"script",
	"webhook"
];
function isRoutineRunFields(value) {
	return isDynamicRecord(value) && isString(value.id) && isString(value.routineId) && (value.triggerId === null || isString(value.triggerId)) && isOneOf$1(["scheduled", "manual"], value.kind) && (value.source === void 0 || isOneOf$1(ROUTINE_RUN_SOURCES, value.source)) && isString(value.scheduledFor) && isString(value.routineName) && isString(value.instruction) && isOneOf$1([
		"queued",
		"running",
		"needs-attention",
		"succeeded",
		"failed",
		"interrupted",
		"cancelled"
	], value.status) && (value.error === null || isString(value.error)) && (value.missed === void 0 || isRoutineMissedRuns(value.missed)) && isString(value.createdAt) && isString(value.updatedAt);
}
function isRoutineMissedRuns(value) {
	return isDynamicRecord(value) && Number.isSafeInteger(value.count) && Number(value.count) >= 1 && (value.until === null || isString(value.until));
}
function isRoutineRun(value) {
	return isDynamicRecord(value) && isRoutineRunFields(value) && isString(value.agentId) && (value.deliveryId === null || isString(value.deliveryId));
}
var ROUTINE_CALENDAR_RUN_STATUSES = [
	"scheduled",
	"queued",
	"running",
	"needs-attention",
	"succeeded",
	"failed",
	"interrupted",
	"cancelled"
];
function isRoutineCalendarOwner(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "agent") return isString(value.agentId);
	return value.kind === "channel" && isString(value.channelId);
}
function isRoutineCalendarRoutine(value) {
	return isDynamicRecord(value) && isString(value.id) && isString(value.name) && isRoutineCalendarOwner(value.owner) && isBoolean(value.active) && isString(value.timezone) && isRoutineSchedule(value.schedule);
}
function isRoutineCalendarRun(value) {
	return isDynamicRecord(value) && isString(value.id) && isString(value.routineId) && isString(value.at) && !Number.isNaN(Date.parse(value.at)) && isOneOf$1(ROUTINE_CALENDAR_RUN_STATUSES, value.status);
}
function isRoutineCalendar(value) {
	return isDynamicRecord(value) && Array.isArray(value.routines) && value.routines.every(isRoutineCalendarRoutine) && Array.isArray(value.runs) && value.runs.every(isRoutineCalendarRun);
}
function isRoutineFeed(value) {
	return isDynamicRecord(value) && (value.url === null || isString(value.url));
}
// packages/contracts/src/ipc-agent-templates.ts
var AGENT_TEMPLATE_LIMITS = {
	skills: 32,
	embeddedSkills: 10,
	skillMarkdown: 65536,
	skillName: 80,
	skillSlug: 64,
	/** The JSON of the whole template, well under the Worker's row and request limits. */
	snapshotBytes: 1e6
};
var SKILL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
function isAgentTemplateSkill(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "marketplace") return isString(value.skillId) && isString(value.versionId) && isString(value.slug) && isString(value.name) && isNumber(value.version);
	return value.kind === "embedded" && isString(value.slug) && SKILL_SLUG_PATTERN.test(value.slug) && isString(value.name) && value.name.trim().length > 0 && value.name.length <= AGENT_TEMPLATE_LIMITS.skillName && isString(value.markdown) && value.markdown.trim().length > 0 && value.markdown.length <= AGENT_TEMPLATE_LIMITS.skillMarkdown;
}
function isAgentTemplateRoutine(value) {
	return isDynamicRecord(value) && isString(value.name) && value.name.trim().length > 0 && value.name.length <= INPUT_LIMITS.routineName && isString(value.instruction) && value.instruction.trim().length > 0 && value.instruction.length <= INPUT_LIMITS.routineInstruction && isBoolean(value.active) && isReleasedRoutineSchedule(value.schedule);
}
function isAgentTemplateSnapshot(value) {
	return isDynamicRecord(value) && isString(value.name) && value.name.trim().length > 0 && value.name.length <= INPUT_LIMITS.agentName && isString(value.title) && value.title.length <= INPUT_LIMITS.agentTitle && isString(value.description) && value.description.trim().length > 0 && value.description.length <= INPUT_LIMITS.agentDescription && isAvatarSeed(value.avatarSeed) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && Array.isArray(value.skills) && value.skills.length <= AGENT_TEMPLATE_LIMITS.skills && value.skills.every(isAgentTemplateSkill) && value.skills.filter((skill) => skill.kind === "embedded").length <= AGENT_TEMPLATE_LIMITS.embeddedSkills && Array.isArray(value.routines) && value.routines.length <= INPUT_LIMITS.agentRoutines && value.routines.every(isAgentTemplateRoutine) && new TextEncoder().encode(JSON.stringify(value)).byteLength <= AGENT_TEMPLATE_LIMITS.snapshotBytes;
}
function isAgentTemplateDetail(value) {
	return isAgentTemplateSnapshot(value) && isDynamicRecord(value) && isString(value.id) && (value.avatarUrl === null || isString(value.avatarUrl)) && (value.cardUrl === void 0 || value.cardUrl === null || isString(value.cardUrl)) && isString(value.creatorName) && isString(value.updatedAt);
}
/** Copies only the known fields, so an extra key from the wire never reaches storage or the renderer. */
function toAgentTemplateSnapshot(value) {
	return {
		name: value.name.trim(),
		title: value.title.trim(),
		description: value.description.trim(),
		avatarSeed: value.avatarSeed,
		avatarHue: value.avatarHue,
		skills: value.skills.map((skill) => skill.kind === "marketplace" ? {
			kind: "marketplace",
			skillId: skill.skillId,
			versionId: skill.versionId,
			slug: skill.slug,
			name: skill.name,
			version: skill.version
		} : {
			kind: "embedded",
			slug: skill.slug,
			name: skill.name,
			markdown: skill.markdown
		}),
		routines: value.routines.map(({ name, instruction, active, schedule }) => ({
			name,
			instruction,
			active,
			schedule: structuredClone(schedule)
		}))
	};
}
// packages/contracts/src/ipc-app-auth.ts
/** The phase list is the source of truth: `UpdatePhase` is derived from it. */
var UPDATE_PHASES = [
	"idle",
	"checking",
	"available",
	"downloading",
	"ready",
	"installing",
	"up-to-date",
	"error",
	"unsupported"
];
/**
* Phases where the user is waiting on work already under way. Every one of these must be bounded by
* a timeout in the main-process updater, otherwise the UI renders a spinner that can never resolve.
*/
var UPDATE_BUSY_PHASES = [
	"checking",
	"downloading",
	"installing"
];
/** Phases where an update is in play, which is what makes the update UI visible. */
var UPDATE_ACTIVE_PHASES = [
	"available",
	"downloading",
	"ready",
	"installing"
];
new Set(UPDATE_BUSY_PHASES);
new Set(UPDATE_ACTIVE_PHASES);
/** `relaunch` starts OpenBot again; `update` installs the downloaded update. */
var IDLE_RESTART_TARGETS = ["relaunch", "update"];
var UPDATE_FAILURE_CODES = [
	"check_failed",
	"download_failed",
	"install_failed"
];
/** `now` restarts as soon as the update is ready; `when-idle` waits until no work runs. */
var UPDATE_RESTART_MODES = ["when-idle", "now"];
[...UPDATE_RESTART_MODES];
/** `managed`: a Host Manager controls the updates of this host. */
var REMOTE_UPDATES_STATES = [
	"allowed",
	"disabled",
	"managed"
];
/** Decodes the settings that the account service answers, and that main sends the renderer. */
function decodeCompanySignInSettings(value) {
	const settings = decodeRecord(value, "company sign-in settings");
	const record = decodeRecord(settings.domainRecord, "company sign-in domain record");
	return {
		redirectUri: requiredString(settings, "redirectUri"),
		scimUrl: requiredString(settings, "scimUrl"),
		domainRecord: {
			name: requiredString(record, "name"),
			value: requiredString(record, "value")
		},
		domainCheck: requiredBoolean(settings, "domainCheck"),
		connection: settings.connection === null ? null : decodeCompanySignInConnection(settings.connection)
	};
}
function decodeCompanySignInConnection(value) {
	const connection = decodeRecord(value, "company sign-in connection");
	const { domains } = connection;
	if (!Array.isArray(domains) || !domains.every(isString)) throw new Error("Invalid company sign-in domains.");
	return {
		issuer: requiredString(connection, "issuer"),
		clientId: requiredString(connection, "clientId"),
		domains,
		enabled: requiredBoolean(connection, "enabled"),
		testedAt: requiredNumber(connection, "testedAt"),
		scimTokenCreatedAt: nullableNumber$1(connection, "scimTokenCreatedAt")
	};
}
function decodeCompanySignInScimToken(value) {
	const token = decodeRecord(value, "SCIM token");
	return {
		token: requiredString(token, "token"),
		createdAt: requiredNumber(token, "createdAt")
	};
}
function decodeTestCompanySignInResult(value) {
	return { email: requiredString(decodeRecord(value, "company sign-in test"), "email") };
}
/**
* The Apple apps an MCP server may drive through AppleScript. macOS asks once for each, under
* Privacy & Security › Automation, and keeps the answer for OpenBot.
*/
var MAC_AUTOMATION_TARGETS = [
	"calendar",
	"contacts",
	"mail",
	"notes",
	"reminders",
	"messages",
	"safari"
];
var MAC_AUTOMATION_STATUSES = [
	"granted",
	"denied",
	"failed"
];
function isBackgroundProcess(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && integerInRange(value.pid, 1, Number.MAX_SAFE_INTEGER) && isString(value.command) && isFiniteNumber(value.startedAt) && Array.isArray(value.ports) && value.ports.every((port) => integerInRange(port, 1, 65535)) && (value.agentId === null || isIdentifier(value.agentId));
}
/**
* How far Computer Use is from working, as one value the panel switches on.
*
* `permissions-required` is the only one the user can act on, by opening System Settings.
* `driver-missing` says the build carries no driver, which every release does, and `error` says the
* driver is there and answered with something else. Both are faults rather than steps, and they
* stay apart because a report that only said "not ready" would hide which one happened.
* `restart-required` says that macOS reports both grants but still refuses Accessibility calls
* (#10658); a restart of OpenBot is the step the user takes, and the panel writes those steps.
*/
var COMPUTER_USE_STATUSES = [
	"unsupported",
	"driver-missing",
	"permissions-required",
	"restart-required",
	"ready",
	"error"
];
// packages/contracts/src/ipc-app-behavior.ts
/**
* When `Cmd + Q` on a Mac quits only after the user holds it or presses it twice: while an agent
* works (the default), for every quit, or never.
*/
var QUIT_GUARDS = [
	"working",
	"always",
	"never"
];
// packages/contracts/src/ipc-brain-context.ts
/**
* Whether the agents of this computer start a new chat with context from the Second Brain: before
* the first turn of a chat, the host asks the brain what it knows about the person's first message
* and adds the answer to that turn's prompt, for every provider. It does nothing while no Second
* Brain connection is on for the agent.
*/
function decodeBrainContextSetting(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.enabled)) throw new Error("Invalid brain context setting.");
	return { enabled: value.enabled };
}
var BROWSER_PROXY_SCHEMES = [
	"socks5",
	"http",
	"https"
];
var BROWSER_PROXY_ID = /^[0-9a-f]{32}$/u;
/** A DNS name or an IPv4 address, or an IPv6 address in brackets. Chromium proxy rules split on other characters. */
var PROXY_HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*|\[[0-9A-Fa-f:.]+\])$/u;
function isBrowserProxyScheme(value) {
	return BROWSER_PROXY_SCHEMES.some((scheme) => scheme === value);
}
function isBrowserProxyId(value) {
	return isString(value) && BROWSER_PROXY_ID.test(value);
}
/**
* Why the last page load through a proxy failed: the proxy did not answer or could not reach the
* site (`unreachable`), or it refused the saved sign-in (`signIn`).
*/
var BROWSER_PROXY_FAILURES = ["unreachable", "signIn"];
function isBrowserProxyFailure(value) {
	return BROWSER_PROXY_FAILURES.some((failure) => failure === value);
}
function decodeBrowserProxySummary(value) {
	if (!isDynamicRecord(value) || !isBrowserProxyId(value.id) || !isBrowserProxyScheme(value.scheme) || !isString(value.host) || !PROXY_HOST.test(value.host) || !integerInRange(value.port, 1, 65535) || value.username !== null && (!isString(value.username) || value.username.length > 2048) || typeof value.hasPassword !== "boolean" || !Array.isArray(value.profileIds) || !value.profileIds.every(isBrowserProfileId) || value.failure !== null && !isBrowserProxyFailure(value.failure)) throw new Error("Invalid browser proxy.");
	return {
		id: value.id,
		scheme: value.scheme,
		host: value.host,
		port: value.port,
		username: value.username,
		hasPassword: value.hasPassword,
		profileIds: [...value.profileIds],
		failure: value.failure
	};
}
var MEMBER_ID_MAX = 255;
var MEMBER_NAME_MAX = 255;
function decodeBrowserProxyComputer(value) {
	if (!isDynamicRecord(value) || !isBrowserProxyId(value.id) || !isString(value.memberId) || value.memberId.length === 0 || value.memberId.length > MEMBER_ID_MAX || value.name !== null && (!isString(value.name) || value.name.length > MEMBER_NAME_MAX) || typeof value.online !== "boolean" || typeof value.mine !== "boolean" || !Array.isArray(value.profileIds) || !value.profileIds.every(isBrowserProfileId) || value.failure !== null && !isBrowserProxyFailure(value.failure)) throw new Error("Invalid browser proxy.");
	return {
		id: value.id,
		memberId: value.memberId,
		name: value.name,
		online: value.online,
		mine: value.mine,
		profileIds: [...value.profileIds],
		failure: value.failure
	};
}
function decodeBrowserProxyList(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.proxies) || value.proxies.length > 50 || !Array.isArray(value.computers) || value.computers.length > 50) throw new Error("Invalid browser proxies.");
	return {
		proxies: value.proxies.map(decodeBrowserProxySummary),
		computers: value.computers.map(decodeBrowserProxyComputer)
	};
}
/** Null: the host has no proxy routes. */
function decodeOptionalBrowserProxyList(value) {
	return value === null ? null : decodeBrowserProxyList(value);
}
function decodeBrowserComputerSharing(value) {
	if (!isDynamicRecord(value) || typeof value.sharing !== "boolean") throw new Error("Invalid computer sharing.");
	return { sharing: value.sharing };
}
/** Null: this app cannot share its connection with the server. */
function decodeOptionalBrowserComputerSharing(value) {
	return value === null ? null : decodeBrowserComputerSharing(value);
}
// packages/contracts/src/ipc-channel-memories.ts
function isChannelMemory(value) {
	return isDynamicRecord(value) && isMemoryEntry(value) && isString(value.channelId) && value.channelId.length > 0 && value.channelId.length <= INPUT_LIMITS.identifier;
}
function decodeChannelMemory(value) {
	if (!isChannelMemory(value)) throw new Error("Invalid channel memory response.");
	return value;
}
function decodeChannelMemories(value) {
	if (!Array.isArray(value) || !value.every(isChannelMemory)) throw new Error("Invalid channel memory response.");
	return value;
}
// packages/contracts/src/ipc-channel-routines.ts
var CHANNEL_ROUTINE_RUN_STATUSES = [
	"queued",
	"running",
	"needs-attention",
	"succeeded",
	"failed",
	"cancelled"
];
function isChannelRoutine(value) {
	return isDynamicRecord(value) && isRoutineFields(value) && isOwnerId(value.channelId);
}
function isChannelRoutineRun(value) {
	return isDynamicRecord(value) && isRoutineRunFields(value) && isOwnerId(value.channelId) && (value.requestMessageId === null || isOwnerId(value.requestMessageId)) && isOneOf$1(CHANNEL_ROUTINE_RUN_STATUSES, value.status);
}
function isOwnerId(value) {
	return isString(value) && value.length > 0 && value.length <= INPUT_LIMITS.identifier;
}
function decodeChannelRoutines(value) {
	if (!Array.isArray(value) || !value.every(isChannelRoutine)) throw new Error("Invalid channel routine response.");
	return value;
}
function decodeChannelRoutineRuns(value) {
	if (!Array.isArray(value) || !value.every(isChannelRoutineRun)) throw new Error("Invalid channel routine run response.");
	return value;
}
function decodeChannelRoutine(value) {
	if (!isChannelRoutine(value)) throw new Error("Invalid channel routine response.");
	return value;
}
function decodeChannelRoutineRun(value) {
	if (!isChannelRoutineRun(value)) throw new Error("Invalid channel routine run response.");
	return value;
}
// packages/contracts/src/ipc-claude-ai-tools.ts
/**
* Whether the Claude agents of this computer get the claude.ai tools of the Claude Code sign-in:
* the Artifact tools, which publish pages to the user's claude.ai account, and the claude.ai
* connectors (Gmail, Notion, Slack and the others in the user's claude.ai connector settings).
* They need a claude.ai sign-in and add about 13k tokens to each request.
*/
function decodeClaudeAiToolsSetting(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.enabled)) throw new Error("Invalid claude.ai tools setting.");
	return { enabled: value.enabled };
}
/** A whole number of tokens that Claude Code accepts, or `null` for its own size. */
function isClaudeCompactWindowTokens(value) {
	return value === null || typeof value === "number" && Number.isSafeInteger(value) && value >= 1e5 && value <= 1e6;
}
function decodeClaudeCompactWindowSetting(value) {
	if (!isDynamicRecord(value) || !isClaudeCompactWindowTokens(value.tokens)) throw new Error("Invalid Claude compaction size.");
	return { tokens: value.tokens };
}
// packages/contracts/src/ipc-claude-user-setup.ts
/**
* Whether the Claude agents of this computer load the user's own Claude Code setup: the user
* settings, CLAUDE.md, skills, agents, hooks and plugins of `~/.claude`, and the skills of
* `~/.agents/skills`. Off, each turn sends a shorter prompt, so a day of many agents costs less.
* The project files of an agent's workspace load in both cases.
*/
function decodeClaudeUserSetupSetting(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.enabled)) throw new Error("Invalid Claude setup setting.");
	return { enabled: value.enabled };
}
// packages/contracts/src/ipc-crm.ts
/**
* CRM: the leads and customers of a server, the plans they bought, and their payments. The data is in
* the host's `openbot.db`. Only an owner or admin reads and changes it. An agent that an owner or
* admin lets in reads it through its tools, with private fields hidden, and only proposes changes;
* an owner or admin approves each one. A connected payment source (Stripe) adds and updates the
* rows that it owns; people and agents only read them. These IPC types also cross the Team API
* through the `crm-v1` codec (`team-protocol/crm-v1.ts`), so change both together.
*/
var CRM_LIMITS = {
	name: 200,
	text: 500,
	notes: 4e3,
	label: 80,
	tag: 40,
	reason: 1e3,
	statuses: 50,
	tags: 500,
	customerTags: 50,
	customerPlans: 50,
	agents: 500,
	/** The most rows in one page of customers, payments or activity. */
	page: 500,
	/** The most payments that one change marks as paid. */
	paymentIds: 500,
	splitParts: 24,
	pendingProposals: 500,
	/** The largest amount, in minor units (one trillion). */
	amountMinor: 0xe8d4a51000
};
var CRM_TONES = [
	"info-light",
	"secondary",
	"outline",
	"warning-light",
	"success-light",
	"primary-light"
];
/** How a customer pays. OpenBot keeps no card numbers: Stripe holds the card. */
var CRM_METHODS = [
	"stripe",
	"transfer",
	"crypto",
	"paypal",
	"cash"
];
var CRM_EVERY = [
	"month",
	"quarter",
	"year",
	"once"
];
/** The payment sources that the host can sync from. */
var CRM_SOURCE_KINDS = ["stripe"];
var CRM_SOURCE_STATES = [
	"syncing",
	"ok",
	"error"
];
/** Why the last sync failed. The source's own error text never crosses. */
var CRM_SOURCE_ERRORS = [
	"invalid-key",
	"permission",
	"rate-limited",
	"network",
	"stripe"
];
/** The customer text fields. Each one can be private: agents then do not see its value. */
var CRM_TEXT_FIELDS = [
	"name",
	"contactName",
	"contactEmail",
	"phone",
	"billingEmail",
	"domain",
	"taxId",
	"address",
	"stripeCustomerId",
	"notes"
];
/**
* What an owner or admin can hide from agents: each text field, and these parts of a customer. One
* part covers each sheet column that shows it, so "amounts" hides the amount, owed and paid columns.
*/
var CRM_PRIVATE_PARTS = [
	"amounts",
	"dates",
	"status",
	"tags",
	"plans",
	"method",
	"owner"
];
var CRM_PRIVATE_FIELDS = [...CRM_TEXT_FIELDS, ...CRM_PRIVATE_PARTS];
var CRM_ACTOR_KINDS = [
	"person",
	"agent",
	"source"
];
var CRM_PROPOSED_KINDS = [
	"customer-create",
	"customer-update",
	"customer-tags",
	"plan-create",
	"plan-update",
	"plan-end",
	"payment-create",
	"payment-update",
	"payment-paid",
	"payment-split"
];
[...CRM_PROPOSED_KINDS];
var DATE = /^\d{4}-\d{2}-\d{2}$/u;
/** A real calendar date as `YYYY-MM-DD`. */
function isCrmDate(value) {
	if (!isString(value) || !DATE.test(value)) return false;
	const date = /* @__PURE__ */ new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function isCrmTimestamp(value) {
	return isString(value) && value.length <= 64 && !Number.isNaN(Date.parse(value));
}
function isCrmCurrency(value) {
	return isString(value) && /^[A-Z]{3}$/u.test(value);
}
function isCrmAmount(value) {
	return integerInRange(value, 0, CRM_LIMITS.amountMinor);
}
function isLabel(value, maximum) {
	return isBoundedString(value, maximum) && value.trim().length > 0 && value.trim() === value;
}
function isText(field, value) {
	if (field === "name") return isLabel(value, CRM_LIMITS.name);
	return isBoundedString(value, field === "notes" ? CRM_LIMITS.notes : CRM_LIMITS.text);
}
function isIdList(value, maximum) {
	return Array.isArray(value) && value.length <= maximum && value.every(isIdentifier) && new Set(value).size === value.length;
}
function isNullable(value, guard) {
	return value === null || guard(value);
}
function isMethod(value) {
	return isOneOf$1(CRM_METHODS, value);
}
function hasOnly(value, keys) {
	return Object.keys(value).every((key) => keys.includes(key));
}
var CUSTOMER_KEYS = [
	...CRM_TEXT_FIELDS,
	"statusId",
	"ownerAgentId",
	"method",
	"currency",
	"tagIds"
];
function isCustomerFields(value) {
	return CRM_TEXT_FIELDS.every((field) => value[field] === void 0 || isText(field, value[field])) && (value.statusId === void 0 || isIdentifier(value.statusId)) && (value.ownerAgentId === void 0 || isNullable(value.ownerAgentId, isIdentifier)) && (value.method === void 0 || isNullable(value.method, isMethod)) && (value.currency === void 0 || isCrmCurrency(value.currency));
}
function isCustomerInput(value) {
	return isDynamicRecord(value) && hasOnly(value, CUSTOMER_KEYS) && isText("name", value.name) && isCrmCurrency(value.currency) && isCustomerFields(value) && (value.tagIds === void 0 || isIdList(value.tagIds, CRM_LIMITS.customerTags));
}
function isCustomerPatch(value) {
	return isDynamicRecord(value) && Object.keys(value).length > 0 && hasOnly(value, CUSTOMER_KEYS.filter((key) => key !== "tagIds")) && isCustomerFields(value);
}
function isPlanInput(value) {
	return isDynamicRecord(value) && hasOnly(value, [
		"customerId",
		"name",
		"amountMinor",
		"every",
		"startsOn"
	]) && isIdentifier(value.customerId) && isLabel(value.name, CRM_LIMITS.label) && isCrmAmount(value.amountMinor) && isOneOf$1(CRM_EVERY, value.every) && isCrmDate(value.startsOn);
}
function isPlanPatch(value) {
	return isDynamicRecord(value) && Object.keys(value).length > 0 && hasOnly(value, [
		"name",
		"amountMinor",
		"every"
	]) && (value.name === void 0 || isLabel(value.name, CRM_LIMITS.label)) && (value.amountMinor === void 0 || isCrmAmount(value.amountMinor)) && (value.every === void 0 || isOneOf$1(CRM_EVERY, value.every));
}
function isPaymentInput(value) {
	return isDynamicRecord(value) && hasOnly(value, [
		"customerId",
		"label",
		"amountMinor",
		"dueOn",
		"method",
		"paidAt"
	]) && isIdentifier(value.customerId) && isLabel(value.label, CRM_LIMITS.label) && isCrmAmount(value.amountMinor) && isCrmDate(value.dueOn) && (value.method === void 0 || isNullable(value.method, isMethod)) && (value.paidAt === void 0 || isNullable(value.paidAt, isCrmTimestamp));
}
function isPaymentPatch(value) {
	return isDynamicRecord(value) && Object.keys(value).length > 0 && hasOnly(value, [
		"label",
		"amountMinor",
		"dueOn",
		"method"
	]) && (value.label === void 0 || isLabel(value.label, CRM_LIMITS.label)) && (value.amountMinor === void 0 || isCrmAmount(value.amountMinor)) && (value.dueOn === void 0 || isCrmDate(value.dueOn)) && (value.method === void 0 || isNullable(value.method, isMethod));
}
function isSplitParts(value) {
	return Array.isArray(value) && value.length >= 2 && value.length <= CRM_LIMITS.splitParts && value.every((part) => isDynamicRecord(part) && hasOnly(part, ["amountMinor", "dueOn"]) && isCrmAmount(part.amountMinor) && part.amountMinor > 0 && isCrmDate(part.dueOn));
}
function isProposedFields(value) {
	switch (value.kind) {
		case "customer-create": return hasOnly(value, ["kind", "customer"]) && isCustomerInput(value.customer);
		case "customer-update": return hasOnly(value, [
			"kind",
			"customerId",
			"patch"
		]) && isIdentifier(value.customerId) && isCustomerPatch(value.patch);
		case "customer-tags": return hasOnly(value, [
			"kind",
			"customerId",
			"tagIds"
		]) && isIdentifier(value.customerId) && isIdList(value.tagIds, CRM_LIMITS.customerTags);
		case "plan-create": return hasOnly(value, ["kind", "plan"]) && isPlanInput(value.plan);
		case "plan-update": return hasOnly(value, [
			"kind",
			"planId",
			"patch"
		]) && isIdentifier(value.planId) && isPlanPatch(value.patch);
		case "plan-end": return hasOnly(value, [
			"kind",
			"planId",
			"endsOn"
		]) && isIdentifier(value.planId) && isCrmDate(value.endsOn);
		case "payment-create": return hasOnly(value, ["kind", "payment"]) && isPaymentInput(value.payment);
		case "payment-update": return hasOnly(value, [
			"kind",
			"paymentId",
			"patch"
		]) && isIdentifier(value.paymentId) && isPaymentPatch(value.patch);
		case "payment-paid": return hasOnly(value, [
			"kind",
			"paymentIds",
			"paidAt"
		]) && isIdList(value.paymentIds, CRM_LIMITS.paymentIds) && value.paymentIds.length > 0 && isNullable(value.paidAt, isCrmTimestamp);
		case "payment-split": return hasOnly(value, [
			"kind",
			"paymentId",
			"parts"
		]) && isIdentifier(value.paymentId) && isSplitParts(value.parts);
		default: return false;
	}
}
function isCrmProposedChange(value) {
	return isDynamicRecord(value) && isOneOf$1(CRM_PROPOSED_KINDS, value.kind) && isProposedFields(value);
}
function isStatus(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isNullable(value.label, (label) => isLabel(label, CRM_LIMITS.label)) && isOneOf$1(CRM_TONES, value.tone);
}
function isTag(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isLabel(value.label, CRM_LIMITS.tag);
}
function isPlan(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.customerId) && isLabel(value.name, CRM_LIMITS.label) && isCrmAmount(value.amountMinor) && isOneOf$1(CRM_EVERY, value.every) && isCrmDate(value.startsOn) && isNullable(value.endsOn, isCrmDate) && isSourceKind(value.source);
}
function isSourceKind(value) {
	return value === null || isOneOf$1(CRM_SOURCE_KINDS, value);
}
function isMoney(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function isCrmCustomer(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && integerInRange(value.number, 1, Number.MAX_SAFE_INTEGER) && CRM_TEXT_FIELDS.every((field) => isText(field, value[field])) && isIdentifier(value.statusId) && isNullable(value.ownerAgentId, isIdentifier) && isNullable(value.method, isMethod) && isCrmCurrency(value.currency) && isIdList(value.tagIds, CRM_LIMITS.customerTags) && Array.isArray(value.plans) && value.plans.length <= CRM_LIMITS.customerPlans && value.plans.every(isPlan) && isCrmTimestamp(value.createdAt) && isCrmTimestamp(value.updatedAt) && integerInRange(value.revision, 1, Number.MAX_SAFE_INTEGER) && isMoney(value.paidMinor) && isMoney(value.openMinor) && isMoney(value.lateMinor) && isNullable(value.nextDueOn, isCrmDate) && isNullable(value.lastPaidAt, isCrmTimestamp) && isSourceKind(value.source);
}
function isCrmPayment(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && integerInRange(value.number, 1, Number.MAX_SAFE_INTEGER) && isIdentifier(value.customerId) && isNullable(value.planId, isIdentifier) && isLabel(value.label, CRM_LIMITS.label) && isCrmAmount(value.amountMinor) && isCrmCurrency(value.currency) && isCrmDate(value.dueOn) && isNullable(value.paidAt, isCrmTimestamp) && isNullable(value.method, isMethod) && isSourceKind(value.source);
}
function isDetailValue(value) {
	return value === null || isBoundedString(value, CRM_LIMITS.notes) || isNumber(value) && Number.isFinite(value);
}
function isCrmActivity(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.customerId) && isDynamicRecord(value.actor) && isOneOf$1(CRM_ACTOR_KINDS, value.actor.kind) && isNullable(value.actor.id, isIdentifier) && isNullable(value.actor.name, (name) => isBoundedString(name, CRM_LIMITS.name)) && isString(value.kind) && /^[a-z][a-z0-9-]{0,47}$/u.test(value.kind) && isDynamicRecord(value.details) && Object.keys(value.details).length <= 16 && Object.values(value.details).every(isDetailValue) && isNullable(value.proposedBy, isIdentifier) && isCrmTimestamp(value.createdAt);
}
function isCrmProposal(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.agentId) && isNullable(value.customerId, isIdentifier) && isNullable(value.threadId, isIdentifier) && isBoundedString(value.reason, CRM_LIMITS.reason) && isCrmProposedChange(value.change) && isCrmTimestamp(value.createdAt);
}
function isSkipCount(value) {
	return integerInRange(value, 0, Number.MAX_SAFE_INTEGER);
}
function isCrmSource(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(CRM_SOURCE_KINDS, value.kind) && isBoolean(value.testMode) && isBoundedString(value.accountLabel, CRM_LIMITS.name) && isBoundedString(value.keyHint, 8) && isOneOf$1(CRM_SOURCE_STATES, value.state) && isNullable(value.errorCode, (code) => isOneOf$1(CRM_SOURCE_ERRORS, code)) && isNullable(value.syncedAt, isCrmTimestamp) && isCrmTimestamp(value.connectedAt) && isDynamicRecord(value.skipped) && isSkipCount(value.skipped.currency) && isSkipCount(value.skipped.interval) && isSkipCount(value.skipped.limit);
}
function isCrmOverview(value) {
	return isDynamicRecord(value) && Array.isArray(value.statuses) && value.statuses.length <= CRM_LIMITS.statuses && value.statuses.every(isStatus) && Array.isArray(value.tags) && value.tags.length <= CRM_LIMITS.tags && value.tags.every(isTag) && Array.isArray(value.privateFields) && value.privateFields.every((field) => isOneOf$1(CRM_PRIVATE_FIELDS, field)) && isIdList(value.agentIds, CRM_LIMITS.agents) && Array.isArray(value.proposals) && value.proposals.length <= CRM_LIMITS.pendingProposals && value.proposals.every(isCrmProposal) && Array.isArray(value.sources) && value.sources.length <= CRM_SOURCE_KINDS.length && value.sources.every(isCrmSource);
}
function isPage(value, key, guard) {
	return isDynamicRecord(value) && Array.isArray(value[key]) && value[key].length <= CRM_LIMITS.page && value[key].every(guard);
}
function isCrmCustomerPage(value) {
	return isPage(value, "customers", isCrmCustomer) && isDynamicRecord(value) && isNullable(value.next, (next) => integerInRange(next, 1, Number.MAX_SAFE_INTEGER));
}
function isCursor(value) {
	return isBoundedString(value, 128) && value.length > 0;
}
function isCrmPaymentPage(value) {
	return isPage(value, "payments", isCrmPayment) && isDynamicRecord(value) && isNullable(value.next, isCursor);
}
function isCrmActivityPage(value) {
	return isPage(value, "activity", isCrmActivity) && isDynamicRecord(value) && isNullable(value.next, isCursor);
}
function isCrmApplyResult(value) {
	if (!isDynamicRecord(value)) return false;
	return value.ok === true ? isNullable(value.id, isIdentifier) : value.ok === false && value.conflict === "revision";
}
function isCrmSettings(value) {
	return isDynamicRecord(value) && hasOnly(value, ["enabled"]) && isBoolean(value.enabled);
}
/** Limits keep the island large enough to find and to click, whatever the stored value says. */
var DYNAMIC_ISLAND_SIZE_LIMITS = {
	widthPercent: {
		min: 20,
		max: 130,
		step: 5
	},
	heightPercent: {
		min: 75,
		max: 125,
		step: 5
	}
};
function isDynamicIslandPreference(value) {
	return isDynamicRecord(value) && isBoolean(value.enabled) && isBoolean(value.hapticsEnabled) && isBoolean(value.idleVisible) && isBoolean(value.needsYouOnly) && isBoolean(value.additionalDisplaysEnabled) && isDynamicIslandSizePercent(value.widthPercent, DYNAMIC_ISLAND_SIZE_LIMITS.widthPercent) && isDynamicIslandSizePercent(value.heightPercent, DYNAMIC_ISLAND_SIZE_LIMITS.heightPercent) && isDynamicIslandServerVisibility(value.serverVisibility) && isBoolean(value.newServersVisible);
}
function isDynamicIslandServerVisibility(value) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	return entries.length <= 256 && entries.every(([serverId, visible]) => serverId.length > 0 && serverId.length <= INPUT_LIMITS.identifier && isBoolean(visible));
}
function isDynamicIslandSizePercent(value, limits) {
	return isNumber(value) && Number.isInteger(value) && value >= limits.min && value <= limits.max && (value - limits.min) % limits.step === 0;
}
function isDynamicIslandNotchSize(value) {
	return isDynamicRecord(value) && isPositiveFiniteNumber(value.width) && isPositiveFiniteNumber(value.height);
}
function isDynamicIslandPresentation(value) {
	if (!isDynamicRecord(value) || !isShortString(value.serverId, 160)) return false;
	if (value.mode === "idle") return true;
	if (value.mode === "working") return Array.isArray(value.working) && value.working.length <= 3 && value.working.every(isWorkingItem);
	if (value.mode === "message") return isSafeCount(value.unreadCount) && isMessageItem(value.message);
	if (value.mode === "question") return isPromptItem(value.item) && isSafeCount(value.remainingCount);
	if (value.mode === "approval") return isApprovalItem(value.item) && isSafeCount(value.remainingCount);
	if (value.mode === "takeover") return isTakeoverItem(value.item);
	if (value.mode === "failed") return isFailureItem(value.item);
	return false;
}
function isDynamicIslandAction(value) {
	if (!isDynamicRecord(value) || !isString(value.type)) return false;
	if (value.type === "open-app") return true;
	if (!isShortString(value.serverId, 160) || !isShortString(value.agentId, 160)) return false;
	if (value.type === "open-agent") return true;
	if (value.type === "open-message") return isShortString(value.messageId, 160);
	if (value.type === "send-message") return isShortString(value.text, INPUT_LIMITS.directMessageText) && value.text.trim().length > 0 && isShortString(value.clientMessageId, INPUT_LIMITS.identifier);
	if (value.type === "stop-agent" || value.type === "open-failure" || value.type === "dismiss-failure") return isShortString(value.turnId, 160);
	if (value.type === "review-attention") return isDynamicIslandRequestId(value.requestId);
	if (value.type === "open-browser-takeover") return isShortString(value.tabId, 160);
	if (value.type === "respond-approval") return isDynamicIslandRequestId(value.requestId) && (value.decision === "accept" || value.decision === "decline");
	return value.type === "answer-prompt" && isDynamicIslandRequestId(value.requestId) && isDynamicIslandAnswers(value.answers);
}
function isPositiveFiniteNumber(value) {
	return isNumber(value) && Number.isFinite(value) && value > 0;
}
function isSafeCount(value) {
	return isNumber(value) && Number.isInteger(value) && value >= 0 && value <= 1e4;
}
function isShortString(value, length) {
	return isString(value) && value.length > 0 && value.length <= length;
}
function isNullableShortString(value, length) {
	return value === null || isShortString(value, length);
}
function isAgentIdentity(value) {
	return isDynamicRecord(value) && isShortString(value.id, 160) && isShortString(value.name, 120) && isShortString(value.avatarSeed, 160) && (value.avatarHue === null || isAvatarHue(value.avatarHue)) && (value.avatarColor === void 0 || value.avatarColor === null || isAvatarColor(value.avatarColor)) && (value.avatarUrl === null || isShortString(value.avatarUrl, 2048));
}
function isWorkingItem(value) {
	return isDynamicRecord(value) && isAgentIdentity(value.agent) && isShortString(value.task, 240) && isNullableShortString(value.turnId, 160);
}
function isMessageItem(value) {
	return isDynamicRecord(value) && isAgentIdentity(value.agent) && isShortString(value.messageId, 160) && isShortString(value.text, 600) && isShortString(value.createdAt, 80);
}
function isPromptItem(value) {
	return isDynamicRecord(value) && isDynamicIslandRequestId(value.requestId) && isAgentIdentity(value.agent) && isShortString(value.title, 180) && isNullableShortString(value.detail, 600) && Array.isArray(value.questions) && value.questions.length <= INPUT_LIMITS.promptQuestions && value.questions.every(isQuestionItem);
}
function isApprovalItem(value) {
	return isDynamicRecord(value) && isDynamicIslandRequestId(value.requestId) && isAgentIdentity(value.agent) && isShortString(value.title, 180) && isNullableShortString(value.detail, 600) && isBoolean(value.truncated) && isApproval(value.approval);
}
function isTakeoverItem(value) {
	return isDynamicRecord(value) && isDynamicIslandRequestId(value.requestId) && isAgentIdentity(value.agent) && isShortString(value.title, 180) && isNullableShortString(value.detail, 600);
}
function isFailureItem(value) {
	return isDynamicRecord(value) && isShortString(value.turnId, 160) && isAgentIdentity(value.agent) && isShortString(value.title, 180) && isNullableShortString(value.detail, 600);
}
function isQuestionItem(value) {
	return isDynamicRecord(value) && isShortString(value.id, INPUT_LIMITS.identifier) && isShortString(value.header, INPUT_LIMITS.promptHeader) && isShortString(value.question, INPUT_LIMITS.promptQuestion) && isBoolean(value.isSecret) && (value.options === null || Array.isArray(value.options) && value.options.length <= INPUT_LIMITS.promptOptions && value.options.every((option) => isDynamicRecord(option) && isShortString(option.label, INPUT_LIMITS.promptOptionLabel) && isShortString(option.description, INPUT_LIMITS.promptOptionDescription)));
}
function isApproval(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind !== "command" && value.kind !== "file-change" && value.kind !== "permissions") return false;
	if (!isNullableShortString(value.command, 600) || !isNullableShortString(value.cwd, 600) || !isNullableShortString(value.reason, 600) || !isNullableShortString(value.grantRoot, 600)) return false;
	if (value.permissions === null) return true;
	if (!isDynamicRecord(value.permissions) || !isDynamicRecord(value.permissions.fileSystem)) return false;
	return isBoolean(value.permissions.network) && isShortStringList(value.permissions.fileSystem.read) && isShortStringList(value.permissions.fileSystem.write);
}
function isDynamicIslandRequestId(value) {
	return isShortString(value, 160) || isNumber(value) && Number.isSafeInteger(value);
}
function isShortStringList(value) {
	return Array.isArray(value) && value.length <= 3 && value.every((item) => isShortString(item, 600));
}
function isDynamicIslandAnswers(value) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	if (entries.length === 0 || entries.length > INPUT_LIMITS.promptQuestions) return false;
	let totalLength = 0;
	for (const [questionId, answers] of entries) {
		if (!isShortString(questionId, INPUT_LIMITS.identifier) || !Array.isArray(answers) || answers.length !== 1) return false;
		const [answer] = answers;
		if (!isShortString(answer, INPUT_LIMITS.directMessageText)) return false;
		totalLength += answer.length;
	}
	return totalLength <= INPUT_LIMITS.promptAnswersTotalText;
}
// packages/contracts/src/ipc-endpoints.ts
function request() {
	return (channel) => ({
		kind: "request",
		channel
	});
}
function scopedRequest$1() {
	return (channel) => ({
		kind: "request",
		channel,
		scope: "payload"
	});
}
function scopedQuery() {
	return (channel) => ({
		kind: "request",
		channel,
		scope: "empty"
	});
}
function event() {
	return (channel) => ({
		kind: "event",
		channel
	});
}
function untypedRequest(channel) {
	return {
		kind: "request",
		channel
	};
}
var IPC_ENDPOINTS = {
	app: {
		getAppInfo: request()("app:get-info"),
		getSetupState: request()("app:get-setup-state"),
		saveSetup: request()("app:save-setup"),
		setupState: event()("app:setup-state"),
		getAnalyticsPreference: request()("app:get-analytics-preference"),
		getAnalyticsDefault: request()("app:get-analytics-default"),
		analyticsPreference: event()("app:analytics-preference"),
		setAnalyticsPreference: request()("app:set-analytics-preference"),
		reportRendererTiming: request()("app:report-renderer-timing"),
		recordConnectionLog: request()("app:record-connection-log"),
		getApprovalAutomation: request()("app:get-approval-automation"),
		approvalAutomation: event()("app:approval-automation"),
		getBusyMessageModePreference: request()("app:get-busy-message-mode"),
		getAgentDefaults: request()("app:get-agent-defaults"),
		getAgentMemoryLimitPreference: request()("app:get-agent-memory-limit"),
		agentMemoryLimitPreference: event()("app:agent-memory-limit"),
		getRemoteSessionReusePreference: request()("app:get-remote-session-reuse"),
		setRemoteSessionReusePreference: request()("app:set-remote-session-reuse"),
		getRemoteNetworkRoute: request()("app:get-remote-network-route"),
		setRemoteNetworkRoute: request()("app:set-remote-network-route"),
		getAppBehaviorPreference: request()("app:get-behavior-preference"),
		setAppBehaviorPreference: request()("app:set-behavior-preference"),
		getAppLanguagePreference: request()("app:get-language-preference"),
		setAppLanguagePreference: request()("app:set-language-preference"),
		appLanguagePreference: event()("app:language-preference"),
		getAppLogoColorPreference: request()("app:get-logo-color-preference"),
		setAppLogoColorPreference: request()("app:set-logo-color-preference"),
		appLogoColorPreference: event()("app:logo-color-preference"),
		getAppAppearancePreference: request()("app:get-appearance-preference"),
		setAppAppearancePreference: request()("app:set-appearance-preference"),
		appAppearancePreference: event()("app:appearance-preference"),
		listInstalledFonts: request()("app:list-installed-fonts"),
		getAppInterfaceSizePreference: request()("app:get-interface-size-preference"),
		setAppInterfaceSizePreference: request()("app:set-interface-size-preference"),
		appInterfaceSizePreference: event()("app:interface-size-preference"),
		openSettings: event()("app:open-settings"),
		openUpdateSettings: event()("app:open-update-settings"),
		runShortcut: event()("app:run-shortcut"),
		openLinkInPanel: event()("app:open-link-in-panel"),
		takePendingEntityLink: request()("app:take-pending-entity-link"),
		openEntityLink: event()("app:open-entity-link"),
		openExternal: request()("app:open-external"),
		getSentMessageStats: request()("app:get-sent-message-stats"),
		openUrl: request()("app:open-url"),
		getExternalLinkPreference: request()("app:get-external-link-preference"),
		setExternalLinkPreference: request()("app:set-external-link-preference"),
		listExternalLinkBrowsers: request()("app:list-external-link-browsers"),
		chooseExternalLinkApp: request()("app:choose-external-link-app"),
		externalLinkFallback: event()("app:external-link-fallback"),
		openChatWindow: request()("app:open-chat-window"),
		getChatWindows: request()("app:get-chat-windows"),
		chatWindows: event()("app:chat-windows"),
		quitShortcutHint: event()("app:quit-shortcut-hint")
	},
	maintenance: {
		exportData: request()("maintenance:export-data"),
		exportDiagnostics: request()("maintenance:export-diagnostics")
	},
	providers: {
		setProviderOn: request()("app:set-provider-on"),
		connectProvider: request()("app:connect-provider"),
		/**
		* Connects a provider whose descriptor has `mainlandChinaSignInSite`, with an account of that
		* site. `connectProvider` signs in with the global site.
		*/
		connectProviderInMainlandChina: request()("app:connect-provider-mainland-china"),
		/** Ends the sign-in that `connectProvider` started and that still waits for the browser. */
		cancelProviderSignIn: request()("app:cancel-provider-sign-in"),
		/**
		* `automatic`: the app asks, not the user. A provider that OpenBot stopped starting after failed
		* starts in a row then stays stopped; only a refresh the user asks for starts it again.
		*/
		refreshAgentProviders: request()("app:refresh-agent-providers"),
		/**
		* Restarts one provider's process after the turns that run on it end, and reads its version,
		* account and models again. It answers when the restart is scheduled; the provider's status has
		* `restartPending` until it is done. `cancelProviderRestart` removes one that still waits.
		*/
		restartProvider: request()("app:restart-provider"),
		cancelProviderRestart: request()("app:cancel-provider-restart"),
		/**
		* `installed`: runs the CLI the user installed, also when OpenBot's copy is newer; false runs the
		* newer of the two. The provider restarts when its turns end. Only a provider of this computer.
		*/
		chooseInstalledCli: request()("app:choose-installed-cli"),
		/**
		* Runs the provider CLI's own updater, for a CLI the user installed themselves. It is their copy,
		* so the version they end on is whatever that updater fetches, which owes nothing to the version
		* OpenBot pins for the runtime it manages.
		*/
		updateProviderCli: request()("app:update-provider-cli"),
		/**
		* Stores the optional API key a provider's paid catalog needs, and reconnects the provider.
		*
		* The key only ever travels towards main. There is no getter for it, and
		* `getProviderApiKeyState` answers with a status, because a renderer that can read a key back
		* puts it in every crash report, export and screenshot that follows.
		*/
		setProviderApiKey: request()("app:set-provider-api-key"),
		clearProviderApiKey: request()("app:clear-provider-api-key"),
		getProviderApiKeyState: request()("app:get-provider-api-key-state"),
		/**
		* Starts a sign-in the user finishes on another device, for a provider whose backend driver has
		* one: Codex, Grok, Cursor, Cline, Kimi and Muse, and Claude on Linux. A pasted code goes to
		* `providerAdmin.submitCodeLogin` with `LOCAL_SERVER_ID`. Cancel it with
		* `cancelProviderCodeLogin`; leaving it running holds one provider process open until the code
		* expires.
		*/
		startProviderCodeLogin: request()("app:start-provider-code-login"),
		/** Abandons a code sign-in: the provider is told, the code is dead, and the provider goes idle. */
		cancelProviderCodeLogin: request()("app:cancel-provider-code-login"),
		/**
		* Signs one more account of a provider in through the browser, or signs a signed-out one in
		* again. It answers when the sign-in starts; the account's status tells how it ends. Removing a
		* `connecting` account cancels its sign-in.
		*/
		connectProviderAccount: request()("app:connect-provider-account"),
		/**
		* Adds one more account of a provider from an API key, or gives an account a new key. It answers
		* when the provider accepted the key, and fails with the reason when it did not.
		*/
		connectProviderAccountKey: request()("app:connect-provider-account-key"),
		/** Stops a `connecting` account's sign-in: a new account goes, another one shows as signed out. */
		cancelProviderAccountSignIn: request()("app:cancel-provider-account-sign-in"),
		renameProviderAccount: request()("app:rename-provider-account"),
		removeProviderAccount: request()("app:remove-provider-account"),
		/** Turns the pool of a provider's accounts on or off. The provider's agents then use its pick. */
		setProviderAccountPool: request()("app:set-provider-account-pool"),
		/** Signs the provider's own sign-in out, in the home folder that a terminal CLI shares. */
		signOutProvider: request()("app:sign-out-provider"),
		/** The usage reset credits of each connected account of a provider. It reads the usage of each. */
		providerUsageResets: request()("app:provider-usage-resets"),
		/** Spends one usage reset credit of an account. A reset ends the usage limit that holds its agents. */
		resetProviderUsage: request()("app:reset-provider-usage")
	},
	providerRuntimes: {
		getStatus: request()("provider-runtimes:get-status"),
		download: request()("provider-runtimes:download"),
		cancel: request()("provider-runtimes:cancel"),
		/** What `removeDownload` frees now: nothing while the provider is on. */
		measureDownload: request()("provider-runtimes:measure-download"),
		/** Removes the downloaded CLI of a provider that is off. Rejects while it is on or downloading. */
		removeDownload: request()("provider-runtimes:remove-download"),
		/** Asks each provider's upstream for its latest release. Rejects when no source answered. */
		checkForUpdates: request()("provider-runtimes:check-for-updates"),
		event: event()("provider-runtimes:event")
	},
	voice: {
		/** The status of the model in use. */
		getModelStatus: request()("voice:get-model-status"),
		/** One status for each model in `VOICE_MODELS`, in the same order. */
		getModelStatuses: request()("voice:get-model-statuses"),
		/** Downloads the model in use when it is missing. Answers when it is ready or failed. */
		prepareModel: request()("voice:prepare-model"),
		/** Downloads one model. Answers when it is ready, failed, or cancelled. */
		downloadModel: request()("voice:download-model"),
		/** Stops a download. The model is missing again; a later download starts from the first file not complete. */
		cancelModelDownload: request()("voice:cancel-model-download"),
		/**
		* Deletes a downloaded model from this computer and stops its download first. Answers its status,
		* which is missing. Rejects a cloud model, and rejects while a transcription runs.
		*/
		removeModel: request()("voice:remove-model"),
		getSettings: request()("voice:get-settings"),
		setSettings: request()("voice:set-settings"),
		transcribe: request()("voice:transcribe"),
		/**
		* Saves or removes the API key of a dictation provider. Answers the status of that provider's
		* model in use, or of its first model.
		*/
		setApiKey: request()("voice:set-api-key"),
		/**
		* Opens a streamed dictation with the cloud model in use. Answers when the provider accepted it.
		* A new stream ends the one before it.
		*/
		startStream: request()("voice:start-stream"),
		appendStream: request()("voice:append-stream"),
		/** Ends the audio and answers the whole text. */
		finishStream: request()("voice:finish-stream"),
		/** Ends a stream and drops its text. */
		cancelStream: request()("voice:cancel-stream"),
		modelStatus: event()("voice:model-status"),
		/** The text of a stream so far. It can change until `finishStream` answers. */
		streamTranscript: event()("voice:stream-transcript"),
		getSpeechSettings: request()("voice:get-speech-settings"),
		setSpeechSettings: request()("voice:set-speech-settings"),
		/** The status of the model in the settings. A cloud model is ready when its provider's key is saved. */
		getSpeechModelStatus: request()("voice:get-speech-model-status"),
		/**
		* Saves or removes (null) the key of a provider that reads replies aloud. The ElevenLabs key is
		* the same key that ElevenLabs dictation uses. Answers the status of the model in the settings.
		*/
		setSpeechApiKey: request()("voice:set-speech-api-key"),
		/** Downloads the speech model. Answers when it is ready, failed, or cancelled. */
		downloadSpeechModel: request()("voice:download-speech-model"),
		cancelSpeechModelDownload: request()("voice:cancel-speech-model-download"),
		/** Deletes the speech model from this computer. Answers its status, which is missing. */
		removeSpeechModel: request()("voice:remove-speech-model"),
		/** Reads one part of a reply aloud with the voice in the settings. The model must be ready. */
		speak: request()("voice:speak"),
		/**
		* Loads the speech model before a reply needs it, so its first part starts sooner. Answers when
		* the model is loaded. It does nothing when the model is not downloaded.
		*/
		warmSpeech: request()("voice:warm-speech"),
		/**
		* Keeps a voice turn's recording as an attachment draft of this computer's host. A message names it
		* in `voiceRecordingDraftId`, so the chat can play it again; the agent gets only the text.
		*/
		keepRecording: request()("voice:keep-recording"),
		speechModelStatus: event()("voice:speech-model-status"),
		/** The user's own voice server, or null. While a route is on, `transcribe` or `speak` uses it. */
		getServer: request()("voice:get-server"),
		/** Lists the models and voices of a server, before the user saves it. */
		probeServer: request()("voice:probe-server"),
		setServer: request()("voice:set-server"),
		serverSettings: event()("voice:server-settings"),
		/**
		* Starts Codex live voice in the chat of an agent on this computer, or on a joined server with
		* `live-voice-v1`. Answers the WebRTC answer when OpenAI accepted the offer. A new session ends the
		* one before it on the same server.
		*/
		startLive: scopedRequest$1()("voice:start-live"),
		/** Ends a live voice session. It does nothing when the session ended already. */
		stopLive: request()("voice:stop-live"),
		liveEvent: event()("voice:live-event"),
		/**
		* Whether Gemini 4 Live serves the chats of this computer (its host has `POKEBOTS_GEMINI_LIVE=1` and a
		* Gemini key) or of a joined server (`gemini-live-v1`, for the owner).
		*/
		geminiLiveAvailable: scopedQuery()("voice:gemini-live-available"),
		/** A one-use Gemini 4 Live token from the host of the chat. The Gemini key stays on that host. */
		geminiLiveToken: scopedQuery()("voice:gemini-live-token"),
		/** Gives a spoken request to the agent. Answers an id for `geminiLiveReply`. */
		geminiLiveAsk: scopedRequest$1()("voice:gemini-live-ask"),
		/** The agent's answer to an ask, or null while the agent still works. */
		geminiLiveReply: scopedRequest$1()("voice:gemini-live-reply"),
		/** The personal voice dictionary, workspace terms, and AI cleanup availability. */
		getDictionary: scopedQuery()("voice:get-dictionary"),
		/** Saves the personal voice dictionary on this computer or the joined host. */
		setDictionary: scopedRequest$1()("voice:set-dictionary"),
		/** Learns rare words or misheard aliases when the user edits a dictated message before sending. */
		learnDictionaryEdit: scopedRequest$1()("voice:learn-dictionary-edit"),
		/** Runs local dictionary cleanup (and optional Gemini cleanup) on a transcript. */
		cleanupTranscript: scopedRequest$1()("voice:cleanup-transcript")
	},
	dynamicIsland: {
		getPreference: request()("dynamic-island:get-preference"),
		setPreference: request()("dynamic-island:set-preference"),
		publishPresentation: request()("dynamic-island:publish-presentation"),
		getPresentation: request()("dynamic-island:get-presentation"),
		presentation: event()("dynamic-island:presentation"),
		preference: event()("dynamic-island:preference"),
		geometry: event()("dynamic-island:geometry"),
		/** The notch of the built-in display, or null when it has none. The Settings preview draws it. */
		getBuiltInDisplayGeometry: request()("dynamic-island:get-built-in-display-geometry"),
		performAction: request()("dynamic-island:perform-action"),
		performHaptic: request()("dynamic-island:perform-haptic"),
		action: event()("dynamic-island:action"),
		/** Only a chat window: it has no browser, so main brings up the main window on the takeover page. */
		openBrowserTakeover: request()("dynamic-island:open-browser-takeover"),
		setInteractive: request()("dynamic-island:set-interactive"),
		/** X11: the parts of the island window that take the pointer and show, as for the agent dock. */
		setInputRegion: request()("dynamic-island:set-input-region"),
		/** On Wayland, starts OpenBot again on XWayland at each start, so the island shows above other apps. */
		setXWayland: request()("dynamic-island:set-xwayland")
	},
	/**
	* The dock over a local page. The main renderer publishes it and does its actions; the overlay view
	* above the page shows it and reports the space and the glass it needs.
	*/
	browserDock: {
		/** Null hides the overlay. */
		publishPresentation: request()("browser-dock:publish-presentation"),
		getPresentation: request()("browser-dock:get-presentation"),
		presentation: event()("browser-dock:presentation"),
		performAction: request()("browser-dock:perform-action"),
		action: event()("browser-dock:action"),
		setFrame: request()("browser-dock:set-frame"),
		/** Whether the overlay shows the dock over the page. While it does, the dock in the renderer is inert. */
		shown: event()("browser-dock:shown")
	},
	/**
	* The agent dock in its own window at the right edge of the screen. The main renderer publishes it and
	* does its actions; the dock window shows it and sends the actions back. Main sends the messages.
	*/
	agentDock: {
		/** Null hides the dock window. */
		publishPresentation: request()("agent-dock:publish-presentation"),
		getPresentation: request()("agent-dock:get-presentation"),
		presentation: event()("agent-dock:presentation"),
		performAction: request()("agent-dock:perform-action"),
		action: event()("agent-dock:action"),
		setInteractive: request()("agent-dock:set-interactive"),
		/** Linux: the parts of the window that take the pointer. Clicks elsewhere go to the apps under it. */
		setInputRegion: request()("agent-dock:set-input-region"),
		setXWayland: request()("agent-dock:set-xwayland"),
		/** Closes the chat of a dock window, because the dock on another display opened a chat. */
		closeChat: event()("agent-dock:close-chat"),
		/** The connected displays, for the display setting of the dock. */
		listDisplays: request()("agent-dock:list-displays"),
		/** A drag of the dock body moves its window up or down the screen edge. */
		drag: request()("agent-dock:drag"),
		/** The position where a drag left the dock, for the main renderer to save. */
		moved: event()("agent-dock:moved")
	},
	computerUse: {
		getState: request()("computer-use:get-state"),
		openPermissionPane: request()("computer-use:open-permission-pane"),
		closePermissionHelp: request()("computer-use:close-permission-help"),
		getPermissionApp: request()("computer-use:get-permission-app"),
		startPermissionAppDrag: request()("computer-use:start-permission-app-drag"),
		revealPermissionApp: request()("computer-use:reveal-permission-app"),
		highlightPlacement: event()("computer-use:highlight-placement"),
		listRemoteServers: request()("computer-use:list-remote-servers"),
		setRemoteServer: request()("computer-use:set-remote-server"),
		setRemoteTerminal: request()("computer-use:set-remote-terminal"),
		remoteServers: event()("computer-use:remote-servers"),
		getRemoteSessions: request()("computer-use:get-remote-sessions"),
		stopRemoteSession: request()("computer-use:stop-remote-session"),
		remoteSessions: event()("computer-use:remote-sessions"),
		listSessionRunnerServers: request()("computer-use:list-session-runner-servers"),
		setSessionRunnerServer: request()("computer-use:set-session-runner-server"),
		sessionRunnerServers: event()("computer-use:session-runner-servers"),
		getSessionRunnerSessions: request()("computer-use:get-session-runner-sessions"),
		stopSessionRunnerSessions: request()("computer-use:stop-session-runner-sessions"),
		sessionRunnerSessions: event()("computer-use:session-runner-sessions")
	},
	macAutomation: { 
	/** Sends one harmless Apple Event to each app, so macOS shows its Automation prompts now. */
request: request()("mac-automation:request") },
	backgroundProcesses: {
		list: scopedQuery()("background-processes:list"),
		stop: scopedRequest$1()("background-processes:stop")
	},
	skills: {
		localList: request()("skills:local-list"),
		localGet: request()("skills:local-get"),
		localCreate: request()("skills:local-create"),
		localRevise: request()("skills:local-revise"),
		localInstall: request()("skills:local-install"),
		list: request()("skills:list"),
		get: request()("skills:get"),
		getBySlug: request()("skills:get-by-slug"),
		listMine: request()("skills:list-mine"),
		choosePackage: request()("skills:choose-package"),
		submit: request()("skills:submit"),
		listInstalled: request()("skills:list-installed"),
		install: request()("skills:install"),
		uninstall: request()("skills:uninstall"),
		setEnabled: request()("skills:set-enabled")
	},
	customProviders: {
		list: request()("custom-providers:list"),
		save: request()("custom-providers:save"),
		delete: request()("custom-providers:delete"),
		update: request()("custom-providers:update")
	},
	providerDetection: {
		scanModelServers: scopedQuery()("provider-detection:scan-model-servers"),
		discoverModels: scopedRequest$1()("provider-detection:discover-models"),
		getSettings: scopedQuery()("provider-detection:get-settings"),
		setSettings: scopedRequest$1()("provider-detection:set-settings"),
		scanAgents: scopedQuery()("provider-detection:scan-agents")
	},
	acpRegistry: {
		search: scopedRequest$1()("acp-registry:search"),
		installed: scopedQuery()("acp-registry:installed"),
		status: scopedQuery()("acp-registry:status"),
		install: scopedRequest$1()("acp-registry:install"),
		cancel: scopedRequest$1()("acp-registry:cancel"),
		remove: scopedRequest$1()("acp-registry:remove")
	},
	customAgents: {
		list: scopedQuery()("custom-agents:list"),
		save: scopedRequest$1()("custom-agents:save"),
		delete: scopedRequest$1()("custom-agents:delete"),
		check: request()("custom-agents:check"),
		usage: request()("custom-agents:usage")
	},
	providerAdmin: {
		startCodeLogin: scopedRequest$1()("provider-admin:start-code-login"),
		submitCodeLogin: scopedRequest$1()("provider-admin:submit-code-login"),
		cancelCodeLogin: scopedRequest$1()("provider-admin:cancel-code-login"),
		startHostSignIn: scopedRequest$1()("provider-admin:start-host-sign-in"),
		hostSignInStatus: scopedRequest$1()("provider-admin:host-sign-in-status"),
		cancelHostSignIn: scopedRequest$1()("provider-admin:cancel-host-sign-in"),
		accounts: scopedQuery()("provider-admin:accounts"),
		accountUsage: scopedQuery()("provider-admin:account-usage"),
		startAccountSignIn: scopedRequest$1()("provider-admin:start-account-sign-in"),
		accountSignInStatus: scopedRequest$1()("provider-admin:account-sign-in-status"),
		cancelAccountSignIn: scopedRequest$1()("provider-admin:cancel-account-sign-in"),
		connectAccountKey: scopedRequest$1()("provider-admin:connect-account-key"),
		startAccountCodeLogin: scopedRequest$1()("provider-admin:start-account-code-login"),
		submitAccountCodeLogin: scopedRequest$1()("provider-admin:submit-account-code-login"),
		accountCodeLoginStatus: scopedRequest$1()("provider-admin:account-code-login-status"),
		cancelAccountCodeLogin: scopedRequest$1()("provider-admin:cancel-account-code-login"),
		hostDefaultProvider: scopedQuery()("provider-admin:host-default-provider"),
		setHostDefaultProvider: scopedRequest$1()("provider-admin:set-host-default-provider"),
		renameAccount: scopedRequest$1()("provider-admin:rename-account"),
		removeAccount: scopedRequest$1()("provider-admin:remove-account"),
		setAccountPool: scopedRequest$1()("provider-admin:set-account-pool"),
		usageResets: scopedRequest$1()("provider-admin:usage-resets"),
		resetUsage: scopedRequest$1()("provider-admin:reset-usage"),
		signOut: scopedRequest$1()("provider-admin:sign-out"),
		startRelaySignIn: scopedRequest$1()("provider-admin:start-relay-sign-in"),
		startAccountRelaySignIn: scopedRequest$1()("provider-admin:start-account-relay-sign-in"),
		relaySignInStatus: scopedRequest$1()("provider-admin:relay-sign-in-status"),
		openRelaySignIn: scopedRequest$1()("provider-admin:open-relay-sign-in"),
		pasteRelaySignIn: scopedRequest$1()("provider-admin:paste-relay-sign-in"),
		cancelRelaySignIn: scopedRequest$1()("provider-admin:cancel-relay-sign-in"),
		getApiKeyState: scopedRequest$1()("provider-admin:get-api-key-state"),
		setApiKey: scopedRequest$1()("provider-admin:set-api-key"),
		clearApiKey: scopedRequest$1()("provider-admin:clear-api-key"),
		getRuntimes: scopedQuery()("provider-admin:get-runtimes"),
		downloadRuntime: scopedRequest$1()("provider-admin:download-runtime"),
		cancelRuntime: scopedRequest$1()("provider-admin:cancel-runtime"),
		checkRuntimeUpdates: scopedQuery()("provider-admin:check-runtime-updates"),
		listCustomProviders: scopedQuery()("provider-admin:list-custom-providers"),
		saveCustomProvider: scopedRequest$1()("provider-admin:save-custom-provider"),
		updateCustomProvider: scopedRequest$1()("provider-admin:update-custom-provider"),
		deleteCustomProvider: scopedRequest$1()("provider-admin:delete-custom-provider"),
		providerUse: scopedQuery()("provider-admin:provider-use"),
		setProviderUse: scopedRequest$1()("provider-admin:set-provider-use")
	},
	messaging: {
		getSlackOverview: request()("messaging:get-slack-overview"),
		connectSlackWorkspace: request()("messaging:connect-slack-workspace"),
		disconnectSlackWorkspace: request()("messaging:disconnect-slack-workspace"),
		reconnectSlackWorkspace: request()("messaging:reconnect-slack-workspace"),
		setSlackEnabled: request()("messaging:set-slack-enabled"),
		addSlackOrchestrator: request()("messaging:add-slack-orchestrator"),
		getDiscordOverview: request()("messaging:get-discord-overview"),
		connectDiscordGuild: request()("messaging:connect-discord-guild"),
		disconnectDiscordGuild: request()("messaging:disconnect-discord-guild"),
		reconnectDiscordGuild: request()("messaging:reconnect-discord-guild"),
		setDiscordEnabled: request()("messaging:set-discord-enabled"),
		addDiscordOrchestrator: request()("messaging:add-discord-orchestrator"),
		getDiscordAccess: request()("messaging:get-discord-access"),
		listDiscordRoles: request()("messaging:list-discord-roles"),
		setDiscordAccess: request()("messaging:set-discord-access"),
		getTelegramOverview: request()("messaging:get-telegram-overview"),
		connectTelegramChat: request()("messaging:connect-telegram-chat"),
		disconnectTelegramChat: request()("messaging:disconnect-telegram-chat"),
		reconnectTelegramChat: request()("messaging:reconnect-telegram-chat"),
		setTelegramEnabled: request()("messaging:set-telegram-enabled"),
		addTelegramOrchestrator: request()("messaging:add-telegram-orchestrator"),
		getWhatsAppOverview: request()("messaging:get-whatsapp-overview"),
		startWhatsAppLink: request()("messaging:start-whatsapp-link"),
		getWhatsAppLinkState: request()("messaging:get-whatsapp-link-state"),
		cancelWhatsAppLink: request()("messaging:cancel-whatsapp-link"),
		disconnectWhatsAppNumber: request()("messaging:disconnect-whatsapp-number"),
		reconnectWhatsAppNumber: request()("messaging:reconnect-whatsapp-number"),
		setWhatsAppEnabled: request()("messaging:set-whatsapp-enabled"),
		addWhatsAppOrchestrator: request()("messaging:add-whatsapp-orchestrator"),
		listWhatsAppGroups: request()("messaging:list-whatsapp-groups"),
		addWhatsAppSender: request()("messaging:add-whatsapp-sender"),
		removeWhatsAppSender: request()("messaging:remove-whatsapp-sender"),
		answerWhatsAppRequest: request()("messaging:answer-whatsapp-request"),
		setWhatsAppOwnNumber: request()("messaging:set-whatsapp-own-number"),
		setWhatsAppWorkingMessage: request()("messaging:set-whatsapp-working-message"),
		setWhatsAppStatusReactions: request()("messaging:set-whatsapp-status-reactions"),
		hostOverview: scopedRequest$1()("messaging:host-overview"),
		hostConnect: scopedRequest$1()("messaging:host-connect"),
		hostDisconnect: scopedRequest$1()("messaging:host-disconnect"),
		hostReconnect: scopedRequest$1()("messaging:host-reconnect"),
		hostSetEnabled: scopedRequest$1()("messaging:host-set-enabled"),
		hostAddOrchestrator: scopedRequest$1()("messaging:host-add-orchestrator"),
		hostGetDiscordAccess: scopedRequest$1()("messaging:host-get-discord-access"),
		hostListDiscordRoles: scopedRequest$1()("messaging:host-list-discord-roles"),
		hostSetDiscordAccess: scopedRequest$1()("messaging:host-set-discord-access"),
		hostGetWhatsAppOverview: scopedQuery()("messaging:host-get-whatsapp-overview"),
		hostStartWhatsAppLink: scopedRequest$1()("messaging:host-start-whatsapp-link"),
		hostGetWhatsAppLinkState: scopedQuery()("messaging:host-get-whatsapp-link-state"),
		hostCancelWhatsAppLink: scopedQuery()("messaging:host-cancel-whatsapp-link"),
		hostDisconnectWhatsAppNumber: scopedRequest$1()("messaging:host-disconnect-whatsapp-number"),
		hostReconnectWhatsAppNumber: scopedRequest$1()("messaging:host-reconnect-whatsapp-number"),
		hostSetWhatsAppEnabled: scopedRequest$1()("messaging:host-set-whatsapp-enabled"),
		hostAddWhatsAppOrchestrator: scopedQuery()("messaging:host-add-whatsapp-orchestrator"),
		hostListWhatsAppGroups: scopedRequest$1()("messaging:host-list-whatsapp-groups"),
		hostAddWhatsAppSender: scopedRequest$1()("messaging:host-add-whatsapp-sender"),
		hostRemoveWhatsAppSender: scopedRequest$1()("messaging:host-remove-whatsapp-sender"),
		hostAnswerWhatsAppRequest: scopedRequest$1()("messaging:host-answer-whatsapp-request"),
		hostSetWhatsAppOwnNumber: scopedRequest$1()("messaging:host-set-whatsapp-own-number"),
		hostSetWhatsAppWorkingMessage: scopedRequest$1()("messaging:host-set-whatsapp-working-message"),
		hostSetWhatsAppStatusReactions: scopedRequest$1()("messaging:host-set-whatsapp-status-reactions")
	},
	hostAdmin: {
		updateIdentity: scopedRequest$1()("host-admin:update-identity"),
		/**
		* Changes the server key. On a joined server only the owner can, through `host-key-rotation-v1`.
		* Paired devices follow the handover that both keys sign.
		*/
		rotateHostKey: scopedQuery()("host-admin:rotate-host-key"),
		/**
		* Restarts a self-hosted server now, through `host-restart-v1`. Running agent turns stop. A hosted
		* server and a server on this computer restart through `hostedServers` and `localServers`.
		*/
		restartHost: scopedQuery()("host-admin:restart-host"),
		getReleaseStatus: scopedQuery()("host-admin:get-release-status"),
		checkRelease: scopedQuery()("host-admin:check-release"),
		getUpdateStatus: scopedQuery()("host-admin:get-update-status"),
		checkForUpdate: scopedQuery()("host-admin:check-for-update"),
		startUpdate: scopedRequest$1()("host-admin:start-update"),
		cancelUpdate: scopedQuery()("host-admin:cancel-update"),
		setUpdateSettings: scopedRequest$1()("host-admin:set-update-settings"),
		getProviderUpdates: scopedQuery()("host-admin:get-provider-updates"),
		setProviderUpdates: scopedRequest$1()("host-admin:set-provider-updates"),
		getTimezone: scopedQuery()("host-admin:get-timezone"),
		setTimezone: scopedRequest$1()("host-admin:set-timezone"),
		getTurnLimits: scopedQuery()("host-admin:get-turn-limits"),
		setTurnLimits: scopedRequest$1()("host-admin:set-turn-limits"),
		getPersonality: scopedQuery()("host-admin:get-personality"),
		setPersonality: scopedRequest$1()("host-admin:set-personality"),
		getAgentMemoryLimit: scopedQuery()("host-admin:get-agent-memory-limit"),
		setAgentMemoryLimit: scopedRequest$1()("host-admin:set-agent-memory-limit"),
		getMemoryReview: scopedQuery()("host-admin:get-memory-review"),
		setMemoryReview: scopedRequest$1()("host-admin:set-memory-review"),
		getSkillLearning: scopedQuery()("host-admin:get-skill-learning"),
		setSkillLearning: scopedRequest$1()("host-admin:set-skill-learning"),
		getBrowsingMemory: scopedQuery()("host-admin:get-browsing-memory"),
		setBrowsingMemory: scopedRequest$1()("host-admin:set-browsing-memory"),
		getMachineAlerts: scopedQuery()("host-admin:get-machine-alerts"),
		setMachineAlerts: scopedRequest$1()("host-admin:set-machine-alerts"),
		getPromptCacheTtl: scopedQuery()("host-admin:get-prompt-cache-ttl"),
		setPromptCacheTtl: scopedRequest$1()("host-admin:set-prompt-cache-ttl"),
		getClaudeUserSetup: scopedQuery()("host-admin:get-claude-user-setup"),
		setClaudeUserSetup: scopedRequest$1()("host-admin:set-claude-user-setup"),
		getBrainContext: scopedQuery()("host-admin:get-brain-context"),
		setBrainContext: scopedRequest$1()("host-admin:set-brain-context"),
		getRoomsListening: scopedQuery()("host-admin:get-rooms-listening"),
		setRoomsListening: scopedRequest$1()("host-admin:set-rooms-listening"),
		getIntegrationStatus: scopedQuery()("host-admin:get-integration-status"),
		getHomeAgentRules: scopedQuery()("host-admin:get-home-agent-rules"),
		setHomeAgentRules: scopedRequest$1()("host-admin:set-home-agent-rules"),
		getThreadAutoArchive: scopedQuery()("host-admin:get-thread-auto-archive"),
		setThreadAutoArchive: scopedRequest$1()("host-admin:set-thread-auto-archive"),
		getClaudeAiTools: scopedQuery()("host-admin:get-claude-ai-tools"),
		setClaudeAiTools: scopedRequest$1()("host-admin:set-claude-ai-tools"),
		getClaudeCompactWindow: scopedQuery()("host-admin:get-claude-compact-window"),
		setClaudeCompactWindow: scopedRequest$1()("host-admin:set-claude-compact-window"),
		getProviderEnvironment: scopedRequest$1()("host-admin:get-provider-environment"),
		setProviderEnvironment: scopedRequest$1()("host-admin:set-provider-environment"),
		getModelVisibility: scopedRequest$1()("host-admin:get-model-visibility"),
		setModelVisibility: scopedRequest$1()("host-admin:set-model-visibility"),
		getAgentAccess: scopedQuery()("host-admin:get-agent-access"),
		setAgentAccess: scopedRequest$1()("host-admin:set-agent-access"),
		getAuditLog: scopedQuery()("host-admin:get-audit-log")
	},
	githubConnector: {
		status: request()("github-connector:status"),
		connect: request()("github-connector:connect"),
		cancel: request()("github-connector:cancel"),
		disconnect: request()("github-connector:disconnect"),
		repositories: request()("github-connector:repositories"),
		openVerification: request()("github-connector:open-verification"),
		openInstall: request()("github-connector:open-install"),
		changed: event()("github-connector:changed"),
		hostStatus: scopedQuery()("github-connector:host-status"),
		hostConnect: scopedQuery()("github-connector:host-connect"),
		hostCancel: scopedQuery()("github-connector:host-cancel"),
		hostDisconnect: scopedQuery()("github-connector:host-disconnect"),
		hostRepositories: scopedQuery()("github-connector:host-repositories"),
		hostOpenVerification: scopedQuery()("github-connector:host-open-verification"),
		hostOpenInstall: scopedQuery()("github-connector:host-open-install")
	},
	rooms: { execute: scopedRequest$1()("rooms:execute") },
	channelBridge: { execute: scopedRequest$1()("channel-bridge:execute") },
	independent: { request: request()("independent:request") },
	agentComputer: {
		manage: scopedRequest$1()("agent-computer:manage"),
		status: scopedQuery()("agent-computer:status"),
		allowance: scopedQuery()("agent-computer:allowance"),
		connect: scopedRequest$1()("agent-computer:connect"),
		test: scopedQuery()("agent-computer:test"),
		disconnect: scopedQuery()("agent-computer:disconnect"),
		machines: scopedQuery()("agent-computer:machines"),
		/** The https live view link of one machine (the payload is its id) that this person may open, or null. */
		liveView: scopedRequest$1()("agent-computer:live-view")
	},
	device: {
		list: scopedQuery()("device:list"),
		startView: scopedRequest$1()("device:start-view"),
		stopView: request()("device:stop-view"),
		sendInput: request()("device:send-input"),
		viewEvent: event()("device:view-event")
	},
	bitwardenConnector: {
		status: request()("bitwarden-connector:status"),
		connect: request()("bitwarden-connector:connect"),
		disconnect: request()("bitwarden-connector:disconnect"),
		changed: event()("bitwarden-connector:changed"),
		hostStatus: scopedQuery()("bitwarden-connector:host-status"),
		hostConnect: scopedRequest$1()("bitwarden-connector:host-connect"),
		hostDisconnect: scopedQuery()("bitwarden-connector:host-disconnect")
	},
	passwordManagers: {
		list: request()("password-managers:list"),
		connect: request()("password-managers:connect"),
		cancel: request()("password-managers:cancel"),
		disconnect: request()("password-managers:disconnect"),
		openSignIn: request()("password-managers:open-sign-in"),
		changed: event()("password-managers:changed"),
		hostList: scopedQuery()("password-managers:host-list"),
		hostConnect: scopedRequest$1()("password-managers:host-connect"),
		hostCancel: scopedRequest$1()("password-managers:host-cancel"),
		hostDisconnect: scopedRequest$1()("password-managers:host-disconnect"),
		hostOpenSignIn: scopedRequest$1()("password-managers:host-open-sign-in")
	},
	linkAccount: {
		status: request()("link-account:status"),
		connect: request()("link-account:connect"),
		cancel: request()("link-account:cancel"),
		disconnect: request()("link-account:disconnect"),
		changed: event()("link-account:changed")
	},
	vault: {
		list: request()("vault:list"),
		save: request()("vault:save"),
		delete: request()("vault:delete"),
		reveal: request()("vault:reveal"),
		copy: request()("vault:copy"),
		importCsv: request()("vault:import-csv"),
		reset: request()("vault:reset"),
		codes: request()("vault:codes"),
		changed: event()("vault:changed"),
		hostList: scopedQuery()("vault:host-list"),
		hostSave: scopedRequest$1()("vault:host-save"),
		hostDelete: scopedRequest$1()("vault:host-delete"),
		hostReveal: scopedRequest$1()("vault:host-reveal"),
		hostCopy: scopedRequest$1()("vault:host-copy"),
		hostReset: scopedQuery()("vault:host-reset"),
		hostCodes: scopedQuery()("vault:host-codes"),
		/** Opens the file dialog on this computer; a joined server adds the logins through `vault-import-v1`. */
		hostImportCsv: scopedQuery()("vault:host-import-csv")
	},
	onePasswordConnector: {
		status: request()("onepassword-connector:status"),
		checkSetup: request()("onepassword-connector:check-setup"),
		installCli: request()("onepassword-connector:install-cli"),
		openApp: request()("onepassword-connector:open-app"),
		connect: request()("onepassword-connector:connect"),
		connectWithToken: request()("onepassword-connector:connect-with-token"),
		cancel: request()("onepassword-connector:cancel"),
		disconnect: request()("onepassword-connector:disconnect"),
		changed: event()("onepassword-connector:changed"),
		hostStatus: scopedQuery()("onepassword-connector:host-status"),
		hostConnectWithToken: scopedRequest$1()("onepassword-connector:host-connect-with-token"),
		hostDisconnect: scopedQuery()("onepassword-connector:host-disconnect"),
		machines: request()("onepassword-connector:machines"),
		connectMachine: request()("onepassword-connector:connect-machine"),
		connectAllMachines: request()("onepassword-connector:connect-all-machines"),
		removeMachine: request()("onepassword-connector:remove-machine"),
		setAutomaticMachines: request()("onepassword-connector:set-automatic-machines"),
		machinesChanged: event()("onepassword-connector:machines-changed")
	},
	hostedSites: {
		list: scopedQuery()("hosted-sites:list"),
		chooseDirectory: request()("hosted-sites:choose-directory"),
		publish: request()("hosted-sites:publish"),
		replace: request()("hosted-sites:replace"),
		delete: scopedRequest$1()("hosted-sites:delete")
	},
	routineFeed: {
		get: request()("routine-feed:get"),
		create: request()("routine-feed:create"),
		remove: request()("routine-feed:remove")
	},
	billing: {
		getState: request()("billing:get-state"),
		openPortal: request()("billing:open-portal"),
		buyStorage: request()("billing:buy-storage"),
		getDetails: request()("billing:get-details"),
		setDetails: request()("billing:set-details")
	},
	license: {
		getState: request()("license:get-state"),
		openCheckout: request()("license:open-checkout"),
		setUsers: request()("license:set-users"),
		changePlan: request()("license:change-plan"),
		setRenewal: request()("license:set-renewal")
	},
	hostedServers: {
		list: request()("hosted-servers:list"),
		plans: request()("hosted-servers:plans"),
		create: request()("hosted-servers:create"),
		openCheckout: request()("hosted-servers:open-checkout"),
		delete: request()("hosted-servers:delete"),
		lifecycle: request()("hosted-servers:lifecycle"),
		wake: request()("hosted-servers:wake"),
		restart: request()("hosted-servers:restart"),
		createServerClaim: request()("hosted-servers:create-server-claim")
	},
	localServers: {
		create: request()("local-servers:create"),
		restart: request()("local-servers:restart"),
		delete: request()("local-servers:delete")
	},
	marketplaceAgents: {
		list: request()("marketplace-agents:list"),
		get: request()("marketplace-agents:get"),
		getListing: request()("marketplace-agents:get-listing"),
		listMine: request()("marketplace-agents:list-mine"),
		preview: request()("marketplace-agents:preview"),
		submit: request()("marketplace-agents:submit"),
		install: request()("marketplace-agents:install")
	},
	agentTemplates: {
		preview: request()("agent-templates:preview"),
		publish: request()("agent-templates:publish"),
		unpublish: request()("agent-templates:unpublish"),
		get: request()("agent-templates:get"),
		install: request()("agent-templates:install"),
		takePendingLink: request()("agent-templates:take-pending-link"),
		openLink: event()("agent-templates:open-link")
	},
	auth: {
		getState: request()("auth:get-state"),
		retry: request()("auth:retry"),
		requestEmailCode: request()("auth:request-email-code"),
		verifyEmailCode: request()("auth:verify-email-code"),
		updateName: request()("auth:update-name"),
		updateAvatar: request()("auth:update-avatar"),
		updateChatColor: request()("auth:update-chat-color"),
		createMobileConnect: request()("auth:create-mobile-connect"),
		cancelMobileConnect: request()("auth:cancel-mobile-connect"),
		getMobileConnectLink: request()("auth:get-mobile-connect-link"),
		createMobileConnectLink: request()("auth:create-mobile-connect-link"),
		revokeMobileConnectLink: request()("auth:revoke-mobile-connect-link"),
		listMobileConnectedDevices: request()("auth:list-mobile-connected-devices"),
		listAccountSessions: request()("auth:list-account-sessions"),
		revokeAccountSession: request()("auth:revoke-account-session"),
		revokeMobileConnectedDevice: request()("auth:revoke-mobile-connected-device"),
		logout: request()("auth:logout"),
		openCompanySignIn: request()("auth:open-company-sign-in"),
		getCompanySignIn: request()("auth:company-sign-in:get"),
		testCompanySignIn: request()("auth:company-sign-in:test"),
		cancelCompanySignInTest: request()("auth:company-sign-in:cancel-test"),
		setCompanySignInEnabled: request()("auth:company-sign-in:set-enabled"),
		removeCompanySignIn: request()("auth:company-sign-in:remove"),
		createCompanySignInScimToken: request()("auth:company-sign-in:create-scim-token"),
		revokeCompanySignInScimToken: request()("auth:company-sign-in:revoke-scim-token"),
		event: event()("auth:event")
	},
	update: {
		getStatus: request()("update:get-status"),
		check: request()("update:check"),
		download: request()("update:download"),
		install: request()("update:install"),
		getPreference: request()("update:get-preference"),
		setPreference: request()("update:set-preference"),
		cancelScheduledRestart: request()("update:cancel-scheduled-restart"),
		restartWhenIdle: request()("update:restart-when-idle"),
		cancelIdleRestart: request()("update:cancel-idle-restart"),
		event: event()("update:event"),
		preference: event()("update:preference-event")
	},
	notifications: {
		getPreference: request()("notifications:get-preference"),
		setPreference: request()("notifications:set-preference"),
		test: request()("notifications:test"),
		openSettings: request()("notifications:open-settings"),
		opened: event()("notifications:opened-event"),
		workflowOpened: event()("notifications:workflow-opened-event")
	},
	agent: {
		getStatus: scopedQuery()("agent:get-status"),
		/**
		* The local runtime snapshot, which the window reads after it subscribes to agent events. Main
		* drops an event while the page loads, so a snapshot event cannot do this. A joined server answers
		* null and sends its snapshot on its event stream.
		*/
		getRuntimeSnapshot: scopedQuery()("agent:get-runtime-snapshot"),
		getAnalytics: scopedRequest$1()("agent:get-analytics"),
		getHostAnalytics: scopedRequest$1()("host:get-analytics"),
		getUsage: scopedRequest$1()("agent:get-usage"),
		listModels: scopedQuery()("agent:list-models"),
		listAgents: scopedQuery()("agent:list"),
		readAgentSessionSettings: scopedRequest$1()("agent:session-settings:read"),
		setAgentSessionSetting: scopedRequest$1()("agent:session-settings:set"),
		resetAgentSessionSetting: scopedRequest$1()("agent:session-settings:reset"),
		listInstalledSkills: scopedRequest$1()("agent:list-installed-skills"),
		listChannels: scopedQuery()("agent:channels:list"),
		readChannel: scopedRequest$1()("agent:channels:read"),
		channelCommand: scopedRequest$1()("agent:channels:command"),
		deleteChannel: scopedRequest$1()("agent:channels:delete"),
		deleteChannelMessage: scopedRequest$1()("agent:channels:delete-message"),
		setChannelImage: scopedRequest$1()("agent:channels:set-image"),
		/** "New conversation": the members of the channel forget its earlier messages. */
		clearChannelContext: scopedRequest$1()("agent:channels:clear-context"),
		/** "Delete history": the messages of the channel go, and its members forget them. */
		deleteChannelHistory: scopedRequest$1()("agent:channels:delete-history"),
		/** Compacts the channel session of each member now. */
		compactChannelContext: scopedRequest$1()("agent:channels:compact-context"),
		getSidebarLayout: scopedQuery()("agent:get-sidebar-layout"),
		mutateSidebarLayout: scopedRequest$1()("agent:mutate-sidebar-layout"),
		getSidebarPins: scopedQuery()("agent:sidebar-pins:get"),
		setSidebarPins: scopedRequest$1()("agent:sidebar-pins:set"),
		seedSidebarPins: scopedRequest$1()("agent:sidebar-pins:seed"),
		getThreadSettlement: scopedQuery()("agent:thread-settlement:get"),
		updateThreadSettlement: scopedRequest$1()("agent:thread-settlement:update"),
		seedThreadSettlement: scopedRequest$1()("agent:thread-settlement:seed"),
		listHiddenAgents: scopedQuery()("agent:hidden:list"),
		setAgentHidden: scopedRequest$1()("agent:hidden:set"),
		listAgentNotificationLevels: scopedQuery()("agent:notification-levels:list"),
		setAgentNotificationLevel: scopedRequest$1()("agent:notification-levels:set"),
		generateProfile: scopedRequest$1()("agent:generate-profile"),
		saveProfile: scopedRequest$1()("agent:save-profile"),
		askSideQuestion: scopedRequest$1()("agent:ask-side-question"),
		saveSkillSuggestion: scopedRequest$1()("agent:save-skill-suggestion"),
		createAgent: scopedRequest$1()("agent:create"),
		duplicateAgent: scopedRequest$1()("agent:duplicate"),
		updateAgent: scopedRequest$1()("agent:update"),
		setAvatar: scopedRequest$1()("agent:set-avatar"),
		deleteAgent: scopedRequest$1()("agent:delete"),
		readConversation: scopedRequest$1()("agent:read-conversation"),
		readConversationPage: scopedRequest$1()("agent:read-conversation-page"),
		searchConversationMessages: scopedRequest$1()("agent:search-conversation-messages"),
		openMessageLink: scopedRequest$1()("agent:open-message-link"),
		pasteMessageLink: scopedRequest$1()("agent:paste-message-link"),
		cancelMessageLink: scopedRequest$1()("agent:cancel-message-link"),
		searchConversationFiles: scopedRequest$1()("agent:search-conversation-files"),
		listConversationReads: scopedQuery()("agent:list-conversation-reads"),
		markConversationRead: scopedRequest$1()("agent:mark-conversation-read"),
		markConversationUnread: scopedRequest$1()("agent:mark-conversation-unread"),
		sendMessage: scopedRequest$1()("agent:send-message"),
		setMessageReaction: scopedRequest$1()("agent:set-message-reaction"),
		deleteConversationMessage: scopedRequest$1()("agent:delete-conversation-message"),
		withdrawFeedback: scopedRequest$1()("agent:withdraw-feedback"),
		listQueue: scopedRequest$1()("agent:list-queue"),
		listActiveQueues: scopedRequest$1()("agent:list-active-queues"),
		listWaits: scopedRequest$1()("agent:list-waits"),
		cancelWait: scopedRequest$1()("agent:cancel-wait"),
		listPinnedMessages: scopedRequest$1()("agent:list-pinned-messages"),
		setMessagePinned: scopedRequest$1()("agent:set-message-pinned"),
		listTasks: scopedRequest$1()("agent:tasks:list"),
		readTask: scopedRequest$1()("agent:tasks:read"),
		readTaskPage: scopedRequest$1()("agent:tasks:read-page"),
		readTaskAround: scopedRequest$1()("agent:tasks:read-around"),
		startTask: scopedRequest$1()("agent:tasks:start"),
		runQueuedMessageAsTask: scopedRequest$1()("agent:tasks:run-queued-message"),
		branchTask: scopedRequest$1()("agent:tasks:branch"),
		stopTask: scopedRequest$1()("agent:tasks:stop"),
		closeTask: scopedRequest$1()("agent:tasks:close"),
		reopenTask: scopedRequest$1()("agent:tasks:reopen"),
		renameTask: scopedRequest$1()("agent:tasks:rename"),
		updateTaskRuntime: scopedRequest$1()("agent:tasks:update-runtime"),
		listSessionMachines: scopedRequest$1()("agent:placement:machines"),
		listSessionPlacements: scopedRequest$1()("agent:placement:list"),
		updateSessionPlacement: scopedRequest$1()("agent:placement:update"),
		deleteTask: scopedRequest$1()("agent:tasks:delete"),
		listTaskReads: scopedRequest$1()("agent:tasks:reads"),
		markTaskRead: scopedRequest$1()("agent:tasks:mark-read"),
		acknowledgeFailedTurn: scopedRequest$1()("agent:acknowledge-failed-turn"),
		cancelQueuedMessage: scopedRequest$1()("agent:cancel-queued-message"),
		steerQueuedMessage: scopedRequest$1()("agent:steer-queued-message"),
		editQueuedMessage: scopedRequest$1()("agent:edit-queued-message"),
		updateQueuedMessage: scopedRequest$1()("agent:update-queued-message"),
		reorderQueue: scopedRequest$1()("agent:reorder-queue"),
		interrupt: scopedRequest$1()("agent:interrupt"),
		clearContext: scopedRequest$1()("agent:clear-context"),
		/** "Delete history": the messages of the agent's own chat go, and the agent forgets them. */
		deleteHistory: scopedRequest$1()("agent:delete-history"),
		compactContext: scopedRequest$1()("agent:compact-context"),
		compactTaskContext: scopedRequest$1()("agent:tasks:compact-context"),
		respondToPrompt: scopedRequest$1()("agent:respond-to-prompt"),
		respondToApproval: scopedRequest$1()("agent:respond-to-approval"),
		readPendingApproval: scopedRequest$1()("agent:read-pending-approval"),
		respondToBrowserSecret: scopedRequest$1()("agent:respond-to-browser-secret"),
		respondToBrowserTakeover: scopedRequest$1()("agent:respond-to-browser-takeover"),
		scopedEvent: event()("agent:event")
	},
	agentMemories: {
		getMemorySelection: scopedRequest$1()("agent:get-memory-selection"),
		setMemoryInclusion: scopedRequest$1()("agent:set-memory-inclusion"),
		listMemories: scopedRequest$1()("agent:list-memories"),
		createMemory: scopedRequest$1()("agent:create-memory"),
		updateMemory: scopedRequest$1()("agent:update-memory"),
		deleteMemory: scopedRequest$1()("agent:delete-memory"),
		clearMemories: scopedRequest$1()("agent:clear-memories")
	},
	sharedTables: {
		listTables: scopedQuery()("shared:list-tables"),
		deleteTable: scopedRequest$1()("shared:delete-table")
	},
	agentRoutines: {
		listRoutines: scopedRequest$1()("agent:list-routines"),
		createRoutine: scopedRequest$1()("agent:create-routine"),
		updateRoutine: scopedRequest$1()("agent:update-routine"),
		deleteRoutine: scopedRequest$1()("agent:delete-routine"),
		testRoutine: scopedRequest$1()("agent:test-routine"),
		listRoutineRuns: scopedRequest$1()("agent:list-routine-runs"),
		/** The shell command a local script uses to run the routine. It names the token file, not the token. */
		automationRunCommand: scopedRequest$1()("agent:automation-run-command"),
		routineCalendar: scopedRequest$1()("agent:routine-calendar")
	},
	channelMemories: {
		listChannelMemories: scopedRequest$1()("agent:channel-memories:list"),
		createChannelMemory: scopedRequest$1()("agent:channel-memories:create"),
		updateChannelMemory: scopedRequest$1()("agent:channel-memories:update"),
		deleteChannelMemory: scopedRequest$1()("agent:channel-memories:delete"),
		clearChannelMemories: scopedRequest$1()("agent:channel-memories:clear")
	},
	channelRoutines: {
		listChannelRoutines: scopedRequest$1()("agent:channel-routines:list"),
		createChannelRoutine: scopedRequest$1()("agent:channel-routines:create"),
		updateChannelRoutine: scopedRequest$1()("agent:channel-routines:update"),
		deleteChannelRoutine: scopedRequest$1()("agent:channel-routines:delete"),
		testChannelRoutine: scopedRequest$1()("agent:channel-routines:test"),
		listChannelRoutineRuns: scopedRequest$1()("agent:channel-routines:runs")
	},
	/**
	* Routine flows: an agent routine's answer handed on from agent to agent, and the canvas that shows
	* it. A joined server answers through `routine-flows-v1` when it supports it. The agent event
	* `routine-flows-changed` says which canvas changed.
	*/
	routineFlows: {
		canvas: scopedRequest$1()("routine-flows:canvas"),
		savePosition: scopedRequest$1()("routine-flows:save-position"),
		removePosition: scopedRequest$1()("routine-flows:remove-position"),
		connect: scopedRequest$1()("routine-flows:connect"),
		disconnect: scopedRequest$1()("routine-flows:disconnect"),
		updateLink: scopedRequest$1()("routine-flows:update-link"),
		/** Stops a run that has not ended. A joined server answers through `routine-flow-stop-v1`. */
		stopRun: scopedRequest$1()("routine-flows:stop-run")
	},
	/**
	* Workflows: graphs of steps drawn on a canvas, their versions and their runs. The agent event
	* `workflows-changed` says which workflow changed. A joined server answers through `workflows-v1`
	* when it supports it.
	*/
	workflows: {
		list: scopedQuery()("workflows:list"),
		get: scopedRequest$1()("workflows:get"),
		create: scopedRequest$1()("workflows:create"),
		rename: scopedRequest$1()("workflows:rename"),
		delete: scopedRequest$1()("workflows:delete"),
		saveGraph: scopedRequest$1()("workflows:save-graph"),
		versions: scopedRequest$1()("workflows:versions"),
		versionGraph: scopedRequest$1()("workflows:version-graph"),
		restoreVersion: scopedRequest$1()("workflows:restore-version"),
		startRun: scopedRequest$1()("workflows:start-run"),
		runStep: scopedRequest$1()("workflows:run-step"),
		stopStep: scopedRequest$1()("workflows:stop-step"),
		stopRun: scopedRequest$1()("workflows:stop-run"),
		retryStep: scopedRequest$1()("workflows:retry-step"),
		decide: scopedRequest$1()("workflows:decide"),
		runs: scopedRequest$1()("workflows:runs"),
		run: scopedRequest$1()("workflows:run"),
		/** Makes a new signing secret for a webhook trigger; the first one also makes its address. */
		rotateWebhookSecret: scopedRequest$1()("workflows:rotate-webhook-secret"),
		/** The repositories of the host's GitHub connection. A joined server gives them only to an owner or admin. */
		githubCatalog: scopedQuery()("workflows:github-catalog"),
		/** The labels and people of one repository. A joined server gives them only to an owner or admin. */
		githubOptions: scopedRequest$1()("workflows:github-options"),
		githubHistory: scopedRequest$1()("workflows:github-history"),
		/** Runs a GitHub trigger with the newest item that matches it, as GitHub has it now. */
		githubRunLastEvent: scopedRequest$1()("workflows:github-run-last-event"),
		/**
		* Keeps an attachment draft (a PNG, JPEG or WebP picture) as a picture of the host for an asset
		* step, and answers its file id. The draft goes away. A joined server answers through
		* `workflows-media-v1`.
		*/
		keepPicture: scopedRequest$1()("workflows:keep-picture"),
		/**
		* Whether the host can use Sunra for an image step now. A joined server answers through
		* `workflows-sunra-v1`; an older one has no Sunra.
		*/
		mediaProviders: scopedQuery()("workflows:media-providers"),
		/**
		* The credits that the host's Sunra sign-in can spend now. A joined server answers through
		* `workflows-sunra-v1`; an older one has none.
		*/
		mediaCredits: scopedQuery()("workflows:media-credits"),
		/**
		* The live models of the host's signed-in Sunra and Higgsfield accounts. A joined server answers
		* through `workflows-media-catalog-v1`; an older one answers no models, and the client shows the
		* fixed models of `WORKFLOW_MEDIA_MODELS`.
		*/
		mediaCatalog: scopedQuery()("workflows:media-catalog"),
		/**
		* What one file of a catalog model costs with the choices of a step, as the service quotes it.
		* A joined server answers through `workflows-media-catalog-v1`; an older one gives no quote.
		*/
		mediaPrice: scopedRequest$1()("workflows:media-price")
	},
	/**
	* CRM: leads and customers, their plans and payments, and the changes that agents propose. Only an
	* owner or admin reads it. The agent event `crm-changed` says that it changed. A joined server
	* answers through `crm-v1` when it supports it.
	*/
	crm: {
		overview: scopedQuery()("crm:overview"),
		customers: scopedRequest$1()("crm:customers"),
		payments: scopedRequest$1()("crm:payments"),
		activity: scopedRequest$1()("crm:activity"),
		apply: scopedRequest$1()("crm:apply"),
		sourceConnect: scopedRequest$1()("crm:source-connect"),
		sourceDisconnect: scopedRequest$1()("crm:source-disconnect"),
		sourceSync: scopedRequest$1()("crm:source-sync"),
		/** The CRM switch of Server Settings > Experimental. The answer of `settings` comes before the CRM is on. */
		settings: scopedQuery()("crm:settings"),
		setSettings: scopedRequest$1()("crm:set-settings")
	},
	/**
	* Routine results: an agent routine's answer sent on to a messaging place. Only this computer's host
	* keeps a destination, so the group has no remote route. The agent event `routines-changed` says
	* when a destination or a delivery changed.
	*/
	routineResults: {
		options: scopedQuery()("routine-results:options"),
		destination: scopedRequest$1()("routine-results:destination"),
		setDestination: scopedRequest$1()("routine-results:set-destination"),
		deliveries: request()("routine-results:deliveries"),
		resend: request()("routine-results:resend")
	},
	agentAttachments: {
		/** Imports bytes only. Disk paths remain private to the preload's attachmentImports group. */
		importAttachmentData: scopedRequest$1()("agent:import-attachment-data"),
		chooseAttachments: scopedRequest$1()("agent:choose-attachments"),
		discardDraftAttachment: scopedRequest$1()("agent:discard-draft-attachment"),
		downloadAttachments: scopedRequest$1()("agent:download-attachments"),
		openAttachment: scopedRequest$1()("agent:open-attachment"),
		/** Stops the download of an attachment. Its open or save then answers without a file. */
		stopAttachmentDownload: scopedRequest$1()("agent:stop-attachment-download"),
		attachmentDownload: event()("agent:attachment-download"),
		openSharedFile: scopedRequest$1()("agent:open-shared-file"),
		openWorkspaceFile: scopedRequest$1()("agent:open-workspace-file"),
		previewSharedFile: scopedRequest$1()("agent:preview-shared-file"),
		previewWorkspaceFile: scopedRequest$1()("agent:preview-workspace-file"),
		/** Releases only this client's temporary HTML bytes, never a file on a host. */
		releaseFilePreview: request()("agent:release-file-preview"),
		/**
		* Keeps HTML that the renderer already holds, such as a backdrop page saved on this device, as a
		* temporary page on this client. The answer is its `openbot-visual://preview/...` address, or null
		* when the page store is full. `releaseFilePreview` releases it.
		*/
		addPreviewPage: request()("agent:add-preview-page"),
		listWorkspaceDirectory: scopedRequest$1()("agent:list-workspace-directory")
	},
	agentFolders: {
		listAgentFolders: scopedRequest$1()("agent:folders:list"),
		chooseAgentFolder: request()("agent:folders:choose"),
		addAgentFolder: scopedRequest$1()("agent:folders:add"),
		removeAgentFolder: scopedRequest$1()("agent:folders:remove"),
		chooseAgentExclusion: request()("agent:folders:exclusions:choose"),
		addAgentExclusion: scopedRequest$1()("agent:folders:exclusions:add"),
		removeAgentExclusion: scopedRequest$1()("agent:folders:exclusions:remove"),
		browseAgentFolders: scopedRequest$1()("agent:folders:browse")
	},
	agentInstructions: {
		readAgentInstructions: scopedRequest$1()("agent:instructions:read"),
		saveAgentInstructions: scopedRequest$1()("agent:instructions:save"),
		revealAgentInstructions: request()("agent:instructions:reveal")
	},
	attachmentImports: {
		importAttachments: scopedRequest$1()("agent:import-attachments"),
		importProgress: event()("agent:attachment-import-progress")
	},
	browser: {
		open: request()("browser:open"),
		activate: request()("browser:activate"),
		navigate: request()("browser:navigate"),
		reload: request()("browser:reload"),
		stop: request()("browser:stop"),
		setColorScheme: request()("browser:set-color-scheme"),
		close: request()("browser:close"),
		takeControl: request()("browser:take-control"),
		releaseControl: request()("browser:release-control"),
		startTeach: request()("browser:teach-start"),
		stopTeach: request()("browser:teach-stop"),
		listTabs: request()("browser:list-tabs"),
		getDisplayState: request()("browser:get-display-state"),
		getControlState: request()("browser:get-control-state"),
		capturePreview: request()("browser:capture-preview"),
		setVisible: request()("browser:set-visible"),
		startLiveView: request()("browser:start-live-view"),
		stopLiveView: request()("browser:stop-live-view"),
		liveViewEvent: event()("browser:live-view-event"),
		displayState: event()("browser:display-state-event"),
		openPictureInPicture: request()("browser:picture-in-picture-open"),
		closePictureInPicture: request()("browser:picture-in-picture-close"),
		dockPictureInPicture: request()("browser:picture-in-picture-dock"),
		hidePictureInPicture: request()("browser:picture-in-picture-hide"),
		pictureInPictureEvent: event()("browser:picture-in-picture-event"),
		openLocalSignIn: request()("browser:local-sign-in-open"),
		finishLocalSignIn: request()("browser:local-sign-in-finish")
	},
	browserInput: { sendLiveViewInput: untypedRequest("browser:send-live-view-input") },
	servers: {
		list: request()("servers:list"),
		select: request()("servers:select"),
		reorder: request()("servers:reorder"),
		setMuted: request()("servers:set-muted"),
		setNotificationLevel: request()("servers:set-notification-level"),
		join: request()("servers:join"),
		previewInvite: request()("servers:preview-invite"),
		takePendingInvite: request()("servers:take-pending-invite"),
		login: request()("servers:login"),
		retryConnection: request()("servers:retry-connection"),
		remove: request()("servers:remove"),
		getPresence: request()("servers:get-presence"),
		getPresenceFor: request()("servers:get-presence-for"),
		refreshIdentity: request()("servers:refresh-identity"),
		listMembers: request()("servers:list-members"),
		updateMember: scopedRequest$1()("servers:update-member"),
		removeMember: scopedRequest$1()("servers:remove-member"),
		listInvites: request()("servers:list-invites"),
		revokeInvite: scopedRequest$1()("servers:revoke-invite"),
		createInvite: scopedRequest$1()("servers:create-invite"),
		setTyping: request()("servers:set-typing"),
		scopedPresence: event()("servers:presence"),
		listDirectThreads: request()("servers:list-direct-threads"),
		readDirectConversation: request()("servers:read-direct-conversation"),
		readDirectConversationPage: request()("servers:read-direct-conversation-page"),
		sendDirectMessage: request()("servers:send-direct-message"),
		markDirectRead: request()("servers:mark-direct-read"),
		setDirectTyping: request()("servers:set-direct-typing"),
		scopedDirectMessage: event()("servers:direct-message"),
		scopedDirectTyping: event()("servers:direct-typing"),
		event: event()("servers:event"),
		invite: event()("servers:invite")
	},
	agentAdmin: {
		getAgentHostSettings: scopedRequest$1()("agent:admin:get-host-settings"),
		updateAgentHostSettings: scopedRequest$1()("agent:admin:update-host-settings"),
		getAgentBackupModels: scopedRequest$1()("agent:admin:get-backup-models"),
		updateAgentBackupModels: scopedRequest$1()("agent:admin:update-backup-models"),
		getAgentNewChat: scopedRequest$1()("agent:admin:get-new-chat"),
		updateAgentNewChat: scopedRequest$1()("agent:admin:update-new-chat"),
		previewAgentTemplate: scopedRequest$1()("agent:admin:preview-template"),
		publishAgentTemplate: scopedRequest$1()("agent:admin:publish-template"),
		unpublishAgentTemplate: scopedRequest$1()("agent:admin:unpublish-template"),
		getAgentPlanCard: scopedRequest$1()("agent:admin:get-plan-card"),
		updateAgentPlanCard: scopedRequest$1()("agent:admin:update-plan-card"),
		getAgentFastMode: scopedRequest$1()("agent:admin:get-fast-mode"),
		updateAgentFastMode: scopedRequest$1()("agent:admin:update-fast-mode"),
		listBrowserProfiles: scopedQuery()("agent:admin:list-browser-profiles"),
		createBrowserProfile: scopedRequest$1()("agent:admin:create-browser-profile"),
		updateBrowserProfile: scopedRequest$1()("agent:admin:edit-browser-profile"),
		clearBrowserData: scopedRequest$1()("agent:admin:clear-browser-data"),
		deleteBrowserProfile: scopedRequest$1()("agent:admin:delete-browser-profile"),
		getAgentBrowserProfile: scopedRequest$1()("agent:admin:get-browser-profile"),
		updateAgentBrowserProfile: scopedRequest$1()("agent:admin:update-browser-profile"),
		getAgentDefaultsOverview: scopedQuery()("agent:admin:get-agent-defaults"),
		updateAgentDefaultsOverview: scopedRequest$1()("agent:admin:update-agent-defaults"),
		setAgentDefaultChoice: scopedRequest$1()("agent:admin:set-agent-default-choice"),
		listBrowserProxies: scopedQuery()("agent:admin:list-browser-proxies"),
		saveBrowserProxy: scopedRequest$1()("agent:admin:save-browser-proxy"),
		deleteBrowserProxy: scopedRequest$1()("agent:admin:delete-browser-proxy"),
		setBrowserProfileProxy: scopedRequest$1()("agent:admin:set-browser-profile-proxy"),
		getBrowserComputerSharing: scopedQuery()("agent:admin:get-browser-computer-sharing"),
		setBrowserComputerSharing: scopedRequest$1()("agent:admin:set-browser-computer-sharing"),
		listBrowserTabProfiles: scopedQuery()("agent:admin:list-browser-tab-profiles"),
		getAgentAdminSettings: scopedRequest$1()("agent:admin:get-settings"),
		updateAgentAdminSettings: scopedRequest$1()("agent:admin:update-settings"),
		listAgentSkills: scopedRequest$1()("agent:admin:list-skills"),
		installAgentSkill: scopedRequest$1()("agent:admin:install-skill"),
		uninstallAgentSkill: scopedRequest$1()("agent:admin:uninstall-skill"),
		setAgentSkillEnabled: scopedRequest$1()("agent:admin:set-skill-enabled"),
		readGithubSkills: scopedRequest$1()("agent:admin:read-github-skills"),
		addMarketplaceAgent: scopedRequest$1()("agent:admin:add-marketplace-agent"),
		addTemplateAgent: scopedRequest$1()("agent:admin:add-template-agent")
	},
	brain: { request: scopedRequest$1()("brain:request") },
	mcpServers: {
		listMcpServers: scopedQuery()("servers:mcp:list"),
		saveMcpServer: scopedRequest$1()("servers:mcp:save"),
		removeMcpServer: scopedRequest$1()("servers:mcp:remove"),
		setMcpServerEnabled: scopedRequest$1()("servers:mcp:set-enabled"),
		testMcpServer: scopedRequest$1()("servers:mcp:test"),
		signInMcpServer: scopedRequest$1()("servers:mcp:sign-in"),
		mcpSignInPage: scopedRequest$1()("servers:mcp:sign-in-page"),
		mcpSignInRelay: scopedRequest$1()("servers:mcp:sign-in-relay"),
		openMcpSignInRelay: scopedRequest$1()("servers:mcp:open-sign-in-relay"),
		completeMcpSignInRelay: scopedRequest$1()("servers:mcp:complete-sign-in-relay"),
		cancelMcpSignIn: scopedRequest$1()("servers:mcp:cancel-sign-in"),
		copyMcpSignInLink: scopedRequest$1()("servers:mcp:copy-sign-in-link"),
		signOutMcpServer: scopedRequest$1()("servers:mcp:sign-out"),
		listMcpSignIns: scopedQuery()("servers:mcp:list-sign-ins"),
		mcpSignInApp: scopedRequest$1()("servers:mcp:sign-in-app"),
		saveMcpSignInApp: scopedRequest$1()("servers:mcp:save-sign-in-app"),
		removeMcpSignInApp: scopedRequest$1()("servers:mcp:remove-sign-in-app"),
		getMcpAccess: scopedQuery()("servers:mcp:get-access"),
		setMcpAccess: scopedRequest$1()("servers:mcp:set-access")
	},
	storage: {
		getUsage: scopedRequest$1()("storage:get-usage"),
		getDisk: scopedQuery()("storage:get-disk"),
		getMachineMetrics: scopedQuery()("storage:get-machine-metrics"),
		deleteFile: scopedRequest$1()("storage:delete-file"),
		clear: scopedRequest$1()("storage:clear"),
		openFile: scopedRequest$1()("storage:open-file"),
		openLocation: request()("storage:open-location"),
		getLibraryFolders: scopedQuery()("storage:get-library-folders"),
		/** Applies one folder change and answers the new snapshot. */
		changeLibraryFolders: scopedRequest$1()("storage:change-library-folders"),
		getRemovableRuntimes: request()("storage:get-removable-runtimes"),
		/** Removes the old versions no instance uses now and the downloads it named, and answers what is left. */
		removeRemovableRuntimes: request()("storage:remove-removable-runtimes")
	},
	agentImport: {
		choose: scopedQuery()("agent-import:choose"),
		apply: scopedRequest$1()("agent-import:apply"),
		discard: scopedRequest$1()("agent-import:discard"),
		readSkill: request()("agent-import:read-skill"),
		saveSkill: request()("agent-import:save-skill"),
		readHermes: scopedQuery()("agent-import:read-hermes"),
		chooseHermes: request()("agent-import:choose-hermes"),
		applyHermes: scopedRequest$1()("agent-import:apply-hermes"),
		discardHermes: scopedRequest$1()("agent-import:discard-hermes")
	},
	instanceTransfer: {
		summary: scopedQuery()("instance-transfer:summary"),
		export: scopedRequest$1()("instance-transfer:export"),
		showExport: request()("instance-transfer:show-export"),
		choose: scopedQuery()("instance-transfer:choose"),
		apply: scopedRequest$1()("instance-transfer:apply"),
		discard: scopedRequest$1()("instance-transfer:discard"),
		copy: scopedRequest$1()("instance-transfer:copy"),
		uploadProgress: event()("instance-transfer:upload-progress")
	},
	plugins: {
		takePendingListing: request()("plugins:take-pending-listing"),
		openListing: event()("plugins:open-listing")
	},
	marketplace: {
		takePendingListing: request()("marketplace:take-pending-listing"),
		openListing: event()("marketplace:open-listing")
	},
	host: {
		getStatus: request()("host:get-status"),
		configure: request()("host:configure"),
		updateIdentity: request()("host:update-identity"),
		/** Changes this computer's server key. Paired devices follow a handover that both keys sign. */
		rotateIdentityKey: request()("host:rotate-identity-key"),
		getPresence: request()("host:get-presence"),
		start: request()("host:start"),
		stop: request()("host:stop"),
		/**
		* Asks the screen sharing runtime again whether the operating system lets it record, and answers
		* the status that holds the result.
		*
		* The refusal is remembered, because the runtime that reported it is dropped so that the next
		* attempt reads a new grant. Without this call only another member's attempt could clear it, and
		* the host owner who just gave the grant would keep reading that they had not.
		*/
		recheckScreenRecording: request()("host:recheck-screen-recording"),
		listMembers: request()("host:list-members"),
		createInvite: request()("host:create-invite"),
		listInvites: request()("host:list-invites"),
		revokeInvite: request()("host:revoke-invite"),
		updateMember: request()("host:update-member"),
		removeMember: request()("host:remove-member"),
		listSessions: request()("host:list-sessions"),
		revokeSession: request()("host:revoke-session"),
		/** Who may control this computer through remote desktop, and whether its user must allow each session. */
		getRemoteControlPolicy: request()("host:get-remote-control-policy"),
		setRemoteControlPolicy: request()("host:set-remote-control-policy"),
		/** Ends every remote desktop session on this computer, and refuses the requests that wait for an answer. */
		stopRemoteControl: request()("host:stop-remote-control"),
		event: event()("host:event")
	},
	events: {
		getStatus: scopedQuery()("events:get-status"),
		listRoutines: scopedRequest$1()("events:list-routines"),
		saveRoutine: scopedRequest$1()("events:save-routine"),
		deleteRoutine: scopedRequest$1()("events:delete-routine"),
		testRoutine: scopedRequest$1()("events:test-routine"),
		rotateSecret: scopedRequest$1()("events:rotate-secret"),
		setSecret: scopedRequest$1()("events:set-secret"),
		/** Gives the agent of the routine a new signing secret as an API key. The result has only the key name. */
		giveSecretToAgent: scopedRequest$1()("events:give-secret-to-agent"),
		sendTestEvent: scopedRequest$1()("events:send-test-event"),
		listActivity: scopedRequest$1()("events:list-activity"),
		listRoutineRuns: scopedRequest$1()("events:list-routine-runs")
	},
	remoteDesktop: {
		checkSetup: request()("remote-desktop:check-setup"),
		openSetup: request()("remote-desktop:open-setup"),
		test: request()("remote-desktop:test"),
		list: request()("remote-desktop:list"),
		connect: request()("remote-desktop:connect"),
		selectDisplay: request()("remote-desktop:select-display"),
		disconnect: request()("remote-desktop:disconnect"),
		event: event()("remote-desktop:event")
	}
};
/** The runtime twin of `GroupApi`'s method names, for the preload bridge and the test harness. */
function groupApiMethodName(key, endpoint) {
	return endpoint.kind === "event" ? `on${key.charAt(0).toUpperCase()}${key.slice(1)}` : key;
}
function isEventStatus(value) {
	return isDynamicRecord(value) && typeof value.supported === "boolean" && typeof value.connected === "boolean";
}
function isScalar(value) {
	return value === null || typeof value === "string" || typeof value === "boolean" || isNumber(value) && Number.isFinite(value);
}
function isTimestamp(value) {
	return isString(value) && !Number.isNaN(Date.parse(value));
}
function isNullableString$3(value) {
	return value === null || isString(value);
}
function isEventFilterPointer(value) {
	return isString(value) && value.length <= 2048 && (value === "" || value.startsWith("/") && !/~(?![01])/u.test(value));
}
function isEventFilter(value) {
	return isDynamicRecord(value) && isEventFilterPointer(value.pointer) && isScalar(value.value);
}
function isEventRoutineOwner(value) {
	return isDynamicRecord(value) && (value.kind === "agent" || value.kind === "channel") && isString(value.id);
}
function isRoutineWebhookTriggerInput(value) {
	return isDynamicRecord(value) && value.kind === "webhook" && isNullableString$3(value.eventType) && Array.isArray(value.filters) && value.filters.every(isEventFilter);
}
function isRoutineScheduleTrigger(value) {
	return isDynamicRecord(value) && value.kind === "schedule" && isRoutineSchedule(value.schedule);
}
function isEventRoutineTrigger(value) {
	return isRoutineScheduleTrigger(value) || isDynamicRecord(value) && isNullableString$3(value.url) && isRoutineWebhookTriggerInput(value);
}
function isEventRoutine(value) {
	return isDynamicRecord(value) && isString(value.id) && isEventRoutineOwner(value.owner) && isString(value.name) && isString(value.instruction) && typeof value.active === "boolean" && isString(value.timezone) && isEventRoutineTrigger(value.trigger) && (value.limitPolicy === void 0 || value.limitPolicy === "wait" || value.limitPolicy === "skip") && (value.missedPolicy === void 0 || isOneOf$1(ROUTINE_MISSED_POLICIES, value.missedPolicy)) && (value.runIn === void 0 || isOneOf$1(ROUTINE_RUN_PLACES, value.runIn)) && (value.pausedByRun === void 0 || isRoutinePausedByRun(value.pausedByRun)) && isTimestamp(value.createdAt) && isTimestamp(value.updatedAt);
}
function isSaveEventRoutineResult(value) {
	return isDynamicRecord(value) && isEventRoutine(value.routine) && isNullableString$3(value.secret);
}
function isWebhookSecret(value) {
	return isDynamicRecord(value) && isString(value.secret) && value.secret.length > 0;
}
function isAgentWebhookSecret(value) {
	return isDynamicRecord(value) && isString(value.name) && API_KEY_NAME_PATTERN.test(value.name);
}
function isDeliveryId(value) {
	return isString(value) && value.length > 0 && value.length <= 512;
}
function isEventActivity(value) {
	if (!isDynamicRecord(value) || !isString(value.id) || !isTimestamp(value.occurredAt)) return false;
	return value.kind === "received" && isDeliveryId(value.deliveryId) && isString(value.eventType) && (value.status === "started" || value.status === "ignored") && (value.reason === null || value.reason === "event-type" || value.reason === "filter" || value.reason === "inactive") && isNullableString$3(value.runId);
}
function isWebhookTestResult(value) {
	return isDynamicRecord(value) && isString(value.eventType) && (value.status === "started" || value.status === "ignored") && (value.reason === null || value.reason === "event-type" || value.reason === "filter" || value.reason === "inactive") && isNullableString$3(value.runId);
}
function decodeList(guard, message) {
	return (value) => {
		if (!Array.isArray(value) || !value.every(guard)) throw new Error(message);
		return value;
	};
}
function decodeOne(guard, message) {
	return (value) => {
		if (!guard(value)) throw new Error(message);
		return value;
	};
}
var decodeEventStatus = decodeOne(isEventStatus, "Invalid event status response.");
var decodeEventActivity = decodeList(isEventActivity, "Invalid event activity response.");
var decodeEventRoutines = decodeList(isEventRoutine, "Invalid event routine response.");
var decodeSaveEventRoutineResult = decodeOne(isSaveEventRoutineResult, "Invalid event routine response.");
var decodeWebhookSecret = decodeOne(isWebhookSecret, "Invalid webhook secret response.");
var decodeAgentWebhookSecret = decodeOne(isAgentWebhookSecret, "Invalid webhook secret response.");
var decodeWebhookTestResult = decodeOne(isWebhookTestResult, "Invalid webhook test response.");
function isEventRoutineRun(value) {
	return isRoutineRunFields(value) && isDynamicRecord(value) && (value.deliveryId === void 0 || value.deliveryId === null || isString(value.deliveryId)) && (value.requestMessageId === void 0 || value.requestMessageId === null || isString(value.requestMessageId));
}
var decodeEventRoutineRuns = decodeList(isEventRoutineRun, "Invalid routine run response.");
/** A program path or command: one line, with no NUL character. */
function isExternalLinkAppPath(value) {
	return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 1024 && !/[\0\r\n]/.test(value);
}
function decodeExternalLinkTarget(value) {
	if (!isDynamicRecord(value)) return null;
	if (value.kind === "default" || value.kind === "openbot") return { kind: value.kind };
	if (value.kind === "app" && isExternalLinkAppPath(value.path)) return {
		kind: "app",
		path: value.path
	};
	return null;
}
// packages/contracts/src/ipc-github-connector.ts
function isGitHubConnectorState(value) {
	return value === "disconnected" || value === "pending" || value === "connected" || value === "expired";
}
function isNullableString$2(value) {
	return value === null || isString(value);
}
/** Returns null for a value that is not a connector status in the desktop shape. */
function parseGitHubConnectorStatus(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.available) || !isGitHubConnectorState(value.state) || !isNullableString$2(value.login) || !isNullableString$2(value.avatarUrl) || !isNullableString$2(value.userCode) || !isNullableString$2(value.verificationUri) || !isNullableString$2(value.error)) return null;
	return {
		available: value.available,
		state: value.state,
		login: value.login,
		avatarUrl: value.avatarUrl,
		userCode: value.userCode,
		verificationUri: value.verificationUri,
		error: value.error
	};
}
function parseGitHubConnectorRepository(value) {
	if (!isDynamicRecord(value) || !isString(value.fullName) || !isBoolean(value.private)) return null;
	return {
		fullName: value.fullName,
		private: value.private
	};
}
/** Returns null for a value that is not a repository list in the desktop shape. */
function parseGitHubConnectorRepositories(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.repositories) || !isNumber(value.total)) return null;
	const repositories = [];
	for (const item of value.repositories) {
		const repository = parseGitHubConnectorRepository(item);
		if (!repository) return null;
		repositories.push(repository);
	}
	return {
		repositories,
		total: value.total
	};
}
// packages/contracts/src/ipc-github-skills.ts
var GITHUB_SKILL_ID_PREFIX = "github:";
var OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u;
var REPO = /^[A-Za-z0-9._-]{1,100}$/u;
var COMMIT = /^[0-9a-f]{40}$/u;
/** A full commit SHA. */
function isGithubCommit(sha) {
	return COMMIT.test(sha);
}
function isGithubSkillId(id) {
	return id.startsWith(GITHUB_SKILL_ID_PREFIX);
}
/** The parts of a GitHub skill id, or null when the id is not one. */
function parseGithubSkillId(id) {
	if (!isGithubSkillId(id) || id.length > 256) return null;
	const match = /^([^/]+)\/([^@]+)@([0-9a-f]{40}):(.*)$/u.exec(id.slice(7));
	if (!match) return null;
	const [, owner = "", repo = "", commit = "", path = ""] = match;
	if (!OWNER.test(owner) || !REPO.test(repo) || !COMMIT.test(commit) || !isGithubSkillPath(path)) return null;
	return {
		owner,
		repo,
		commit,
		path
	};
}
/** A folder path in a repository: no leading or trailing slash, no `.` or `..` part. */
function isGithubSkillPath(path) {
	if (path === "") return true;
	return path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !part.includes("\\"));
}
// packages/contracts/src/ipc-hermes-import.ts
/**
* Hermes Agent import: the profiles of a Hermes folder on this computer, read by the main process.
*
* Only the local server imports from Hermes, because the folder is on this computer. The renderer
* never receives a path to read or a file's text: main keeps the profiles under a token and answers
* what each one holds, item by item. The renderer names the token, the profiles, and the items the
* user allows. Values in `.env` and `auth.json` are never read into a preview.
*/
var HERMES_IMPORT_LIMITS = {
	profiles: 64,
	items: 96,
	names: 64,
	name: 128,
	path: 1024,
	model: 200
};
/** The name of a Hermes profile, as Hermes checks it. `default` is the Hermes folder itself. */
var HERMES_PROFILE_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
var HERMES_IMPORT_ITEM_KINDS = [
	"instructions",
	"memories",
	"skills",
	"skill",
	"builtInSkills",
	"mcpServer",
	"routines",
	"routine",
	"terminal",
	"gateway",
	"secrets",
	"history"
];
/** `ready`: imports. `approve`: imports only when the user allows it. `skipped`: stays in Hermes. */
var HERMES_IMPORT_ITEM_STATUSES = [
	"ready",
	"approve",
	"skipped"
];
/** Why an item needs approval or stays in Hermes. The renderer shows the text for each one. */
var HERMES_IMPORT_REASONS = [
	"defaultSoul",
	"scripts",
	"unsafeFile",
	"invalidSkill",
	"duplicateSkill",
	"builtIn",
	"mcpOff",
	"mcpNameTaken",
	"routineSchedule",
	"routineScript",
	"terminalBackend",
	"gateway",
	"secrets",
	"history"
];
function invalid$3(label) {
	throw new Error(`Invalid ${label}.`);
}
function record$2(value, label) {
	if (!isDynamicRecord(value)) invalid$3(label);
	return value;
}
function isHermesProfileKey(value) {
	return isString(value) && HERMES_PROFILE_KEY.test(value);
}
function isItemId(value) {
	return isBoundedString(value, HERMES_IMPORT_LIMITS.name + 16) && value.length > 0;
}
function isOneOf(values, value) {
	return values.some((entry) => entry === value);
}
function names(value) {
	if (!Array.isArray(value) || value.length > HERMES_IMPORT_LIMITS.names || !value.every((name) => isBoundedString(name, HERMES_IMPORT_LIMITS.name))) invalid$3("Hermes item names");
	return value;
}
function decodeItem(value) {
	const item = record$2(value, "Hermes item");
	if (!isItemId(item.id) || !isOneOf(HERMES_IMPORT_ITEM_KINDS, item.kind) || !isOneOf(HERMES_IMPORT_ITEM_STATUSES, item.status) || !isNumber(item.count) || !Number.isSafeInteger(item.count) || item.count < 0 || item.reason !== null && !isOneOf(HERMES_IMPORT_REASONS, item.reason)) invalid$3("Hermes item");
	return {
		id: item.id,
		kind: item.kind,
		status: item.status,
		names: names(item.names),
		count: item.count,
		reason: item.reason
	};
}
function decodeProfile(value) {
	const profile = record$2(value, "Hermes profile");
	if (!isHermesProfileKey(profile.key) || !isBoundedString(profile.name, INPUT_LIMITS.agentName) || !isBoundedString(profile.path, HERMES_IMPORT_LIMITS.path) || !isNullableBoundedString(profile.model, HERMES_IMPORT_LIMITS.model) || !Array.isArray(profile.items) || profile.items.length > HERMES_IMPORT_LIMITS.items) invalid$3("Hermes profile");
	let agent = null;
	if (profile.agent !== null) {
		const linked = record$2(profile.agent, "Hermes profile");
		if (!isIdentifier(linked.id) || !isBoundedString(linked.name, INPUT_LIMITS.agentName)) invalid$3("Hermes profile");
		agent = {
			id: linked.id,
			name: linked.name
		};
	}
	return {
		key: profile.key,
		name: profile.name,
		path: profile.path,
		model: profile.model,
		agent,
		items: profile.items.map(decodeItem)
	};
}
function decodeHermesImportPreview(value) {
	if (value === null) return null;
	const preview = record$2(value, "Hermes preview");
	if (!isIdentifier(preview.token) || !isBoundedString(preview.home, HERMES_IMPORT_LIMITS.path) || !Array.isArray(preview.profiles) || preview.profiles.length > HERMES_IMPORT_LIMITS.profiles) invalid$3("Hermes preview");
	return {
		token: preview.token,
		home: preview.home,
		profiles: preview.profiles.map(decodeProfile)
	};
}
/** The result of a Hermes import, in the shape of an agent import. A skipped entry names a profile key. */
function decodeHermesImportResult(value) {
	const result = record$2(value, "Hermes import result");
	if (!Array.isArray(result.agents) || !result.agents.every(isAgentSummary)) invalid$3("Hermes import result");
	if (!Array.isArray(result.skipped) || !Array.isArray(result.warnings) || result.warnings.length > AGENT_IMPORT_LIMITS.warnings || !result.warnings.every((warning) => isBoundedString(warning, AGENT_IMPORT_LIMITS.message))) invalid$3("Hermes import result");
	const skipped = result.skipped.map((item) => {
		const entry = record$2(item, "skipped Hermes profile");
		if (!isHermesProfileKey(entry.key) || !isBoundedString(entry.name, INPUT_LIMITS.agentName) || !isBoundedString(entry.reason, AGENT_IMPORT_LIMITS.message)) invalid$3("skipped Hermes profile");
		return {
			key: entry.key,
			name: entry.name,
			reason: entry.reason
		};
	});
	return {
		agents: result.agents,
		skipped,
		channels: [],
		skippedChannels: [],
		warnings: result.warnings
	};
}
// packages/contracts/src/ipc-home-agent-rules.ts
/** Prompt order: how to work first, then how to write, then where facts come from. */
var HOME_AGENT_RULE_FILES = [
	"approval.md",
	"writing.md",
	"brain.md",
	"agents.md",
	"proof.md"
];
function parseHomeAgentRuleFiles(value) {
	if (!Array.isArray(value) || value.length > HOME_AGENT_RULE_FILES.length || !value.every((file) => isOneOf$1(HOME_AGENT_RULE_FILES, file))) throw new Error("Invalid home agent rule file list.");
	return HOME_AGENT_RULE_FILES.filter((file) => value.includes(file));
}
function parseHomeAgentRulesPreference(value) {
	if (!isDynamicRecord(value) || typeof value.enabled !== "boolean") throw new Error("Invalid home agent rules setting.");
	return {
		enabled: value.enabled,
		files: parseHomeAgentRuleFiles(value.files)
	};
}
// packages/contracts/src/ipc-host-analytics.ts
var SKILL_NAME_LIMIT = 128;
function decodeAnalyticsSkills(value) {
	if (!Array.isArray(value)) throw new Error("Invalid skill analytics rows.");
	return value.map((row) => {
		if (!isDynamicRecord(row) || !isString(row.skill) || !row.skill || row.skill.length > SKILL_NAME_LIMIT || !count$2(row.loads) || !count$2(row.tokens) || !count$2(row.agents) || !(row.estimatedCostUsd === null || typeof row.estimatedCostUsd === "number" && row.estimatedCostUsd >= 0) || typeof row.share !== "number" || !(row.share >= 0 && row.share <= 1)) throw new Error("Invalid skill analytics row.");
		return {
			skill: row.skill,
			loads: row.loads,
			tokens: row.tokens,
			estimatedCostUsd: row.estimatedCostUsd,
			agents: row.agents,
			share: row.share
		};
	});
}
function count$2(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function parseHostAnalyticsInput(value) {
	const range = parseAnalyticsRange(value);
	if (!isDynamicRecord(value)) throw new AnalyticsInputError("Invalid analytics request.");
	if (value.agentId === void 0) return range;
	if (!isString(value.agentId) || !value.agentId || value.agentId.length > 256) throw new AnalyticsInputError("Invalid analytics agent filter.");
	return {
		...range,
		agentId: value.agentId
	};
}
function decodeHostAnalytics(value) {
	if (!isDynamicRecord(value)) throw new AnalyticsInputError("Invalid analytics request.");
	return {
		...decodeAnalyticsReport(value),
		...parseHostAnalyticsInput(value),
		agents: decodeAnalyticsAgents(value.agents),
		providerDaily: decodeAnalyticsProviderDays(value.providerDaily),
		...value.skills === void 0 ? {} : { skills: decodeAnalyticsSkills(value.skills) }
	};
}
function decodeOptionalHostAnalytics(value) {
	return value === null ? null : decodeHostAnalytics(value);
}
// packages/contracts/src/ipc-host-personality.ts
/**
* The server personality (`host-personality-v1`), as the desktop main process, the preload and the
* browser client read it. On the wire the route codec has already checked its fields; this gives
* them their IPC types and fails closed on anything else.
*/
/**
* How the server's agents talk while they work. `natural`: a short update when a finding changes the
* plan or before a long step, and the chat shows each update as a message. `classic`: no updates
* between steps, and the chat keeps them in the steps.
*/
var RESPONSE_STYLES = ["natural", "classic"];
function isResponseStyle(value) {
	return RESPONSE_STYLES.some((style) => style === value);
}
function decodeHostPersonality(value) {
	if (!isDynamicRecord(value) || !isResponseStyle(value.responseStyle)) throw new Error("Invalid server personality.");
	return { responseStyle: value.responseStyle };
}
// packages/contracts/src/ipc-host-release.ts
var HOST_RELEASE_PHASES = [
	"idle",
	"checking",
	"available",
	"up-to-date",
	"error",
	"unavailable"
];
var HOST_RELEASE_METHODS = [
	"self-update",
	"host-manager",
	"hosted",
	"system",
	"container",
	"manual",
	"unavailable"
];
// packages/contracts/src/ipc-host-timezone.ts
/**
* The server timezone (`host-timezone-v1`), as the desktop main process, the preload and the
* browser client read it. On the wire the route codec has already checked its fields; this gives
* them their IPC types and fails closed on anything else.
*/
function decodeHostTimezoneSettings(value) {
	if (!isDynamicRecord(value) || value.timezone !== null && !isString(value.timezone) || !isString(value.systemTimezone)) throw new Error("Invalid server timezone.");
	return {
		timezone: value.timezone,
		systemTimezone: value.systemTimezone
	};
}
/** The automatic value follows the memory of a server, which can be larger than any set value. */
var AUTOMATIC_TURN_LIMIT_MAX = 1024;
function isHostTurnLimit(value) {
	return value === "unlimited" || integerInRange(value, 1, 128);
}
function nullableLimit(value, valid) {
	if (value !== null && !valid(value)) throw new Error("Invalid turn limit.");
	return value;
}
var isAutomaticTurnLimit = (value) => integerInRange(value, 1, AUTOMATIC_TURN_LIMIT_MAX);
function decodeHostTurnLimits(value) {
	if (!isDynamicRecord(value) || !isHostAgentTaskLimit(value.defaultAgentTaskLimit)) throw new Error("Invalid turn limit.");
	return {
		turnLimit: nullableLimit(value.turnLimit, isHostTurnLimit),
		automaticTurnLimit: nullableLimit(value.automaticTurnLimit, isAutomaticTurnLimit),
		agentTaskLimit: nullableLimit(value.agentTaskLimit, isHostAgentTaskLimit),
		defaultAgentTaskLimit: value.defaultAgentTaskLimit
	};
}
// packages/contracts/src/ipc-host-update.ts
/**
* The update snapshot of a host (`host-update-v1`), as the desktop main process, the preload and the
* browser client read it. On the wire the route codec has already checked its fields; this gives
* them their IPC types and fails closed on anything else.
*/
function decodeScheduledUpdateRestart(value) {
	if (!isDynamicRecord(value) || value.requestedBy !== null && !isString(value.requestedBy) || !isOneOf$1(UPDATE_RESTART_MODES, value.mode) || !Array.isArray(value.waitingFor) || !value.waitingFor.every(isString)) throw new Error("Invalid scheduled restart.");
	return {
		requestedBy: value.requestedBy,
		mode: value.mode,
		waitingFor: [...value.waitingFor]
	};
}
function decodeHostUpdateStatus(value) {
	if (!isDynamicRecord(value) || !isOneOf$1(UPDATE_PHASES, value.phase) || !isString(value.currentVersion) || value.availableVersion !== null && !isString(value.availableVersion) || value.progress !== null && !isNumber(value.progress) || value.errorCode !== null && !isOneOf$1(UPDATE_FAILURE_CODES, value.errorCode) || !isOneOf$1(REMOTE_UPDATES_STATES, value.remoteUpdates) || !isBoolean(value.autoDownload) || !isBoolean(value.autoInstall)) throw new Error("Invalid host update status.");
	return {
		phase: value.phase,
		currentVersion: value.currentVersion,
		availableVersion: value.availableVersion,
		progress: value.progress,
		errorCode: value.errorCode,
		remoteUpdates: value.remoteUpdates,
		autoDownload: value.autoDownload,
		autoInstall: value.autoInstall,
		restart: value.restart === null ? null : decodeScheduledUpdateRestart(value.restart)
	};
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeHostProviderUpdates(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.autoUpdateProviders)) throw new Error("Invalid provider update setting.");
	return { autoUpdateProviders: value.autoUpdateProviders };
}
// packages/contracts/src/ipc-instance-transfer.ts
/**
* Instance transfer: move the agents and app settings of this computer to another OpenBot computer
* with one `.zip` file. It is a different format from the Grok Bot agent import.
*
* Main writes and reads the file. The renderer never receives a path or the file's bytes: it names
* agents and a token. No secret goes into the file: API keys, sign-ins, connector tokens and the
* values of MCP variables and headers stay on the computer that made it.
*/
var INSTANCE_TRANSFER_LIMITS = {
	/** The file is read into memory on import, so it stays below 2 GiB. */
	archiveBytes: 2 * 1024 ** 3 - 1,
	files: 5e4,
	appVersion: 64
};
function invalid$2(label) {
	throw new Error(`Invalid ${label}.`);
}
function record$1(value, label) {
	if (!isDynamicRecord(value)) invalid$2(label);
	return value;
}
function count$1(value, label) {
	if (!isNumber(value) || !Number.isSafeInteger(value) || value < 0) invalid$2(label);
	return value;
}
function messages(value, label) {
	if (!Array.isArray(value) || value.length > AGENT_IMPORT_LIMITS.warnings || !value.every((item) => isBoundedString(item, AGENT_IMPORT_LIMITS.message))) invalid$2(label);
	return value;
}
function isUniqueList(value, maximum, item) {
	return Array.isArray(value) && value.length <= maximum && value.every(item) && new Set(value).size === value.length;
}
function decodeTransferAgent(value) {
	const agent = record$1(value, "transfer agent");
	if (!isIdentifier(agent.id) || !isBoundedString(agent.name, INPUT_LIMITS.agentName) || !isBoundedString(agent.title, INPUT_LIMITS.agentTitle) || !isString(agent.avatarSeed) || !(agent.avatarHue === null || isAvatarHue(agent.avatarHue)) || !isNullableBoundedString(agent.avatarUrl, 2048)) invalid$2("transfer agent");
	return {
		id: agent.id,
		name: agent.name,
		title: agent.title,
		avatarSeed: agent.avatarSeed,
		avatarHue: agent.avatarHue,
		avatarUrl: agent.avatarUrl,
		skillCount: count$1(agent.skillCount, "transfer agent"),
		routineCount: count$1(agent.routineCount, "transfer agent"),
		memoryCount: count$1(agent.memoryCount, "transfer agent"),
		fileCount: count$1(agent.fileCount, "transfer agent"),
		fileBytes: count$1(agent.fileBytes, "transfer agent")
	};
}
function decodeInstanceTransferSummary(value) {
	const summary = record$1(value, "transfer summary");
	if (!Array.isArray(summary.agents) || summary.agents.length > INPUT_LIMITS.agents) invalid$2("transfer summary");
	return { agents: summary.agents.map(decodeTransferAgent) };
}
function decodeInstanceExportResult(value) {
	const result = record$1(value, "export result");
	if (!isBoolean(result.saved) || !isNullableBoundedString(result.fileName, 255)) invalid$2("export result");
	return {
		saved: result.saved,
		fileName: result.fileName,
		warnings: messages(result.warnings, "export warnings")
	};
}
function decodeInstanceTransferPreview(value) {
	if (value === null) return null;
	const preview = record$1(value, "transfer preview");
	if (!isIdentifier(preview.token) || !isBoundedString(preview.appVersion, INSTANCE_TRANSFER_LIMITS.appVersion) || !isNullableBoundedString(preview.exportedAt, 64) || !Array.isArray(preview.agents) || preview.agents.length > INPUT_LIMITS.agents || !isBoolean(preview.hasSettings)) invalid$2("transfer preview");
	return {
		token: preview.token,
		appVersion: preview.appVersion,
		exportedAt: preview.exportedAt,
		agents: preview.agents.map(decodeAgentImportPreviewAgent),
		hasSettings: preview.hasSettings,
		...isBoolean(preview.hasServerPreferences) ? { hasServerPreferences: preview.hasServerPreferences } : {},
		warnings: messages(preview.warnings, "transfer warnings")
	};
}
function decodeInstanceTransferResult(value) {
	const result = record$1(value, "transfer result");
	if (!Array.isArray(result.agents) || !result.agents.every(isClientAgentSummary)) invalid$2("transfer result");
	if (!isUniqueList(result.signIn, 32, isAgentProvider)) invalid$2("transfer result");
	return {
		agents: result.agents,
		skipped: decodeAgentImportSkipped(result.skipped, "skipped agent"),
		signIn: result.signIn,
		warnings: messages(result.warnings, "transfer warnings")
	};
}
function decodeInstanceTransferUploadProgress(value) {
	const progress = record$1(value, "transfer upload progress");
	if (!isIdentifier(progress.serverId)) invalid$2("transfer upload progress");
	const sent = count$1(progress.sent, "transfer upload progress");
	const total = count$1(progress.total, "transfer upload progress");
	if (sent > total) invalid$2("transfer upload progress");
	return {
		serverId: progress.serverId,
		sent,
		total
	};
}
// packages/contracts/src/ipc-integration-status.ts
/**
* Whether the Pokebots account integrations of a host work now: Second Brain, Rooms and Agent
* Computer. The host signs in to them with the Pokebots account, so a person does not sign in to each
* one. The status gives a screen what to show: "Connected", "Sign in to Pokebots" or "Reconnect".
*
* - `connected`: the host can get an account token, and the last call did not fail.
* - `signedOut`: nobody is signed in to a Pokebots account here. On a server, the owner has not
*   connected since the server started.
* - `error`: the last call failed. `reason` says why, `failedAt` says when.
* - `unavailable`: this host's account service has no integrations.
*/
var INTEGRATION_STATUS_STATES = [
	"connected",
	"signedOut",
	"error",
	"unavailable"
];
var MAX_INTEGRATIONS = 16;
function isState(value) {
	return INTEGRATION_STATUS_STATES.some((state) => state === value);
}
function decodeIntegrationStatus(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.integrations) || value.integrations.length > MAX_INTEGRATIONS) throw new Error("Invalid integration status.");
	return { integrations: value.integrations.map((entry) => {
		if (!isDynamicRecord(entry) || !isBoundedString(entry.integration, 32) || !isState(entry.state) || entry.reason !== void 0 && !isBoundedString(entry.reason, 32) || entry.failedAt !== void 0 && (typeof entry.failedAt !== "number" || !Number.isSafeInteger(entry.failedAt) || entry.failedAt < 0)) throw new Error("Invalid integration status entry.");
		return {
			integration: entry.integration,
			state: entry.state,
			...entry.reason !== void 0 ? { reason: entry.reason } : {},
			...entry.failedAt !== void 0 ? { failedAt: entry.failedAt } : {}
		};
	}) };
}
// packages/contracts/src/ipc-library-folders.ts
/**
* Library folders: each agent has folders for its files in the Library, and a folder can hold folders.
* A file is in one folder of its agent or in none. The folders are a layout over the stored files: a
* folder change moves, copies and deletes no file.
*
* The host keeps one snapshot. Each change is one action, and the answer is the full snapshot. The
* pure `applyLibraryFolderAction` gives the same result on the host, in the preview mock and in a
* client that shows a change before the host answers.
*/
var LIBRARY_FOLDER_LIMITS = {
	/** The folders of all agents of one host. */
	folders: 500,
	name: 80,
	/** A folder at the top is level 1. */
	levels: 5,
	/** The files of one host that are in a folder. */
	placements: 2e4,
	/** The files of one action. */
	files: 2e3
};
/**
* The snapshot with only what the rules permit: one folder for each id, a parent that exists, is a
* folder of the same agent, makes no loop and is not too deep (else the folder goes to the top
* level), and placements only in folders that exist. A file that a person or an older version edited
* loads through this.
*/
function normalizeLibraryFolders(snapshot) {
	const byId = /* @__PURE__ */ new Map();
	for (const folder of snapshot.folders) if (!byId.has(folder.id)) byId.set(folder.id, folder);
	const children = /* @__PURE__ */ new Map();
	const tops = [];
	for (const folder of byId.values()) {
		const parent = folder.parentId === void 0 ? void 0 : byId.get(folder.parentId);
		if (!parent || parent.id === folder.id || parent.agentId !== folder.agentId) tops.push(folder.id);
		else children.set(parent.id, [...children.get(parent.id) ?? [], folder]);
	}
	const levels = /* @__PURE__ */ new Map();
	const parents = /* @__PURE__ */ new Map();
	const descend = (top) => {
		levels.set(top, 1);
		const queue = [top];
		for (let id = queue.shift(); id !== void 0; id = queue.shift()) {
			const level = levels.get(id) ?? 1;
			if (level >= LIBRARY_FOLDER_LIMITS.levels) continue;
			for (const child of children.get(id) ?? []) {
				if (levels.has(child.id)) continue;
				levels.set(child.id, level + 1);
				parents.set(child.id, id);
				queue.push(child.id);
			}
		}
	};
	for (const top of tops) descend(top);
	for (const id of byId.keys()) if (!levels.has(id)) descend(id);
	const folders = [...byId.values()].map(({ id, agentId, name }) => {
		const parentId = parents.get(id);
		return parentId === void 0 ? {
			id,
			agentId,
			name
		} : {
			id,
			agentId,
			name,
			parentId
		};
	});
	const placement = Object.fromEntries(Object.entries(snapshot.placement).filter(([, folderId]) => byId.has(folderId)));
	return {
		revision: snapshot.revision,
		folders,
		placement
	};
}
function invalid$1(label) {
	throw new Error(`Invalid ${label}.`);
}
function identifier$1(value, label) {
	if (!isIdentifier(value)) invalid$1(label);
	return value;
}
function folderName(value) {
	if (!isString(value) || value.length === 0 || value.length > LIBRARY_FOLDER_LIMITS.name) invalid$1("library folder name");
	return value;
}
function decodeFolder(value) {
	if (!isDynamicRecord(value)) invalid$1("library folder");
	const folder = {
		id: identifier$1(value.id, "library folder"),
		agentId: identifier$1(value.agentId, "library folder agent"),
		name: folderName(value.name)
	};
	if (value.parentId !== void 0) folder.parentId = identifier$1(value.parentId, "library folder parent");
	return folder;
}
function decodePlacement(value) {
	if (!isDynamicRecord(value)) invalid$1("library folder files");
	const entries = Object.entries(value);
	if (entries.length > LIBRARY_FOLDER_LIMITS.placements) invalid$1("library folder files");
	return Object.fromEntries(entries.map(([fileId, folderId]) => [identifier$1(fileId, "library folder file"), identifier$1(folderId, "library folder")]));
}
/** Decodes a snapshot from a host or from the stored file. Throws on a value outside the bounds. */
function decodeLibraryFoldersSnapshot(value) {
	if (!isDynamicRecord(value)) invalid$1("library folders");
	if (!isNumber(value.revision) || !Number.isSafeInteger(value.revision) || value.revision < 0) invalid$1("library folders revision");
	if (!Array.isArray(value.folders) || value.folders.length > LIBRARY_FOLDER_LIMITS.folders) invalid$1("library folders");
	return normalizeLibraryFolders({
		revision: value.revision,
		folders: value.folders.map(decodeFolder),
		placement: decodePlacement(value.placement)
	});
}
/** Null: the host has no Library folders. */
function decodeOptionalLibraryFoldersSnapshot(value) {
	return value === null ? null : decodeLibraryFoldersSnapshot(value);
}
// packages/contracts/src/ipc-link-account.ts
function isLinkAccountState(value) {
	return value === "disconnected" || value === "pending" || value === "connected" || value === "expired";
}
function isNullableString$1(value) {
	return value === null || isString(value);
}
/** Returns null for a value that is not a Link account status. */
function parseLinkAccountStatus(value) {
	if (!isDynamicRecord(value) || !isLinkAccountState(value.state) || !isNullableString$1(value.email) || !isNullableString$1(value.error)) return null;
	return {
		state: value.state,
		email: value.email,
		error: value.error
	};
}
// packages/contracts/src/team-protocol/machine-resources-v1.ts
var MACHINE_RESOURCES_ROUTES = {
	metrics: "/v1/admin/host/machine/metrics",
	alerts: "/v1/admin/host/machine/alerts",
	updateAlerts: "/v1/admin/host/machine/alerts/update"
};
MACHINE_RESOURCES_ROUTES.metrics, MACHINE_RESOURCES_ROUTES.alerts, MACHINE_RESOURCES_ROUTES.updateAlerts;
// packages/contracts/src/ipc-machine-resources.ts
var isCount$1 = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
var isNullableCount = (value) => value === null || isCount$1(value);
var isLevel$1 = (value) => isCount$1(value) && value >= 50 && value <= 99;
function decodeMachineMetrics(value) {
	if (!isDynamicRecord(value) || !isNullableCount(value.diskUsedBytes) || !isNullableCount(value.diskFreeBytes) || !isNullableCount(value.diskTotalBytes) || !isNullableCount(value.memoryAvailableBytes) || !isNullableCount(value.memoryTotalBytes) || !(value.cpuPercent === null || isCount$1(value.cpuPercent) && value.cpuPercent <= 100) || !isCount$1(value.cpuMillicores) || !isString(value.checkedAt) || value.checkedAt.length > 64) throw new Error("Invalid machine metrics.");
	return {
		diskUsedBytes: value.diskUsedBytes,
		diskFreeBytes: value.diskFreeBytes,
		diskTotalBytes: value.diskTotalBytes,
		memoryAvailableBytes: value.memoryAvailableBytes,
		memoryTotalBytes: value.memoryTotalBytes,
		cpuPercent: value.cpuPercent,
		cpuMillicores: value.cpuMillicores,
		checkedAt: value.checkedAt
	};
}
/** A remote host without `machine-resources-v1` answers null, and Storage shows no machine part. */
function decodeOptionalMachineMetrics(value) {
	return value === null ? null : decodeMachineMetrics(value);
}
/** Fails closed on a level outside the range a host accepts, from a renderer or from a host. */
function decodeMachineAlertSettings(value) {
	if (!isDynamicRecord(value) || !isLevel$1(value.diskPercent) || !isLevel$1(value.memoryPercent) || !isLevel$1(value.cpuPercent) || !(value.responsibleMemberId === null || isString(value.responsibleMemberId) && value.responsibleMemberId.length > 0 && value.responsibleMemberId.length <= 128)) throw new Error("Invalid machine alert settings.");
	return {
		diskPercent: value.diskPercent,
		memoryPercent: value.memoryPercent,
		cpuPercent: value.cpuPercent,
		responsibleMemberId: value.responsibleMemberId
	};
}
// packages/contracts/src/ipc-mcp-access.ts
/** What a member can do with one MCP server. Each level includes the levels before it. */
var MCP_ACCESS_LEVELS = [
	"none",
	"use",
	"manage"
];
var SERVER_LIMIT = 1e3;
var AGENT_LIMIT$1 = 1e3;
var ROLE_LIMIT = 100;
function isRevision$1(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function isLevels(value, maximum) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	return entries.length <= maximum && entries.every(([id, level]) => isIdentifier(id) && isOneOf$1(MCP_ACCESS_LEVELS, level));
}
function isAgents(value) {
	return value === null || Array.isArray(value) && value.length <= AGENT_LIMIT$1 && value.every(isIdentifier);
}
function isAccess(value) {
	return isDynamicRecord(value) && Object.keys(value).every((key) => key === "agents" || key === "everyone" || key === "roles") && isAgents(value.agents) && isOneOf$1(MCP_ACCESS_LEVELS, value.everyone) && isLevels(value.roles, ROLE_LIMIT);
}
/** A copy that names each agent once. */
function copyMcpServerAccess(access) {
	return {
		agents: access.agents === null ? null : [...new Set(access.agents)],
		everyone: access.everyone,
		roles: { ...access.roles }
	};
}
function isServers(value) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	return entries.length <= SERVER_LIMIT && entries.every(([id, access]) => isIdentifier(id) && isAccess(access));
}
/** On the wire the route codec has already checked the fields; this fails closed on anything else. */
function decodeMcpAccessSnapshot(value) {
	if (!isDynamicRecord(value) || !isRevision$1(value.revision) || !isLevels(value.mine, SERVER_LIMIT) || value.servers !== void 0 && !isServers(value.servers)) throw new Error("Invalid MCP access.");
	return {
		revision: value.revision,
		mine: { ...value.mine },
		...value.servers === void 0 ? {} : { servers: Object.fromEntries(Object.entries(value.servers).map(([id, access]) => [id, copyMcpServerAccess(access)])) }
	};
}
function isMessagePinner(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.kind === "agent") return isIdentifier(value.agentId);
	return value.kind === "person" && (value.sender === null || isConversationMessageSender(value.sender));
}
function isPinnedMessage(value) {
	return isDynamicRecord(value) && isIdentifier(value.messageId) && (value.taskId === null || isIdentifier(value.taskId)) && (value.threadTitle === null || isBoundedString(value.threadTitle, 120)) && isBoundedString(value.pinnedAt, 160) && isMessagePinner(value.pinnedBy) && (value.author === "user" || value.author === "agent") && (value.sender === null || isConversationMessageSender(value.sender)) && (value.senderAgentId === null || isIdentifier(value.senderAgentId)) && isBoundedString(value.createdAt, 160) && isBoundedString(value.text, 1e3);
}
function isPinnedMessagesSnapshot(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && Array.isArray(value.pins) && value.pins.length <= 200 && value.pins.every(isPinnedMessage);
}
// packages/contracts/src/ipc-messaging.ts
var MESSAGING_PLATFORMS = [
	"slack",
	"discord",
	"telegram",
	"whatsapp"
];
var MESSAGING_CONNECTION_STATES = [
	"connecting",
	"connected",
	"reconnecting",
	"paused",
	"invalid_token",
	"missing_scope",
	"rate_limited",
	"secret_storage_unavailable",
	"error",
	"relay_unavailable",
	"removed",
	"not_linked"
];
var MESSAGING_CREDENTIAL_STATES = [
	"missing",
	"saved",
	"unreadable"
];
var MESSAGING_LIMITS = {
	name: 256,
	scope: 64,
	scopes: 32,
	connections: 32,
	/** The roles one Discord server can allow. */
	allowedRoles: 50,
	/** The contacts and groups one WhatsApp number can allow. */
	allowedSenders: 200,
	/** The WhatsApp pairing requests that wait at one time. */
	pendingRequests: 3,
	/** The WhatsApp groups that a linked number lists. */
	groups: 500,
	/** Discord's own limit of roles in a server. */
	roles: 250,
	roleName: 100
};
function isScopeList(value) {
	return Array.isArray(value) && value.length <= MESSAGING_LIMITS.scopes && value.every((scope) => isBoundedString(scope, MESSAGING_LIMITS.scope));
}
function isMessagingConnection(value) {
	return isDynamicRecord(value) && isIdentifier(value.workspaceId) && isOneOf$1(MESSAGING_PLATFORMS, value.platform) && isBoolean(value.enabled) && isOneOf$1(MESSAGING_CONNECTION_STATES, value.state) && isBoundedString(value.workspaceName, MESSAGING_LIMITS.name) && isNullableBoundedString(value.botUserId, MESSAGING_LIMITS.name) && isScopeList(value.missingScopes) && isNullableBoundedString(value.retryAt, 64) && isOneOf$1(MESSAGING_CREDENTIAL_STATES, value.credentials) && (value.orchestratorAgentId === null || isIdentifier(value.orchestratorAgentId));
}
function isMessagingOverview(value) {
	return isDynamicRecord(value) && Array.isArray(value.connections) && value.connections.length <= MESSAGING_LIMITS.connections && value.connections.every(isMessagingConnection);
}
function isAddMessagingOrchestratorResult(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && (value.sectionId === null || isIdentifier(value.sectionId));
}
/** One connection per chat, so a host has as many as the account service links to it. */
function isTelegramOverview(value) {
	return isDynamicRecord(value) && Array.isArray(value.connections) && value.connections.length <= 64 && value.connections.every(isMessagingConnection);
}
var ROLE_ID = /^[0-9]{1,24}$/u;
function isMessagingRole(value) {
	return isDynamicRecord(value) && typeof value.id === "string" && ROLE_ID.test(value.id) && isBoundedString(value.name, MESSAGING_LIMITS.roleName);
}
function isRoleList(value, limit) {
	return Array.isArray(value) && value.length <= limit && value.every(isMessagingRole);
}
function isDiscordAccess(value) {
	return isDynamicRecord(value) && isRoleList(value.allowedRoles, MESSAGING_LIMITS.allowedRoles);
}
function isDiscordRoleList(value) {
	return isDynamicRecord(value) && isRoleList(value.roles, MESSAGING_LIMITS.roles);
}
var WHATSAPP_NUMBER = /^[0-9]{5,20}$/u;
var WHATSAPP_GROUP = /^[0-9-]{5,64}@g\.us$/u;
var WHATSAPP_CODE = /^[A-Z0-9]{6}$/u;
var PAIRING_CODE = /^[A-Z0-9]{8}$/u;
function isWhatsAppSender(value) {
	return isDynamicRecord(value) && typeof value.id === "string" && (value.kind === "contact" ? WHATSAPP_NUMBER.test(value.id) : value.kind === "group" && WHATSAPP_GROUP.test(value.id)) && isBoundedString(value.name, MESSAGING_LIMITS.name);
}
function isWhatsAppPairingRequest(value) {
	return isDynamicRecord(value) && typeof value.code === "string" && WHATSAPP_CODE.test(value.code) && typeof value.senderId === "string" && WHATSAPP_NUMBER.test(value.senderId) && isBoundedString(value.name, MESSAGING_LIMITS.name) && isBoundedString(value.expiresAt, 64);
}
function isWhatsAppAccount(value) {
	return isDynamicRecord(value) && isIdentifier(value.workspaceId) && isBoolean(value.ownNumber) && (value.workingMessage === void 0 || isBoolean(value.workingMessage)) && (value.statusReactions === void 0 || isBoolean(value.statusReactions)) && Array.isArray(value.allowedSenders) && value.allowedSenders.length <= MESSAGING_LIMITS.allowedSenders && value.allowedSenders.every(isWhatsAppSender) && Array.isArray(value.pendingRequests) && value.pendingRequests.length <= MESSAGING_LIMITS.pendingRequests && value.pendingRequests.every(isWhatsAppPairingRequest);
}
function isWhatsAppOverview(value) {
	return isMessagingOverview(value) && isDynamicRecord(value) && Array.isArray(value.accounts) && value.accounts.length <= MESSAGING_LIMITS.connections && value.accounts.every(isWhatsAppAccount);
}
function isWhatsAppLinkState(value) {
	return isDynamicRecord(value) && isOneOf$1([
		"idle",
		"waiting",
		"linked",
		"failed"
	], value.status) && isNullableBoundedString(value.qr, 1024) && (value.code === null || typeof value.code === "string" && PAIRING_CODE.test(value.code)) && (value.workspaceId === null || isIdentifier(value.workspaceId)) && (value.error === null || isOneOf$1(WHATSAPP_LINK_ERRORS, value.error));
}
var WHATSAPP_LINK_ERRORS = [
	"timeout",
	"refused",
	"busy",
	"unavailable"
];
function isWhatsAppGroupList(value) {
	return isDynamicRecord(value) && Array.isArray(value.groups) && value.groups.length <= MESSAGING_LIMITS.groups && value.groups.every((group) => isDynamicRecord(group) && typeof group.id === "string" && WHATSAPP_GROUP.test(group.id) && isBoundedString(group.name, MESSAGING_LIMITS.name));
}
function isModelIdList(value) {
	return Array.isArray(value) && value.length <= 1e4 && value.every(isAgentModel);
}
function isProviderModelEntry(value) {
	return isDynamicRecord(value) && isAgentModel(value.id) && isBoundedString(value.name, INPUT_LIMITS.modelName);
}
function decodeProviderModelVisibility(value) {
	if (!isDynamicRecord(value) || !isAgentProviderRef(value.provider) || !Array.isArray(value.models) || value.models.length > 1e4 || !value.models.every(isProviderModelEntry) || !isModelIdList(value.shown) || !isBoolean(value.changed)) throw new Error("Invalid model list.");
	return {
		provider: value.provider,
		models: value.models.map((model) => ({
			id: model.id,
			name: model.name
		})),
		shown: value.shown,
		changed: value.changed
	};
}
// packages/contracts/src/ipc-onepassword-connector.ts
function isOnePasswordConnectorState(value) {
	return value === "disconnected" || value === "connecting" || value === "choose-account" || value === "connected";
}
function isOnePasswordCliState(value) {
	return value === "checking" || value === "missing" || value === "installing" || value === "ready";
}
function parseOnePasswordAccount(value) {
	if (!isDynamicRecord(value) || !isString(value.id) || !isString(value.label)) return null;
	return {
		id: value.id,
		label: value.label
	};
}
function parseOnePasswordSetup(value) {
	if (!isDynamicRecord(value) || !isOnePasswordCliState(value.cli) || !(value.cliVersion === null || isString(value.cliVersion)) || !isBoolean(value.canInstall) || !(value.appIntegration === null || isBoolean(value.appIntegration))) return null;
	return {
		cli: value.cli,
		cliVersion: value.cliVersion,
		canInstall: value.canInstall,
		appIntegration: value.appIntegration
	};
}
/** Returns null for a value that is not a connector status in the desktop shape. */
function parseOnePasswordConnectorStatus(value) {
	const setup = isDynamicRecord(value) ? parseOnePasswordSetup(value.setup) : null;
	if (!setup || !isDynamicRecord(value) || !isOnePasswordConnectorState(value.state) || !Array.isArray(value.accounts) || !Array.isArray(value.vaultNames) || !value.vaultNames.every(isString) || !(value.loginCount === null || isNumber(value.loginCount)) || !(value.error === null || isString(value.error))) return null;
	const accounts = [];
	for (const item of value.accounts) {
		const account = parseOnePasswordAccount(item);
		if (!account) return null;
		accounts.push(account);
	}
	return {
		state: value.state,
		setup,
		accounts,
		vaultNames: [...value.vaultNames],
		loginCount: value.loginCount,
		error: value.error
	};
}
var ONEPASSWORD_MACHINE_STATES = /* @__PURE__ */ new Set([
	"connected",
	"not-set-up",
	"setting-up",
	"failed",
	"removed",
	"member",
	"offline",
	"needs-update",
	"checking"
]);
function isOnePasswordMachineState(value) {
	return isString(value) && ONEPASSWORD_MACHINE_STATES.has(value);
}
function parseOnePasswordMachine(value) {
	if (!isDynamicRecord(value) || !isString(value.serverId) || !isString(value.name) || !isOnePasswordMachineState(value.state) || !(value.loginCount === null || isNumber(value.loginCount)) || !(value.serviceAccountName === null || isString(value.serviceAccountName)) || !(value.error === null || isString(value.error))) return null;
	return {
		serverId: value.serverId,
		name: value.name,
		state: value.state,
		loginCount: value.loginCount,
		serviceAccountName: value.serviceAccountName,
		error: value.error
	};
}
/** Returns null for a value that is not a machine list. */
function parseOnePasswordMachines(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.automatic) || !Array.isArray(value.machines)) return null;
	const machines = [];
	for (const item of value.machines) {
		const machine = parseOnePasswordMachine(item);
		if (!machine) return null;
		machines.push(machine);
	}
	return {
		automatic: value.automatic,
		machines
	};
}
// packages/contracts/src/ipc-password-managers.ts
/**
* The password managers that the shared engine connects. Each id is also its Marketplace app id
* (`CONNECTOR_IDS`). 1Password and Bitwarden keep their own panels and contracts as well; the engine
* gives every manager the same status, so a new manager needs a driver and a descriptor only.
*/
var PASSWORD_MANAGER_IDS = [
	"onepassword",
	"bitwarden",
	"protonpass",
	"keeper"
];
var PASSWORD_MANAGER_STATES = [
	"disconnected",
	"signing-in",
	"connected",
	"failed"
];
/**
* The step of a connection while the state is `signing-in`. `browser` and `extra-password` belong to a
* `browser` connection. `two-factor` and `device-approval` belong to an `account` connection: the host
* waits for a code, which `code` answers. In `device-approval`, the host has also sent an approval
* request by email and to the user's other devices, so `code` can also be empty: the host then checks
* the approval again.
*/
var PASSWORD_MANAGER_STEPS = [
	"browser",
	"extra-password",
	"setup",
	"two-factor",
	"device-approval"
];
/**
* How the user can connect a manager: a sign-in that the host runs in the user's browser (`browser`),
* an access key that the user made (`key`), or the account's email and master password, which the
* host gives to the manager's CLI once (`account`).
*/
var PASSWORD_MANAGER_METHODS = [
	"browser",
	"key",
	"account"
];
/**
* Why the last connection failed, when the panel shows more than the sentence in `error`:
* `plan` — the account's plan does not allow the manager's CLI;
* `expired` — the host's access key expired, so the user connects again;
* `extra-password` — the extra password was not correct, and the host asks again;
* `code` — the two-factor or approval code was not correct, and the host asks again.
*/
var PASSWORD_MANAGER_ERROR_CODES = [
	"plan",
	"expired",
	"extra-password",
	"code"
];
function isPasswordManagerId(value) {
	return isOneOf$1(PASSWORD_MANAGER_IDS, value);
}
function known(choices, value) {
	return isOneOf$1(choices, value) ? value : null;
}
function nullableString$1(value) {
	return value === null || isString(value);
}
function nullableCount(value) {
	return value === null || typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
/**
* One status from main or from a host (`password-managers-v1`). Returns null for a manager that this
* build does not know. A state that it does not know shows as not connected, and an unknown step,
* method or error code is left out. Throws for a value that is not a status.
*/
function decodePasswordManagerStatus(value) {
	if (!isDynamicRecord(value) || !isString(value.manager) || !isString(value.state) || !nullableString$1(value.step) || !Array.isArray(value.methods) || !nullableString$1(value.signInUrl) || !Array.isArray(value.vaultNames) || !value.vaultNames.every(isString) || !nullableCount(value.loginCount) || !nullableCount(value.expiresAt) || !nullableString$1(value.error) || !nullableString$1(value.errorCode)) throw new Error("Invalid password manager status.");
	if (!isPasswordManagerId(value.manager)) return null;
	const state = known(PASSWORD_MANAGER_STATES, value.state) ?? "disconnected";
	return {
		manager: value.manager,
		state,
		step: state === "signing-in" ? known(PASSWORD_MANAGER_STEPS, value.step) : null,
		methods: value.methods.flatMap((method) => known(PASSWORD_MANAGER_METHODS, method) ?? []),
		signInUrl: state === "signing-in" ? value.signInUrl : null,
		vaultNames: value.vaultNames,
		loginCount: value.loginCount,
		expiresAt: value.expiresAt,
		error: value.error,
		errorCode: known(PASSWORD_MANAGER_ERROR_CODES, value.errorCode)
	};
}
// packages/contracts/src/ipc-prompt-cache.ts
/**
* How long a server asks the provider to keep the prompt cache of its agents (`prompt-cache-ttl-v1`),
* as the desktop main process, the preload and the browser client read it. On the wire the route
* codec has already checked the field; this gives it its IPC type and fails closed on anything else.
*/
/**
* `1h` asks Claude Code for a one-hour cache, also for subagents and for a subscription on extra
* usage. `5m` leaves Claude Code's own choice: five minutes with an API key, one hour for the main
* thread of a Claude subscription within its limits.
*/
var PROMPT_CACHE_TTLS = ["5m", "1h"];
function isPromptCacheTtl(value) {
	return isOneOf$1(PROMPT_CACHE_TTLS, value);
}
function decodePromptCacheTtlSetting(value) {
	if (!isDynamicRecord(value) || !isPromptCacheTtl(value.ttl)) throw new Error("Invalid prompt cache time.");
	return { ttl: value.ttl };
}
// packages/contracts/src/team-protocol/provider-accounts-v1.ts
var PROVIDER_ACCOUNTS_ROUTES = {
	list: "/v1/admin/providers/accounts/list",
	usage: "/v1/admin/providers/accounts/usage",
	signInStart: "/v1/admin/providers/accounts/sign-in/start",
	signInStatus: "/v1/admin/providers/accounts/sign-in/status",
	signInCancel: "/v1/admin/providers/accounts/sign-in/cancel",
	rename: "/v1/admin/providers/accounts/rename",
	remove: "/v1/admin/providers/accounts/remove",
	agent: "/v1/admin/providers/accounts/agent"
};
PROVIDER_ACCOUNTS_ROUTES.list, PROVIDER_ACCOUNTS_ROUTES.usage, PROVIDER_ACCOUNTS_ROUTES.signInStart, PROVIDER_ACCOUNTS_ROUTES.signInStatus, PROVIDER_ACCOUNTS_ROUTES.signInCancel, PROVIDER_ACCOUNTS_ROUTES.rename, PROVIDER_ACCOUNTS_ROUTES.remove, PROVIDER_ACCOUNTS_ROUTES.agent;
// packages/contracts/src/team-protocol/provider-host-sign-in-v1.ts
var PROVIDER_HOST_SIGN_IN_ROUTES = {
	start: "/v1/admin/providers/host-sign-in/start",
	status: "/v1/admin/providers/host-sign-in/status",
	cancel: "/v1/admin/providers/host-sign-in/cancel"
};
PROVIDER_HOST_SIGN_IN_ROUTES.start, PROVIDER_HOST_SIGN_IN_ROUTES.status, PROVIDER_HOST_SIGN_IN_ROUTES.cancel;
// packages/contracts/src/ipc-provider-admin.ts
/**
* The replies of a host's `providers-v1` to `providers-v4` and `provider-host-sign-in-v1` routes, as the
* desktop main process and the browser client both read them. The route codec has already checked
* their fields; these give them their IPC types and fail closed on anything else.
*/
/** Each URL becomes a link the admin opens, so it is held to https here as well. */
function decodeProviderCodeLoginStart$1(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid code login.");
	if (value.kind === "connected") return { kind: "connected" };
	if (!isHttpsUrl(value.verificationUrl) || !isNumber(value.expiresAt)) throw new Error("Invalid code login.");
	if (value.kind === "paste" || value.kind === "link") return {
		kind: value.kind,
		verificationUrl: value.verificationUrl,
		expiresAt: value.expiresAt
	};
	if (value.kind !== "code" || !isString(value.userCode) || value.verificationUrlComplete !== void 0 && !isHttpsUrl(value.verificationUrlComplete)) throw new Error("Invalid code login.");
	return {
		kind: "code",
		userCode: value.userCode,
		verificationUrl: value.verificationUrl,
		...value.verificationUrlComplete === void 0 ? {} : { verificationUrlComplete: value.verificationUrlComplete },
		expiresAt: value.expiresAt
	};
}
/** A started code sign-in of an account (`provider-account-code-v1`). */
function decodeProviderAccountCodeLoginStart(value) {
	if (!isDynamicRecord(value) || !isProviderAccountId(value.accountId)) throw new Error("Invalid code login.");
	return {
		accountId: value.accountId,
		start: decodeProviderCodeLoginStart$1(value.start)
	};
}
function decodeProviderAccountCodeLoginStatus(value) {
	const invalid = () => /* @__PURE__ */ new Error("Invalid sign-in response.");
	if (!isDynamicRecord(value)) throw invalid();
	if (value.result === null) return { result: null };
	if (!isDynamicRecord(value.result) || !isNullableBoundedString(value.result.error, 2e3)) throw invalid();
	return { result: { error: value.result.error } };
}
function decodeProviderHostSignInStatus(value) {
	const invalid = () => /* @__PURE__ */ new Error("Invalid sign-in response.");
	if (!isDynamicRecord(value) || value.tabId !== null && !isBoundedString(value.tabId, INPUT_LIMITS.identifier)) throw invalid();
	if (value.result === null) return {
		tabId: value.tabId,
		result: null
	};
	if (!isDynamicRecord(value.result) || !isNullableBoundedString(value.result.error, 2e3)) throw invalid();
	return {
		tabId: value.tabId,
		result: { error: value.result.error }
	};
}
/**
* The `accounts` of a `provider-usage-reset-v1` list, and the IPC answer. A provider this client
* does not know is left out, as the host's status leaves it out.
*/
function decodeProviderUsageResets(value) {
	const invalid = () => /* @__PURE__ */ new Error("Invalid provider usage resets.");
	if (!Array.isArray(value)) throw invalid();
	return value.flatMap((row) => {
		if (!isDynamicRecord(row) || !isProviderAccountId(row.accountId) || !isNumber(row.available) || !Number.isInteger(row.available) || row.available < 0) throw invalid();
		return isAgentProvider(row.provider) ? [{
			provider: row.provider,
			accountId: row.accountId,
			available: row.available
		}] : [];
	});
}
/** The `outcome` of a `provider-usage-reset-v1` consume, and the IPC answer. */
function decodeProviderUsageResetOutcome(value) {
	if (!isOneOf$1(PROVIDER_USAGE_RESET_OUTCOMES, value)) throw new Error("Invalid provider usage reset.");
	return value;
}
function decodeProviderRelaySignInStatus(value) {
	const invalid = () => /* @__PURE__ */ new Error("Invalid sign-in response.");
	if (!isDynamicRecord(value)) throw invalid();
	const page = decodeMcpSignInRelayPage(value.page ?? null);
	if (value.result === null) return {
		page,
		result: null
	};
	if (!isDynamicRecord(value.result) || !isNullableBoundedString(value.result.error, 2e3)) throw invalid();
	return {
		page,
		result: { error: value.result.error }
	};
}
// packages/contracts/src/ipc-provider-detection.ts
var PROVIDER_DETECTION_LIMITS = {
	/** Extra addresses, and extra folders, in the detection settings. */
	entries: 16,
	entryLength: 2048,
	/** Detection keys that the user hid. */
	hidden: 64,
	/** Models that one list request can return. A longer list is cut, not refused. */
	models: 256
};
function isDetectedModel(value) {
	return isDynamicRecord(value) && isBoundedString(value.id, INPUT_LIMITS.identifier) && value.id.length > 0 && (value.inputs === void 0 || isCustomProviderInputs(value.inputs)) && (value.contextWindow === void 0 || isCustomProviderContextWindow(value.contextWindow)) && (value.maxOutput === void 0 || value.contextWindow !== void 0 && isCustomProviderMaxOutput(value.maxOutput)) && (value.reasoningEfforts === void 0 || isCustomProviderReasoningEfforts(value.reasoningEfforts));
}
function isDetectedModels(value) {
	return Array.isArray(value) && value.length <= PROVIDER_DETECTION_LIMITS.models && value.every(isDetectedModel);
}
/** Fails closed like `isCustomProviderSummary`: a row with a key or headers is refused. */
function isDetectedModelServer(value) {
	return isDynamicRecord(value) && !("apiKey" in value) && !("headers" in value) && isNewCustomProviderId(value.id) && isBoundedString(value.name, INPUT_LIMITS.agentName) && isBoundedString(value.baseUrl, CUSTOM_PROVIDER_LIMITS.baseUrl) && isDetectedModels(value.models);
}
function isDiscoverModelsResult(value) {
	return isDynamicRecord(value) && isDetectedModels(value.models);
}
function isEntryList(value, limit) {
	return Array.isArray(value) && value.length <= limit && value.every((entry) => isBoundedString(entry, PROVIDER_DETECTION_LIMITS.entryLength));
}
function isProviderDetectionSettings(value) {
	return isDynamicRecord(value) && isBoolean(value.enabled) && isEntryList(value.addresses, PROVIDER_DETECTION_LIMITS.entries) && isEntryList(value.folders, PROVIDER_DETECTION_LIMITS.entries) && isEntryList(value.hiddenIds, PROVIDER_DETECTION_LIMITS.hidden);
}
// packages/contracts/src/ipc-provider-environment.ts
/** The providers whose processes take the variables. */
var PROVIDER_ENVIRONMENT_PROVIDERS = [
	"claude",
	"codex",
	"antigravity"
];
function isProviderEnvironmentProvider(value) {
	return isOneOf$1(PROVIDER_ENVIRONMENT_PROVIDERS, value);
}
var PROVIDER_ENVIRONMENT_LIMITS = {
	variables: 32,
	name: 128,
	value: 8192
};
/**
* The names that OpenBot sets for each process of the provider: the home folder of an account, the
* marker that finds leftover processes, and the CPU limit of a server. A variable cannot replace them.
*/
var COMMON_RESERVED = [
	"PATH",
	"HOME",
	"NODE_OPTIONS",
	"OPENBOT_AGENT_PROCESS"
];
[...COMMON_RESERVED], [...COMMON_RESERVED], [...COMMON_RESERVED];
function isVariable(value) {
	return isDynamicRecord(value) && isString(value.name) && isString(value.value) && typeof value.sensitive === "boolean" && typeof value.stored === "boolean";
}
function decodeProviderEnvironment(value) {
	if (!isDynamicRecord(value) || !isProviderEnvironmentProvider(value.provider) || !Array.isArray(value.variables) || value.variables.length > PROVIDER_ENVIRONMENT_LIMITS.variables) throw new Error("Invalid provider environment.");
	const variables = [];
	for (const variable of value.variables) {
		if (!isVariable(variable)) throw new Error("Invalid provider environment.");
		variables.push({
			name: variable.name,
			value: variable.value,
			sensitive: variable.sensitive,
			stored: variable.stored
		});
	}
	return {
		provider: value.provider,
		variables
	};
}
// packages/contracts/src/ipc-remote-computer.ts
function decodeServer$1(value) {
	if (!isDynamicRecord(value) || !isString(value.serverId) || !isString(value.serverName) || typeof value.enabled !== "boolean" || typeof value.supported !== "boolean" || typeof value.connected !== "boolean" || typeof value.terminalSupported !== "boolean" || typeof value.terminalEnabled !== "boolean") throw new Error("Invalid remote computer server.");
	return {
		serverId: value.serverId,
		serverName: value.serverName,
		enabled: value.enabled,
		supported: value.supported,
		connected: value.connected,
		terminalSupported: value.terminalSupported,
		terminalEnabled: value.terminalEnabled
	};
}
function decodeRemoteComputerServers(value) {
	if (!Array.isArray(value)) throw new Error("Invalid remote computer servers.");
	return value.map(decodeServer$1);
}
function decodeRemoteComputerSessions(value) {
	if (!Array.isArray(value)) throw new Error("Invalid remote computer sessions.");
	return value.map((session) => {
		if (!isDynamicRecord(session) || !isString(session.serverId) || !isString(session.serverName) || typeof session.startedAt !== "number" || !Number.isFinite(session.startedAt) || typeof session.busy !== "boolean") throw new Error("Invalid remote computer session.");
		return {
			serverId: session.serverId,
			serverName: session.serverName,
			startedAt: session.startedAt,
			busy: session.busy
		};
	});
}
// packages/contracts/src/ipc-remote-desktop-setup.ts
var REMOTE_DESKTOP_CHECK_STATES = [
	"not-checked",
	"checking",
	"allowed",
	"blocked",
	"unavailable",
	"failed"
];
function isRemoteDesktopSetupStatus(value) {
	return isDynamicRecord(value) && isOneOf$1([
		"darwin",
		"win32",
		"linux"
	], value.platform) && typeof value.hostName === "string" && value.hostName.length <= 255 && typeof value.username === "string" && value.username.length <= 255 && (value.checkedAt === null || typeof value.checkedAt === "string" && value.checkedAt.length <= 40 && Number.isFinite(Date.parse(value.checkedAt))) && [
		value.screenRecording,
		value.accessibility,
		value.service,
		value.displays,
		value.guiSession
	].every((state) => isOneOf$1(REMOTE_DESKTOP_CHECK_STATES, state)) && typeof value.restartRequired === "boolean" && typeof value.activeSessions === "number" && Number.isSafeInteger(value.activeSessions) && value.activeSessions >= 0 && (value.message === null || typeof value.message === "string" && value.message.length <= 1e3);
}
function isRemoteDesktopTestStatus(value) {
	return isDynamicRecord(value) && typeof value.active === "boolean" && typeof value.mouse === "boolean" && typeof value.keyboard === "boolean" && typeof value.code === "string" && /^(?:[0-9]{4})?$/u.test(value.code);
}
// packages/contracts/src/ipc-remote-sessions.ts
/**
* How devices that connect to this computer send chats and files. `openbot` uses a direct path when
* one works and the OpenBot relay when it does not. `private` uses only a local network or a
* Tailscale tailnet: sign-in and connection setup still go through OpenBot, but chats and files do not.
*/
var REMOTE_NETWORK_ROUTES = ["openbot", "private"];
function isRemoteNetworkRoute(value) {
	return isOneOf$1(REMOTE_NETWORK_ROUTES, value);
}
function decodeRoomsListeningSetting(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.agents) || value.agents.length > 500) throw new Error("Invalid Rooms listening setting.");
	return { agents: value.agents.map((agent) => {
		if (!isDynamicRecord(agent) || !isIdentifier(agent.id) || !isBoundedString(agent.name, 200) || !isBoolean(agent.listening) || !isBoolean(agent.roomsConnected)) throw new Error("Invalid Rooms listening agent.");
		return {
			id: agent.id,
			name: agent.name,
			listening: agent.listening,
			roomsConnected: agent.roomsConnected
		};
	}) };
}
// packages/contracts/src/ipc-routine-flows.ts
/**
* Routine flows: what happens after an agent routine's own agent answers. A link hands that answer
* on to another agent, inside one routine; each agent's part of one run is a step. These IPC types
* never cross the Team API: the frozen `routine-flows-v1` codec carries a canvas to a joined client.
*/
var ROUTINE_FLOW_STEP_STATUSES = [
	"running",
	"succeeded",
	"failed",
	"skipped",
	"cancelled"
];
function isRoutineFlowNodeKey(value) {
	if (!isString(value)) return false;
	const [kind, id, ...rest] = value.split(":");
	return rest.length === 0 && (kind === "agent" || kind === "routine") && isIdentifier(id);
}
function isCoordinate$1(value) {
	return isFiniteNumber(value) && Math.abs(value) <= 1e6;
}
function isRoutineFlowLink(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.routineId) && isIdentifier(value.fromAgentId) && isIdentifier(value.toAgentId) && isBoundedString(value.instruction, INPUT_LIMITS.routineInstruction) && isString(value.createdAt);
}
function isRoutineFlowStep(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.runId) && isIdentifier(value.agentId) && (value.deliveryId === null || isIdentifier(value.deliveryId)) && isString(value.input) && (value.output === null || isString(value.output)) && isOneOf$1(ROUTINE_FLOW_STEP_STATUSES, value.status) && (value.error === null || isString(value.error)) && isString(value.createdAt) && isString(value.updatedAt);
}
function isRoutineFlowPosition(value) {
	return isDynamicRecord(value) && isRoutineFlowNodeKey(value.nodeKey) && isCoordinate$1(value.x) && isCoordinate$1(value.y);
}
function isRoutineFlowRoutineInfo(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.agentId) && isString(value.name) && isString(value.instruction) && isBoolean(value.active) && isString(value.timezone) && isEventRoutineTrigger(value.trigger) && (value.limitPolicy === void 0 || value.limitPolicy === "wait" || value.limitPolicy === "skip") && (value.missedPolicy === void 0 || isOneOf$1(ROUTINE_MISSED_POLICIES, value.missedPolicy)) && isString(value.createdAt) && isString(value.updatedAt);
}
function isRoutineFlowRoutine(value) {
	return isDynamicRecord(value) && isRoutineFlowRoutineInfo(value.routine) && Array.isArray(value.recentRuns) && value.recentRuns.every(isRoutineRun) && Array.isArray(value.upcomingRuns) && value.upcomingRuns.every(isString) && Array.isArray(value.steps) && value.steps.every(isRoutineFlowStep);
}
function isRoutineFlowCanvas(value) {
	return isDynamicRecord(value) && isIdentifier(value.agentId) && Array.isArray(value.routines) && value.routines.every(isRoutineFlowRoutine) && Array.isArray(value.links) && value.links.every(isRoutineFlowLink) && Array.isArray(value.positions) && value.positions.every(isRoutineFlowPosition) && Array.isArray(value.placedAgentIds) && value.placedAgentIds.every(isIdentifier);
}
// packages/contracts/src/ipc-routine-results.ts
/**
* Routine results: the answer of an agent routine's run, sent on to a messaging place outside OpenBot.
* Whether the answer reached the place is the delivery's status, not the run's: a run that succeeded
* keeps that status when its delivery fails. Only this computer's host keeps a destination. An owner or
* admin of a joined server reads the connections and sets a destination through `routine-results-v1`;
* the deliveries never cross the Team API.
*/
/**
* - `pending` waits to try again: the connection does not run now.
* - `sending` is on its way.
* - `sent` reached the place.
* - `failed` did not reach the place, and nothing of it was posted.
* - `uncertain` failed or stopped during the post: a part of a long answer can be in the place.
*/
var ROUTINE_RESULT_DELIVERY_STATUSES = [
	"pending",
	"sending",
	"sent",
	"failed",
	"uncertain"
];
/**
* - `expired`: the connection did not run for a day.
* - `connection-gone`: the connection was removed or turned off.
* - `refused`: the connection cannot post in that place.
* - `send-failed`: the platform refused or did not answer the post.
* - `restart`: OpenBot stopped during the post.
* - `stopped`: the user stopped sending to a place before the answer went.
*/
var ROUTINE_RESULT_DELIVERY_REASONS = [
	"expired",
	"connection-gone",
	"refused",
	"send-failed",
	"restart",
	"stopped"
];
function isPlaceName(value) {
	return isBoundedString(value, MESSAGING_LIMITS.name);
}
function isRoutineResultDestination(value) {
	return isDynamicRecord(value) && isIdentifier(value.connectionId) && isOneOf$1(MESSAGING_PLATFORMS, value.platform) && isPlaceName(value.connectionName) && isIdentifier(value.placeId) && isPlaceName(value.placeName);
}
function isNullableRoutineResultDestination(value) {
	return value === null || isRoutineResultDestination(value);
}
function isRoutineResultPlace(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isPlaceName(value.name);
}
function isRoutineResultConnectionOption(value) {
	return isDynamicRecord(value) && isIdentifier(value.connectionId) && isOneOf$1(MESSAGING_PLATFORMS, value.platform) && isPlaceName(value.connectionName) && Array.isArray(value.places) && value.places.every(isRoutineResultPlace) && isBoolean(value.placesFailed);
}
function isRoutineResultConnectionOptions(value) {
	return Array.isArray(value) && value.every(isRoutineResultConnectionOption);
}
function isRoutineResultDelivery(value) {
	return isDynamicRecord(value) && isIdentifier(value.runId) && isOneOf$1(ROUTINE_RESULT_DELIVERY_STATUSES, value.status) && (value.reason === null || isOneOf$1(ROUTINE_RESULT_DELIVERY_REASONS, value.reason)) && isNumber(value.attempts) && isRoutineResultDestination(value.destination) && isString(value.updatedAt) && (value.sentAt === null || isString(value.sentAt));
}
function isRoutineResultDeliveries(value) {
	return Array.isArray(value) && value.every(isRoutineResultDelivery);
}
var NAME_LIMIT = 200;
var TIME_LIMIT = 40;
var SERVER_AUDIT_MEMBER_ROLES = ["admin", "member"];
function isName(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isBoundedString(value.name, NAME_LIMIT);
}
function copyName(name) {
	return {
		id: name.id,
		name: name.name
	};
}
var isMemberRole = (value) => isOneOf$1(SERVER_AUDIT_MEMBER_ROLES, value);
var isLevel = (value) => isOneOf$1(AGENT_ACCESS_LEVELS, value);
/** The change, or null for a kind that this build does not know: a newer host can record more kinds. */
function decodeChange(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid server audit change.");
	switch (value.kind) {
		case "member-joined":
			if (isName(value.member) && isMemberRole(value.role)) return {
				kind: value.kind,
				member: copyName(value.member),
				role: value.role
			};
			break;
		case "member-removed":
			if (isName(value.member)) return {
				kind: value.kind,
				member: copyName(value.member)
			};
			break;
		case "member-role":
			if (isName(value.member) && isMemberRole(value.from) && isMemberRole(value.to)) return {
				kind: value.kind,
				member: copyName(value.member),
				from: value.from,
				to: value.to
			};
			break;
		case "role-created":
		case "role-deleted":
			if (isName(value.role)) return {
				kind: value.kind,
				role: copyName(value.role)
			};
			break;
		case "role-renamed":
			if (isIdentifier(value.roleId) && isBoundedString(value.from, NAME_LIMIT) && isBoundedString(value.to, NAME_LIMIT)) return {
				kind: value.kind,
				roleId: value.roleId,
				from: value.from,
				to: value.to
			};
			break;
		case "role-member":
			if (isName(value.role) && isName(value.member) && typeof value.added === "boolean") return {
				kind: value.kind,
				role: copyName(value.role),
				member: copyName(value.member),
				added: value.added
			};
			break;
		case "agent-level":
			if ((value.role === null || isName(value.role)) && isName(value.agent) && isLevel(value.from) && isLevel(value.to)) return {
				kind: value.kind,
				role: value.role === null ? null : copyName(value.role),
				agent: copyName(value.agent),
				from: value.from,
				to: value.to
			};
			break;
		default: if (typeof value.kind === "string") return null;
	}
	throw new Error("Invalid server audit change.");
}
/**
* On the wire the route codec has already checked the fields; this fails closed on anything else.
* An entry of an unknown kind is left out.
*/
function decodeServerAuditLog(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.entries) || value.entries.length > 500) throw new Error("Invalid server audit log.");
	const entries = [];
	for (const entry of value.entries) {
		if (!isDynamicRecord(entry) || !isIdentifier(entry.id) || !isBoundedString(entry.at, TIME_LIMIT) || Number.isNaN(Date.parse(entry.at)) || entry.actor !== null && !isName(entry.actor)) throw new Error("Invalid server audit log.");
		const change = decodeChange(entry.change);
		if (!change) continue;
		entries.push({
			id: entry.id,
			at: entry.at,
			actor: entry.actor === null ? null : copyName(entry.actor),
			change
		});
	}
	return { entries };
}
// packages/contracts/src/ipc-session-runner.ts
/**
* Whether a URL is a safe independent server origin: `https://` with no credentials, path, query
* or fragment, or `http://127.0.0.1[:port]` for local tests. Anything else is dropped.
*/
function isSafeIndependentServerUrl(value) {
	if (!isString(value)) return false;
	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		return false;
	}
	return parsed.origin === value && (parsed.protocol === "https:" || parsed.protocol === "http:" && parsed.hostname === "127.0.0.1");
}
function isIndependentServer(value) {
	return isDynamicRecord(value) && isString(value.id) && value.id !== "" && isSafeIndependentServerUrl(value.url);
}
var MACHINE_KINDS = ["server", "desktop"];
var MACHINE_TRUSTS = ["strict", "owner-server"];
function isSessionMachineReadiness(value) {
	return isDynamicRecord(value) && typeof value.claude === "boolean" && typeof value.codex === "boolean" && typeof value.github === "boolean";
}
function isSessionMachineLoad(value) {
	return isDynamicRecord(value) && (value.cpuPercent === null || isNumber(value.cpuPercent)) && (value.memoryAvailableBytes === null || isNumber(value.memoryAvailableBytes)) && (value.diskFreeBytes === null || isNumber(value.diskFreeBytes)) && isNumber(value.runningThreads) && isNumber(value.maxThreads);
}
function isSessionMachine(value) {
	return isDynamicRecord(value) && isString(value.id) && isString(value.name) && (value.kind === "home" || value.kind === "computer") && typeof value.online === "boolean" && (value.machineKind === void 0 || isString(value.machineKind) && MACHINE_KINDS.includes(value.machineKind)) && (value.trust === void 0 || isString(value.trust) && MACHINE_TRUSTS.includes(value.trust)) && (value.readiness === void 0 || isSessionMachineReadiness(value.readiness)) && (value.load === void 0 || isSessionMachineLoad(value.load)) && (value.suggestedMachineId === void 0 || isString(value.suggestedMachineId)) && (value.busy === void 0 || typeof value.busy === "boolean");
}
function isSessionMachines(value) {
	return isDynamicRecord(value) && isString(value.agentId) && Array.isArray(value.machines) && value.machines.every(isSessionMachine) && (value.independentServers === void 0 || Array.isArray(value.independentServers) && value.independentServers.every(isIndependentServer));
}
function isAgentSessionPlacements(value) {
	return isDynamicRecord(value) && isString(value.agentId) && (value.chat === null || isString(value.chat)) && Array.isArray(value.threads) && value.threads.every((entry) => isDynamicRecord(entry) && isString(entry.taskId) && isString(entry.runOn));
}
var WORK_MOVES = [
	"moved",
	"not-git",
	"no-remote",
	"failed",
	"none"
];
function isSessionPlacementResult(value) {
	return isDynamicRecord(value) && isString(value.work) && WORK_MOVES.includes(value.work) && (value.branch === null || isString(value.branch));
}
function decodeSessionRunnerServers(value) {
	if (!Array.isArray(value)) throw new Error("Invalid session runner servers.");
	return value.map((server) => {
		if (!isDynamicRecord(server) || !isString(server.serverId) || !isString(server.serverName) || typeof server.enabled !== "boolean" || typeof server.supported !== "boolean" || typeof server.connected !== "boolean") throw new Error("Invalid session runner server.");
		return {
			serverId: server.serverId,
			serverName: server.serverName,
			enabled: server.enabled,
			supported: server.supported,
			connected: server.connected
		};
	});
}
function decodeSessionRunnerSessions(value) {
	if (!Array.isArray(value)) throw new Error("Invalid session runner sessions.");
	return value.map((session) => {
		if (!isDynamicRecord(session) || !isString(session.serverId) || !isString(session.serverName) || !isString(session.sessionKey) || !isString(session.agentName) || !isString(session.title) || !isString(session.provider) || !isString(session.workFolder) || typeof session.startedAt !== "number" || typeof session.busy !== "boolean") throw new Error("Invalid session runner session.");
		return {
			serverId: session.serverId,
			serverName: session.serverName,
			sessionKey: session.sessionKey,
			agentName: session.agentName,
			title: session.title,
			provider: session.provider,
			workFolder: session.workFolder,
			startedAt: session.startedAt,
			busy: session.busy
		};
	});
}
// packages/contracts/src/ipc-shared-tables.ts
function isSharedTable(value) {
	return isDynamicRecord(value) && isBoundedString(value.name, INPUT_LIMITS.sharedTableName) && value.name.length > 0 && isNullableBoundedString(value.ownerAgentId, INPUT_LIMITS.identifier) && (value.rowCount === null || isFiniteNumber(value.rowCount));
}
// packages/contracts/src/ipc-storage.ts
/**
* Storage and files: how much disk space a host uses, where it goes, and the files it keeps. The
* Server settings Storage tab, the agent Files detail and the chat Files panel all read one
* `StorageUsage`, cut to their scope.
*
* A file row is an `AttachmentSummary` with its place and state added, so an attachment converts to
* a row without a second shape. Rows never carry a path: the host resolves a file from its id.
*/
var STORAGE_CATEGORIES = [
	"workspaces",
	"attachments",
	"generated",
	"chats",
	"downloads",
	"caches",
	"runtimes",
	"logs"
];
var STORED_FILE_SOURCES = [
	"attachment",
	"generated",
	"workspace",
	"download"
];
var STORED_FILE_STATUSES = [
	"available",
	"missing",
	"remote",
	"failed"
];
/**
* `channel` is the files of one channel's messages. A joined server answers it only with
* `storage-channel-v1`; the storage-v1 wire does not carry it.
*/
var STORAGE_SCOPES = [
	"host",
	"agent",
	"conversation",
	"channel"
];
/** A host with more rows than this sends the largest ones and sets `truncated`. */
var STORAGE_LIMITS = {
	files: 2e3,
	conversations: 200,
	agents: 500,
	title: 255
};
function invalid(label) {
	throw new Error(`Invalid ${label}.`);
}
function record(value, label) {
	if (!isDynamicRecord(value)) invalid(label);
	return value;
}
function identifier(value, label) {
	if (!isIdentifier(value)) invalid(label);
	return value;
}
function byteCount(value, label) {
	if (!isNumber(value) || !Number.isSafeInteger(value) || value < 0) invalid(label);
	return value;
}
function list$1(value, maximum, decode, label) {
	if (!Array.isArray(value) || value.length > maximum) invalid(label);
	return value.map(decode);
}
function decodeRemovableRuntimes(value) {
	const runtimes = record(value, "removable runtimes");
	const providers = runtimes.providers ?? [];
	if (!Array.isArray(providers) || !providers.every((provider) => isOneOf$1(MANAGED_RUNTIME_PROVIDERS, provider))) invalid("removable runtimes");
	return {
		bytes: byteCount(runtimes.bytes, "removable runtimes"),
		providers
	};
}
function decodeProviderRuntimeDownload(value) {
	const download = record(value, "provider runtime download");
	return {
		bytes: byteCount(download.bytes, "provider runtime download"),
		versions: byteCount(download.versions, "provider runtime download")
	};
}
function decodeBreakdown(value) {
	const entry = record(value, "storage category");
	if (!isOneOf$1(STORAGE_CATEGORIES, entry.category)) invalid("storage category");
	if (!isBoolean(entry.removable)) invalid("storage category");
	return {
		category: entry.category,
		bytes: byteCount(entry.bytes, "storage size"),
		removable: entry.removable
	};
}
function decodeAgentRow(value) {
	const row = record(value, "agent storage");
	return {
		agentId: identifier(row.agentId, "agent storage"),
		bytes: byteCount(row.bytes, "agent storage"),
		fileCount: byteCount(row.fileCount, "agent storage"),
		conversationCount: byteCount(row.conversationCount, "agent storage")
	};
}
function title(value, label) {
	if (!isBoundedString(value, STORAGE_LIMITS.title)) invalid(label);
	return value;
}
function decodeConversationRow(value) {
	const row = record(value, "chat storage");
	return {
		id: identifier(row.id, "chat storage"),
		title: title(row.title, "chat storage"),
		agentId: identifier(row.agentId, "chat storage"),
		bytes: byteCount(row.bytes, "chat storage"),
		fileCount: byteCount(row.fileCount, "chat storage"),
		messageCount: byteCount(row.messageCount, "chat storage")
	};
}
function decodeFileRow(value) {
	const row = record(value, "stored file");
	if (!isAttachmentSummary(row)) invalid("stored file");
	if (!isOneOf$1(STORED_FILE_SOURCES, row.source)) invalid("stored file source");
	if (!isOneOf$1(STORED_FILE_STATUSES, row.status)) invalid("stored file status");
	if (!isBoolean(row.deletable) || !isString(row.createdAt)) invalid("stored file");
	if (row.agentId !== null && !isIdentifier(row.agentId)) invalid("stored file agent");
	if (row.messageId !== null && !isIdentifier(row.messageId)) invalid("stored file message");
	let conversation = null;
	if (row.conversation !== null) {
		const entry = record(row.conversation, "stored file chat");
		conversation = {
			id: identifier(entry.id, "stored file chat"),
			title: title(entry.title, "stored file chat")
		};
	}
	return {
		id: row.id,
		name: row.name,
		size: row.size,
		kind: row.kind,
		mimeType: row.mimeType,
		previewKind: row.previewKind,
		previewUrl: row.previewUrl,
		source: row.source,
		agentId: row.agentId,
		conversation,
		messageId: row.messageId,
		createdAt: row.createdAt,
		status: row.status,
		deletable: row.deletable
	};
}
function decodeStorageUsage(value) {
	const usage = record(value, "storage usage");
	if (!isOneOf$1(STORAGE_SCOPES, usage.scope)) invalid("storage scope");
	if (!isNullableBoundedString(usage.agentId, 128) || !isNullableBoundedString(usage.conversationId, 128)) invalid("storage scope");
	if (usage.channelId !== void 0 && !isNullableBoundedString(usage.channelId, 128)) invalid("storage scope");
	if (!isString(usage.scannedAt) || !isBoolean(usage.truncated)) invalid("storage usage");
	return {
		scope: usage.scope,
		agentId: usage.agentId,
		conversationId: usage.conversationId,
		...isString(usage.channelId) ? { channelId: usage.channelId } : {},
		scannedAt: usage.scannedAt,
		freeBytes: usage.freeBytes === null ? null : byteCount(usage.freeBytes, "free space"),
		breakdown: list$1(usage.breakdown, STORAGE_CATEGORIES.length, decodeBreakdown, "storage breakdown"),
		agents: list$1(usage.agents, STORAGE_LIMITS.agents, decodeAgentRow, "agent storage"),
		conversations: list$1(usage.conversations, STORAGE_LIMITS.conversations, decodeConversationRow, "chat storage"),
		files: list$1(usage.files, STORAGE_LIMITS.files, decodeFileRow, "stored files"),
		truncated: usage.truncated
	};
}
/** A remote host without `storage-v1` answers null, and the surface says the host needs an update. */
function decodeOptionalStorageUsage(value) {
	return value === null ? null : decodeStorageUsage(value);
}
function decodeStorageDisk(value) {
	const disk = record(value, "disk space");
	return {
		freeBytes: disk.freeBytes === null ? null : byteCount(disk.freeBytes, "free space"),
		totalBytes: disk.totalBytes === null ? null : byteCount(disk.totalBytes, "disk size"),
		...disk.userBytes === void 0 ? {} : { userBytes: disk.userBytes === null ? null : byteCount(disk.userBytes, "user files") }
	};
}
/** A remote host without `storage-disk-v1` answers null, and the sidebar shows no storage card. */
function decodeOptionalStorageDisk(value) {
	return value === null ? null : decodeStorageDisk(value);
}
// packages/contracts/src/ipc-thread-auto-archive.ts
/**
* The idle times after which the host archives a side thread by itself, in days. 0 is off. Fixed
* choices, so the frozen `thread-auto-archive-v1` wire contract can name them.
*/
var THREAD_AUTO_ARCHIVE_IDLE_DAYS = [
	0,
	1,
	3,
	7
];
function parseThreadAutoArchiveSetting(value) {
	if (!isDynamicRecord(value) || !isOneOf$1(THREAD_AUTO_ARCHIVE_IDLE_DAYS, value.idleDays) || typeof value.mergedPullRequests !== "boolean") throw new Error("Invalid thread auto-archive setting.");
	return {
		idleDays: value.idleDays,
		mergedPullRequests: value.mergedPullRequests
	};
}
// packages/contracts/src/voice-dictionary.ts
var VOICE_DICTIONARY_LIMITS = {
	maxEntries: 200,
	maxTermLength: 64,
	maxAliasesPerEntry: 12,
	maxAliasLength: 64,
	maxWorkspaceTerms: 80
};
var DEFAULT_VOICE_DICTIONARY = {
	version: 1,
	autoLearn: true,
	aiCleanup: false,
	entries: []
};
function normalizeVoiceText(value) {
	return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
}
function isVoiceDictionaryEntry(value) {
	return isDynamicRecord(value) && typeof value.term === "string" && value.term.length > 0 && value.term.length <= VOICE_DICTIONARY_LIMITS.maxTermLength && Array.isArray(value.aliases) && value.aliases.every((a) => typeof a === "string" && a.length <= VOICE_DICTIONARY_LIMITS.maxAliasLength) && (value.source === "manual" || value.source === "auto") && typeof value.count === "number" && Number.isFinite(value.count) && value.count >= 0 && typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt);
}
function normalizeVoiceDictionary(value) {
	if (!isDynamicRecord(value)) return {
		...DEFAULT_VOICE_DICTIONARY,
		entries: []
	};
	const entries = [];
	const seen = /* @__PURE__ */ new Map();
	if (Array.isArray(value.entries)) for (const raw of value.entries) {
		if (!isVoiceDictionaryEntry(raw)) continue;
		const term = raw.term.trim().slice(0, VOICE_DICTIONARY_LIMITS.maxTermLength);
		if (!term) continue;
		const key = normalizeVoiceText(term);
		const aliases = [];
		for (const alias of raw.aliases) {
			const clean = alias.trim().slice(0, VOICE_DICTIONARY_LIMITS.maxAliasLength);
			if (!clean || normalizeVoiceText(clean) === key) continue;
			if (!aliases.some((a) => normalizeVoiceText(a) === normalizeVoiceText(clean))) aliases.push(clean);
			if (aliases.length >= VOICE_DICTIONARY_LIMITS.maxAliasesPerEntry) break;
		}
		const existing = seen.get(key);
		if (existing) {
			for (const a of aliases) if (!existing.aliases.some((x) => normalizeVoiceText(x) === normalizeVoiceText(a))) existing.aliases.push(a);
			existing.aliases = existing.aliases.slice(0, VOICE_DICTIONARY_LIMITS.maxAliasesPerEntry);
			existing.count = Math.max(existing.count, Math.floor(raw.count));
			existing.updatedAt = Math.max(existing.updatedAt, raw.updatedAt);
			if (raw.source === "manual") existing.source = "manual";
			continue;
		}
		const entry = {
			term,
			aliases,
			source: raw.source,
			count: Math.max(0, Math.floor(raw.count)),
			updatedAt: raw.updatedAt
		};
		seen.set(key, entry);
		entries.push(entry);
		if (entries.length >= VOICE_DICTIONARY_LIMITS.maxEntries) break;
	}
	return {
		version: 1,
		autoLearn: typeof value.autoLearn === "boolean" ? value.autoLearn : DEFAULT_VOICE_DICTIONARY.autoLearn,
		aiCleanup: typeof value.aiCleanup === "boolean" ? value.aiCleanup : DEFAULT_VOICE_DICTIONARY.aiCleanup,
		entries
	};
}
function normalizeVoiceDictionarySnapshot(value) {
	if (!isDynamicRecord(value)) return {
		dictionary: {
			...DEFAULT_VOICE_DICTIONARY,
			entries: []
		},
		workspaceTerms: [],
		aiCleanupAvailable: false
	};
	const workspaceTerms = Array.isArray(value.workspaceTerms) ? value.workspaceTerms.filter((t) => typeof t === "string").slice(0, VOICE_DICTIONARY_LIMITS.maxWorkspaceTerms) : [];
	return {
		dictionary: normalizeVoiceDictionary(value.dictionary),
		workspaceTerms,
		aiCleanupAvailable: value.aiCleanupAvailable === true
	};
}
// packages/contracts/src/ipc-voice.ts
/** The local speech recognition models. Saved in `voice-preference.json`; never rename one. */
var LOCAL_VOICE_MODEL_IDS = [
	"parakeet-tdt-0.6b-v3",
	"parakeet-unified-en-0.6b",
	"bark-3.0-plus",
	"whisper-turbo",
	"cohere-transcribe-03-2026"
];
/**
* ElevenLabs Scribe v2 Realtime. Audio streams to ElevenLabs with the user's own API key, so it is
* never the default. Saved in `voice-preference.json`; never rename it.
*/
var ELEVENLABS_VOICE_MODEL_ID = "elevenlabs-scribe-v2-realtime";
/**
* Whisper at Groq. The whole recording goes to Groq after Stop, with the user's own API key, so
* neither is the default. Saved in `voice-preference.json`; never rename one.
*/
var GROQ_VOICE_MODEL_IDS = ["groq-whisper-large-v3-turbo", "groq-whisper-large-v3"];
/** Every dictation model, local ones first. */
var VOICE_MODEL_IDS = [
	...LOCAL_VOICE_MODEL_IDS,
	ELEVENLABS_VOICE_MODEL_ID,
	...GROQ_VOICE_MODEL_IDS
];
/**
* The Whisper language codes that the settings offer. Each one has a `language.name.*` catalog
* name; `jw` is Whisper's code for Javanese (`jv`). Automatic also finds the languages not listed.
* ElevenLabs takes the same ISO 639 codes, with `jv` for `jw`.
*/
var WHISPER_LANGUAGES = [
	"af",
	"am",
	"ar",
	"az",
	"be",
	"bg",
	"bn",
	"bs",
	"ca",
	"cs",
	"cy",
	"da",
	"de",
	"el",
	"en",
	"es",
	"et",
	"eu",
	"fa",
	"fi",
	"fr",
	"gl",
	"gu",
	"he",
	"hi",
	"hr",
	"hu",
	"hy",
	"id",
	"is",
	"it",
	"ja",
	"jw",
	"ka",
	"kk",
	"km",
	"kn",
	"ko",
	"lo",
	"lt",
	"lv",
	"mk",
	"ml",
	"mn",
	"mr",
	"ms",
	"mt",
	"my",
	"ne",
	"nl",
	"no",
	"pa",
	"pl",
	"pt",
	"ro",
	"ru",
	"si",
	"sk",
	"sl",
	"sq",
	"sr",
	"su",
	"sv",
	"sw",
	"ta",
	"te",
	"th",
	"tr",
	"uk",
	"ur",
	"uz",
	"vi",
	"yue",
	"zh"
];
function isVoiceModelId(value) {
	return isOneOf$1(VOICE_MODEL_IDS, value);
}
function isVoiceLanguage(value) {
	return value === "automatic" || isOneOf$1(WHISPER_LANGUAGES, value);
}
/** Every model that reads replies aloud, Supertonic first. */
var SPEECH_MODEL_IDS = ["supertonic-3", ...[
	"elevenlabs-flash-v2.5",
	"elevenlabs-multilingual-v2",
	"elevenlabs-v4-turbo",
	"elevenlabs-v4",
	"elevenlabs-v3",
	"xai-tts"
]];
/** ElevenLabs default voices. The main process maps each name to its voice ID. Saved in `speech-preference.json`. */
var ELEVENLABS_SPEECH_VOICES = [
	"alice",
	"chris",
	"eric",
	"george",
	"jessica",
	"sarah"
];
/** xAI voices. Each name is also the voice ID. Saved in `speech-preference.json`. */
var XAI_SPEECH_VOICES = [
	"eve",
	"ara",
	"leo",
	"rex",
	"sal"
];
/** The voice styles of Supertonic 3: five female and five male. Saved in `speech-preference.json`. */
var SPEECH_VOICES = [
	"F1",
	"F2",
	"F3",
	"F4",
	"F5",
	"M1",
	"M2",
	"M3",
	"M4",
	"M5"
];
/** The speeds of a reply that is read aloud, slowest first. 1 is normal speed. */
var SPEECH_SPEEDS = [
	.75,
	1,
	1.25,
	1.5,
	2
];
/**
* How long the user can be quiet in a voice conversation before their words go to the agent, in
* milliseconds. The first one is the default, the same as the phone app's. A longer pause suits a slow
* speaker, or one who stops to think.
*/
var VOICE_TURN_PAUSES = [
	1500,
	2e3,
	3e3,
	5e3
];
[...SPEECH_SPEEDS.filter((speed) => speed >= 1), ...SPEECH_SPEEDS.filter((speed) => speed < 1)];
VOICE_TURN_PAUSES[0];
/**
* The realtime v3 voices that Codex App Server's `realtime/listVoices` gives for a ChatGPT sign-in.
* Its list has no default v3 voice. The names are the voices' own names, in every language.
*/
var CODEX_LIVE_VOICES = [
	"juniper",
	"maple",
	"spruce",
	"ember",
	"vale",
	"breeze",
	"arbor",
	"sol",
	"cove",
	"aube",
	"bubbie",
	"haetsal",
	"hanul",
	"himari",
	"leher",
	"miko",
	"neer",
	"porto",
	"rindo",
	"rio",
	"rivage",
	"selva",
	"sonna",
	"tinta",
	"viola"
];
function isSpeechVoice(value) {
	return isOneOf$1(SPEECH_VOICES, value);
}
function isSpeechModelId(value) {
	return isOneOf$1(SPEECH_MODEL_IDS, value);
}
function isElevenLabsSpeechVoice(value) {
	return isOneOf$1(ELEVENLABS_SPEECH_VOICES, value);
}
function isXaiSpeechVoice(value) {
	return isOneOf$1(XAI_SPEECH_VOICES, value);
}
function isCodexLiveVoice(value) {
	return isOneOf$1(CODEX_LIVE_VOICES, value);
}
function isSpeechSpeed(value) {
	return isOneOf$1(SPEECH_SPEEDS, value);
}
function isVoiceTurnPause(value) {
	return isOneOf$1(VOICE_TURN_PAUSES, value);
}
var VOICE_SERVER_LIMITS = {
	address: 2048,
	apiKey: 4096,
	/** A model or voice name, such as `Systran/faster-whisper-large-v3`. */
	name: 256,
	/** The models or voices of one kind that a server lists. */
	entries: 500,
	message: 2e3
};
function isNameList(value) {
	return Array.isArray(value) && value.length <= VOICE_SERVER_LIMITS.entries && value.every((entry) => isBoundedString(entry, VOICE_SERVER_LIMITS.name) && entry.length > 0);
}
function isOptionalName(value) {
	return value === null || isBoundedString(value, VOICE_SERVER_LIMITS.name) && value.length > 0;
}
/** A route that is on names its model, and spoken replies also name a voice. */
function isVoiceServerRoutes(value) {
	return isDynamicRecord(value) && isBoolean(value.dictation) && isBoolean(value.speech) && isOptionalName(value.transcriptionModel) && isOptionalName(value.speechModel) && isOptionalName(value.voice) && (!value.dictation || value.transcriptionModel !== null) && (!value.speech || value.speechModel !== null && value.voice !== null);
}
/** Fails closed like `isCustomProviderSummary`: a record that carries an `apiKey` is refused. */
function isVoiceServerSettings(value) {
	return isDynamicRecord(value) && !("apiKey" in value) && isBoundedString(value.address, VOICE_SERVER_LIMITS.address) && isBoolean(value.hasApiKey) && isVoiceServerRoutes(value.routes);
}
function isVoiceServerProbe(value) {
	if (!isDynamicRecord(value)) return false;
	if (value.ok === false) return isOneOf$1(["address", "apiKey"], value.field) && isBoundedString(value.message, VOICE_SERVER_LIMITS.message);
	const models = value.models;
	return value.ok === true && isDynamicRecord(models) && isNameList(models.transcription) && isNameList(models.speech) && isNameList(models.voices);
}
// packages/contracts/src/signal-protocol/github-route.ts
/** `owner/name`: up to 39 characters of owner and 100 of name, in the characters that GitHub allows. */
var GITHUB_REPOSITORY_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/u;
// packages/contracts/src/ipc-workflow-github.ts
/**
* GitHub triggers and outputs of workflows. A GitHub trigger starts a run when the OpenBot GitHub App
* sends an event of a repository; a GitHub output acts on GitHub as the App's bot. The node fields are
* in `WorkflowFields`. These types cross the Team API only through `workflows-github-v1`.
*/
/** The events that a GitHub trigger can start on. */
var WORKFLOW_GITHUB_EVENTS = [
	"issue.opened",
	"issue.closed",
	"issue.labeled",
	"pr.opened",
	"pr.updated",
	"pr.reviewRequested",
	"pr.reviewSubmitted",
	"pr.checksFailed",
	"pr.merged",
	"comment",
	"mention",
	"assigned"
];
/** `owner/name`, in the characters that GitHub allows. */
function isGitHubRepositoryName(value) {
	return isString(value) && GITHUB_REPOSITORY_NAME_PATTERN.test(value);
}
var WORKFLOW_GITHUB_DELIVERY_OUTCOMES = [
	"started",
	"waiting",
	"skipped"
];
/**
* Why an event did not start a run:
* - `filter`: a filter of the trigger refused it.
* - `self`: a step of this workflow caused it.
* - `chain`: runs that the bot caused went on too long on one item.
* - `offline`: the host was offline, so GitHub's events of that time are lost.
* - `refused`: the workflow cannot start, such as one with a node of a newer version.
*/
var WORKFLOW_GITHUB_SKIP_REASONS = [
	"filter",
	"self",
	"chain",
	"offline",
	"refused"
];
var LABEL_NAME = 100;
var LOGIN = 39;
var TITLE = 1024;
function isItemNumber(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value > 0;
}
function isItem(value) {
	return isDynamicRecord(value) && isGitHubRepositoryName(value.repository) && isItemNumber(value.number) && isBoolean(value.pullRequest) && isBoundedString(value.title, TITLE);
}
function isDelivery(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.nodeId) && isOneOf$1(WORKFLOW_GITHUB_EVENTS, value.event) && (value.item === null || isItem(value.item)) && isString(value.receivedAt) && isOneOf$1(WORKFLOW_GITHUB_DELIVERY_OUTCOMES, value.outcome) && (value.reason === null || isOneOf$1(WORKFLOW_GITHUB_SKIP_REASONS, value.reason)) && (value.runId === null || isIdentifier(value.runId));
}
function isWorkflowGitHubHistory(value) {
	return isDynamicRecord(value) && Array.isArray(value.deliveries) && value.deliveries.every(isDelivery) && Array.isArray(value.runs) && value.runs.every((run) => isDynamicRecord(run) && isIdentifier(run.runId) && isItem(run.item));
}
function isWorkflowGitHubCatalog(value) {
	return isDynamicRecord(value) && isBoolean(value.connected) && Array.isArray(value.repositories) && value.repositories.every((repository) => isDynamicRecord(repository) && isGitHubRepositoryName(repository.fullName) && isBoolean(repository.private) && isBoolean(repository.canWrite) && isBoolean(repository.events));
}
function isWorkflowGitHubRepositoryOptions(value) {
	return isDynamicRecord(value) && Array.isArray(value.labels) && value.labels.length <= 500 && value.labels.every((label) => isDynamicRecord(label) && isBoundedString(label.name, LABEL_NAME) && isString(label.color) && /^[0-9a-fA-F]{6}$/u.test(label.color)) && Array.isArray(value.people) && value.people.length <= 500 && value.people.every((login) => isBoundedString(login, LOGIN) && login.length > 0);
}
// packages/contracts/src/ipc-workflows.ts
/**
* Workflows: a canvas of nodes that a trigger starts. Any agent can be any step, and a step hands its
* output on along the edges. A workflow belongs to a server, not to an agent. These IPC types also
* cross the Team API through the frozen `workflows-v1` codec, so a field added here needs a new
* capability before a joined client may read it.
*/
var WORKFLOW_NODE_KINDS = [
	"text",
	"prompt",
	"asset",
	"llm",
	"agent",
	"image",
	"trigger",
	"condition",
	"approval",
	"output",
	"note",
	"shape"
];
var WORKFLOW_PORT_TYPES = [
	"text",
	"image",
	"file"
];
var WORKFLOW_BRANCHES = ["yes", "no"];
var WORKFLOW_TRIGGER_TYPES = [
	"manual",
	"schedule",
	"webhook",
	"message",
	"github",
	"discord",
	"telegram",
	"slack"
];
var WORKFLOW_MEDIA_KINDS = ["image", "video"];
/**
* Every aspect ratio of a step. A host reads "4:5" and "5:4" only with `workflows-media-size-v1`; an
* older host reads them as the first aspect ratio of the model.
*/
var WORKFLOW_MEDIA_ASPECTS = [
	"1:1",
	"4:3",
	"16:9",
	"9:16",
	"4:5",
	"5:4"
];
/** The Sunra image models, from Sunra's `list_models` (2026-11-12). */
var SUNRA_IMAGE_RESOLUTIONS = [
	"1K",
	"2K",
	"4K"
];
var SUNRA_VIDEO_RESOLUTIONS = ["720p", "1080p"];
function sunraModel(id, name, maker, kind, specs) {
	return {
		id: `sunra-${id}`,
		provider: "sunra",
		providerModel: id,
		name,
		maker,
		subscription: "Sunra",
		credits: true,
		kinds: [kind],
		voices: false,
		...specs
	};
}
/**
* The Higgsfield models, from Higgsfield's `models_explore` (2026-11-16). The resolutions are the
* canvas names; the host sends them in lower case, as Higgsfield names them ("2k").
*/
var HIGGSFIELD_IMAGE_RESOLUTIONS = [
	"1K",
	"2K",
	"4K"
];
var HIGGSFIELD_VIDEO_RESOLUTIONS = ["720p", "1080p"];
var HIGGSFIELD_VIDEO_DURATIONS = [
	5,
	10,
	15
];
function higgsfieldModel(id, name, maker, kind, specs) {
	return {
		id: `higgsfield-${id}`,
		provider: "higgsfield",
		providerModel: id,
		name,
		maker,
		subscription: "Higgsfield",
		credits: true,
		kinds: [kind],
		voices: false,
		...specs
	};
}
sunraModel("nano-banana-pro", "Nano Banana Pro", "Google", "image", { resolutions: SUNRA_IMAGE_RESOLUTIONS }), sunraModel("gpt-image-2", "GPT Image 2", "OpenAI", "image", { resolutions: SUNRA_IMAGE_RESOLUTIONS }), sunraModel("seedream-5-pro", "Seedream 5.0 Pro", "ByteDance", "image", { resolutions: ["2K", "1K"] }), sunraModel("flux-3-image", "FLUX 3", "Black Forest Labs", "image", { resolutions: SUNRA_IMAGE_RESOLUTIONS }), sunraModel("seedance-2.0", "Seedance 2.0", "ByteDance", "video", {
	durations: [
		5,
		10,
		15
	],
	resolutions: SUNRA_VIDEO_RESOLUTIONS
}), sunraModel("kling-v4", "Kling 4.0", "Kuaishou", "video", {
	aspects: [
		"1:1",
		"16:9",
		"9:16"
	],
	durations: [
		5,
		10,
		15
	],
	resolutions: SUNRA_VIDEO_RESOLUTIONS
}), sunraModel("veo-3.1", "Veo 3.1", "Google", "video", {
	aspects: ["16:9", "9:16"],
	durations: [
		4,
		6,
		8
	],
	resolutions: SUNRA_VIDEO_RESOLUTIONS
}), higgsfieldModel("gpt_image_2_6", "GPT Image 2.6", "OpenAI", "image", {
	resolutions: HIGGSFIELD_IMAGE_RESOLUTIONS,
	transparent: true
}), higgsfieldModel("nano_banana_pro", "Nano Banana Pro", "Google", "image", { resolutions: HIGGSFIELD_IMAGE_RESOLUTIONS }), higgsfieldModel("seedream_v5_pro", "Seedream 5.0 Pro", "ByteDance", "image", {
	resolutions: ["2K", "1K"],
	transparent: true
}), higgsfieldModel("flux_3_image", "FLUX 3", "Black Forest Labs", "image", { resolutions: HIGGSFIELD_IMAGE_RESOLUTIONS }), higgsfieldModel("seedance_2_0", "Seedance 2.0", "ByteDance", "video", {
	durations: HIGGSFIELD_VIDEO_DURATIONS,
	resolutions: HIGGSFIELD_VIDEO_RESOLUTIONS
}), higgsfieldModel("kling4_0", "Kling 4.0", "Kuaishou", "video", {
	aspects: [
		"1:1",
		"16:9",
		"9:16"
	],
	durations: HIGGSFIELD_VIDEO_DURATIONS,
	resolutions: HIGGSFIELD_VIDEO_RESOLUTIONS
}), higgsfieldModel("wan2_7", "Wan 2.7", "Alibaba", "video", {
	durations: HIGGSFIELD_VIDEO_DURATIONS,
	resolutions: HIGGSFIELD_VIDEO_RESOLUTIONS
});
var WORKFLOW_RUN_STATUSES = [
	"running",
	"approval",
	"stopping",
	"done",
	"failed",
	"stopped"
];
var WORKFLOW_STEP_STATUSES = [
	"running",
	"approval",
	"done",
	"failed",
	"stopped",
	"skipped"
];
var WORKFLOW_RUN_SOURCES = [
	"manual",
	"schedule",
	"webhook",
	"github",
	"discord",
	"telegram",
	"slack"
];
var WORKFLOW_VERSION_KINDS = [
	"auto",
	"restore",
	"run"
];
var MAX_SIZE = 1e5;
var FIELD_NAME = 64;
function isCoordinate(value) {
	return isFiniteNumber(value) && Math.abs(value) <= 1e6;
}
function isPoint(value) {
	return isDynamicRecord(value) && isCoordinate(value.x) && isCoordinate(value.y);
}
function isOptionalSize(value) {
	return value === void 0 || isFiniteNumber(value) && value > 0 && value <= MAX_SIZE;
}
function isNodeSize(value) {
	return isDynamicRecord(value) && isOptionalSize(value.width) && isOptionalSize(value.height) && isOptionalSize(value.font);
}
function isFieldValue(value) {
	return isBoolean(value) || isFiniteNumber(value) || isBoundedString(value, INPUT_LIMITS.workflowNodeText);
}
function isFields(value) {
	if (!isDynamicRecord(value)) return false;
	const entries = Object.entries(value);
	return entries.length <= INPUT_LIMITS.workflowNodeFields && entries.every(([name, field]) => name.length > 0 && name.length <= FIELD_NAME && isFieldValue(field));
}
function isWorkflowNode(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(WORKFLOW_NODE_KINDS, value.kind) && isPoint(value.at) && (value.size === void 0 || isNodeSize(value.size)) && (value.locked === void 0 || isBoolean(value.locked)) && isFields(value.fields) && (value.schedule === void 0 || value.kind === "trigger" && isRoutineSchedule(value.schedule));
}
function isWorkflowEdge(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.from) && isIdentifier(value.to) && value.from !== value.to && isOneOf$1(WORKFLOW_PORT_TYPES, value.type) && (value.branch === void 0 || isOneOf$1(WORKFLOW_BRANCHES, value.branch));
}
function isStroke(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.brush) && isIdentifier(value.color) && isFiniteNumber(value.width) && value.width > 0 && value.width <= MAX_SIZE && Array.isArray(value.points) && value.points.length <= INPUT_LIMITS.workflowStrokePoints && value.points.every(isPoint);
}
function uniqueIds(items) {
	return new Set(items.map((item) => item.id)).size === items.length;
}
/**
* The shape of a graph and its limits. Each edge must join two nodes of the graph. Rules that need
* the meaning of the nodes, such as branch edges, are the host's.
*/
function isWorkflowGraph(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.nodes) || value.nodes.length > INPUT_LIMITS.workflowNodes || !value.nodes.every(isWorkflowNode) || !Array.isArray(value.edges) || value.edges.length > INPUT_LIMITS.workflowEdges || !value.edges.every(isWorkflowEdge) || !Array.isArray(value.strokes) || value.strokes.length > INPUT_LIMITS.workflowStrokes || !value.strokes.every(isStroke)) return false;
	const nodes = new Set(value.nodes.map((node) => node.id));
	return nodes.size === value.nodes.length && uniqueIds(value.edges) && uniqueIds(value.strokes) && value.edges.every((edge) => nodes.has(edge.from) && nodes.has(edge.to));
}
function isTitle(value) {
	return isBoundedString(value, INPUT_LIMITS.workflowTitle) && value.trim().length > 0;
}
function isNullableString(value) {
	return value === null || isString(value);
}
function isRevision(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function isWorkflowSummary(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isTitle(value.title) && isRevision(value.steps) && isString(value.updatedAt) && (value.lastRun === null || isDynamicRecord(value.lastRun) && isOneOf$1(WORKFLOW_RUN_STATUSES, value.lastRun.status) && isString(value.lastRun.at));
}
function isTriggerState(value) {
	return isDynamicRecord(value) && isIdentifier(value.nodeId) && isOneOf$1(WORKFLOW_TRIGGER_TYPES, value.type) && isNullableString(value.nextDueAt) && isNullableString(value.webhookUrl);
}
function isWorkflowDetail(value) {
	return isDynamicRecord(value) && isWorkflowSummary(value.summary) && isWorkflowGraph(value.graph) && isRevision(value.revision) && Array.isArray(value.triggers) && value.triggers.every(isTriggerState) && (value.needsNewerApp === void 0 || value.needsNewerApp === true);
}
function isWorkflowSaveResult(value) {
	if (!isDynamicRecord(value)) return false;
	return value.ok === true ? isRevision(value.revision) : value.ok === false && isWorkflowDetail(value.conflict);
}
function isWorkflowVersion(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isString(value.at) && isOneOf$1(WORKFLOW_VERSION_KINDS, value.kind) && isRevision(value.revision);
}
function isWorkflowRun(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.workflowId) && integerInRange(value.number, 1, Number.MAX_SAFE_INTEGER) && (value.triggerNodeId === null || isIdentifier(value.triggerNodeId)) && isOneOf$1(WORKFLOW_RUN_SOURCES, value.source) && isOneOf$1(WORKFLOW_RUN_STATUSES, value.status) && isNullableString(value.error) && isString(value.startedAt) && isNullableString(value.endedAt);
}
function isWorkflowStep(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isIdentifier(value.workflowId) && (value.runId === null || isIdentifier(value.runId)) && isIdentifier(value.nodeId) && integerInRange(value.attempt, 1, Number.MAX_SAFE_INTEGER) && (value.agentId === null || isIdentifier(value.agentId)) && isOneOf$1(WORKFLOW_STEP_STATUSES, value.status) && isNullableString(value.output) && (value.branch === null || isOneOf$1(WORKFLOW_BRANCHES, value.branch)) && isNullableString(value.error) && isNullableString(value.startedAt) && isNullableString(value.endedAt);
}
function isWorkflowRunDetail(value) {
	return isDynamicRecord(value) && isWorkflowRun(value.run) && Array.isArray(value.steps) && value.steps.every(isWorkflowStep);
}
function isWorkflowRunPage(value) {
	return isDynamicRecord(value) && Array.isArray(value.runs) && value.runs.every(isWorkflowRunDetail) && Array.isArray(value.soloSteps) && value.soloSteps.every(isWorkflowStep) && isNullableString(value.nextBefore);
}
function isWorkflowWebhookSecret(value) {
	return isDynamicRecord(value) && isBoundedString(value.secret, INPUT_LIMITS.identifier) && value.secret.length > 0;
}
function isWorkflowMediaProviders(value) {
	return isDynamicRecord(value) && isBoolean(value.sunra) && isBoolean(value.higgsfield);
}
var isCreditCount = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function isWorkflowMediaCreditBalance(value) {
	return isDynamicRecord(value) && isCreditCount(value.available) && (value.quota === null || isCreditCount(value.quota));
}
function isWorkflowMediaCredits(value) {
	return isDynamicRecord(value) && (value.sunra === null || isWorkflowMediaCreditBalance(value.sunra)) && (value.higgsfield === null || isWorkflowMediaCreditBalance(value.higgsfield));
}
var WORKFLOW_CATALOG_PROVIDERS = ["sunra", "higgsfield"];
var WORKFLOW_MEDIA_NAME_MAX = 160;
var WORKFLOW_MEDIA_MAKER_MAX = 120;
var WORKFLOW_MEDIA_RESOLUTION_MAX = 16;
var isListOf = (value, max, item) => Array.isArray(value) && value.length <= max && value.every(item);
function isWorkflowMediaCatalogModel(value) {
	return isDynamicRecord(value) && isIdentifier(value.id) && isOneOf$1(WORKFLOW_CATALOG_PROVIDERS, value.provider) && isIdentifier(value.providerModel) && isBoundedString(value.name, WORKFLOW_MEDIA_NAME_MAX) && isBoundedString(value.maker, WORKFLOW_MEDIA_MAKER_MAX) && isListOf(value.kinds, 2, (entry) => isOneOf$1(WORKFLOW_MEDIA_KINDS, entry)) && isListOf(value.aspects, 6, (entry) => isOneOf$1(WORKFLOW_MEDIA_ASPECTS, entry)) && isListOf(value.durations, 64, isCreditCount) && isListOf(value.resolutions, 16, (entry) => isBoundedString(entry, WORKFLOW_MEDIA_RESOLUTION_MAX)) && isBoolean(value.transparent);
}
function isWorkflowMediaCatalog(value) {
	return isDynamicRecord(value) && isListOf(value.models, 1e3, isWorkflowMediaCatalogModel);
}
function isWorkflowMediaPrice(value) {
	return isDynamicRecord(value) && (value.credits === null || isFiniteNumber(value.credits) && value.credits >= 0 && value.credits <= 1e9);
}
// packages/contracts/src/plugin-links.ts
/**
* A slug cannot hold a dot, an upper-case letter or a slash. The dot is the load-bearing one: it is
* what stops a slug reaching `catalog.json` when the static catalog routes land beside these pages.
*/
var PLUGIN_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/u;
function isPluginSlug(value) {
	return PLUGIN_SLUG_PATTERN.test(value);
}
// packages/contracts/src/setting-links.ts
/** Each setting that a card can open, and where it is: `app` settings or the `agent` settings. */
var SETTING_LINK_SCOPES = {
	"general.send-shortcut": "app",
	"general.sort-chats": "app",
	"general.agent-steps": "app",
	"general.compact-message-actions": "app",
	"general.external-links": "app",
	"appearance.theme": "app",
	"appearance.language": "app",
	"appearance.interface-size": "app",
	"appearance.interface-font": "app",
	"appearance.code-font": "app",
	"appearance.chat-color": "app",
	"appearance.bubble-style": "app",
	"appearance.chat-background": "app",
	"appearance.logo-color": "app",
	"notifications.desktop": "app",
	"notifications.preview": "app",
	"notifications.task-sound": "app",
	"notifications.action-sounds": "app",
	"voice.dictation": "app",
	"voice.dictation-language": "app",
	"voice.read-replies": "app",
	"voice.speech-voice": "app",
	"voice.speech-speed": "app",
	"phones.devices": "app",
	"app.launch-at-login": "app",
	"app.restore-workspace": "app",
	"app.fast-server-connection": "app",
	"app.keep-awake": "app",
	"app.keep-awake-on-battery": "app",
	"island.show": "app",
	"dock.show": "app",
	"dock.agents": "app",
	"updates.track": "app",
	"updates.auto-install": "app",
	"agent.model": "agent",
	"agent.backup-models": "agent",
	"agent.chat-color": "agent",
	"agent.instructions": "agent",
	"agent.memories": "agent",
	"agent.skills": "agent",
	"agent.routines": "agent",
	"agent.notification-level": "agent",
	"agent.access": "agent",
	"agent.computer-use": "agent",
	"agent.local-scripts": "agent",
	"agent.folders": "agent",
	"agent.busy-message": "agent",
	"agent.browser-profile": "agent",
	"agent.new-chat": "agent",
	"agent.starts-new-chats": "agent",
	"agent.plan-card": "agent"
};
Object.keys(SETTING_LINK_SCOPES).filter(isSettingLinkId);
function isSettingLinkId(value) {
	return Object.hasOwn(SETTING_LINK_SCOPES, value);
}
// src/preload/agent-computer-decoding.ts
var nullableString = (value) => value === null || isString(value);
/** Throws for a value that is not a status. */
function decodeAgentComputerStatusFromMain(value) {
	if (!isDynamicRecord(value) || typeof value.connected !== "boolean" || !nullableString(value.keyHint) || !nullableString(value.error)) throw new Error("Invalid Agent Computer status.");
	return {
		connected: value.connected,
		keyHint: value.keyHint,
		error: value.error
	};
}
/** Throws for a value that is not a machine list. */
function decodeAgentComputerMachineListFromMain(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.machines) || value.machines.length > 200) throw new Error("Invalid Agent Computer machine list.");
	return { machines: value.machines.map((row) => {
		if (!isDynamicRecord(row) || !isString(row.id) || !isString(row.context) || !isString(row.status) || !nullableString(row.deadlineAt) || !nullableString(row.liveViewUrl) || !nullableString(row.updatedAt)) throw new Error("Invalid Agent Computer machine.");
		return {
			id: row.id,
			context: row.context,
			status: row.status,
			deadlineAt: row.deadlineAt,
			liveViewUrl: row.liveViewUrl,
			updatedAt: row.updatedAt
		};
	}) };
}
function decodeComputerManagementResultFromMain(value) {
	if (!isDynamicRecord(value) || !nullableString(value.screenshot) || value.screenshot !== null && (value.screenshot.length > 15e5 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/u.test(value.screenshot))) throw new Error("Invalid computer screenshot.");
	if (!Array.isArray(value.sizes) || value.sizes.length > 200) throw new Error("Invalid computer sizes.");
	const sizes = value.sizes.map((row) => {
		if (!isDynamicRecord(row) || !isString(row.id) || !nullableString(row.size)) throw new Error("Invalid computer size.");
		return {
			id: row.id,
			size: row.size
		};
	});
	return {
		screenshot: value.screenshot,
		sizes
	};
}
function decodeAgentComputerAllowanceFromMain(value) {
	return value === null ? null : decodeAgentComputerAccountAllowance(value);
}
/** A live view link from main: an https link, or null. Throws for any other value. */
function decodeComputerLiveViewFromMain(value) {
	if (value === null) return null;
	if (!isString(value) || value.length > 2048 || !/^https:\/\//u.test(value)) throw new Error("Invalid computer live view.");
	return value;
}
// src/preload/agent-decoding.ts
var decodeRoutine = guardedDecoder(isRoutine, "routine response");
var decodeAgentHostSettingsFromMain = guardedDecoder(isAgentHostSettings, "agent host settings response");
var decodeRoutines = guardedListDecoder(isRoutine, "routine list response");
var decodeRoutineRun = guardedDecoder(isRoutineRun, "routine run response");
var decodeRoutineRuns = guardedListDecoder(isRoutineRun, "routine history response");
var decodeAutomationRunCommand = guardedDecoder(isString, "run command response");
var decodeIndependentResponse = guardedDecoder(isString, "independent response");
var decodeSideQuestionAnswer = guardedDecoder(isString, "side question answer");
var decodeRoutineCalendar = guardedDecoder(isRoutineCalendar, "routine calendar response");
var decodeRoutineFeed = guardedDecoder(isRoutineFeed, "routine feed response");
/** A reply carrying nothing but the provider and a status, so an unexpected field cannot slip in. */
function decodeProviderApiKeyState(value) {
	if (!isDynamicRecord(value) || !isAgentProvider(value.provider) || !isOneOf$1([
		"missing",
		"saved",
		"unreadable"
	], value.status)) throw new Error("Invalid provider key state response.");
	return {
		provider: value.provider,
		status: value.status
	};
}
/**
* A started code sign-in, checked field by field before the renderer shows it.
*
* The verification URL ends up in a link the user is invited to open, so it is held to https here
* as well as in the backend: this is the last point before it reaches the screen.
*/
function decodeProviderCodeLoginStart(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid code login response.");
	if (value.kind === "connected") return { kind: "connected" };
	if (!isHttpsUrl(value.verificationUrl) || !isNumber(value.expiresAt)) throw new Error("Invalid code login response.");
	if (value.kind === "paste" || value.kind === "link") return {
		kind: value.kind,
		verificationUrl: value.verificationUrl,
		expiresAt: value.expiresAt
	};
	if (value.kind !== "code" || !isString(value.userCode) || value.verificationUrlComplete !== void 0 && !isHttpsUrl(value.verificationUrlComplete)) throw new Error("Invalid code login response.");
	return {
		kind: "code",
		userCode: value.userCode,
		verificationUrl: value.verificationUrl,
		...value.verificationUrlComplete === void 0 ? {} : { verificationUrlComplete: value.verificationUrlComplete },
		expiresAt: value.expiresAt
	};
}
function decodeAgentStatusFromMain(value) {
	if (!isAgentStatus(value)) throw new Error("Invalid agent status response.");
	return value;
}
function decodeAgentRuntimeSnapshot(value) {
	if (value !== null && !isAgentRuntimeSnapshot(value)) throw new Error("Invalid agent runtime snapshot response.");
	return value;
}
function decodeAccountUsageFromMain(value) {
	if (!isAccountUsage(value)) throw new Error("Invalid agent usage response.");
	return value;
}
/** Main has already left out the providers that this build does not know, so each one must be known. */
function decodeProviderUsageResetsFromMain(value) {
	const resets = decodeProviderUsageResets(value);
	if (!Array.isArray(value) || resets.length !== value.length) throw new Error("Invalid provider usage resets response.");
	return resets;
}
function decodeProviderUsageResetOutcomeFromMain(value) {
	return decodeProviderUsageResetOutcome(value);
}
/** Main has already read a provider that this build does not know as none. */
function decodeHostDefaultProviderFromMain(value) {
	const { preferredProvider, preferredModel } = decodeRecord(value, "default provider");
	if (preferredProvider !== null && !isAgentProvider(preferredProvider)) throw new Error("Invalid default provider.");
	if (preferredModel !== null && !isAgentModel(preferredModel)) throw new Error("Invalid default model.");
	return {
		preferredProvider,
		preferredModel
	};
}
/** The off providers of a joined server's host. Main has already left out the ones this build does not know. */
function decodeProviderUseFromMain(value) {
	if (!Array.isArray(value) || !value.every(isAgentProvider)) throw new Error("Invalid provider use.");
	return value;
}
/** Main has already left out the providers that this build does not know, so each one must be known. */
function decodeHostProviderAccountsFromMain(value) {
	const invalid = () => /* @__PURE__ */ new Error("Invalid provider accounts response.");
	if (!isDynamicRecord(value) || !Array.isArray(value.providers) || !Array.isArray(value.agents)) throw invalid();
	const providers = value.providers.map((row) => {
		if (!isDynamicRecord(row) || !isAgentProvider(row.provider) || !Array.isArray(row.accounts) || row.accounts.length > 10 || !row.accounts.every(isProviderAccountStatus)) throw invalid();
		return {
			provider: row.provider,
			accounts: row.accounts
		};
	});
	const agents = value.agents.map((row) => {
		if (!isDynamicRecord(row) || !isString(row.agentId) || !row.agentId || !isProviderAccountId(row.accountId)) throw invalid();
		return {
			agentId: row.agentId,
			accountId: row.accountId
		};
	});
	if (value.pools === void 0) return {
		providers,
		agents
	};
	if (!Array.isArray(value.pools)) throw invalid();
	return {
		providers,
		pools: value.pools.map((row) => {
			if (!isDynamicRecord(row) || !isAgentProvider(row.provider) || !isProviderAccountPool(row.pool)) throw invalid();
			return {
				provider: row.provider,
				pool: {
					leftOut: row.pool.leftOut,
					inUse: row.pool.inUse
				}
			};
		}),
		agents
	};
}
function decodeAgentModels(value) {
	if (!Array.isArray(value) || !value.every(isClientAgentModelOption)) throw new Error("Invalid agent model response.");
	return value;
}
function decodeAgent(value) {
	if (!isClientAgentSummary(value)) throw new Error("Invalid agent response.");
	return value;
}
function decodeAgents$1(value) {
	if (!Array.isArray(value) || !value.every(isClientAgentSummary)) throw new Error("Invalid agent list response.");
	return value;
}
/** The agents that the `Cmd + Q` hint names, or null when the hint is hidden. */
function decodeQuitShortcutHint(value) {
	return value === null ? null : decodeAgents$1(value);
}
function decodeMemory(value) {
	if (!isAgentMemory(value)) throw new Error("Invalid agent memory response.");
	return value;
}
function decodeTables(value) {
	if (!Array.isArray(value) || !value.every(isSharedTable)) throw new Error("Invalid shared tables response.");
	return value;
}
function decodeMemories(value) {
	if (!Array.isArray(value) || !value.every(isAgentMemory)) throw new Error("Invalid agent memories response.");
	return value;
}
function decodeSidebarLayout(value) {
	if (!isSidebarLayoutSnapshot(value)) throw new Error("Invalid sidebar layout response.");
	return value;
}
function decodeDuplicateAgentResultFromMain(value) {
	const item = decodeRecord(value, "agent duplication");
	return {
		agent: decodeAgent(item.agent),
		layout: decodeSidebarLayout(item.layout)
	};
}
function decodeAgentAnalyticsFromMain(value) {
	return decodeOptionalAgentAnalytics(value);
}
function decodeHostAnalyticsFromMain(value) {
	return decodeOptionalHostAnalytics(value);
}
function decodeMemorySelection(value) {
	if (!isAgentMemorySelectionState(value)) throw new Error("Invalid agent memory selection response.");
	return value;
}
function decodeOptionalMemorySelection(value) {
	return value === null ? null : decodeMemorySelection(value);
}
function decodeAgentSessionSettingsFromMain(value) {
	if (!isAgentSessionSettings(value)) throw new Error("Invalid session settings response.");
	return value;
}
function decodeHiddenAgentsFromMain(value) {
	if (!isHiddenAgentsSnapshot(value)) throw new Error("Invalid hidden agents response.");
	return value;
}
function decodeThreadSettlementFromMain(value) {
	if (!isThreadSettlementSnapshot(value)) throw new Error("Invalid thread settlement response.");
	return value;
}
function decodeSidebarPinsFromMain(value) {
	if (!isSidebarPinsSnapshot(value)) throw new Error("Invalid pinned chats response.");
	return value;
}
function decodeAgentNotificationLevelsFromMain(value) {
	if (!isAgentNotificationLevelsSnapshot(value)) throw new Error("Invalid agent notification levels response.");
	return value;
}
// src/preload/agent-dock-decoding.ts
/** Null hides the dock window. */
function decodeAgentDockPresentation(value) {
	if (value === null) return null;
	if (!isAgentDockPresentation(value)) throw new Error("Invalid agent dock presentation.");
	return value;
}
function decodeAgentDockAction(value) {
	if (isAgentDockAction(value)) return value;
	throw new Error("Invalid agent dock action.");
}
function decodeAgentDockOffset(value) {
	if (isAgentDockOffset(value)) return value;
	throw new Error("Invalid agent dock position.");
}
function decodeAgentDockDisplays(value) {
	if (isAgentDockDisplayInfoList(value)) return value;
	throw new Error("Invalid agent dock display list.");
}
// src/preload/agent-event-decoding.ts
var APPROVAL_KINDS = [
	"command",
	"file-change",
	"permissions"
];
function decodeScopedAgentEvent(value) {
	const scoped = decodeRecord(value, "agent event");
	const serverId = requiredString(scoped, "serverId");
	const { bufferedLive } = scoped;
	const event = agentEvent(scoped.event);
	if (bufferedLive === void 0) return {
		serverId,
		event
	};
	if (!isBoolean(bufferedLive)) throw new Error("Invalid agent event.");
	return {
		serverId,
		event,
		bufferedLive
	};
}
function agentEvent(value) {
	const event = decodeRecord(value, "agent event");
	if (event.type === "approval") return {
		type: "approval",
		approval: approval(event.approval)
	};
	if (!isAgentEvent(event)) throw new Error("Invalid agent event.");
	return event;
}
function approval(value) {
	const approval = decodeRecord(value, "agent approval");
	const { requestId, kind, permissions } = approval;
	if (!isString(requestId) && !isNumber(requestId)) throw new Error("Invalid requestId.");
	if (!isOneOf$1(APPROVAL_KINDS, kind)) throw new Error("Invalid kind.");
	return {
		requestId,
		agentId: requiredString(approval, "agentId"),
		threadId: requiredString(approval, "threadId"),
		turnId: requiredString(approval, "turnId"),
		kind,
		command: nullableString$2(approval, "command"),
		cwd: nullableString$2(approval, "cwd"),
		reason: nullableString$2(approval, "reason"),
		grantRoot: nullableString$2(approval, "grantRoot"),
		permissions: permissions === null ? null : approvalPermissions(permissions)
	};
}
function approvalPermissions(value) {
	const permissions = decodeRecord(value, "approval permissions");
	const fileSystem = decodeRecord(permissions.fileSystem, "approval file system permissions");
	if (!isBoolean(permissions.network)) throw new Error("Invalid network.");
	return {
		fileSystem: {
			read: pathList(fileSystem.read),
			write: pathList(fileSystem.write)
		},
		network: permissions.network
	};
}
function pathList(value) {
	if (!Array.isArray(value) || !value.every(isString)) throw new Error("Invalid approval path list.");
	return value;
}
// packages/contracts/src/app-shortcut.ts
/**
* The commands of the app's keyboard shortcuts that a native menu item can also run. The renderer
* owns each key, so the menu item only shows the key and sends its command to the focused window.
* A command is a name, never text: the window that runs it reads its own state.
*/
var APP_SHORTCUT_COMMANDS = [
	"newChat",
	"newInstance",
	"pickChatAgent",
	"search",
	"searchInBot",
	"shortcuts",
	"toggleSidebar",
	"previousChat",
	"nextChat",
	"previousUnreadChat",
	"nextUnreadChat",
	"historyBack",
	"historyForward",
	"focusComposer",
	"findInChat",
	"copyLastReply",
	"copyLastCode",
	"stopAgent",
	"steerQueued",
	"openModelPicker",
	"pinChat",
	"settleChat",
	"undoSettle"
];
function isAppShortcutCommand(value) {
	return isOneOf$1(APP_SHORTCUT_COMMANDS, value);
}
// packages/contracts/src/billing.ts
var BILLING_PLAN_IDS = [
	"starter",
	"standard",
	"pro"
];
var BILLING_INTERVALS = ["month", "year"];
var BILLING_CURRENCIES = [
	"eur",
	"usd",
	"pln",
	"brl"
];
var BILLING_OPTIONAL_CURRENCIES = ["brl"];
var BILLING_SUBSCRIPTION_STATUSES = [
	"active",
	"trialing",
	"past_due",
	"unpaid",
	"canceled",
	"incomplete",
	"incomplete_expired",
	"paused"
];
var BILLING_STORAGE_UPGRADE_TIERS = [1, 2];
/** A storage value of the account server: a whole number of GB, 1 or more. */
function isStorageGb(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 1;
}
/** A whole, non-negative number of minor units. */
function isBillingAmount(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function parseStorageUpgrades(value) {
	const upgrades = [];
	for (const item of value) if (isDynamicRecord(item) && isOneOf$1(BILLING_STORAGE_UPGRADE_TIERS, item.tier) && isStorageGb(item.storageGb) && (item.amount === null || isBillingAmount(item.amount))) upgrades.push({
		tier: item.tier,
		storageGb: item.storageGb,
		amount: item.amount
	});
	return upgrades;
}
function parseBillingServerPlan(value) {
	if (!isDynamicRecord(value) || !isString(value.subscriptionId) || !(value.serverId === null || isString(value.serverId)) || !(value.serverName === null || isString(value.serverName)) || !isOneOf$1(BILLING_PLAN_IDS, value.plan) || !isOneOf$1(BILLING_INTERVALS, value.interval) || !isOneOf$1(BILLING_CURRENCIES, value.currency) || !(value.amount === null || isBillingAmount(value.amount)) || !isOneOf$1(BILLING_SUBSCRIPTION_STATUSES, value.status) || value.currentPeriodEnd !== null && !isNumber(value.currentPeriodEnd) || !isBoolean(value.cancelAtPeriodEnd)) return null;
	return {
		subscriptionId: value.subscriptionId,
		serverId: value.serverId,
		serverName: value.serverName,
		plan: value.plan,
		interval: value.interval,
		currency: value.currency,
		amount: value.amount,
		status: value.status,
		currentPeriodEnd: value.currentPeriodEnd,
		cancelAtPeriodEnd: value.cancelAtPeriodEnd,
		...isStorageGb(value.storageGb) ? { storageGb: value.storageGb } : {},
		...Array.isArray(value.storageUpgrades) ? { storageUpgrades: parseStorageUpgrades(value.storageUpgrades) } : {}
	};
}
/**
* Returns null for a value that is not a billing state in the account server shape. A plan that this
* app cannot read, for example one that a newer Worker added, is left out.
*/
function parseBillingState(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.available) || !isBoolean(value.hasCustomer) || !Array.isArray(value.servers)) return null;
	const servers = [];
	for (const item of value.servers) {
		const server = parseBillingServerPlan(item);
		if (server) servers.push(server);
	}
	return {
		available: value.available,
		hasCustomer: value.hasCustomer,
		servers
	};
}
// packages/contracts/src/billing-details.ts
/** The ISO 3166-1 alpha-2 countries that Stripe takes in an address. The UI names them in the user's language. */
var BILLING_COUNTRIES = [
	"AD",
	"AE",
	"AF",
	"AG",
	"AI",
	"AL",
	"AM",
	"AO",
	"AQ",
	"AR",
	"AT",
	"AU",
	"AW",
	"AX",
	"AZ",
	"BA",
	"BB",
	"BD",
	"BE",
	"BF",
	"BG",
	"BH",
	"BI",
	"BJ",
	"BL",
	"BM",
	"BN",
	"BO",
	"BQ",
	"BR",
	"BS",
	"BT",
	"BV",
	"BW",
	"BY",
	"BZ",
	"CA",
	"CD",
	"CF",
	"CG",
	"CH",
	"CI",
	"CK",
	"CL",
	"CM",
	"CN",
	"CO",
	"CR",
	"CV",
	"CW",
	"CY",
	"CZ",
	"DE",
	"DJ",
	"DK",
	"DM",
	"DO",
	"DZ",
	"EC",
	"EE",
	"EG",
	"EH",
	"ER",
	"ES",
	"ET",
	"FI",
	"FJ",
	"FK",
	"FO",
	"FR",
	"GA",
	"GB",
	"GD",
	"GE",
	"GF",
	"GG",
	"GH",
	"GI",
	"GL",
	"GM",
	"GN",
	"GP",
	"GQ",
	"GR",
	"GS",
	"GT",
	"GU",
	"GW",
	"GY",
	"HK",
	"HN",
	"HR",
	"HT",
	"HU",
	"ID",
	"IE",
	"IL",
	"IM",
	"IN",
	"IO",
	"IQ",
	"IS",
	"IT",
	"JE",
	"JM",
	"JO",
	"JP",
	"KE",
	"KG",
	"KH",
	"KI",
	"KM",
	"KN",
	"KR",
	"KW",
	"KY",
	"KZ",
	"LA",
	"LB",
	"LC",
	"LI",
	"LK",
	"LR",
	"LS",
	"LT",
	"LU",
	"LV",
	"LY",
	"MA",
	"MC",
	"MD",
	"ME",
	"MF",
	"MG",
	"MK",
	"ML",
	"MM",
	"MN",
	"MO",
	"MQ",
	"MR",
	"MS",
	"MT",
	"MU",
	"MV",
	"MW",
	"MX",
	"MY",
	"MZ",
	"NA",
	"NC",
	"NE",
	"NG",
	"NI",
	"NL",
	"NO",
	"NP",
	"NR",
	"NU",
	"NZ",
	"OM",
	"PA",
	"PE",
	"PF",
	"PG",
	"PH",
	"PK",
	"PL",
	"PM",
	"PN",
	"PR",
	"PS",
	"PT",
	"PY",
	"QA",
	"RE",
	"RO",
	"RS",
	"RU",
	"RW",
	"SA",
	"SB",
	"SC",
	"SE",
	"SG",
	"SH",
	"SI",
	"SJ",
	"SK",
	"SL",
	"SM",
	"SN",
	"SO",
	"SR",
	"SS",
	"ST",
	"SV",
	"SX",
	"SZ",
	"TA",
	"TC",
	"TD",
	"TF",
	"TG",
	"TH",
	"TJ",
	"TK",
	"TL",
	"TM",
	"TN",
	"TO",
	"TR",
	"TT",
	"TV",
	"TW",
	"TZ",
	"UA",
	"UG",
	"US",
	"UY",
	"UZ",
	"VA",
	"VC",
	"VE",
	"VG",
	"VN",
	"VU",
	"WF",
	"WS",
	"XK",
	"YE",
	"YT",
	"ZA",
	"ZM",
	"ZW"
];
/** The 27 EU member states. VAT applies only to a buyer in one of them. */
var EU_VAT_COUNTRIES = [
	"AT",
	"BE",
	"BG",
	"CY",
	"CZ",
	"DE",
	"DK",
	"EE",
	"ES",
	"FI",
	"FR",
	"GR",
	"HR",
	"HU",
	"IE",
	"IT",
	"LT",
	"LU",
	"LV",
	"MT",
	"NL",
	"PL",
	"PT",
	"RO",
	"SE",
	"SI",
	"SK"
];
var BILLING_COUNTRY_SET = new Set(BILLING_COUNTRIES);
new Set(EU_VAT_COUNTRIES);
/** The country part of an EU VAT ID. Greece uses EL, not its ISO code. */
var VAT_ID_PREFIX = { GR: "EL" };
new Set(EU_VAT_COUNTRIES.map((country) => VAT_ID_PREFIX[country] ?? country));
function isBillingCountry(value) {
	return isString(value) && BILLING_COUNTRY_SET.has(value);
}
function parseBillingDetails(value) {
	if (!isDynamicRecord(value)) return null;
	const country = value.country === null ? null : isBillingCountry(value.country) ? value.country : void 0;
	const vatId = value.vatId === null ? null : isString(value.vatId) ? value.vatId : void 0;
	if (country === void 0 || vatId === void 0) return null;
	return isBillingCountry(value.suggestedCountry) ? {
		country,
		vatId,
		suggestedCountry: value.suggestedCountry
	} : {
		country,
		vatId
	};
}
Object.values({
	server: "host",
	agent: "bot",
	session: "session",
	channel: "channel"
});
/**
* Entity identifiers (host ids, agent ids, task/thread ids, channel ids): letters, digits, dots,
* underscores, and hyphens, up to 128 characters. No slashes, spaces, or path traversal segments.
*/
var ENTITY_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/u;
function isEntityLinkId(value) {
	return value !== "." && value !== ".." && ENTITY_ID_PATTERN.test(value);
}
/** Validates and normalizes an entity link target. Throws if empty or structurally invalid. */
function normalizeEntityLinkTarget(target) {
	const serverId = cleanOptionalId(target.serverId);
	const agentId = cleanOptionalId(target.agentId);
	const sessionId = cleanOptionalId(target.sessionId);
	const channelId = cleanOptionalId(target.channelId);
	if (!serverId && !agentId && !channelId) throw new Error("The Pokebots link is invalid.");
	if (sessionId && !agentId) throw new Error("The Pokebots link is invalid.");
	if (agentId && channelId) throw new Error("The Pokebots link is invalid.");
	return {
		serverId,
		agentId,
		sessionId,
		channelId
	};
}
function cleanOptionalId(value) {
	if (value === null || value === void 0 || value === "") return null;
	if (!isEntityLinkId(value)) throw new Error("The Pokebots link is invalid.");
	return value;
}
// packages/contracts/src/license.ts
var LICENSE_TIERS = ["starter", "team"];
/** The plans that Stripe sells, one Price each. */
var LICENSE_PLANS = LICENSE_TIERS.flatMap((tier) => BILLING_INTERVALS.flatMap((interval) => [false, true].map((bundle) => ({
	tier,
	interval,
	bundle
}))));
/** The Stripe Price lookup key of one license plan. `stripe-bootstrap.ts` creates them. */
function licenseLookupKey(plan) {
	const bundle = plan.bundle ? "bundle_" : "";
	return plan.tier === "team" ? `openbot_license_${bundle}${plan.interval}` : `openbot_license_starter_${bundle}${plan.interval}`;
}
LICENSE_PLANS.map(licenseLookupKey);
var SUBSCRIPTION_ID_PATTERN = /^sub_[A-Za-z0-9]{1,250}$/u;
function isCount(value) {
	return isNumber(value) && Number.isSafeInteger(value) && value >= 0;
}
function parseLicense(value) {
	if (!isDynamicRecord(value) || !isString(value.subscriptionId) || !SUBSCRIPTION_ID_PATTERN.test(value.subscriptionId) || !isCount(value.users) || !isOneOf$1(BILLING_CURRENCIES, value.currency) || !isCount(value.amount) || !isOneOf$1(BILLING_SUBSCRIPTION_STATUSES, value.status) || !(value.currentPeriodEnd === null || isNumber(value.currentPeriodEnd)) || !isBoolean(value.cancelAtPeriodEnd)) return null;
	return {
		subscriptionId: value.subscriptionId,
		users: value.users,
		currency: value.currency,
		amount: value.amount,
		status: value.status,
		currentPeriodEnd: value.currentPeriodEnd,
		cancelAtPeriodEnd: value.cancelAtPeriodEnd,
		...isOneOf$1(LICENSE_TIERS, value.tier) ? { tier: value.tier } : {},
		...isOneOf$1(BILLING_INTERVALS, value.interval) ? { interval: value.interval } : {},
		...isBoolean(value.bundle) ? { bundle: value.bundle } : {}
	};
}
function parseLicenseUser(value) {
	if (!isDynamicRecord(value) || !(value.name === null || isString(value.name)) || !isString(value.email) || !Array.isArray(value.servers) || !value.servers.every(isString) || !isBoolean(value.owner)) return null;
	return {
		name: value.name,
		email: value.email,
		servers: [...value.servers],
		owner: value.owner
	};
}
function parseLicenseCoverage(value) {
	if (!isDynamicRecord(value) || !(value.ownerName === null || isString(value.ownerName)) || !isString(value.ownerEmail)) return null;
	return {
		ownerName: value.ownerName,
		ownerEmail: value.ownerEmail
	};
}
/** Returns null for a value that is not a license state in the account server shape. */
function parseLicenseState(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.available) || !(value.currency === null || isOneOf$1(BILLING_CURRENCIES, value.currency)) || !isCount(value.used) || !Array.isArray(value.users) || !Array.isArray(value.coveredBy)) return null;
	const license = value.license === null ? null : parseLicense(value.license);
	if (value.license !== null && !license) return null;
	const users = [];
	for (const item of value.users) {
		const user = parseLicenseUser(item);
		if (user) users.push(user);
	}
	const coveredBy = [];
	for (const item of value.coveredBy) {
		const coverage = parseLicenseCoverage(item);
		if (coverage) coveredBy.push(coverage);
	}
	return {
		available: value.available,
		currency: value.currency,
		license,
		used: value.used,
		users,
		coveredBy,
		...isBoolean(value.bundle) ? { bundle: value.bundle } : {},
		...isNumber(value.trialEnd) && Number.isSafeInteger(value.trialEnd) ? { trialEnd: value.trialEnd } : {}
	};
}
// packages/contracts/src/hosted-servers.ts
var HOSTED_SERVER_SIZE_NAMES = [
	"small",
	"default",
	"large"
];
var HOSTED_SERVER_STATES = [
	"awaiting_payment",
	"creating",
	"starting",
	"running",
	"stopping",
	"stopped",
	"waking",
	"error",
	"deleted"
];
/**
* The reason codes for a server in the error state, or for a server that stopped. They never contain
* provider text. `plan_ended`: the plan was cancelled or not paid, so the server stopped. Its data stays.
*/
var HOSTED_SERVER_ERRORS = [
	"provider_error",
	"provider_billing",
	"provider_limit",
	"start_failed",
	"plan_ended"
];
var HOSTED_SERVER_CONTACT_SUBJECT = "Custom OpenBot setup";
var HOSTED_SERVER_CONTACT_BODY = [
	"I’d like to discuss a custom OpenBot setup for my needs. Please get in touch so we can explore the available options.",
	"",
	"Here’s some additional context:",
	"",
	"[Tell us what you need]"
].join("\r\n");
`${encodeURIComponent(HOSTED_SERVER_CONTACT_SUBJECT)}${encodeURIComponent(HOSTED_SERVER_CONTACT_BODY)}`;
function isHostedServerSize(value) {
	return isOneOf$1(HOSTED_SERVER_SIZE_NAMES, value);
}
function isHostedServerState(value) {
	return isOneOf$1(HOSTED_SERVER_STATES, value);
}
/** Returns null for a value that is not a hosted server summary. */
function parseHostedServerSummary(value) {
	if (!isDynamicRecord(value) || !isString(value.serverId) || !isString(value.name) || !isHostedServerSize(value.size) || !isOneOf$1(BILLING_PLAN_IDS, value.plan) || !isOneOf$1(BILLING_INTERVALS, value.interval) || !isOneOf$1(BILLING_CURRENCIES, value.currency) || !isString(value.state) || !(value.error === null || isString(value.error)) || !isString(value.createdAt) || !isString(value.updatedAt)) return null;
	const state = isHostedServerState(value.state) ? value.state : "error";
	const error = state !== value.state ? "provider_error" : isOneOf$1(HOSTED_SERVER_ERRORS, value.error) ? value.error : null;
	return {
		deletionScheduledAt: typeof value.deletionScheduledAt === "number" && Number.isSafeInteger(value.deletionScheduledAt) && value.deletionScheduledAt > 0 ? value.deletionScheduledAt : null,
		serverId: value.serverId,
		name: value.name,
		size: value.size,
		plan: value.plan,
		interval: value.interval,
		currency: value.currency,
		state,
		error,
		createdAt: value.createdAt,
		updatedAt: value.updatedAt,
		...isStorageGb(value.storageGb) ? { storageGb: value.storageGb } : {}
	};
}
/**
* Returns null for a value that is not a hosted server list. A server that this app cannot read, for
* example with a plan that a newer Worker added, is left out, so the others still show.
*/
function parseHostedServerList(value) {
	if (!isDynamicRecord(value) || !isBoolean(value.available) || !Array.isArray(value.servers)) return null;
	const servers = [];
	for (const entry of value.servers) {
		const server = parseHostedServerSummary(entry);
		if (server) servers.push(server);
	}
	const maxServers = isNumber(value.maxServers) && Number.isSafeInteger(value.maxServers) && value.maxServers >= 0 ? value.maxServers : null;
	return {
		available: value.available,
		lifecycleAvailable: value.lifecycleAvailable === true,
		servers,
		maxServers
	};
}
function parsePlanPrice(value) {
	if (!isDynamicRecord(value) || !isBillingAmount(value.month) || !isBillingAmount(value.year)) return null;
	return {
		month: value.month,
		year: value.year
	};
}
/** A plan needs the base currencies. An optional currency that is missing or not valid is left out. */
function parsePlanPrices(value) {
	if (!isDynamicRecord(value)) return null;
	const eur = parsePlanPrice(value.eur);
	const usd = parsePlanPrice(value.usd);
	const pln = parsePlanPrice(value.pln);
	if (!eur || !usd || !pln) return null;
	const prices = {
		eur,
		usd,
		pln
	};
	for (const currency of BILLING_OPTIONAL_CURRENCIES) {
		const price = parsePlanPrice(value[currency]);
		if (price) prices[currency] = price;
	}
	return prices;
}
/** Returns null for a value that is not a plan catalog. A plan that this app cannot read is left out. */
function parseHostedServerCatalog(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.plans)) return null;
	const plans = [];
	for (const entry of value.plans) {
		if (!isDynamicRecord(entry) || !isOneOf$1(BILLING_PLAN_IDS, entry.id) || !isNumber(entry.diskGb) || !isNumber(entry.memberLimit) || !isNumber(entry.relativeSpeed)) continue;
		const prices = parsePlanPrices(entry.prices);
		if (!prices) continue;
		const plan = {
			id: entry.id,
			diskGb: entry.diskGb,
			memberLimit: entry.memberLimit,
			relativeSpeed: entry.relativeSpeed,
			prices
		};
		if (entry.soldOut === true) plan.soldOut = true;
		plans.push(plan);
	}
	return { plans };
}
/** The account service makes 32 random bytes in base64url. The claim goes into a shell command, so only these characters. */
var SERVER_CLAIM_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
function parseServerClaim(value) {
	if (!isDynamicRecord(value) || !isString(value.claim) || !SERVER_CLAIM_PATTERN.test(value.claim)) return null;
	if (!isNumber(value.expiresAt) || !Number.isFinite(value.expiresAt)) return null;
	return {
		claim: value.claim,
		expiresAt: value.expiresAt
	};
}
// packages/contracts/src/hosted-sites.ts
function isHostedSiteStatus(value) {
	return value === "active" || value === "deleted" || value === "expired" || value === "blocked";
}
/** Returns null for a value that is not a site summary in the desktop shape. */
function parseHostedSiteSummary(value) {
	if (!isDynamicRecord(value) || !isString(value.id) || !isString(value.hostname) || !isString(value.url) || !isString(value.title) || !isString(value.description) || value.framework !== "vanilla" && value.framework !== "astro" || !isHostedSiteStatus(value.status) || !isNumber(value.fileCount) || !isNumber(value.size) || value.expiresAt !== null && !isString(value.expiresAt) || !isString(value.updatedAt) || value.serverId !== void 0 && value.serverId !== null && !isString(value.serverId)) return null;
	return {
		id: value.id,
		hostname: value.hostname,
		url: value.url,
		title: value.title,
		description: value.description,
		framework: value.framework,
		status: value.status,
		fileCount: value.fileCount,
		size: value.size,
		expiresAt: value.expiresAt,
		updatedAt: value.updatedAt,
		serverId: isString(value.serverId) ? value.serverId : null
	};
}
/** Returns null for a value that is not a site list. An older account server sends no `used` count. */
function parseHostedSiteList(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.sites) || !isNumber(value.limit)) return null;
	const sites = [];
	for (const item of value.sites) {
		const site = parseHostedSiteSummary(item);
		if (!site) return null;
		sites.push(site);
	}
	const used = isNumber(value.used) ? value.used : sites.length;
	return {
		sites,
		limit: value.limit,
		used
	};
}
// packages/contracts/src/marketplace-links.ts
/**
* A submitted agent has a `crypto.randomUUID()` id; a curated agent has `openbot-curated-agent-<slug>`.
* Lower-case letters, digits and hyphens, at most 128. No dot and no slash, so an id cannot reach
* another path. The Worker decides if the agent exists.
*/
var MARKETPLACE_AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,127}$/u;
/**
* The Worker's `slugify`: lower-case letters, digits and hyphens, at most 64. No dot and no slash, so
* a slug cannot reach another path.
*/
var MARKETPLACE_SKILL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
function isMarketplaceAgentId(value) {
	return MARKETPLACE_AGENT_ID_PATTERN.test(value);
}
function isMarketplaceSkillSlug(value) {
	return MARKETPLACE_SKILL_SLUG_PATTERN.test(value);
}
// src/preload/app-decoding.ts
function decodeAppInfo(value) {
	const info = decodeRecord(value, "app info");
	const { platform, variant, analyticsCaptureUrl, analyticsInstallId, softwareRendering, hourCycle, aboveAppsSupport, photoPicker, pokebotsIntegrations } = info;
	if (!isOneOf$1([
		"darwin",
		"win32",
		"linux"
	], platform)) throw new Error("Invalid platform.");
	if (!isOneOf$1([
		"production",
		"dev",
		"preview"
	], variant)) throw new Error("Invalid variant.");
	if (analyticsCaptureUrl !== void 0 && !isString(analyticsCaptureUrl)) throw new Error("Invalid analytics capture URL.");
	if (analyticsInstallId !== void 0 && !isString(analyticsInstallId)) throw new Error("Invalid analytics install ID.");
	if (softwareRendering !== void 0 && !isBoolean(softwareRendering)) throw new Error("Invalid software rendering flag.");
	if (hourCycle !== void 0 && !isOneOf$1(["h12", "h23"], hourCycle)) throw new Error("Invalid hour cycle.");
	if (aboveAppsSupport !== void 0 && !isOneOf$1(["restart", "unsupported"], aboveAppsSupport)) throw new Error("Invalid agent dock screen support.");
	if (photoPicker !== void 0 && !isBoolean(photoPicker)) throw new Error("Invalid photo picker flag.");
	return {
		name: requiredString(info, "name"),
		version: requiredString(info, "version"),
		platform,
		variant,
		...analyticsCaptureUrl === void 0 ? {} : { analyticsCaptureUrl },
		...analyticsInstallId === void 0 ? {} : { analyticsInstallId },
		...softwareRendering === void 0 ? {} : { softwareRendering },
		...hourCycle === void 0 ? {} : { hourCycle },
		...aboveAppsSupport === void 0 ? {} : { aboveAppsSupport },
		...isBoolean(pokebotsIntegrations) ? { pokebotsIntegrations } : {},
		...photoPicker === void 0 ? {} : { photoPicker }
	};
}
/** The address of "Open Link in Side Panel": an http or https page, as main sends only those. */
function decodeLinkInPanelUrl(value) {
	if (typeof value !== "string" || value.length > 32768) throw new Error("Invalid link address.");
	const page = URL.parse(value);
	if (page?.protocol !== "http:" && page?.protocol !== "https:") throw new Error("Invalid link address.");
	return value;
}
function decodeAppShortcutCommand(value) {
	if (!isAppShortcutCommand(value)) throw new Error("Invalid shortcut command.");
	return value;
}
function decodeSentMessageStats(value) {
	const stats = decodeRecord(value, "sent message stats");
	const sentCount = requiredNumber(stats, "sentCount");
	if (!Number.isSafeInteger(sentCount) || sentCount < 0) throw new Error("Invalid sentCount.");
	return {
		firstSentAt: nullableString$2(stats, "firstSentAt"),
		sentCount
	};
}
function decodeAppSetupState(value) {
	const state = decodeRecord(value, "setup state");
	const { preferredProvider, preferredModel } = state;
	if (preferredProvider !== null && !isAgentProvider(preferredProvider)) throw new Error("Invalid preferredProvider.");
	if (preferredModel !== null && !isAgentModel(preferredModel)) throw new Error("Invalid preferredModel.");
	return {
		completed: requiredBoolean(state, "completed"),
		preferredProvider,
		preferredModel
	};
}
function decodeAnalyticsPreference(value) {
	return { enabled: requiredBoolean(decodeRecord(value, "analytics preference"), "enabled") };
}
var decodeApprovalAutomationPreference = guardedDecoder(isApprovalAutomationPreference, "approval automation preference");
function decodeBusyMessageModePreference(value) {
	const preference = decodeRecord(value, "busy message mode preference");
	if (!isBusyMessageMode(preference.mode)) throw new Error("Invalid busy message mode.");
	return { mode: preference.mode };
}
function decodeAgentDefaults(value) {
	const defaults = decodeRecord(value, "agent defaults");
	const decoded = { ...DEFAULT_AGENT_DEFAULTS };
	for (const key of AGENT_DEFAULT_KEYS) decoded[key] = requiredBoolean(defaults, key);
	if (!isPlanStartAfterMs(defaults.planStartAfterMs)) throw new Error("Invalid plan start time.");
	decoded.planStartAfterMs = defaults.planStartAfterMs;
	if (!isAutomationRunsPerHour(defaults.automationRunsPerHour)) throw new Error("Invalid local script limit.");
	decoded.automationRunsPerHour = defaults.automationRunsPerHour;
	decoded.commitCoAuthor = requiredBoolean(defaults, "commitCoAuthor");
	return decoded;
}
function decodeAgentMemoryLimitPreference(value) {
	const preference = decodeRecord(value, "agent memory limit preference");
	if (!isAgentMemoryLimit(preference.limit)) throw new Error("Invalid agent memory limit.");
	return { limit: preference.limit };
}
function decodeAppLanguagePreference(value) {
	const preference = decodeRecord(value, "language preference");
	if (!isAppLanguage(preference.language)) throw new Error("Invalid language.");
	return { language: preference.language };
}
function decodeAppLogoColorPreference(value) {
	const preference = decodeRecord(value, "logo color preference");
	if (!isAppLogoColor(preference.color)) throw new Error("Invalid logo color.");
	return { color: preference.color };
}
/** Only a hex color passes: each one becomes a CSS property value in the page. */
function decodeThemePalette(palette) {
	if (!isAppThemePalette(palette)) throw new Error("Invalid theme palette.");
	return {
		id: palette.id,
		name: palette.name,
		scheme: palette.scheme,
		colors: { ...palette.colors }
	};
}
/** A chat background becomes a CSS property value in the page, so only a hex color or null passes. */
function decodeChatBackground(value) {
	if (value !== null && !isChatBackgroundColor(value)) throw new Error("Invalid chat background.");
	return value;
}
/** A font name becomes part of a CSS font list in the page, so only a name that can go there passes. */
function decodeFontFamily(value) {
	if (value !== null && !isAppFontFamily(value)) throw new Error("Invalid font.");
	return value;
}
function decodeInstalledFonts(value) {
	if (!Array.isArray(value) || !value.every(isAppFontFamily)) throw new Error("Invalid installed fonts.");
	return [...value];
}
function decodeAppAppearancePreference(value) {
	const preference = decodeRecord(value, "appearance preference");
	if (!isAppAppearance(preference.appearance)) throw new Error("Invalid appearance.");
	if (typeof preference.transparentWindow !== "boolean") throw new Error("Invalid transparent window.");
	if (preference.palette !== null && !isAppThemePaletteId(preference.palette)) throw new Error("Invalid theme palette.");
	const palettes = decodeList$1(preference.palettes, "theme palettes", decodeThemePalette);
	return {
		appearance: preference.appearance,
		transparentWindow: preference.transparentWindow,
		palette: preference.palette,
		palettes,
		chatBackgroundLight: decodeChatBackground(preference.chatBackgroundLight),
		chatBackgroundDark: decodeChatBackground(preference.chatBackgroundDark),
		interfaceFont: decodeFontFamily(preference.interfaceFont),
		codeFont: decodeFontFamily(preference.codeFont)
	};
}
function decodeAppInterfaceSizePreference(value) {
	const preference = decodeRecord(value, "interface size preference");
	if (!isAppInterfaceSize(preference.percent)) throw new Error("Invalid interface size.");
	return { percent: preference.percent };
}
function decodeChatWindowTargets(value) {
	if (!Array.isArray(value)) throw new Error("Invalid chat windows.");
	return value.map((item) => {
		const target = decodeRecord(item, "chat window");
		if (!isString(target.serverId) || !isString(target.agentId)) throw new Error("Invalid chat window.");
		return {
			serverId: target.serverId,
			agentId: target.agentId
		};
	});
}
function decodeCentralAuthState(value) {
	const state = decodeRecord(value, "account state");
	switch (state.status) {
		case "loading":
		case "signing_in": return { status: state.status };
		case "signed_out":
			if (state.reason !== void 0 && state.reason !== "keyring_changed") throw new Error("Invalid signed-out reason.");
			if (state.provider !== void 0 && state.provider !== "workos") throw new Error("Invalid account sign-in provider.");
			return {
				status: "signed_out",
				...state.reason === "keyring_changed" ? { reason: "keyring_changed" } : {},
				...state.provider === "workos" ? { provider: "workos" } : {}
			};
		case "code_sent": {
			const { developmentCode, issue } = state;
			if (developmentCode !== void 0 && !isString(developmentCode)) throw new Error("Invalid developmentCode.");
			return {
				status: "code_sent",
				challengeId: requiredString(state, "challengeId"),
				email: requiredString(state, "email"),
				expiresAt: requiredNumber(state, "expiresAt"),
				resendAvailableAt: requiredNumber(state, "resendAvailableAt"),
				...developmentCode === void 0 ? {} : { developmentCode },
				...issue === void 0 ? {} : { issue: decodeCentralAuthIssue(issue) }
			};
		}
		case "company_sign_in": {
			const { issue, provider } = state;
			if (provider !== void 0 && provider !== "workos") throw new Error("Invalid account sign-in provider.");
			return {
				status: "company_sign_in",
				email: requiredString(state, "email"),
				...provider === void 0 ? {} : { provider },
				...issue === void 0 ? {} : { issue: decodeCentralAuthIssue(issue) }
			};
		}
		case "signed_in": return {
			status: "signed_in",
			user: decodeCentralAuthUser(state.user)
		};
		case "error": return {
			status: "error",
			issue: decodeCentralAuthIssue(state.issue)
		};
		default: throw new Error("Invalid account status.");
	}
}
function decodeCentralAuthUser(value) {
	const user = decodeRecord(value, "account user");
	return {
		id: requiredString(user, "id"),
		email: requiredString(user, "email"),
		name: nullableString$2(user, "name"),
		avatarUrl: nullableString$2(user, "avatarUrl"),
		...optionalAnalyticsEnabled(user),
		...optionalChatColor(user)
	};
}
function optionalChatColor(user) {
	const { chatColor } = user;
	if (chatColor === void 0) return {};
	if (chatColor !== null && !isAvatarColor(chatColor)) throw new Error("Invalid chatColor.");
	return { chatColor };
}
function optionalAnalyticsEnabled(user) {
	const { analyticsEnabled } = user;
	if (analyticsEnabled === void 0) return {};
	if (analyticsEnabled !== null && !isBoolean(analyticsEnabled)) throw new Error("Invalid analyticsEnabled.");
	return { analyticsEnabled };
}
function decodeCentralAuthIssue(value) {
	const issue = decodeRecord(value, "account issue");
	const { retryAfterSeconds, reference } = issue;
	if (retryAfterSeconds !== void 0 && !isNumber(retryAfterSeconds)) throw new Error("Invalid retryAfterSeconds.");
	if (reference !== void 0 && !isString(reference)) throw new Error("Invalid reference.");
	return {
		code: requiredString(issue, "code"),
		message: requiredString(issue, "message"),
		...retryAfterSeconds === void 0 ? {} : { retryAfterSeconds },
		...reference === void 0 ? {} : { reference }
	};
}
function decodeMobileConnectTicket(value) {
	const ticket = decodeRecord(value, "Mobile Connect ticket");
	return {
		qrData: requiredString(ticket, "qrData"),
		expiresAt: requiredNumber(ticket, "expiresAt")
	};
}
function decodeMobileConnectLink(value) {
	const link = decodeRecord(value, "Mobile Connect link");
	return {
		url: requiredString(link, "url"),
		createdAt: requiredNumber(link, "createdAt")
	};
}
function decodeMobileConnectedDevices(value) {
	return decodeList$1(value, "connected device list", (device) => {
		const { platform } = device;
		if (!isOneOf$1([
			"ios",
			"android",
			"unknown"
		], platform)) throw new Error("Invalid platform.");
		return {
			sessionId: requiredString(device, "sessionId"),
			name: requiredString(device, "name"),
			platform,
			connectedAt: requiredNumber(device, "connectedAt"),
			lastActiveAt: requiredNumber(device, "lastActiveAt"),
			via: device.via === "link" ? "link" : "code"
		};
	});
}
function decodeAccountSessions(value) {
	return decodeList$1(value, "account session list", (session) => {
		const { kind, hostedServer } = session;
		if (!isOneOf$1(["desktop", "mobile"], kind)) throw new Error("Invalid kind.");
		if (hostedServer !== void 0 && !isBoolean(hostedServer)) throw new Error("Invalid hostedServer.");
		return {
			sessionId: requiredString(session, "sessionId"),
			name: requiredString(session, "name"),
			kind,
			current: requiredBoolean(session, "current"),
			connectedAt: requiredNumber(session, "connectedAt"),
			lastActiveAt: requiredNumber(session, "lastActiveAt"),
			...hostedServer === void 0 ? {} : { hostedServer }
		};
	});
}
function decodeUpdateStatus(value) {
	const status = decodeRecord(value, "update status");
	const { phase, errorCode, managedByHost, scheduledRestart, idleRestart, stagedVersion, requiredVersion, retryScheduled } = status;
	if (!isOneOf$1(UPDATE_PHASES, phase)) throw new Error("Invalid phase.");
	if (errorCode !== null && !isOneOf$1([
		"check_failed",
		"download_failed",
		"install_failed"
	], errorCode)) throw new Error("Invalid errorCode.");
	if (managedByHost !== void 0 && !isBoolean(managedByHost)) throw new Error("Invalid managedByHost.");
	if (stagedVersion !== void 0 && !isString(stagedVersion)) throw new Error("Invalid stagedVersion.");
	if (requiredVersion !== void 0 && !isString(requiredVersion)) throw new Error("Invalid requiredVersion.");
	if (retryScheduled !== void 0 && !isBoolean(retryScheduled)) throw new Error("Invalid retryScheduled.");
	return {
		phase,
		currentVersion: requiredString(status, "currentVersion"),
		availableVersion: nullableString$2(status, "availableVersion"),
		progress: nullableNumber$1(status, "progress"),
		checkedAt: nullableString$2(status, "checkedAt"),
		message: nullableString$2(status, "message"),
		errorCode,
		...managedByHost === void 0 ? {} : { managedByHost },
		...scheduledRestart === void 0 ? {} : { scheduledRestart: decodeScheduledUpdateRestart(scheduledRestart) },
		...idleRestart === void 0 ? {} : { idleRestart: decodeIdleRestart(idleRestart) },
		...stagedVersion === void 0 ? {} : { stagedVersion },
		...requiredVersion === void 0 ? {} : { requiredVersion },
		...retryScheduled === void 0 ? {} : { retryScheduled }
	};
}
function decodeIdleRestart(value) {
	const { target, waitingFor, error } = decodeRecord(value, "idle restart");
	if (!isOneOf$1(IDLE_RESTART_TARGETS, target)) throw new Error("Invalid target.");
	if (!Array.isArray(waitingFor) || !waitingFor.every(isString)) throw new Error("Invalid waitingFor.");
	if (error !== void 0 && !isString(error)) throw new Error("Invalid error.");
	return {
		target,
		waitingFor: [...waitingFor],
		...error === void 0 ? {} : { error }
	};
}
function decodeUpdatePreference(value) {
	const preference = decodeRecord(value, "update preference");
	return {
		autoDownload: requiredBoolean(preference, "autoDownload"),
		allowRemoteUpdates: requiredBoolean(preference, "allowRemoteUpdates"),
		autoInstall: requiredBoolean(preference, "autoInstall"),
		autoUpdateProviders: requiredBoolean(preference, "autoUpdateProviders")
	};
}
function decodeAppBehaviorPreference(value) {
	const preference = decodeRecord(value, "app behavior preference");
	return {
		launchAtLogin: nullableBoolean(preference, "launchAtLogin"),
		keepRunningInBackground: nullableBoolean(preference, "keepRunningInBackground"),
		keepAwake: nullableBoolean(preference, "keepAwake"),
		keepAwakeOnBattery: nullableBoolean(preference, "keepAwakeOnBattery"),
		quitGuard: decodeQuitGuard(preference.quitGuard)
	};
}
function decodeQuitGuard(value) {
	if (value === null) return null;
	if (!isOneOf$1(QUIT_GUARDS, value)) throw new Error("Invalid quitGuard.");
	return value;
}
function decodeExternalLinkPreference(value) {
	const target = decodeExternalLinkTarget(decodeRecord(value, "external link preference").target);
	if (!target) throw new Error("Invalid external link target.");
	return { target };
}
function decodeExternalLinkBrowser(value) {
	const browser = decodeRecord(value, "browser");
	return {
		name: requiredString(browser, "name"),
		path: requiredString(browser, "path")
	};
}
function decodeExternalLinkBrowserOrNull(value) {
	return value === null ? null : decodeExternalLinkBrowser(value);
}
function decodeExternalLinkBrowsers(value) {
	const list = decodeRecord(value, "browser list");
	if (!Array.isArray(list.browsers)) throw new Error("Invalid browser list.");
	return {
		defaultBrowser: decodeExternalLinkBrowserOrNull(list.defaultBrowser),
		browsers: list.browsers.map(decodeExternalLinkBrowser)
	};
}
function decodeExternalLinkFallback(value) {
	return { name: requiredString(decodeRecord(value, "external link fallback"), "name") };
}
function decodeRemoteSessionReusePreference(value) {
	return { keepBetweenRuns: requiredBoolean(decodeRecord(value, "remote session preference"), "keepBetweenRuns") };
}
function decodeRemoteNetworkRouteState(value) {
	const state = decodeRecord(value, "remote network route");
	if (!isRemoteNetworkRoute(state.route)) throw new Error("Invalid remote network route.");
	return {
		route: state.route,
		tailscaleConnected: requiredBoolean(state, "tailscaleConnected")
	};
}
function decodeNotificationPreference(value) {
	const preference = decodeRecord(value, "notification preference");
	return {
		desktopNotifications: requiredBoolean(preference, "desktopNotifications"),
		messagePreview: requiredBoolean(preference, "messagePreview")
	};
}
function decodeNotificationOpenedEvent(value) {
	const opened = decodeRecord(value, "opened notification");
	return {
		serverId: requiredString(opened, "serverId"),
		agentId: requiredString(opened, "agentId"),
		threadId: nullableString$2(opened, "threadId"),
		...opened.channelId === void 0 ? {} : { channelId: requiredString(opened, "channelId") }
	};
}
function decodeWorkflowNotificationOpenedEvent(value) {
	const opened = decodeRecord(value, "opened workflow notification");
	return {
		serverId: requiredString(opened, "serverId"),
		workflowId: requiredString(opened, "workflowId")
	};
}
var VOICE_MODEL_PHASES = [
	"missing",
	"downloading",
	"ready",
	"error"
];
function decodeVoiceModelStatus(value) {
	const status = decodeRecord(value, "voice model status");
	const { modelId, phase, progress } = status;
	if (!isVoiceModelId(modelId) || !isOneOf$1(VOICE_MODEL_PHASES, phase) || progress !== null && !isNumber(progress)) throw new Error("Invalid voice model status.");
	return {
		modelId,
		phase,
		progress,
		message: nullableString$2(status, "message")
	};
}
function decodeVoiceModelStatuses(value) {
	return decodeList$1(value, "voice model status list", decodeVoiceModelStatus);
}
function decodeVoiceSettings(value) {
	const { modelId, language } = decodeRecord(value, "voice settings");
	if (!isVoiceModelId(modelId) || !isVoiceLanguage(language)) throw new Error("Invalid voice settings.");
	return {
		modelId,
		language
	};
}
function decodeVoiceTranscriptionResult(value) {
	return { text: requiredString(decodeRecord(value, "voice transcription"), "text") };
}
function decodeVoiceStream(value) {
	return { streamId: requiredString(decodeRecord(value, "voice stream"), "streamId") };
}
function decodeVoiceStreamTranscript(value) {
	const transcript = decodeRecord(value, "voice stream transcript");
	return {
		streamId: requiredString(transcript, "streamId"),
		text: requiredString(transcript, "text")
	};
}
function decodeSpeechModelStatus(value) {
	const status = decodeRecord(value, "speech model status");
	const { modelId, phase, progress } = status;
	if (!isSpeechModelId(modelId) || !isOneOf$1(VOICE_MODEL_PHASES, phase) || progress !== null && !isNumber(progress)) throw new Error("Invalid speech model status.");
	return {
		modelId,
		phase,
		progress,
		message: nullableString$2(status, "message")
	};
}
function decodeSpeechSettings(value) {
	const settings = decodeRecord(value, "speech settings");
	const { modelId, voice, elevenLabsVoice, xaiVoice, speed, codexLiveVoice, turnPauseMs } = settings;
	if (!isSpeechModelId(modelId) || !isSpeechVoice(voice) || !isElevenLabsSpeechVoice(elevenLabsVoice) || !isXaiSpeechVoice(xaiVoice) || !isSpeechSpeed(speed) || !(codexLiveVoice === null || isCodexLiveVoice(codexLiveVoice)) || !isVoiceTurnPause(turnPauseMs)) throw new Error("Invalid speech settings.");
	return {
		readReplies: requiredBoolean(settings, "readReplies"),
		modelId,
		voice,
		elevenLabsVoice,
		xaiVoice,
		speed,
		codexLive: requiredBoolean(settings, "codexLive"),
		codexLiveVoice,
		turnPauseMs
	};
}
function decodeVoiceLiveSession(value) {
	const session = decodeRecord(value, "live voice session");
	return {
		sessionId: requiredString(session, "sessionId"),
		sdp: requiredString(session, "sdp")
	};
}
function decodeGeminiLiveToken(value) {
	const token = decodeRecord(value, "Gemini Live token");
	return {
		token: requiredString(token, "token"),
		taskSetup: requiredBoolean(token, "taskSetup")
	};
}
function decodeGeminiLiveAvailable(value) {
	if (typeof value !== "boolean") throw new Error("Invalid Gemini Live availability.");
	return value;
}
function decodeGeminiLiveAskId(value) {
	if (typeof value !== "string" || !value) throw new Error("Invalid Gemini Live request.");
	return value;
}
function decodeGeminiLiveReply(value) {
	if (value !== null && typeof value !== "string") throw new Error("Invalid Gemini Live reply.");
	return value;
}
function decodeVoiceDictionarySnapshot(value) {
	decodeRecord(value, "voice dictionary snapshot");
	return normalizeVoiceDictionarySnapshot(value);
}
function decodeVoiceLiveEvent(value) {
	const event = decodeRecord(value, "live voice event");
	const sessionId = requiredString(event, "sessionId");
	if (event.type === "ended") return {
		type: "ended",
		sessionId,
		error: nullableString$2(event, "error")
	};
	const { role } = event;
	if (event.type !== "transcript" || role !== "user" && role !== "assistant") throw new Error("Invalid live voice event.");
	return {
		type: "transcript",
		sessionId,
		role,
		text: requiredString(event, "text"),
		final: requiredBoolean(event, "final")
	};
}
function decodeSpeechAudio(value) {
	const { pcm, sampleRate } = decodeRecord(value, "speech audio");
	if (!(pcm instanceof Uint8Array) || pcm.byteLength % 2 !== 0 || !isNumber(sampleRate) || sampleRate <= 0) throw new Error("Invalid speech audio.");
	return {
		pcm,
		sampleRate
	};
}
function decodeVoiceServerSettings(value) {
	if (value === null) return null;
	if (!isVoiceServerSettings(value)) throw new Error("Invalid voice server settings.");
	const { address, hasApiKey, routes } = value;
	const { dictation, speech, transcriptionModel, speechModel, voice } = routes;
	return {
		address,
		hasApiKey,
		routes: {
			dictation,
			speech,
			transcriptionModel,
			speechModel,
			voice
		}
	};
}
function decodeVoiceServerProbe(value) {
	if (!isVoiceServerProbe(value)) throw new Error("Invalid voice server test result.");
	if (!value.ok) return {
		ok: false,
		field: value.field,
		message: value.message
	};
	const { transcription, speech, voices } = value.models;
	return {
		ok: true,
		models: {
			transcription: [...transcription],
			speech: [...speech],
			voices: [...voices]
		}
	};
}
function decodeExportResult(value) {
	return { saved: requiredBoolean(decodeRecord(value, "export result"), "saved") };
}
function decodePendingListing(value) {
	return typeof value === "string" && isPluginSlug(value) ? value : null;
}
function decodePendingAgentTemplate(value) {
	return typeof value === "string" && isAgentTemplateId(value) ? value : null;
}
function decodePendingMarketplaceListing(value) {
	if (!isDynamicRecord(value) || !isString(value.id)) return null;
	if (value.kind === "agent" && isMarketplaceAgentId(value.id)) return {
		kind: "agent",
		id: value.id
	};
	if (value.kind === "skill" && isMarketplaceSkillSlug(value.id)) return {
		kind: "skill",
		id: value.id
	};
	return null;
}
/** The export skill's text, shown for the user to copy. It is Markdown, never markup. */
function decodeAgentImportSkill(value) {
	if (!isString(value) || !value) throw new Error("Invalid export skill response.");
	return value;
}
var decodeVoid = emptyDecoder("IPC returned unexpected data.");
function decodeHostedSite(value) {
	const site = parseHostedSiteSummary(value);
	if (!site) throw new Error("Invalid hosted site response.");
	return site;
}
function decodeHostedSiteList(value) {
	const list = parseHostedSiteList(value);
	if (!list) throw new Error("Invalid hosted site list response.");
	return list;
}
function decodeGitHubConnectorStatus(value) {
	const status = parseGitHubConnectorStatus(value);
	if (!status) throw new Error("Invalid GitHub connector response.");
	return status;
}
function decodeGitHubConnectorRepositories(value) {
	const repositories = parseGitHubConnectorRepositories(value);
	if (!repositories) throw new Error("Invalid GitHub repository list response.");
	return repositories;
}
function decodeLinkAccountStatus(value) {
	const status = parseLinkAccountStatus(value);
	if (!status) throw new Error("Invalid Link account response.");
	return status;
}
function decodeOnePasswordConnectorStatus(value) {
	const status = parseOnePasswordConnectorStatus(value);
	if (!status) throw new Error("Invalid 1Password connector response.");
	return status;
}
function decodeOnePasswordMachines(value) {
	const machines = parseOnePasswordMachines(value);
	if (!machines) throw new Error("Invalid 1Password machines response.");
	return machines;
}
function decodeBillingState(value) {
	const state = parseBillingState(value);
	if (!state) throw new Error("Invalid billing state response.");
	return state;
}
function decodeBillingDetails(value) {
	const details = parseBillingDetails(value);
	if (!details) throw new Error("Invalid billing details response.");
	return details;
}
function decodeLicenseState(value) {
	const state = parseLicenseState(value);
	if (!state) throw new Error("Invalid license state response.");
	return state;
}
function decodeHostedServer(value) {
	const server = parseHostedServerSummary(value);
	if (!server) throw new Error("Invalid hosted server response.");
	return server;
}
function decodeServerClaim(value) {
	const claim = parseServerClaim(value);
	if (!claim) throw new Error("Invalid server claim response.");
	return claim;
}
function decodeHostedServerCatalog(value) {
	const catalog = parseHostedServerCatalog(value);
	if (!catalog) throw new Error("Invalid hosted server plans response.");
	return catalog;
}
function decodeHostedServerList(value) {
	const list = parseHostedServerList(value);
	if (!list) throw new Error("Invalid hosted server list response.");
	return list;
}
/**
* The guard, not a decoder of its own: it is the assertion that a summary carries no `apiKey`, and a
* second implementation here could disagree with it. It fails closed on the whole list, so a main
* process that ever put a key in a row empties the picker rather than leaking one.
*/
function decodeCustomProviders(value) {
	if (!Array.isArray(value) || !value.every(isCustomProviderSummary)) throw new Error("Invalid custom provider list response.");
	return value;
}
function decodeCustomProviderResult(value) {
	if (!isCustomProviderResult(value)) throw new Error("Invalid custom provider response.");
	return value;
}
/** Fails closed on the whole list, like `decodeCustomProviders`: a scan row never carries a key. */
function decodeDetectedModelServers(value) {
	if (!Array.isArray(value) || !value.every(isDetectedModelServer)) throw new Error("Invalid model server list response.");
	return value;
}
/** Fails closed on the whole list: a scan row never carries an environment value. */
function decodeDetectedAcpAgents(value) {
	if (!Array.isArray(value) || !value.every(isDetectedAcpAgent)) throw new Error("Invalid agent list response.");
	return value;
}
/**
* The guard, as for the endpoints: it is the assertion that a summary carries no environment value,
* and it fails closed on the whole list.
*/
function decodeCustomAgents(value) {
	if (!Array.isArray(value) || !value.every(isCustomAgentSummary)) throw new Error("Invalid custom agent list response.");
	return value;
}
function decodeCustomAgentResult(value) {
	if (!isCustomAgentResult(value)) throw new Error("Invalid custom agent response.");
	return value;
}
function decodeCustomAgentUsage(value) {
	if (!Array.isArray(value) || value.length > CUSTOM_AGENT_LIMITS.agents || !value.every(isCustomAgentUsage)) throw new Error("Invalid custom agent usage response.");
	return value;
}
function decodeCustomAgentCheckResult(value) {
	if (!isCustomAgentCheckResult(value)) throw new Error("Invalid agent check response.");
	return value;
}
function decodeDiscoverModelsResult(value) {
	if (!isDiscoverModelsResult(value)) throw new Error("Invalid model list response.");
	return value;
}
function decodeProviderDetectionSettings(value) {
	if (!isProviderDetectionSettings(value)) throw new Error("Invalid detection settings response.");
	return value;
}
function decodeNullablePath(value) {
	if (value !== null && !isString(value)) throw new Error("Invalid directory response.");
	return value;
}
function decodeRemoteDesktopSetupFromMain(value) {
	if (!isRemoteDesktopSetupStatus(value)) throw new Error("Invalid remote desktop setup response.");
	return { ...value };
}
function decodeRemoteDesktopTestFromMain(value) {
	if (!isRemoteDesktopTestStatus(value)) throw new Error("Invalid remote desktop test response.");
	return { ...value };
}
function decodeBitwardenConnectorStatus(value) {
	if (!value || typeof value !== "object" || !("connected" in value) || !isBoolean(value.connected) || !("connecting" in value) || !isBoolean(value.connecting) || !("serverUrl" in value) || !(value.serverUrl === null || isString(value.serverUrl)) || !("error" in value) || !(value.error === null || isString(value.error))) throw new Error("Invalid Bitwarden connector response.");
	return {
		connected: value.connected,
		connecting: value.connecting,
		serverUrl: value.serverUrl,
		error: value.error
	};
}
function decodeEntityLink(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid entity link payload.");
	const readOptional = (key) => {
		const field = value[key];
		if (field === null || field === void 0) return null;
		if (!isString(field)) throw new Error("Invalid entity link payload.");
		return field;
	};
	return normalizeEntityLinkTarget({
		serverId: readOptional("serverId"),
		agentId: readOptional("agentId"),
		sessionId: readOptional("sessionId"),
		channelId: readOptional("channelId")
	});
}
function decodePendingEntityLink(value) {
	return value === null ? null : decodeEntityLink(value);
}
// src/preload/background-process-decoding.ts
function decodeBackgroundProcess(value) {
	if (!isBackgroundProcess(value)) throw new Error("Invalid background process.");
	const { id, pid, command, startedAt, ports, agentId } = value;
	return {
		id,
		pid,
		command,
		startedAt,
		ports: [...ports],
		agentId
	};
}
function decodeBackgroundProcesses(value) {
	if (value === null) return null;
	if (!Array.isArray(value)) throw new Error("Invalid background processes.");
	return value.map(decodeBackgroundProcess);
}
// node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
	const numericValues = Object.values(entries).filter((v) => typeof v === "number");
	return Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
}
function joinValues(array, separator = "|") {
	return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
	if (typeof value === "bigint") return value.toString();
	return value;
}
var Cached = class {
	constructor(getter) {
		this._getter = getter;
		this._value = void 0;
	}
	get value() {
		const getter = this._getter;
		if (getter !== void 0) {
			this._value = getter();
			this._getter = void 0;
		}
		return this._value;
	}
};
function cached(getter) {
	return new Cached(getter);
}
function nullish(input) {
	return input === null || input === void 0;
}
function cleanRegex(source) {
	const start = source.startsWith("^") ? 1 : 0;
	const end = source.endsWith("$") ? source.length - 1 : source.length;
	return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
	const ratio = val / step;
	const roundedRatio = Math.round(ratio);
	const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
	if (Math.abs(ratio - roundedRatio) < tolerance) return 0;
	return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
	Object.defineProperty(target, prop, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
/**
* Whichever object a def's `shape` currently answers from: the one the caller passed until the first read, the frozen copy after it.
*
* Its keys and descriptors read without invoking anything, which is what lets a discriminated union check its discriminator, and the cycle walk read a shape, without resolving a getter that references the schema being constructed. A def that answers `shape` from an accessor of its own has none.
*/
function rawShape(def) {
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
	return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
	Object.defineProperty(target, key, {
		get() {
			const value = getter();
			assignProp(this, key, value);
			return value;
		},
		enumerable: true,
		configurable: true
	});
}
function putProp(target, key, value) {
	if (key in target) assignProp(target, key, value);
	else target[key] = value;
}
/**
* Copies `keys` of `source`'s shape onto `target`, each value passed through `wrap`.
*
* A key the source has resolved is copied through now, so the derived shape states it outright and nothing has to resolve it to learn what it holds. A key the source still defers stays deferred, and reads back through the source's own `shape`, so it resolves once and both shapes get that one schema.
*/
function mirrorShape(target, source, keys, wrap) {
	const raw = sourceShape(source);
	for (const key of keys) {
		const desc = Object.getOwnPropertyDescriptor(raw, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => {
			const value = source._zod.def.shape[key];
			return wrap ? wrap(value, key) : value;
		});
		else putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
	}
}
function mirrorProps(target, source) {
	for (const key of Reflect.ownKeys(source)) {
		const desc = Object.getOwnPropertyDescriptor(source, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => source[key]);
		else putProp(target, key, desc.value);
	}
}
function mergeDefs(...defs) {
	const mergedDescriptors = {};
	for (const def of defs) {
		const descriptors = Object.getOwnPropertyDescriptors(def);
		Object.assign(mergedDescriptors, descriptors);
	}
	return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
	return JSON.stringify(str);
}
function slugify(input) {
	return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
	return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__*/ cached(() => {
	if (globalConfig.jitless) return false;
	if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) return false;
	try {
		new Function("");
		return true;
	} catch (_) {
		return false;
	}
});
function isPlainObject(o) {
	if (isObject(o) === false) return false;
	const ctor = o.constructor;
	if (ctor === void 0) return true;
	if (typeof ctor !== "function") return true;
	const prot = ctor.prototype;
	if (isObject(prot) === false) return false;
	if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
	return true;
}
function shallowClone(o) {
	if (isPlainObject(o)) return { ...o };
	if (Array.isArray(o)) return [...o];
	if (o instanceof Map) return new Map(o);
	if (o instanceof Set) return new Set(o);
	return o;
}
var propertyKeyTypes = /* @__PURE__*/ new Set([
	"string",
	"number",
	"symbol"
]);
function escapeRegex(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
	const cl = new inst._zod.constr(def ?? inst._zod.def);
	if (!def || params?.parent) cl._zod.parent = inst;
	return cl;
}
function normalizeParams(_params) {
	const params = _params;
	if (!params) return {};
	if (typeof params === "string") return { error: () => params };
	if (params?.message !== void 0) {
		if (params?.error !== void 0) throw new Error("Cannot specify both `message` and `error` params");
		params.error = params.message;
	}
	delete params.message;
	if (typeof params.error === "string") return {
		...params,
		error: () => params.error
	};
	return params;
}
function stringifyPrimitive(value) {
	if (typeof value === "bigint") return value.toString() + "n";
	if (typeof value === "string") return `"${value}"`;
	return `${value}`;
}
function optionalKeys(shape) {
	return Object.keys(shape).filter((k) => {
		return shape[k]._zod.optin !== void 0 && shape[k]._zod.optout === "optional";
	});
}
var NUMBER_FORMAT_RANGES = /*@__PURE__*/ (() => ({
	safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
	int32: [-2147483648, 2147483647],
	uint32: [0, 4294967295],
	float32: [-34028234663852886e22, 34028234663852886e22],
	float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
var BIGINT_FORMAT_RANGES = {
	int64: [/* @__PURE__*/ BigInt("-9223372036854775808"), /* @__PURE__*/ BigInt("9223372036854775807")],
	uint64: [/* @__PURE__*/ BigInt(0), /* @__PURE__*/ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".pick() cannot be used on object schemas containing refinements");
	const newShape = {};
	mirrorShape(newShape, schema, maskedKeys(schema, mask));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function maskedKeys(schema, mask) {
	const raw = sourceShape(schema);
	const keys = [];
	for (const key of Reflect.ownKeys(mask)) {
		if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) throw new Error(`Unrecognized key: "${String(key)}"`);
		if (mask[key]) keys.push(key);
	}
	return keys;
}
function omit(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".omit() cannot be used on object schemas containing refinements");
	const omitted = new Set(maskedKeys(schema, mask));
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function extend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to extend: expected a plain object");
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) {
		const existingShape = sourceShape(schema);
		for (const key of Reflect.ownKeys(shape)) if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
	}
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
	mirrorProps(newShape, shape);
	return newShape;
}
function safeExtend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to safeExtend: expected a plain object");
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
	if (!b?._zod?.def) throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
	if (a._zod.def.checks?.length) throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
	const newShape = {};
	mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
	mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
	return clone(a, mergeDefs(a._zod.def, {
		shape: newShape,
		get catchall() {
			return b._zod.def.catchall;
		},
		checks: b._zod.def.checks ?? []
	}));
}
function partial(Class, schema, mask, name = "partial") {
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({
		type: "optional",
		innerType: value
	})));
	return clone(schema, mergeDefs(schema._zod.def, {
		shape: newShape,
		checks: []
	}));
}
function required(Class, schema, mask) {
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({
		type: "nonoptional",
		innerType: value
	}));
	return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue !== true) return true;
	return false;
}
function explicitlyAborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue === false) return true;
	return false;
}
function prefixIssues(path, issues) {
	return issues.map((iss) => {
		var _a;
		(_a = iss).path ?? (_a.path = []);
		iss.path.unshift(path);
		return iss;
	});
}
function unwrapMessage(message) {
	return typeof message === "string" ? message : message?.message;
}
/** The leading size checks of `defChecks` that set an upper bound, each paired with it. */
function sizeCaps(defChecks) {
	const caps = [];
	for (const ch of defChecks ?? []) {
		const d = ch._zod.def;
		if (!/_(length|size)$|_equals$/.test(d.check)) break;
		const max = d.maximum ?? d.length ?? d.size;
		if (max >= 0) caps.push([max, ch]);
	}
	return caps;
}
function attachSchema(issues, start, inst) {
	var _a;
	for (let i = start; i < issues.length; i++) (_a = issues[i]).schema ?? (_a.schema = inst);
}
function finalizeIssue(iss, ctx, config) {
	var _a;
	const traits = iss.inst?._zod?.traits;
	if (traits?.has("$ZodType")) {
		if (traits.has("$ZodCheck")) (_a = iss).schema ?? (_a.schema = iss.inst);
		else iss.schema = iss.inst;
	}
	const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : void 0;
	const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
	const full = {};
	for (const k of Object.keys(iss)) {
		if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__") continue;
		full[k] = iss[k];
	}
	full.path ?? (full.path = []);
	full.message = message;
	if (ctx?.reportInput) full.input = iss.input;
	return full;
}
var highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
	const units = str.length;
	if (!highSurrogate.test(str)) return units;
	let count = units;
	for (let i = 0; i < units - 1; i++) if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
		count--;
		i++;
	}
	return count;
}
function getLengthableOrigin(input) {
	if (Array.isArray(input)) return "array";
	if (typeof input === "string") return "string";
	return "unknown";
}
function parsedType(data) {
	const t = typeof data;
	switch (t) {
		case "number": return Number.isNaN(data) ? "nan" : "number";
		case "object": {
			if (data === null) return "null";
			if (Array.isArray(data)) return "array";
			const obj = data;
			if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) return obj.constructor.name;
		}
	}
	return t;
}
function issue(...args) {
	const [iss, input, inst] = args;
	if (typeof iss === "string") return {
		message: iss,
		code: "custom",
		input,
		inst
	};
	return { ...iss };
}
/**
* Installs a trait's members on its prototype. Each value builds that member for the instance on first read; the built value shadows the accessor as an own property, so a detached `const { parse } = schema` keeps working.
*
* Call this from a `proto` initializer, which runs once per prototype — never per instance.
*/
function members(proto, table) {
	for (const key in table) {
		const desc = Object.getOwnPropertyDescriptor(table, key);
		if (desc.get) Object.defineProperty(proto, key, {
			...desc,
			enumerable: false
		});
		else defineBound(proto, key, desc.value);
	}
}
/** Shadows a prototype member with an own value, so a getter that builds from the instance runs once. */
function own(inst, key, value, enumerable = true) {
	Object.defineProperty(inst, key, {
		configurable: true,
		writable: true,
		enumerable,
		value
	});
	return value;
}
/** Like {@link own}, for a member that was never an own data property and has to stay out of `Object.keys`. */
function hide(inst, key, value) {
	return own(inst, key, value, false);
}
/** Adds members a table derives from the instance: each builds on first read and shadows as own data, and assignment shadows the same way, as when these were own properties. */
/* @__NO_SIDE_EFFECTS__ */
function derived(computes, table) {
	for (const key in computes) {
		const compute = computes[key];
		Object.defineProperty(table, key, {
			configurable: true,
			enumerable: true,
			get() {
				return own(this, key, compute(this));
			},
			set(value) {
				own(this, key, value);
			}
		});
	}
	return table;
}
function defineBound(proto, key, fn) {
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			return this == null ? fn : own(this, key, fn.bind(this));
		},
		set(value) {
			own(this, key, value);
		}
	});
}
/** Returns the prototype to install on, or `undefined` if this group is already installed on it. */
function claim$1(inst, sentinel) {
	const proto = Object.getPrototypeOf(inst);
	return sentinel in proto ? void 0 : proto;
}
var installing;
var broke = false;
var breaker = {
	configurable: true,
	get() {
		broke = true;
	}
};
/**
* Installs a lazily-derived internal on the `_zod` prototype of `inst`'s
* constructor, computed from the internals object itself and cached there on
* first read. One accessor per constructor rather than one per instance.
*/
function defineLazyInternal(inst, key, compute) {
	const proto = Object.getPrototypeOf(inst._zod);
	if (key in proto && installing !== inst._zod) {
		installing = void 0;
		return;
	}
	installing = inst._zod;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			Object.defineProperty(this, key, breaker);
			const outer = broke;
			broke = false;
			try {
				const value = compute(this);
				if (broke) delete this[key];
				else Object.defineProperty(this, key, {
					configurable: true,
					writable: true,
					value
				});
				broke = broke || outer;
				return value;
			} catch (err) {
				delete this[key];
				broke = broke || outer;
				throw err;
			}
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				value
			});
		}
	});
}
/**
* Installs `key` on `inst`'s prototype, computed by `make` on first read and cached there as an own
* data property. One accessor per constructor rather than one per instance, because an own accessor
* puts every instance after the first into v8 dictionary mode. The key doubles as the sentinel.
*/
function installLazyProp(inst, key, make, enumerable) {
	const proto = claim$1(inst, key);
	if (!proto) return;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			const desc = {
				configurable: true,
				writable: true,
				enumerable,
				value: void 0
			};
			Object.defineProperty(this, key, desc);
			desc.value = make(this);
			Object.defineProperty(this, key, desc);
			return desc.value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				enumerable,
				value
			});
		}
	});
}
/** Marks the thunk `_catch` synthesises for a constant catch value. `Function.length` cannot tell that thunk from a user callback — rest and defaulted parameters both report arity 0 — and a user callback reads `ctx.error`, whose issues only finalize correctly against the caller's per-parse error map. Provenance can say what arity cannot. A plain string key rather than `Symbol.for`, whose call at module scope no bundler can prove pure — the same shape that anchored `urlCanParse` into every build. */
var CONSTANT_CATCH = "~constantCatch";
/** Wraps a constant catch value in a thunk tagged with {@link CONSTANT_CATCH}. */
function constantCatch(value) {
	const fn = () => value;
	fn[CONSTANT_CATCH] = true;
	return fn;
}
// node_modules/zod/v4/core/core.js
var _a$1;
var _zodDesc = {
	value: void 0,
	enumerable: false
};
var _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
	const E = _E;
	if (E) {
		const saved = E.stackTraceLimit;
		if (typeof saved === "number") {
			try {
				E.stackTraceLimit = 0;
			} catch {
				_E = null;
				return new Definition();
			}
			try {
				return new Definition();
			} finally {
				E.stackTraceLimit = saved;
			}
		}
	}
	return new Definition();
}
/* @__NO_SIDE_EFFECTS__ */
function $constructor(name, initializer, proto, params) {
	const zodProto = {};
	function Internals(def) {
		this.def = def;
		this.constr = _;
		this.traits = /* @__PURE__ */ new Set();
	}
	Internals.prototype = zodProto;
	const protoMembers = proto;
	const initialized = protoMembers && /* @__PURE__ */ new WeakSet();
	function init(inst, def) {
		if (!inst._zod) {
			_zodDesc.value = new Internals(def);
			try {
				Object.defineProperty(inst, "_zod", _zodDesc);
			} finally {
				_zodDesc.value = void 0;
			}
		} else if (inst._zod.traits.has(name)) return;
		inst._zod.traits.add(name);
		initializer(inst, def);
		if (initialized) {
			const own = Object.getPrototypeOf(inst);
			const ctorProto = inst._zod.constr.prototype;
			let up = own;
			while (up && up !== ctorProto) up = Object.getPrototypeOf(up);
			const target = up ?? own;
			if (!initialized.has(target)) {
				initialized.add(target);
				members(target, protoMembers);
			}
		}
		const proto = _.prototype;
		for (const k in proto) {
			if (!Object.prototype.hasOwnProperty.call(proto, k)) continue;
			if (!(k in inst)) inst[k] = proto[k].bind(inst);
		}
	}
	const Parent = params?.Parent ?? Object;
	class Definition extends Parent {}
	Object.defineProperty(Definition, "name", { value: name });
	function _(def) {
		const inst = params?.Parent ? newError(Definition) : this;
		init(inst, def);
		const deferred = inst._zod.deferred;
		if (deferred) {
			for (const fn of deferred) fn();
			inst._zod.deferred = void 0;
		}
		const pp = globalThis.__zod_globalConfig?.postProcessor;
		if (pp) pp(inst);
		return inst;
	}
	Object.defineProperty(_, "init", { value: init });
	Object.defineProperty(_, Symbol.hasInstance, { value: (inst) => {
		if (params?.Parent && inst instanceof params.Parent) return true;
		return inst?._zod?.traits?.has(name);
	} });
	Object.defineProperty(_, "name", { value: name });
	return _;
}
var $ZodAsyncError = class extends Error {
	constructor() {
		super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
	}
};
var $ZodEncodeError = class extends Error {
	constructor(name) {
		super(`Encountered unidirectional transform during encode: ${name}`);
		this.name = "ZodEncodeError";
	}
};
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
	if (newConfig) Object.assign(globalConfig, newConfig);
	return globalConfig;
}
// node_modules/zod/v4/core/errors.js
function _getMessage() {
	const internals = this._zod;
	internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
	return internals.message;
}
function _setMessage(value) {
	this._zod.message = value;
}
var _messageDesc = {
	get: _getMessage,
	set: _setMessage,
	enumerable: true,
	configurable: true
};
var _issuesDesc = {
	value: void 0,
	enumerable: false
};
var _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
var initializer$1 = (inst, def) => {
	inst.name = "$ZodError";
	_issuesDesc.value = def;
	Object.defineProperty(inst, "issues", _issuesDesc);
	_issuesDesc.value = void 0;
	Object.defineProperty(inst, "message", _messageDesc);
	const proto = Object.getPrototypeOf(inst);
	if (!_installedToString.has(proto)) {
		_installedToString.add(proto);
		Object.defineProperty(proto, "toString", {
			configurable: true,
			enumerable: false,
			get() {
				const value = () => this.message;
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
				return value;
			},
			set(value) {
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
			}
		});
	}
};
var $ZodError = /* @__PURE__ */ $constructor("$ZodError", initializer$1);
/** Get-or-create `obj[key]` as an own data property. A path segment naming an inherited member
* ("toString", "constructor") would otherwise read through to the prototype, and assigning
* "__proto__" would hit the setter instead of creating a key. */
function node(obj, key, make) {
	if (!Object.prototype.hasOwnProperty.call(obj, key)) {
		if (key === "__proto__") Object.defineProperty(obj, key, {
			value: make(),
			writable: true,
			enumerable: true,
			configurable: true
		});
		else obj[key] = make();
	}
	return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
	const fieldErrors = {};
	const formErrors = [];
	for (const sub of error.issues) if (sub.path.length > 0) node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
	else formErrors.push(mapper(sub));
	return {
		formErrors,
		fieldErrors
	};
}
function formatError(error, mapper = (issue) => issue.message) {
	const fieldErrors = { _errors: [] };
	const processError = (error, path = []) => {
		for (const issue of error.issues) if (issue.code === "invalid_union" && issue.errors.length) issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
		else if (issue.code === "invalid_key") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else if (issue.code === "invalid_element") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else {
			const fullpath = [...path, ...issue.path];
			if (fullpath.length === 0) fieldErrors._errors.push(mapper(issue));
			else {
				let curr = fieldErrors;
				let i = 0;
				while (i < fullpath.length) {
					const el = fullpath[i];
					const terminal = i === fullpath.length - 1;
					if (el === "_errors") {
						if (terminal) curr._errors.push(mapper(issue));
						i++;
						continue;
					}
					if (!Object.prototype.hasOwnProperty.call(curr, el)) Object.defineProperty(curr, el, {
						value: { _errors: [] },
						enumerable: true,
						writable: true,
						configurable: true
					});
					const node = curr[el];
					if (terminal) node._errors.push(mapper(issue));
					curr = node;
					i++;
				}
			}
		}
	};
	processError(error);
	return fieldErrors;
}
// node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
	return {
		callee: params?.callee ?? callee,
		Err: params?.Err
	};
}
var _parse = (_Err) => {
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: false
		} : { async: false };
		const result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) throw new $ZodAsyncError();
		if (result.issues.length) {
			const e = new ((_params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, _params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
var _parseAsync = (_Err) => {
	const fn = async (schema, value, _ctx, params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: true
		} : { async: true };
		let result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) result = await result;
		if (result.issues.length) {
			const e = new ((params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: false
	} : { async: false };
	const result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
function failure(Err, issues, ctx) {
	let error;
	return {
		success: false,
		get error() {
			if (!error) {
				error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
				issues = void 0;
				ctx = void 0;
			}
			return error;
		},
		set error(e) {
			error = e;
			issues = void 0;
			ctx = void 0;
		}
	};
}
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true
	} : { async: true };
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
var COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
var COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
var validate = ((schema, value, _ctx) => {
	const validator = schema._zod.bag.validator;
	if (validator !== void 0) {
		if (validator(value) !== COMPILE_INVALID) return true;
		if (validator.definite === true && _ctx === void 0) return false;
	}
	return validateFallback(schema, value, _ctx);
});
function validateFallback(schema, value, _ctx) {
	const ctx = _ctx ? {
		..._ctx,
		async: false,
		abortEarly: true
	} : {
		async: false,
		abortEarly: true
	};
	const fallbackRun = schema._zod.bag.fallbackRun;
	let result;
	if (fallbackRun) {
		ctx[COMPILE_FALLBACK] = true;
		result = fallbackRun({
			value,
			issues: []
		}, ctx);
	} else result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length === 0;
}
var validateAsync$1 = async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true,
		abortEarly: true
	} : {
		async: true,
		abortEarly: true
	};
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length === 0;
};
var _encode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return parse(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _decode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		return parse(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _encodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _decodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
	return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
	return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/zod/v4/core/regexes.js
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
	return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
/** ISO 8601-1 duration regex. Does not support the 8601-2 extensions like negative durations or fractional/negative components. */
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
/** A regex for any UUID-like identifier: 8-4-4-4-12 hex pattern */
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
/** Returns a regex for validating an RFC 9562/4122 UUID.
*
* @param version Optionally specify a version 1-8. If no version is specified, all versions are supported. */
var uuid = (version) => {
	if (!version) return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
	return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
/** Practical email validation */
var email = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji$1 = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
	return new RegExp(_emoji$1, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
/** Anchors a pattern source. The interpolation lives here rather than at the call site because
* esbuild will not drop a `@__PURE__` call whose own argument interpolates a variable, but it
* will drop `anchor(dateSource)`. Keeping it inline pinned `date` into every bundle. */
function anchor(source) {
	return new RegExp(`^${source}$`);
}
var date = /*@__PURE__*/ anchor(dateSource);
function timeSource(args) {
	const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
	return typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
}
function time$1(args) {
	return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
	const opts = ["Z"];
	if (args.offset) opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
	const qualified = `${timeSource({
		precision: args.precision,
		seconds: true
	})}(?:${opts.join("|")})`;
	const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
	return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var anyString = /^[\s\S]{0,}$/;
var number$1 = /^-?\d+(?:\.\d+)?$/;
var boolean$1 = /^(?:true|false)$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;
// node_modules/zod/v4/core/checks.js
var $ZodCheck = /*@__PURE__*/ $constructor("$ZodCheck", (inst, def) => {
	var _a;
	inst._zod ?? (inst._zod = {});
	inst._zod.def = def;
	(_a = inst._zod).onattach ?? (_a.onattach = []);
});
/** Default `when` for length-based checks: run only on non-nullish values with a `length`. */
var _whenHasLength = (payload) => {
	const val = payload.value;
	return !nullish(val) && val.length !== void 0;
};
var numericOriginMap = {
	number: "number",
	bigint: "bigint",
	object: "date"
};
var $ZodCheckLessThan = /*@__PURE__*/ $constructor("$ZodCheckLessThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value <= def.value : payload.value < def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_big",
			maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckGreaterThan = /*@__PURE__*/ $constructor("$ZodCheckGreaterThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value >= def.value : payload.value > def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_small",
			minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMultipleOf = /*@__PURE__*/ $constructor("$ZodCheckMultipleOf", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		if (typeof payload.value !== typeof def.value) throw new Error("Cannot mix number and bigint in multiple_of check.");
		if (typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0) return;
		payload.issues.push({
			origin: typeof payload.value,
			code: "not_multiple_of",
			divisor: def.value,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckNumberFormat = /*@__PURE__*/ $constructor("$ZodCheckNumberFormat", (inst, def) => {
	$ZodCheck.init(inst, def);
	def.format = def.format || "float64";
	const isInt = def.format?.includes("int");
	const origin = isInt ? "int" : "number";
	const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
	inst._zod.check = (payload) => {
		const input = payload.value;
		if (isInt) {
			if (!Number.isInteger(input)) {
				payload.issues.push({
					expected: origin,
					format: def.format,
					code: "invalid_type",
					continue: false,
					input,
					inst
				});
				return;
			}
			if (!Number.isSafeInteger(input)) {
				if (input > 0) payload.issues.push({
					input,
					code: "too_big",
					maximum: Number.MAX_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				else payload.issues.push({
					input,
					code: "too_small",
					minimum: Number.MIN_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				return;
			}
		}
		if (input < minimum) payload.issues.push({
			origin: "number",
			input,
			code: "too_small",
			minimum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
		if (input > maximum) payload.issues.push({
			origin: "number",
			input,
			code: "too_big",
			maximum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMaxLength = /*@__PURE__*/ $constructor("$ZodCheckMaxLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units > def.maximum ? codePointLength(input) : units) <= def.maximum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_big",
			maximum: def.maximum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMinLength = /*@__PURE__*/ $constructor("$ZodCheckMinLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units) >= def.minimum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_small",
			minimum: def.minimum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckLengthEquals = /*@__PURE__*/ $constructor("$ZodCheckLengthEquals", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
		if (length === def.length) return;
		const origin = getLengthableOrigin(input);
		const tooBig = length > def.length;
		payload.issues.push({
			origin,
			...tooBig ? {
				code: "too_big",
				maximum: def.length
			} : {
				code: "too_small",
				minimum: def.length
			},
			inclusive: true,
			exact: true,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckStringFormat = /*@__PURE__*/ $constructor("$ZodCheckStringFormat", (inst, def) => {
	var _a, _b;
	$ZodCheck.init(inst, def);
	if (def.pattern) (_a = inst._zod).check ?? (_a.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: def.format,
			input: payload.value,
			...def.pattern ? { pattern: def.pattern.toString() } : {},
			inst,
			continue: !def.abort
		});
	});
	else (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /*@__PURE__*/ $constructor("$ZodCheckRegex", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "regex",
			input: payload.value,
			pattern: def.pattern.toString(),
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckLowerCase = /*@__PURE__*/ $constructor("$ZodCheckLowerCase", (inst, def) => {
	def.pattern ?? (def.pattern = lowercase);
	$ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /*@__PURE__*/ $constructor("$ZodCheckUpperCase", (inst, def) => {
	def.pattern ?? (def.pattern = uppercase);
	$ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /*@__PURE__*/ $constructor("$ZodCheckIncludes", (inst, def) => {
	$ZodCheck.init(inst, def);
	const escapedRegex = escapeRegex(def.includes);
	def.pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
	inst._zod.check = (payload) => {
		if (payload.value.includes(def.includes, def.position)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "includes",
			includes: def.includes,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckStartsWith = /*@__PURE__*/ $constructor("$ZodCheckStartsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.startsWith(def.prefix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "starts_with",
			prefix: def.prefix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckEndsWith = /*@__PURE__*/ $constructor("$ZodCheckEndsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.endsWith(def.suffix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "ends_with",
			suffix: def.suffix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckOverwrite = /*@__PURE__*/ $constructor("$ZodCheckOverwrite", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		payload.value = def.tx(payload.value);
	};
});
// node_modules/zod/v4/core/doc.js
var Doc = class {
	constructor(args = [], closed = {}) {
		this.content = [];
		this.indent = 0;
		this.args = args;
		this.closed = closed;
	}
	indented(fn) {
		this.indent += 1;
		try {
			fn(this);
		} finally {
			this.indent -= 1;
		}
	}
	write(arg) {
		if (typeof arg === "function") {
			arg(this, { execution: "sync" });
			arg(this, { execution: "async" });
			return;
		}
		const lines = arg.split("\n").filter((x) => x);
		const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
		const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
		for (const line of dedented) this.content.push(line);
	}
	compile() {
		const F = Function;
		const content = this?.content ?? [``];
		return new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {\n${content.join("\n")}\n};`)(...Object.values(this.closed));
	}
};
// node_modules/zod/v4/core/versions.js
var version = {
	major: 4,
	minor: 6,
	patch: 7
};
// node_modules/zod/v4/core/schemas.js
var $ZodType = /*@__PURE__*/ $constructor("$ZodType", (inst, def) => {
	var _a;
	inst ?? (inst = {});
	inst._zod.def = def;
	inst._zod.bag = inst._zod.bag || {};
	inst._zod.version = version;
	const defChecks = inst._zod.def.checks;
	const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
	for (const ch of checks) for (const fn of ch._zod.onattach) fn(inst);
	if (checks.length === 0) {
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred?.push(() => {
			inst._zod.run = inst._zod.parse;
		});
	} else {
		const runChecks = (payload, checks, ctx) => {
			if (payload.memo) return payload;
			let isAborted = aborted(payload);
			let asyncResult;
			for (const ch of checks) {
				if (ch._zod.def.when) {
					if (explicitlyAborted(payload)) continue;
					if (!ch._zod.def.when(payload)) continue;
				} else if (isAborted) continue;
				const currLen = payload.issues.length;
				const _ = ch._zod.check(payload);
				if (_ instanceof Promise && ctx?.async === false) throw new $ZodAsyncError();
				if (asyncResult || _ instanceof Promise) asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
					await _;
					if (payload.issues.length === currLen) return;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				});
				else {
					if (payload.issues.length === currLen) continue;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				}
			}
			if (asyncResult) return asyncResult.then(() => {
				return payload;
			});
			return payload;
		};
		const handleCanaryResult = (canary, payload, ctx) => {
			if (aborted(canary)) {
				canary.aborted = true;
				return canary;
			}
			const checkResult = runChecks(payload, checks, ctx);
			if (checkResult instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
			}
			return inst._zod.parse(checkResult, ctx);
		};
		inst._zod.run = (payload, ctx) => {
			if (ctx.skipChecks) return inst._zod.parse(payload, ctx);
			if (ctx.direction === "backward") {
				const canary = inst._zod.parse({
					value: payload.value,
					issues: []
				}, {
					...ctx,
					skipChecks: true
				});
				if (canary instanceof Promise) return canary.then((canary) => {
					return handleCanaryResult(canary, payload, ctx);
				});
				return handleCanaryResult(canary, payload, ctx);
			}
			const result = inst._zod.parse(payload, ctx);
			if (result instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return result.then((result) => runChecks(result, checks, ctx));
			}
			return runChecks(result, checks, ctx);
		};
	}
}, {
	get "~standard"() {
		return hide(this, "~standard", standardProps(this));
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	}
});
/** The Standard Schema surface for `inst`. Shared so wrappers can extend it without forcing it. */
var toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync(inst, value) {
	const ctx = { async: true };
	return toStandardResult(await inst._zod.run({
		value,
		issues: []
	}, ctx), ctx);
}
function standardProps(inst) {
	return {
		validate: (value) => {
			const ctx = { async: false };
			try {
				const r = inst._zod.run({
					value,
					issues: []
				}, ctx);
				if (!(r instanceof Promise)) return toStandardResult(r, ctx);
			} catch (_) {}
			return validateAsync(inst, value);
		},
		vendor: "zod",
		version: 1
	};
}
var $ZodString = /*@__PURE__*/ $constructor("$ZodString", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = def.pattern ?? anyString;
	inst._zod.parse = (payload, _) => {
		if (def.coerce) try {
			payload.value = String(payload.value);
		} catch (_) {}
		if (typeof payload.value === "string") return payload;
		payload.issues.push({
			expected: "string",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
var $ZodStringFormat = /*@__PURE__*/ $constructor("$ZodStringFormat", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	$ZodString.init(inst, def);
});
var $ZodGUID = /*@__PURE__*/ $constructor("$ZodGUID", (inst, def) => {
	def.pattern ?? (def.pattern = guid);
	$ZodStringFormat.init(inst, def);
});
var $ZodUUID = /*@__PURE__*/ $constructor("$ZodUUID", (inst, def) => {
	if (def.version) {
		const v = {
			v1: 1,
			v2: 2,
			v3: 3,
			v4: 4,
			v5: 5,
			v6: 6,
			v7: 7,
			v8: 8
		}[def.version];
		if (v === void 0) throw new Error(`Invalid UUID version: "${def.version}"`);
		def.pattern ?? (def.pattern = uuid(v));
	} else def.pattern ?? (def.pattern = uuid());
	$ZodStringFormat.init(inst, def);
});
var $ZodEmail = /*@__PURE__*/ $constructor("$ZodEmail", (inst, def) => {
	def.pattern ?? (def.pattern = email);
	$ZodStringFormat.init(inst, def);
});
function canParseURL(input) {
	try {
		if (typeof URL !== "undefined" && typeof URL.canParse === "function") return URL.canParse(input);
		new URL(input);
		return true;
	} catch {
		return false;
	}
}
function validateURL(trimmed, def) {
	if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) return canParseURL(trimmed) || 2;
	return parseURLObject(trimmed, def);
}
/** Parses a URL while preserving the non-normalizing HTTP guard. */
function parseURLObject(trimmed, def) {
	if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) return 1;
	try {
		if (typeof URL !== "undefined") {
			const URLStatic = URL;
			if (typeof URLStatic.parse === "function") return URLStatic.parse(trimmed) ?? 2;
		}
		return new URL(trimmed);
	} catch {
		return 2;
	}
}
var asciiTabOrNewline = /[\t\n\r]/g;
/** The URL parser deletes every ASCII tab, LF and CR from its input before it parses, so `new URL("https://exa\nmple.com")` reports on `example.com`. Applying the same deletion to the returned value closes the half of that divergence which can move the host; the parser's other rewrite, stripping C0 controls at the edges, cannot. */
function stripTabAndNewline(value) {
	return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
	hostname.lastIndex = 0;
	return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
	protocol.lastIndex = 0;
	return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
var $ZodURL = /*@__PURE__*/ $constructor("$ZodURL", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		try {
			const trimmed = payload.value.trim();
			const url = validateURL(trimmed, def);
			if (url === 1) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					note: "Invalid URL format",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === 2) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === true) {
				payload.value = stripTabAndNewline(trimmed);
				return;
			}
			if (def.hostname && !urlHostnameOk(url, def.hostname)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid hostname",
				pattern: def.hostname.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			if (def.protocol && !urlProtocolOk(url, def.protocol)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid protocol",
				pattern: def.protocol.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
			return;
		} catch (_) {
			payload.issues.push({
				code: "invalid_format",
				format: "url",
				input: payload.value,
				inst,
				continue: !def.abort
			});
		}
	};
});
var $ZodEmoji = /*@__PURE__*/ $constructor("$ZodEmoji", (inst, def) => {
	def.pattern ?? (def.pattern = emoji());
	$ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /*@__PURE__*/ $constructor("$ZodNanoID", (inst, def) => {
	if (def.length !== void 0 && (!Number.isInteger(def.length) || def.length < 1)) throw new Error(`Invalid nanoid length: ${def.length}`);
	def.pattern ?? (def.pattern = def.length === void 0 ? nanoid : nanoidOfLength(def.length));
	$ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link $ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var $ZodCUID = /*@__PURE__*/ $constructor("$ZodCUID", (inst, def) => {
	def.pattern ?? (def.pattern = cuid);
	$ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /*@__PURE__*/ $constructor("$ZodCUID2", (inst, def) => {
	def.pattern ?? (def.pattern = cuid2);
	$ZodStringFormat.init(inst, def);
});
var $ZodULID = /*@__PURE__*/ $constructor("$ZodULID", (inst, def) => {
	def.pattern ?? (def.pattern = ulid);
	$ZodStringFormat.init(inst, def);
});
var $ZodXID = /*@__PURE__*/ $constructor("$ZodXID", (inst, def) => {
	def.pattern ?? (def.pattern = xid);
	$ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /*@__PURE__*/ $constructor("$ZodKSUID", (inst, def) => {
	def.pattern ?? (def.pattern = ksuid);
	$ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /*@__PURE__*/ $constructor("$ZodISODateTime", (inst, def) => {
	def.pattern ?? (def.pattern = datetime(def));
	$ZodStringFormat.init(inst, def);
});
var $ZodISODate = /*@__PURE__*/ $constructor("$ZodISODate", (inst, def) => {
	def.pattern ?? (def.pattern = date);
	$ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /*@__PURE__*/ $constructor("$ZodISOTime", (inst, def) => {
	def.pattern ?? (def.pattern = time$1(def));
	$ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /*@__PURE__*/ $constructor("$ZodISODuration", (inst, def) => {
	def.pattern ?? (def.pattern = duration);
	$ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /*@__PURE__*/ $constructor("$ZodIPv4", (inst, def) => {
	def.pattern ?? (def.pattern = ipv4);
	$ZodStringFormat.init(inst, def);
});
/** An IPv6 address is written with hex digits, colons and dots, and nothing else. The guard is what makes the check below an IPv6 check: `new URL("http://[...]")` parses an authority, not an address, so `@` and `\` re-delimit it and `"::@1\\"` validates against the host `0.0.0.1`. The URL parser also deletes ASCII tab, LF and CR rather than failing, which is how `"::1\n"` validated as `::1`. */
var ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
	if (!ipv6Alphabet.test(value)) return false;
	return canParseURL(`http://[${value}]`);
}
var $ZodIPv6 = /*@__PURE__*/ $constructor("$ZodIPv6", (inst, def) => {
	def.pattern ?? (def.pattern = ipv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidIPv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "ipv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCIDRv4 = /*@__PURE__*/ $constructor("$ZodCIDRv4", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv4);
	$ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
	const parts = value.split("/");
	if (parts.length !== 2) return false;
	const [address, prefix] = parts;
	if (!prefix) return false;
	const prefixNum = Number(prefix);
	if (`${prefixNum}` !== prefix) return false;
	if (prefixNum < 0 || prefixNum > 128) return false;
	return isValidIPv6(address);
}
var $ZodCIDRv6 = /*@__PURE__*/ $constructor("$ZodCIDRv6", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidCIDRv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "cidrv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
function isValidBase64(data) {
	if (data === "") return true;
	if (/\s/.test(data)) return false;
	if (data.length % 4 !== 0) return false;
	try {
		atob(data);
		return true;
	} catch {
		return false;
	}
}
var base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
var $ZodBase64 = /*@__PURE__*/ $constructor("$ZodBase64", (inst, def) => {
	def.pattern ?? (def.pattern = base64Charset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
	if (!base64urlCharset.test(data)) return false;
	const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
	return isValidBase64(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}
var $ZodBase64URL = /*@__PURE__*/ $constructor("$ZodBase64URL", (inst, def) => {
	def.pattern ?? (def.pattern = base64urlCharset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64URL(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64url",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodE164 = /*@__PURE__*/ $constructor("$ZodE164", (inst, def) => {
	def.pattern ?? (def.pattern = e164);
	$ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
	try {
		const tokensParts = token.split(".");
		if (tokensParts.length !== 3) return false;
		const [header] = tokensParts;
		if (!header) return false;
		const parsedHeader = JSON.parse(atob(header));
		if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT") return false;
		if (!parsedHeader.alg) return false;
		if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm)) return false;
		return true;
	} catch {
		return false;
	}
}
var $ZodJWT = /*@__PURE__*/ $constructor("$ZodJWT", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidJWT(payload.value, def.alg)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "jwt",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodNumber = /*@__PURE__*/ $constructor("$ZodNumber", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = number$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Number(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) return payload;
		const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : void 0 : void 0;
		payload.issues.push({
			expected: "number",
			code: "invalid_type",
			input,
			inst,
			...received ? { received } : {}
		});
		return payload;
	};
});
var $ZodNumberFormat = /*@__PURE__*/ $constructor("$ZodNumberFormat", (inst, def) => {
	$ZodCheckNumberFormat.init(inst, def);
	$ZodNumber.init(inst, def);
});
var $ZodBoolean = /*@__PURE__*/ $constructor("$ZodBoolean", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = boolean$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Boolean(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "boolean") return payload;
		payload.issues.push({
			expected: "boolean",
			code: "invalid_type",
			input,
			inst
		});
		return payload;
	};
});
var $ZodUnknown = /*@__PURE__*/ $constructor("$ZodUnknown", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload) => payload;
});
var $ZodNever = /*@__PURE__*/ $constructor("$ZodNever", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _ctx) => {
		payload.issues.push({
			expected: "never",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
function capSize(inst, size) {
	const caps = sizeCaps(inst._zod.def.checks);
	if (!caps.length) return;
	const cap = Math.min(...caps.map((c) => c[0]));
	const parse = inst._zod.parse;
	inst._zod.parse = (payload, ctx) => {
		const n = size(payload.value);
		if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
			for (const [max, ch] of sizeCaps(inst._zod.def.checks)) if (n > max && ch._zod.def.when(payload)) {
				const start = payload.issues.length;
				ch._zod.check(payload);
				payload.issues[start].continue = false;
				attachSchema(payload.issues, start, inst);
				return payload;
			}
		}
		return parse(payload, ctx);
	};
}
var arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
	if (result.issues.length) final.issues.push(...prefixIssues(index, result.issues));
	final.value[index] = result.value;
}
var $ZodArray = /*@__PURE__*/ $constructor("$ZodArray", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!Array.isArray(input)) {
			payload.issues.push({
				expected: "array",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
		const proms = [];
		const abortEarly = ctx?.abortEarly;
		for (let i = 0; i < input.length; i++) {
			const item = input[i];
			const result = def.element._zod.run({
				value: item,
				issues: []
			}, ctx);
			if (result instanceof Promise) proms.push(result.then((result) => handleArrayResult(result, payload, i)));
			else {
				handleArrayResult(result, payload, i);
				if (abortEarly && result.issues.length !== 0 && aborted(result)) break;
			}
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
	capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
	const isPresent = key in input;
	const isOptionalOut = optout === "optional";
	if (!isPresent && isOptionalOut && optin === "optional") return;
	if (result.issues.length) {
		if (optin !== void 0 && isOptionalOut && !isPresent) return;
		final.issues.push(...prefixIssues(key, result.issues));
	}
	if (!isPresent && optin === void 0) {
		if (!result.issues.length) final.issues.push({
			code: "invalid_type",
			expected: "nonoptional",
			input: void 0,
			path: [key]
		});
		return;
	}
	if (result.value === void 0) {
		if (isPresent || optin === "defaulted" && !isOptionalOut) final.value[key] = void 0;
	} else final.value[key] = result.value;
}
var NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
	const keys = Object.keys(def.shape);
	const ownSymbols = Object.getOwnPropertySymbols(def.shape);
	const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
	const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
	for (const k of allKeys) if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
	const okeys = optionalKeys(def.shape);
	return {
		...def,
		allKeys,
		symbolKeys,
		keySet: new Set(keys),
		numKeys: keys.length,
		optionalKeys: new Set(okeys)
	};
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
	const unrecognized = [];
	const keySet = def.keySet;
	const _catchall = def.catchall._zod;
	const t = _catchall.def.type;
	const optin = _catchall.optin;
	const optout = _catchall.optout;
	let seen = 0;
	for (const key in input) {
		if (abortEarly && payload.issues.length !== seen) {
			if (aborted(payload, seen)) break;
			seen = payload.issues.length;
		}
		if (keySet.has(key)) continue;
		if (key === "__proto__") {
			if (t === "never") unrecognized.push(key);
			continue;
		}
		if (t === "never") {
			unrecognized.push(key);
			continue;
		}
		const r = _catchall.run({
			value: input[key],
			issues: []
		}, ctx);
		if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
		else handlePropertyResult(r, payload, key, input, optin, optout);
	}
	if (unrecognized.length) payload.issues.push({
		code: "unrecognized_keys",
		keys: unrecognized,
		input,
		inst,
		continue: true
	});
	if (!proms.length) return payload;
	return Promise.all(proms).then(() => {
		return payload;
	});
}
var $ZodObject = /*@__PURE__*/ $constructor("$ZodObject", (inst, def) => {
	$ZodType.init(inst, def);
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	const sh = desc?.get ? desc.get.raw : def.shape ?? {};
	if (sh) {
		const get = () => {
			const newSh = { ...sh };
			Object.defineProperty(def, "shape", { value: newSh });
			get.raw = newSh;
			return newSh;
		};
		get.raw = sh;
		Object.defineProperty(def, "shape", { get });
	}
	const _normalized = cached(() => normalizeDef(def));
	defineLazyInternal(inst, "propValues", (zod) => {
		const shape = zod.def.shape;
		const propValues = {};
		for (const key in shape) {
			const field = shape[key]._zod;
			if (field.values) {
				if (!Object.prototype.hasOwnProperty.call(propValues, key)) assignProp(propValues, key, /* @__PURE__ */ new Set());
				for (const v of field.values) propValues[key].add(v);
				if (field.optin !== void 0) propValues[key].add(void 0);
			}
		}
		return propValues;
	});
	const isObject$1 = isObject;
	const catchall = def.catchall;
	let value;
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject$1(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
		const proms = [];
		const shape = value.shape;
		const abortEarly = ctx?.abortEarly;
		let seen = payload.issues.length;
		for (const key of value.allKeys) {
			if (abortEarly && payload.issues.length !== seen) {
				if (aborted(payload, seen)) break;
				seen = payload.issues.length;
			}
			if (key === "__proto__") continue;
			const el = shape[key];
			const optin = el._zod.optin;
			const optout = el._zod.optout;
			const r = el._zod.run({
				value: input[key],
				issues: []
			}, ctx);
			if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
			else handlePropertyResult(r, payload, key, input, optin, optout);
		}
		if (!catchall) return proms.length ? Promise.all(proms).then(() => payload) : payload;
		return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
	};
});
var $ZodObjectJIT = /*@__PURE__*/ $constructor("$ZodObjectJIT", (inst, def) => {
	$ZodObject.init(inst, def);
	const superParse = inst._zod.parse;
	const _normalized = cached(() => normalizeDef(def));
	const memo = globalConfig.memoizer;
	const generateFastpass = (shape) => {
		const normalized = _normalized.value;
		const syms = normalized.symbolKeys;
		const doc = new Doc(["payload", "ctx"], {
			shape,
			inst,
			memo,
			syms
		});
		const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
		const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
		doc.write(`const input = payload.value;`);
		const ids = Object.create(null);
		let counter = 0;
		for (const key of normalized.allKeys) ids[key] = `key_${counter++}`;
		doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
		for (const key of normalized.allKeys) {
			if (key === "__proto__") continue;
			const id = ids[key];
			const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
			const isPresent = `${k} in input`;
			const schema = shape[key];
			const optin = schema?._zod?.optin;
			const isOptionalIn = optin !== void 0;
			const isOptionalOut = schema?._zod?.optout === "optional";
			doc.write(`const ${id} = ${parseStr(k)};`);
			if (isOptionalIn && isOptionalOut) {
				const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
				doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
			} else if (!isOptionalIn) doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
			else {
				doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
				if (optin === "defaulted") doc.write(`newResult[${k}] = ${id}.value;`);
				else doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
			}
		}
		doc.write(`payload.value = newResult;`);
		doc.write(`return payload;`);
		return doc.compile();
	};
	let fastpass;
	const isObject$2 = isObject;
	const jit = !globalConfig.jitless;
	const fastEnabled = jit && allowsEval.value;
	const catchall = def.catchall;
	let value;
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject$2(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
			if (!fastpass) fastpass = generateFastpass(def.shape);
			payload = fastpass(payload, ctx);
			if (!catchall) return payload;
			return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
		}
		return superParse(payload, ctx);
	};
});
function handleUnionResults(results, final, inst, ctx) {
	for (const result of results) if (result.issues.length === 0) {
		final.value = result.value;
		return final;
	}
	const nonaborted = results.filter((r) => !aborted(r));
	if (nonaborted.length === 1) {
		final.value = nonaborted[0].value;
		return nonaborted[0];
	}
	final.issues.push({
		code: "invalid_union",
		input: final.value,
		inst,
		errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
	});
	return final;
}
var $ZodUnion = /*@__PURE__*/ $constructor("$ZodUnion", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== void 0) ? "optional" : void 0);
	defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
	defineLazyInternal(inst, "values", (zod) => {
		if (zod.def.options.every((o) => o._zod.values)) return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		if (zod.def.options.every((o) => o._zod.pattern)) {
			const patterns = zod.def.options.map((o) => o._zod.pattern);
			return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
		}
	});
	const first = def.options.length === 1 ? def.options[0]._zod.run : null;
	inst._zod.parse = (payload, ctx) => {
		if (first) return first(payload, ctx);
		let async = false;
		const results = [];
		for (const option of def.options) {
			const result = option._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) {
				results.push(result);
				async = true;
			} else {
				if (result.issues.length === 0) return result;
				results.push(result);
			}
		}
		if (!async) return handleUnionResults(results, payload, inst, ctx);
		return Promise.all(results).then((results) => {
			return handleUnionResults(results, payload, inst, ctx);
		});
	};
});
function discriminatorMap(def) {
	const map = /* @__PURE__ */ new Map();
	for (const option of def.options) {
		const values = option._zod.propValues?.[def.discriminator];
		if (!values || values.size === 0) throw new Error(`Invalid discriminated union option at index "${def.options.indexOf(option)}"`);
		for (const value of values) if (map.has(value)) {
			if (value !== void 0) throw new Error(`Duplicate discriminator value "${String(value)}"`);
			map.set(value, null);
		} else map.set(value, option);
	}
	return map;
}
var $ZodDiscriminatedUnion = /*@__PURE__*/ $constructor("$ZodDiscriminatedUnion", (inst, def) => {
	def.inclusive = false;
	$ZodUnion.init(inst, def);
	const _super = inst._zod.parse;
	defineLazyInternal(inst, "propValues", (zod) => {
		const propValues = {};
		let undefinedCount = 0;
		for (const option of zod.def.options) {
			const pv = option._zod.propValues;
			if (!pv || Object.keys(pv).length === 0) throw new Error(`Invalid discriminated union option at index "${zod.def.options.indexOf(option)}"`);
			if (pv[zod.def.discriminator]?.has(void 0)) undefinedCount++;
			for (const [k, v] of Object.entries(pv)) {
				if (!Object.prototype.hasOwnProperty.call(propValues, k)) assignProp(propValues, k, /* @__PURE__ */ new Set());
				for (const val of v) propValues[k].add(val);
			}
		}
		if (!zod.def.unionFallback && undefinedCount > 1) propValues[zod.def.discriminator]?.delete(void 0);
		return propValues;
	});
	def.options.forEach((option, i) => {
		const propShape = rawShape(option._zod.def);
		if (propShape && !Object.prototype.hasOwnProperty.call(propShape, def.discriminator)) throw new Error(`Invalid discriminated union option at index "${i}"`);
	});
	const disc = cached(() => discriminatorMap(def));
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				code: "invalid_type",
				expected: "object",
				input,
				inst
			});
			return payload;
		}
		const value = input?.[def.discriminator];
		const opt = disc.value.get(value);
		if (opt && (value !== void 0 || ctx.direction !== "backward")) return opt._zod.run(payload, ctx);
		if (def.unionFallback || ctx.direction === "backward") return _super(payload, ctx);
		payload.issues.push({
			code: "invalid_union",
			errors: [],
			note: "No matching discriminator",
			discriminator: def.discriminator,
			options: Array.from(disc.value.keys()).filter((value) => disc.value.get(value) !== null),
			input,
			path: [def.discriminator],
			inst
		});
		return payload;
	};
});
var $ZodIntersection = /*@__PURE__*/ $constructor("$ZodIntersection", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		const left = def.left._zod.run({
			value: input,
			issues: []
		}, ctx);
		const right = def.right._zod.run({
			value: input,
			issues: []
		}, ctx);
		if (left instanceof Promise || right instanceof Promise) return Promise.all([left, right]).then(([left, right]) => {
			return handleIntersectionResults(payload, left, right);
		});
		return handleIntersectionResults(payload, left, right);
	};
});
function mergeValues(a, b) {
	if (a === b) return {
		valid: true,
		data: a
	};
	if (a instanceof Date && b instanceof Date && +a === +b) return {
		valid: true,
		data: a
	};
	if (isPlainObject(a) && isPlainObject(b)) {
		const bKeys = Object.keys(b);
		const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
		const newObj = {
			...a,
			...b
		};
		if (Object.prototype.hasOwnProperty.call(newObj, "__proto__")) delete newObj.__proto__;
		for (const key of sharedKeys) {
			if (key === "__proto__") continue;
			const sharedValue = mergeValues(a[key], b[key]);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
			};
			newObj[key] = sharedValue.data;
		}
		return {
			valid: true,
			data: newObj
		};
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return {
			valid: false,
			mergeErrorPath: []
		};
		const newArray = [];
		for (let index = 0; index < a.length; index++) {
			const itemA = a[index];
			const itemB = b[index];
			const sharedValue = mergeValues(itemA, itemB);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
			};
			newArray.push(sharedValue.data);
		}
		return {
			valid: true,
			data: newArray
		};
	}
	return {
		valid: false,
		mergeErrorPath: []
	};
}
function handleIntersectionResults(result, left, right) {
	const unrecKeys = /* @__PURE__ */ new Map();
	let unrecIssue;
	const keyIssues = /* @__PURE__ */ new Map();
	const collect = (iss, side) => {
		let keys;
		if (iss.code === "unrecognized_keys" && !iss.path?.length) {
			unrecIssue ?? (unrecIssue = iss);
			keys = iss.keys;
		} else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
			const k = String(iss.path[0]);
			if (!keyIssues.has(k)) keyIssues.set(k, iss);
			keys = [k];
		} else return false;
		for (const k of keys) {
			if (!unrecKeys.has(k)) unrecKeys.set(k, {});
			unrecKeys.get(k)[side] = true;
		}
		return true;
	};
	for (const iss of left.issues) if (!collect(iss, "l")) result.issues.push(iss);
	for (const iss of right.issues) if (!collect(iss, "r")) result.issues.push(iss);
	const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
	if (bothKeys.length) {
		const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
		if (aggregated.length) result.issues.push({
			...unrecIssue,
			keys: aggregated
		});
		for (const k of bothKeys) if (!aggregated.includes(k) && keyIssues.has(k)) result.issues.push(keyIssues.get(k));
	}
	const merged = mergeValues(left.value, right.value);
	if (!merged.valid) {
		if (aborted(result)) return result;
		throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
	}
	result.value = merged.data;
	return result;
}
var $ZodEnum = /*@__PURE__*/ $constructor("$ZodEnum", (inst, def) => {
	$ZodType.init(inst, def);
	const values = getEnumValues(def.entries);
	const valuesSet = new Set(values);
	inst._zod.values = valuesSet;
	defineLazyInternal(inst, "pattern", (zod) => {
		const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
		return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (valuesSet.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values,
			input,
			inst
		});
		return payload;
	};
});
var $ZodLiteral = /*@__PURE__*/ $constructor("$ZodLiteral", (inst, def) => {
	$ZodType.init(inst, def);
	const values = new Set(def.values);
	inst._zod.values = values;
	defineLazyInternal(inst, "pattern", (zod) => {
		const vals = zod.def.values;
		return new RegExp(vals.length ? `^(${vals.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (values.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values: def.values,
			input,
			inst
		});
		return payload;
	};
});
var $ZodTransform = /*@__PURE__*/ $constructor("$ZodTransform", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "optional";
	globalConfig.memoizer?.guard(inst);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		const _out = def.transform(payload.value, payload);
		if (ctx.async) return (_out instanceof Promise ? _out : Promise.resolve(_out)).then((output) => {
			payload.value = output;
			return payload;
		});
		if (_out instanceof Promise) throw new $ZodAsyncError();
		payload.value = _out;
		return payload;
	};
});
function handleOptionalResult(payload, result) {
	payload.value = result.issues.length ? void 0 : result.value;
	return payload;
}
var $ZodOptional = /*@__PURE__*/ $constructor("$ZodOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	inst._zod.optout = "optional";
	defineLazyInternal(inst, "values", (zod) => {
		const values = zod.def.innerType._zod.values;
		return values ? /* @__PURE__ */ new Set([...values, void 0]) : void 0;
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === void 0) {
			if (def.innerType._zod.optin !== "defaulted") return payload;
			const result = def.innerType._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) return result.then((result) => handleOptionalResult(payload, result));
			return handleOptionalResult(payload, result);
		}
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodExactOptional = /*@__PURE__*/ $constructor("$ZodExactOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
	inst._zod.parse = (payload, ctx) => {
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodNullable = /*@__PURE__*/ $constructor("$ZodNullable", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
	});
	defineLazyInternal(inst, "values", (zod) => {
		return zod.def.innerType._zod.values ? /* @__PURE__ */ new Set([...zod.def.innerType._zod.values, null]) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === null) return payload;
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodDefault = /*@__PURE__*/ $constructor("$ZodDefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) {
			payload.value = def.defaultValue;
			/**
			* $ZodDefault returns the default value immediately in forward direction.
			* It doesn't pass the default value into the validator ("prefault"). There's no reason to pass the default value through validation. The validity of the default is enforced by TypeScript statically. Otherwise, it's the responsibility of the user to ensure the default is valid. In the case of pipes with divergent in/out types, you can specify the default on the `in` schema of your ZodPipe to set a "prefault" for the pipe.   */
			return payload;
		}
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleDefaultResult(result, def));
		return handleDefaultResult(result, def);
	};
});
function handleDefaultResult(payload, def) {
	if (payload.value === void 0) payload.value = def.defaultValue;
	return payload;
}
var $ZodPrefault = /*@__PURE__*/ $constructor("$ZodPrefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) payload.value = def.defaultValue;
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodNonOptional = /*@__PURE__*/ $constructor("$ZodNonOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => {
		const v = zod.def.innerType._zod.values;
		return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleNonOptionalResult(result, inst));
		return handleNonOptionalResult(result, inst);
	};
});
function handleNonOptionalResult(payload, inst) {
	if (!payload.issues.length && payload.value === void 0) payload.issues.push({
		code: "invalid_type",
		expected: "nonoptional",
		input: payload.value,
		inst
	});
	return payload;
}
function handleCatchResult(payload, result, def, ctx) {
	if (!result.issues.length) {
		payload.value = result.value;
		if (result.memo) payload.memo = true;
		return payload;
	}
	payload.value = def.catchValue({
		...result,
		value: payload.value,
		error: { issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config())) },
		input: payload.value
	});
	return payload;
}
var $ZodCatch = /*@__PURE__*/ $constructor("$ZodCatch", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run({
			value: payload.value,
			issues: []
		}, ctx);
		if (result instanceof Promise) return result.then((result) => handleCatchResult(payload, result, def, ctx));
		return handleCatchResult(payload, result, def, ctx);
	};
});
var $ZodPipe = /*@__PURE__*/ $constructor("$ZodPipe", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") {
			const right = def.out._zod.run(payload, ctx);
			if (right instanceof Promise) return right.then((right) => handlePipeResult(right, def.in, ctx));
			return handlePipeResult(right, def.in, ctx);
		}
		const left = def.in._zod.run(payload, ctx);
		if (left instanceof Promise) return left.then((left) => handlePipeResult(left, def.out, ctx));
		return handlePipeResult(left, def.out, ctx);
	};
});
function handlePipeResult(left, next, ctx) {
	if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
		left.aborted = true;
		return left;
	}
	return next._zod.run({
		value: left.value,
		issues: left.issues
	}, ctx);
}
var $ZodReadonly = /*@__PURE__*/ $constructor("$ZodReadonly", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then(handleReadonlyResult);
		return handleReadonlyResult(result);
	};
});
function handleReadonlyResult(payload) {
	if (!payload.memo) payload.value = Object.freeze(payload.value);
	return payload;
}
var $ZodCustom = /*@__PURE__*/ $constructor("$ZodCustom", (inst, def) => {
	$ZodCheck.init(inst, def);
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _) => {
		return payload;
	};
	inst._zod.check = (payload) => {
		const input = payload.value;
		const r = def.fn(input);
		if (r instanceof Promise) return r.then((r) => handleRefineResult(r, payload, input, inst));
		handleRefineResult(r, payload, input, inst);
	};
});
function handleRefineResult(result, payload, input, inst) {
	if (!result) {
		const _iss = {
			code: "custom",
			input,
			inst,
			path: [...inst._zod.def.path ?? []],
			continue: !inst._zod.def.abort
		};
		if (inst._zod.def.params) _iss.params = inst._zod.def.params;
		payload.issues.push(issue(_iss));
	}
}
// node_modules/zod/v4/core/memoizer.js
var $ZodCyclicError = class extends Error {
	constructor() {
		super(`Cannot parse a reference cycle that closes through a transform`);
		this.name = "ZodCyclicError";
	}
};
/** Keyed off the context object every schema in one parse call already shares. */
var STATE = "~memo";
var NO_ISSUES = [];
function isRef(value) {
	return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
	return issues.map((iss) => iss.path ? {
		...iss,
		path: iss.path.slice()
	} : { ...iss });
}
var recursive = /*@__PURE__*/ new WeakMap();
/** What the walk established, in order of certainty: ordered so the strongest answer among children wins. */
var NONE = 0;
var ASSUMED = 1;
var PROVEN = 2;
/** Whether this schema's subtree contains a cycle, so one parse can re-enter it. */
function isRecursive(inst, stack, resolve) {
	const cached = recursive.get(inst);
	if (cached !== void 0) return cached ? PROVEN : NONE;
	if (stack.has(inst)) return PROVEN;
	stack.add(inst);
	let result = NONE;
	const check = (child) => {
		if (result !== PROVEN && child?._zod) {
			const answer = isRecursive(child, stack, resolve);
			if (answer > result) result = answer;
		}
	};
	const shape = (sh, spread) => {
		let answer = NONE;
		for (const key of Reflect.ownKeys(sh)) {
			const desc = Object.getOwnPropertyDescriptor(sh, key);
			if (spread && !desc.enumerable) continue;
			const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
			if (child > answer) answer = child;
		}
		return answer;
	};
	const merge = (answer) => {
		if (answer > result) result = answer;
	};
	const def = inst._zod.def;
	switch (def.type) {
		case "object": {
			const raw = rawShape(def);
			merge(raw ? shape(raw, true) : ASSUMED);
			check(def.catchall);
			break;
		}
		case "array":
			check(def.element);
			break;
		case "tuple":
			for (const el of def.items) check(el);
			check(def.rest);
			break;
		case "record":
		case "map":
			check(def.keyType);
			check(def.valueType);
			break;
		case "set":
			check(def.valueType);
			break;
		case "union":
			for (const el of def.options) check(el);
			break;
		case "intersection":
			check(def.left);
			check(def.right);
			break;
		case "optional":
		case "nullable":
		case "default":
		case "prefault":
		case "catch":
		case "readonly":
		case "nonoptional":
		case "promise":
		case "success":
			check(def.innerType);
			break;
		case "pipe":
			check(def.in);
			check(def.out);
			break;
		case "function":
			check(def.input);
			check(def.output);
			break;
		case "lazy": {
			const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : void 0);
			merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
			break;
		}
		case "template_literal":
		case "string":
		case "number":
		case "int":
		case "boolean":
		case "bigint":
		case "symbol":
		case "undefined":
		case "null":
		case "void":
		case "never":
		case "any":
		case "unknown":
		case "date":
		case "nan":
		case "enum":
		case "literal":
		case "file":
		case "transform":
		case "custom": break;
		default: for (const key in def) {
			const desc = Object.getOwnPropertyDescriptor(def, key);
			if (!desc || desc.get) continue;
			const value = desc.value;
			if (!value || typeof value !== "object") continue;
			if (value._zod) check(value);
			else if (Array.isArray(value)) for (const el of value) check(el);
		}
	}
	stack.delete(inst);
	return settle(inst, result);
}
/** An assumed answer must not outlive the resolution that settles it, so only a certain one is cached. */
function settle(inst, answer) {
	if (answer !== ASSUMED) recursive.set(inst, answer === PROVEN);
	return answer;
}
function bucketFor(state, inst) {
	let bucket = state.buckets.get(inst);
	if (!bucket) {
		bucket = /* @__PURE__ */ new WeakMap();
		state.buckets.set(inst, bucket);
	}
	return bucket;
}
var handoff;
var open = [];
var memo = {
	alloc(_inst, payload, empty) {
		const bucket = handoff;
		if (!bucket) return empty;
		handoff = void 0;
		const entry = {
			value: empty,
			issues: null
		};
		bucket.set(payload.value, entry);
		open.push(entry);
		return empty;
	},
	guard(inst) {
		var _a;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value)) throw new $ZodCyclicError();
				return base(payload, ctx);
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	},
	attach(inst) {
		var _a;
		let isRecursiveInst;
		let rechecked = false;
		let lastCtx;
		let lastBucket;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (isRecursiveInst === void 0) {
					const walked = isRecursive(inst, /* @__PURE__ */ new Set(), false);
					if (walked === NONE) {
						inst._zod.parse = base;
						if (inst._zod.run === wrapped) inst._zod.run = base;
						return base(payload, ctx);
					}
					if (walked === PROVEN || rechecked) isRecursiveInst = true;
					else rechecked = true;
				}
				const input = payload.value;
				if (!isRef(input)) return base(payload, ctx);
				let state = ctx[STATE];
				if (!state) {
					state = {
						buckets: /* @__PURE__ */ new WeakMap(),
						backEdges: void 0
					};
					ctx[STATE] = state;
				}
				let bucket;
				if (lastCtx === ctx) bucket = lastBucket;
				else {
					bucket = bucketFor(state, inst);
					lastCtx = ctx;
					lastBucket = bucket;
				}
				const hit = bucket.get(input);
				if (hit) {
					payload.value = hit.value;
					if (hit.issues) {
						if (hit.issues.length) payload.issues.push(...cloneIssues(hit.issues));
					} else {
						payload.memo = true;
						state.backEdges ?? (state.backEdges = /* @__PURE__ */ new WeakSet());
						state.backEdges.add(hit.value);
					}
					return payload;
				}
				handoff = bucket;
				const depth = open.length;
				const result = base(payload, ctx);
				handoff = void 0;
				const entry = open.length > depth ? open.pop() : void 0;
				if (result instanceof Promise) return result.then((r) => {
					if (entry) entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
					return r;
				});
				if (entry) entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
				return result;
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	}
};
/** The memoizer that gives containers cycle support. `zod` installs it by default; `zod/mini` opts in with `config({ memoizer: memoizer() })`. */
function memoizer() {
	return memo;
}
/** Whether this value is a node a back-edge resolved to before it finished. */
function isBackEdge(ctx, value) {
	const backEdges = ctx[STATE]?.backEdges;
	return backEdges !== void 0 && isRef(value) && backEdges.has(value);
}
// node_modules/zod/v4/locales/en.js
var error = () => {
	const Sizable = {
		string: {
			unit: "characters",
			verb: "to have"
		},
		file: {
			unit: "bytes",
			verb: "to have"
		},
		array: {
			unit: "items",
			verb: "to have"
		},
		set: {
			unit: "items",
			verb: "to have"
		},
		map: {
			unit: "entries",
			verb: "to have"
		}
	};
	function getSizing(origin) {
		return Sizable[origin] ?? null;
	}
	const FormatDictionary = {
		regex: "input",
		email: "email address",
		url: "URL",
		emoji: "emoji",
		uuid: "UUID",
		uuidv4: "UUIDv4",
		uuidv6: "UUIDv6",
		nanoid: "nanoid",
		guid: "GUID",
		cuid: "cuid",
		cuid2: "cuid2",
		ulid: "ULID",
		xid: "XID",
		ksuid: "KSUID",
		datetime: "ISO datetime",
		date: "ISO date",
		time: "ISO time",
		duration: "ISO duration",
		ipv4: "IPv4 address",
		ipv6: "IPv6 address",
		mac: "MAC address",
		cidrv4: "IPv4 range",
		cidrv6: "IPv6 range",
		base64: "base64-encoded string",
		base64url: "base64url-encoded string",
		json_string: "JSON string",
		e164: "E.164 number",
		currency_code: "currency code",
		credit_card: "credit card number",
		iban: "IBAN",
		jwt: "JWT",
		template_literal: "input"
	};
	const TypeDictionary = { nan: "NaN" };
	function getTypeName(type, input) {
		if (type === "number" && typeof input === "number" && !Number.isFinite(input)) return String(input);
		return TypeDictionary[type] ?? type;
	}
	return (issue) => {
		switch (issue.code) {
			case "invalid_type": return `Invalid input: expected ${getTypeName(issue.expected)}, received ${getTypeName(parsedType(issue.input), issue.input)}`;
			case "invalid_value":
				if (issue.values.length === 1) return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
				return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
			case "too_big": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
				return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
			}
			case "too_small": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
				return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
			}
			case "invalid_format": {
				const _issue = issue;
				if (_issue.format === "starts_with") return `Invalid string: must start with "${_issue.prefix}"`;
				if (_issue.format === "ends_with") return `Invalid string: must end with "${_issue.suffix}"`;
				if (_issue.format === "includes") return `Invalid string: must include "${_issue.includes}"`;
				if (_issue.format === "regex") return `Invalid string: must match pattern ${_issue.pattern}`;
				return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
			}
			case "not_multiple_of": return `Invalid number: must be a multiple of ${issue.divisor}`;
			case "unrecognized_keys": return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
			case "invalid_key": return `Invalid key in ${issue.origin}`;
			case "invalid_union":
				if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) return `Invalid discriminator value. Expected ${issue.options.map((o) => `'${o}'`).join(" | ")}`;
				if (issue.inclusive === false) return "Invalid input: more than one option matched";
				return "Invalid input";
			case "invalid_element": return `Invalid value in ${issue.origin}`;
			default: return `Invalid input`;
		}
	};
};
function en_default() {
	return { localeError: error() };
}
// node_modules/zod/v4/core/registries.js
var _a;
var $ZodRegistry = class {
	constructor() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
	}
	add(schema, ..._meta) {
		const meta = _meta[0];
		this._map.set(schema, meta);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.set(meta.id, schema);
		return this;
	}
	clear() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
		return this;
	}
	remove(schema) {
		const meta = this._map.get(schema);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.delete(meta.id);
		this._map.delete(schema);
		return this;
	}
	get(schema) {
		const p = schema._zod.parent;
		if (p) {
			const pm = { ...this.get(p) ?? {} };
			delete pm.id;
			const f = {
				...pm,
				...this._map.get(schema)
			};
			return Object.keys(f).length ? f : void 0;
		}
		return this._map.get(schema);
	}
	has(schema) {
		return this._map.has(schema);
	}
};
function registry() {
	return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
	if (def.checks) def.checks = [...def.checks];
	return def;
}
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
	return new Class(snapshotChecks({
		type: "string",
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
	return new Class({
		type: "string",
		format: "email",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
	return new Class({
		type: "string",
		format: "guid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v4",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v6",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v7",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
	return new Class({
		type: "string",
		format: "url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _emoji(Class, params) {
	return new Class({
		type: "string",
		format: "emoji",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
	return new Class({
		type: "string",
		format: "nanoid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link _cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
	return new Class({
		type: "string",
		format: "cuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
	return new Class({
		type: "string",
		format: "cuid2",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
	return new Class({
		type: "string",
		format: "ulid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
	return new Class({
		type: "string",
		format: "xid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
	return new Class({
		type: "string",
		format: "ksuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
	return new Class({
		type: "string",
		format: "ipv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
	return new Class({
		type: "string",
		format: "ipv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
	return new Class({
		type: "string",
		format: "base64",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
	return new Class({
		type: "string",
		format: "base64url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
	return new Class({
		type: "string",
		format: "e164",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
	return new Class({
		type: "string",
		format: "jwt",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
	return new Class({
		type: "string",
		format: "datetime",
		check: "string_format",
		offset: false,
		local: false,
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
	return new Class({
		type: "string",
		format: "date",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
	return new Class({
		type: "string",
		format: "time",
		check: "string_format",
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
	return new Class({
		type: "string",
		format: "duration",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
	return new Class(snapshotChecks({
		type: "number",
		checks: [],
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
	return new Class({
		type: "number",
		check: "number_format",
		abort: false,
		format: "safeint",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
	return new Class({
		type: "boolean",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
	return new Class({ type: "unknown" });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
	return new Class({
		type: "never",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
	return new $ZodCheckMultipleOf({
		check: "multiple_of",
		...normalizeParams(params),
		value
	});
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
	return new $ZodCheckMaxLength({
		check: "max_length",
		...normalizeParams(params),
		maximum
	});
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
	return new $ZodCheckMinLength({
		check: "min_length",
		...normalizeParams(params),
		minimum
	});
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
	return new $ZodCheckLengthEquals({
		check: "length_equals",
		...normalizeParams(params),
		length
	});
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
	return new $ZodCheckRegex({
		check: "string_format",
		format: "regex",
		...normalizeParams(params),
		pattern
	});
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
	return new $ZodCheckLowerCase({
		check: "string_format",
		format: "lowercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
	return new $ZodCheckUpperCase({
		check: "string_format",
		format: "uppercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
	return new $ZodCheckIncludes({
		check: "string_format",
		format: "includes",
		...normalizeParams(params),
		includes
	});
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
	return new $ZodCheckStartsWith({
		check: "string_format",
		format: "starts_with",
		...normalizeParams(params),
		prefix
	});
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
	return new $ZodCheckEndsWith({
		check: "string_format",
		format: "ends_with",
		...normalizeParams(params),
		suffix
	});
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
	return new $ZodCheckOverwrite({
		check: "overwrite",
		tx
	});
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
	return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
	return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
	return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
	return new Class({
		type: "array",
		element,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
	return new Class({
		type: "custom",
		check: "custom",
		fn,
		...normalizeParams(_params)
	});
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
	const ch = /* @__PURE__ */ _check((payload) => {
		payload.addIssue = (issue$2) => {
			if (typeof issue$2 === "string") payload.issues.push(issue(issue$2, payload.value, ch._zod.def));
			else {
				const _issue = issue$2;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = ch);
				_issue.continue ?? (_issue.continue = !ch._zod.def.abort);
				payload.issues.push(issue(_issue));
			}
		};
		return fn(payload.value, payload);
	}, params);
	return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
	const ch = new $ZodCheck({
		check: "custom",
		...normalizeParams(params)
	});
	ch._zod.check = fn;
	return ch;
}
// node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
	for (const source of sources) for (const key of Reflect.ownKeys(source)) if (Object.prototype.propertyIsEnumerable.call(source, key)) assignProp(target, key, source[key]);
	return target;
}
function initializeContext(params) {
	let target = params?.target ?? "draft-2020-12";
	if (target === "draft-4") target = "draft-04";
	if (target === "draft-7") target = "draft-07";
	return {
		processors: params.processors ?? {},
		metadataRegistry: params?.metadata ?? globalRegistry,
		target,
		unrepresentable: params?.unrepresentable ?? "throw",
		override: params?.override ?? (() => {}),
		io: params?.io ?? "output",
		counter: 0,
		seen: /* @__PURE__ */ new Map(),
		sharedDefsExtractedFor: void 0,
		sharedEmitDoneFor: void 0,
		cycles: params?.cycles ?? "ref",
		reused: params?.reused ?? "inline",
		intersections: [],
		deferred: [],
		external: params?.external ?? void 0
	};
}
/**
* Applies the `unrepresentable` setting at a site that has no JSON Schema equivalent. Throws
* `message` unless the setting (or the handler's return value) says otherwise. Returns `true` if a
* custom JSON Schema was written into `json`, in which case the caller must not write its own.
*/
function handleUnrepresentable(schema, ctx, json, params, message) {
	const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({
		zodSchema: schema,
		path: params.path,
		message
	}) : ctx.unrepresentable;
	if (result === "any") return false;
	if (result === void 0 || result === "throw") throw new Error(message);
	Object.assign(json, result);
	return true;
}
function processSchema(schema, ctx, _params = {
	path: [],
	schemaPath: []
}) {
	var _a;
	const def = schema._zod.def;
	const seen = ctx.seen.get(schema);
	if (seen) {
		seen.count++;
		if (_params.schemaPath.includes(schema)) seen.cycle = _params.path;
		return seen.schema;
	}
	const result = {
		schema: {},
		count: 1,
		cycle: void 0,
		path: _params.path
	};
	ctx.seen.set(schema, result);
	ctx.sharedDefsExtractedFor = void 0;
	ctx.sharedEmitDoneFor = void 0;
	const overrideSchema = schema._zod.toJSONSchema?.();
	if (overrideSchema) result.schema = overrideSchema;
	else {
		const params = {
			..._params,
			schemaPath: [..._params.schemaPath, schema],
			path: _params.path
		};
		if (schema._zod.processJSONSchema) schema._zod.processJSONSchema(ctx, result.schema, params);
		else {
			const _json = result.schema;
			const processor = ctx.processors[def.type];
			if (!processor) throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
			processor(schema, ctx, _json, params);
		}
		const parent = schema._zod.parent;
		if (parent) {
			if (!result.ref) result.ref = parent;
			processSchema(parent, ctx, params);
			ctx.seen.get(parent).isParent = true;
		}
	}
	const meta = ctx.metadataRegistry.get(schema);
	if (meta) assignProps(result.schema, meta);
	if (ctx.io === "input" && isTransforming(schema)) {
		delete result.schema.examples;
		delete result.schema.default;
	}
	if (ctx.io === "input" && "_prefault" in result.schema) (_a = result.schema).default ?? (_a.default = result.schema._prefault);
	delete result.schema._prefault;
	return ctx.seen.get(schema).schema;
}
function encodeJSONPointerSegment(segment) {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external) return;
	const idToSchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.entries()) {
		const id = ctx.metadataRegistry.get(entry[0])?.id;
		if (id) {
			const existing = idToSchema.get(id);
			if (existing && existing !== entry[0]) throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
			idToSchema.set(id, entry[0]);
		}
	}
	const makeURI = (entry) => {
		const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
		if (ctx.external) {
			const externalId = ctx.external.registry.get(entry[0])?.id;
			const uriGenerator = ctx.external.uri ?? ((id) => id);
			if (externalId) return { ref: uriGenerator(externalId) };
			const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
			entry[1].defId = id;
			return {
				defId: id,
				ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}`
			};
		}
		const uriPrefix = `#`;
		const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
		if (entry[1] === root && !entry[1].schema.id) return { ref: uriPrefix };
		const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
		return {
			defId,
			ref: defUriPrefix + encodeJSONPointerSegment(defId)
		};
	};
	const extractToDef = (entry) => {
		if (entry[1].schema.$ref) return;
		const seen = entry[1];
		const { ref, defId } = makeURI(entry);
		seen.def = { ...seen.schema };
		if (defId) seen.defId = defId;
		const schema = seen.schema;
		for (const key in schema) delete schema[key];
		schema.$ref = ref;
	};
	if (ctx.cycles === "throw") for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.cycle) throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
	}
	for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (schema === entry[0]) {
			extractToDef(entry);
			continue;
		}
		if (ctx.external) {
			const ext = ctx.external.registry.get(entry[0])?.id;
			if (schema !== entry[0] && ext) {
				extractToDef(entry);
				continue;
			}
		}
		if (ctx.metadataRegistry.get(entry[0])?.id) {
			extractToDef(entry);
			continue;
		}
		if (seen.cycle) {
			extractToDef(entry);
			continue;
		}
		if (seen.count > 1) {
			if (ctx.reused === "ref") extractToDef(entry);
		}
	}
	if (ctx.external) ctx.sharedDefsExtractedFor = ctx.external;
}
/** Rewrites `anyOf: [{type: "a"}, {type: "b"}]` to `type: ["a", "b"]`, which every JSON Schema draft treats as equivalent and most consumers render far better for the nullable case. Only branches that are a bare type assertion qualify — anything carrying a constraint, `$ref`, `const` or metadata is left alone. Runs after `flattenRef`, so a branch an override decorated or `$defs` extraction turned into a `$ref` is no longer bare and correctly stays in `anyOf`. `oneOf` is excluded: `integer` and `number` overlap, so "exactly one" and "at least one" are not the same there. OpenAPI 3.0 is excluded: its `type` must be a single string. */
function compactTypeUnion(schema) {
	const options = schema.anyOf;
	if (!Array.isArray(options) || options.length === 0 || schema.type !== void 0) return;
	const types = [];
	for (const option of options) {
		if (!option || typeof option !== "object") return;
		compactTypeUnion(option);
		const keys = Object.keys(option);
		if (keys.length !== 1 || keys[0] !== "type") return;
		const type = option.type;
		for (const member of Array.isArray(type) ? type : [type]) {
			if (typeof member !== "string") return;
			if (!types.includes(member)) types.push(member);
		}
	}
	delete schema.anyOf;
	schema.type = types.length === 1 ? types[0] : types;
}
/** Keywords `foldIntersection` knows how to combine. Anything else — `$ref`, `patternProperties`,
* an annotation like `description` — makes a member unfoldable, so a constraint this does not
* understand leaves the `allOf` alone instead of being silently dropped or misattributed. */
var FOLDABLE_KEYS = /* @__PURE__ */ new Set([
	"type",
	"properties",
	"required",
	"additionalProperties"
]);
var UNION_KEYS = ["oneOf", "anyOf"];
/** A member's constraint on a key it does not declare itself. A `catchall` states one; `false`, an absent `additionalProperties`, and the empty schema a loose object emits state nothing. */
function undeclaredConstraint(member) {
	const extra = member.additionalProperties;
	if (extra === void 0 || extra === false || typeof extra !== "object" || extra === null) return null;
	return Object.keys(extra).length ? extra : null;
}
/** Combines object members into the single object they describe together, or returns `null` if any of them carries a keyword outside {@link FOLDABLE_KEYS}. */
function foldObjects(members) {
	const objects = [];
	for (const member of members) {
		if (typeof member !== "object" || member.type !== "object") return null;
		for (const key in member) if (!FOLDABLE_KEYS.has(key)) return null;
		objects.push(member);
	}
	const properties = {};
	const required = /* @__PURE__ */ new Set();
	for (const object of objects) {
		for (const key in object.properties) {
			if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
			const parts = [];
			for (const other of objects) {
				const part = other.properties?.[key] ?? undeclaredConstraint(other);
				if (part === null || part === void 0) continue;
				if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part))) parts.push(part);
			}
			assignProp(properties, key, parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts });
		}
		for (const key of object.required ?? []) required.add(key);
	}
	const folded = {
		type: "object",
		properties
	};
	if (required.size) folded.required = [...required];
	if (objects.every((object) => object.additionalProperties === false)) folded.additionalProperties = false;
	else {
		const constraints = [];
		for (const object of objects) {
			const constraint = undeclaredConstraint(object);
			if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint))) constraints.push(constraint);
		}
		if (constraints.length === 1) folded.additionalProperties = constraints[0];
		else if (constraints.length > 1) folded.additionalProperties = { allOf: constraints };
	}
	return folded;
}
/** `additionalProperties` in an `allOf` member sees only that member's own `properties`, so two
* closed object members reject each other's keys and the schema validates nothing. Zod's parser
* pools the key sets instead — `handleIntersectionResults` reports a key as unrecognized only when
* *every* side rejects it — so the emitted schema has to pool them too, and folding the members
* into one object is the encoding that says so on every target.
*
* This runs from `finalize`, after `extractDefs`, which is what keeps it clear of the `$ref`
* machinery: a member extracted into `$defs` is already a `$ref` by now and declines to fold, so it
* keeps its reference and its own closedness rather than being inlined as a stale copy. */
function foldIntersection(json) {
	const allOf = json.allOf;
	if (!Array.isArray(allOf) || allOf.length < 2) return;
	for (const key of FOLDABLE_KEYS) if (key in json) return;
	const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
	let folded = null;
	if (!unions.length) folded = foldObjects(allOf);
	else {
		const union = unions[0];
		const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
		if (Object.keys(union).length !== 1) return;
		const rest = allOf.filter((m) => m !== union);
		const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
		if (branches.some((b) => !b)) return;
		folded = { [keyword]: branches };
	}
	if (!folded) return;
	delete json.allOf;
	assignProps(json, folded);
}
function finalize(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	const flattenRef = (zodSchema) => {
		const seen = ctx.seen.get(zodSchema);
		if (seen.ref === null) return;
		const schema = seen.def ?? seen.schema;
		const _cached = { ...schema };
		const ref = seen.ref;
		seen.ref = null;
		if (ref) {
			flattenRef(ref);
			const refSeen = ctx.seen.get(ref);
			const refSchema = refSeen.schema;
			if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
				schema.allOf = schema.allOf ?? [];
				schema.allOf.push(refSchema);
			} else assignProps(schema, refSchema);
			assignProps(schema, _cached);
			if (zodSchema._zod.parent === ref) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (!(key in _cached)) delete schema[key];
			}
			if (refSchema.$ref && refSeen.def) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) delete schema[key];
			}
		}
		const parent = zodSchema._zod.parent;
		if (parent && parent !== ref) {
			flattenRef(parent);
			const parentSeen = ctx.seen.get(parent);
			if (parentSeen?.schema.$ref) {
				schema.$ref = parentSeen.schema.$ref;
				if (parentSeen.def) for (const key in schema) {
					if (key === "$ref" || key === "allOf") continue;
					if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) delete schema[key];
				}
			}
		}
		ctx.override({
			zodSchema,
			jsonSchema: schema,
			path: seen.path ?? []
		});
	};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
		for (const entry of [...ctx.seen.entries()].reverse()) flattenRef(entry[0]);
		if (ctx.target !== "openapi-3.0") for (const entry of ctx.seen.entries()) compactTypeUnion(entry[1].def ?? entry[1].schema);
		for (const rewrite of ctx.deferred) rewrite();
		if (ctx.intersections.length) {
			const carriers = /* @__PURE__ */ new Map();
			for (const seen of ctx.seen.values()) for (const json of [seen.schema, seen.def]) {
				const allOf = json?.allOf;
				if (!Array.isArray(allOf)) continue;
				const existing = carriers.get(allOf);
				if (existing) existing.push(json);
				else carriers.set(allOf, [json]);
			}
			for (const allOf of ctx.intersections) for (const json of carriers.get(allOf) ?? []) foldIntersection(json);
		}
	}
	const result = {};
	if (ctx.target === "draft-2020-12") result.$schema = "https://json-schema.org/draft/2020-12/schema";
	else if (ctx.target === "draft-07") result.$schema = "http://json-schema.org/draft-07/schema#";
	else if (ctx.target === "draft-04") result.$schema = "http://json-schema.org/draft-04/schema#";
	else if (ctx.target === "openapi-3.0") {}
	if (ctx.external?.uri) {
		const id = ctx.external.registry.get(schema)?.id;
		if (!id) throw new Error("Schema is missing an `id` property");
		result.$id = ctx.external.uri(id);
	}
	assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
	const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
	if (rootMetaId !== void 0 && result.id === rootMetaId) delete result.id;
	const defs = ctx.external?.defs ?? {};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.def && seen.defId) {
			if (seen.def.id === seen.defId) delete seen.def.id;
			assignProp(defs, seen.defId, seen.def);
		}
	}
	if (ctx.external) ctx.sharedEmitDoneFor = ctx.external;
	if (ctx.external) {} else if (Object.keys(defs).length > 0) {
		if (ctx.target === "draft-2020-12") result.$defs = defs;
		else result.definitions = defs;
	}
	try {
		const finalized = JSON.parse(JSON.stringify(result));
		Object.defineProperty(finalized, "~standard", {
			value: {
				...schema["~standard"],
				jsonSchema: {
					input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
					output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
				}
			},
			enumerable: false,
			writable: false
		});
		return finalized;
	} catch (_err) {
		throw new Error("Error converting schema to JSON.");
	}
}
function isTransforming(_schema, _ctx) {
	const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
	if (ctx.seen.has(_schema)) return false;
	ctx.seen.add(_schema);
	const def = _schema._zod.def;
	if (def.type === "transform") return true;
	if (def.type === "array") return isTransforming(def.element, ctx);
	if (def.type === "set") return isTransforming(def.valueType, ctx);
	if (def.type === "lazy") return isTransforming(def.getter(), ctx);
	if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") return isTransforming(def.innerType, ctx);
	if (def.type === "intersection") return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
	if (def.type === "record" || def.type === "map") return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
	if (def.type === "pipe") {
		if (_schema._zod.traits.has("$ZodCodec")) return true;
		return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
	}
	if (def.type === "object") {
		for (const key in def.shape) if (isTransforming(def.shape[key], ctx)) return true;
		return false;
	}
	if (def.type === "union") {
		for (const option of def.options) if (isTransforming(option, ctx)) return true;
		return false;
	}
	if (def.type === "tuple") {
		for (const item of def.items) if (isTransforming(item, ctx)) return true;
		if (def.rest && isTransforming(def.rest, ctx)) return true;
		return false;
	}
	return false;
}
/**
* Creates a toJSONSchema method for a schema instance.
* This encapsulates the logic of initializing context, processing, extracting defs, and finalizing.
*/
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
	const ctx = initializeContext({
		...params,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
	const { libraryOptions, target } = params ?? {};
	const ctx = initializeContext({
		...libraryOptions ?? {},
		target,
		io,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
// node_modules/zod/v4/core/json-schema-processors.js
var narrowMin = (agg, key, value) => {
	if (agg[key] === void 0 || value > agg[key]) agg[key] = value;
};
var narrowMax = (agg, key, value) => {
	if (agg[key] === void 0 || value < agg[key]) agg[key] = value;
};
var narrowBoth = (agg, value) => {
	narrowMin(agg, "minimum", value);
	narrowMax(agg, "maximum", value);
};
var addDivisor = (agg, value) => {
	agg.multipleOf ?? (agg.multipleOf = []);
	if (!agg.multipleOf.includes(value)) agg.multipleOf.push(value);
};
var addPattern = (agg, pattern) => {
	agg.patterns ?? (agg.patterns = /* @__PURE__ */ new Set());
	agg.patterns.add(pattern);
};
var intersectMime = (agg, mime) => {
	agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
var setFormat = (agg, format) => {
	agg.format = format;
	if (format.includes("int")) agg.isInt = true;
};
var minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
var maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
var formatContributor = (ranges) => (agg, def) => {
	setFormat(agg, def.format);
	const [minimum, maximum] = ranges[def.format];
	narrowMin(agg, "minimum", minimum);
	narrowMax(agg, "maximum", maximum);
};
var contributors = {
	greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
	less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
	multiple_of: (agg, def) => addDivisor(agg, def.value),
	number_format: formatContributor(NUMBER_FORMAT_RANGES),
	bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
	min_length: minContributor,
	max_length: maxContributor,
	length_equals: (agg, def) => narrowBoth(agg, def.length),
	min_size: minContributor,
	max_size: maxContributor,
	size_equals: (agg, def) => narrowBoth(agg, def.size),
	string_format: (agg, def) => {
		setFormat(agg, def.format);
		if (def.pattern) addPattern(agg, def.pattern);
		if (def.format === "base64" || def.format === "base64url") agg.contentEncoding = def.format;
		if (def.local || def.precision === -1) agg.laxFormat = true;
	},
	mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
	const agg = {};
	const def = schema._zod.def;
	const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
	for (const ch of list) contributors[ch._zod.def.check]?.(agg, ch._zod.def);
	const bag = schema._zod.bag;
	if (bag.minimum !== void 0) narrowMin(agg, "minimum", bag.minimum);
	if (bag.exclusiveMinimum !== void 0) narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
	if (bag.maximum !== void 0) narrowMax(agg, "maximum", bag.maximum);
	if (bag.exclusiveMaximum !== void 0) narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
	if (bag.multipleOf !== void 0) addDivisor(agg, bag.multipleOf);
	if (bag.format !== void 0) {
		agg.format ?? (agg.format = bag.format);
		if (bag.format.includes("int")) agg.isInt = true;
	}
	if (bag.mime) intersectMime(agg, bag.mime);
	for (const pattern of bag.patterns ?? []) addPattern(agg, pattern);
	return agg;
}
var formatMap = {
	guid: "uuid",
	url: "uri",
	datetime: "date-time",
	json_string: "json-string",
	regex: ""
};
var exactPatterns = /* @__PURE__ */ new Map([[base64Charset, base64], [base64urlCharset, base64url]]);
var exactPattern = (p) => exactPatterns.get(p) ?? p;
var stringProcessor = (schema, ctx, _json, _params) => {
	const json = _json;
	json.type = "string";
	const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minLength = minimum;
	if (typeof maximum === "number") json.maxLength = maximum;
	if (format) {
		json.format = formatMap[format] ?? format;
		if (json.format === "") delete json.format;
		if (format === "time" || laxFormat) delete json.format;
	}
	if (contentEncoding) json.contentEncoding = contentEncoding;
	if (patterns && patterns.size > 0) {
		const patternList = [...patterns].map(exactPattern);
		if (patternList.length === 1) json.pattern = patternList[0].source;
		else if (patternList.length > 1) json.allOf = [...patternList.map((regex) => ({
			...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
			pattern: regex.source
		}))];
	}
};
var numberProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
	json.type = isInt ? "integer" : "number";
	const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
	const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
	const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
	if (exMin) {
		if (legacy) {
			json.minimum = exclusiveMinimum;
			json.exclusiveMinimum = true;
		} else json.exclusiveMinimum = exclusiveMinimum;
	} else if (typeof minimum === "number") json.minimum = minimum;
	if (exMax) {
		if (legacy) {
			json.maximum = exclusiveMaximum;
			json.exclusiveMaximum = true;
		} else json.exclusiveMaximum = exclusiveMaximum;
	} else if (typeof maximum === "number") json.maximum = maximum;
	if (multipleOf) {
		const divisors = /* @__PURE__ */ new Set();
		for (const divisor of multipleOf) if (Number.isFinite(divisor) && divisor !== 0) divisors.add(Math.abs(divisor));
		else handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
		const [first, ...rest] = divisors;
		if (first !== void 0) json.multipleOf = first;
		if (rest.length) json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
	}
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
	json.type = "boolean";
};
var neverProcessor = (_schema, _ctx, json, _params) => {
	json.not = {};
};
var enumProcessor = (schema, _ctx, json, _params) => {
	const def = schema._zod.def;
	const values = getEnumValues(def.entries);
	if (values.length === 0) {
		json.not = {};
		return;
	}
	if (values.every((v) => typeof v === "number")) json.type = "number";
	if (values.every((v) => typeof v === "string")) json.type = "string";
	json.enum = values;
};
var literalProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	if (def.values.length === 0) {
		json.not = {};
		return;
	}
	const vals = [];
	for (const val of def.values) if (val === void 0) {
		if (handleUnrepresentable(schema, ctx, json, params, "Literal `undefined` cannot be represented in JSON Schema")) return;
	} else if (typeof val === "bigint") {
		if (handleUnrepresentable(schema, ctx, json, params, "BigInt literals cannot be represented in JSON Schema")) return;
		vals.push(Number(val));
	} else vals.push(val);
	if (vals.length === 0) {} else if (vals.length === 1) {
		const val = vals[0];
		json.type = val === null ? "null" : typeof val;
		if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") json.enum = [val];
		else json.const = val;
	} else {
		if (vals.every((v) => typeof v === "number")) json.type = "number";
		if (vals.every((v) => typeof v === "string")) json.type = "string";
		if (vals.every((v) => typeof v === "boolean")) json.type = "boolean";
		if (vals.every((v) => v === null)) json.type = "null";
		json.enum = vals;
	}
};
var customProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
var transformProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
var arrayProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const { minimum, maximum } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minItems = minimum;
	if (typeof maximum === "number") json.maxItems = maximum;
	json.type = "array";
	json.items = processSchema(def.element, ctx, {
		...params,
		path: [...params.path, "items"]
	});
};
function inputOptin(schema) {
	const def = schema._zod.def;
	if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) return inputOptin(def.out);
	if (def.type === "catch") return inputOptin(def.innerType);
	return schema._zod.optin;
}
var objectProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const shape = def.shape;
	if (Object.getOwnPropertySymbols(shape).length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) return;
	json.type = "object";
	json.properties = {};
	for (const key in shape) assignProp(json.properties, key, processSchema(shape[key], ctx, {
		...params,
		path: [
			...params.path,
			"properties",
			key
		]
	}));
	const requiredKeys = [];
	for (const key of Object.keys(shape)) {
		const field = def.shape[key];
		if (ctx.io === "input" ? inputOptin(field) === void 0 : field._zod.optout === void 0) requiredKeys.push(key);
	}
	if (requiredKeys.length > 0) json.required = requiredKeys;
	if (def.catchall?._zod.def.type === "never") json.additionalProperties = false;
	else if (!def.catchall) {
		if (ctx.io === "output") json.additionalProperties = false;
	} else if (def.catchall) json.additionalProperties = processSchema(def.catchall, ctx, {
		...params,
		path: [...params.path, "additionalProperties"]
	});
};
var unionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const isExclusive = def.inclusive === false;
	const options = def.options.map((x, i) => processSchema(x, ctx, {
		...params,
		path: [
			...params.path,
			isExclusive ? "oneOf" : "anyOf",
			i
		]
	}));
	if (isExclusive) json.oneOf = options;
	else json.anyOf = options;
};
var intersectionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const a = processSchema(def.left, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			0
		]
	});
	const b = processSchema(def.right, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			1
		]
	});
	const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
	const allOf = [...isSimpleIntersection(a) ? a.allOf : [a], ...isSimpleIntersection(b) ? b.allOf : [b]];
	json.allOf = allOf;
	ctx.intersections.push(allOf);
};
var nullableProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const inner = processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	if (ctx.target === "openapi-3.0") {
		seen.ref = def.innerType;
		json.nullable = true;
	} else json.anyOf = [inner, { type: "null" }];
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
/** Round-trips a default value through JSON so the emitted schema is guaranteed to be valid JSON.
* A BigInt has no reliable encoding, so it goes through `unrepresentable` like any other
* unrepresentable value. Returns a sentinel when the caller must not write a default of its own. */
var UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
	let unrepresentable = false;
	const serialized = JSON.stringify(value, (_, val) => {
		if (typeof val !== "bigint") return val;
		unrepresentable = true;
		return null;
	});
	if (!unrepresentable) return JSON.parse(serialized);
	handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
	return UNREPRESENTABLE_DEFAULT;
}
var defaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json.default = value;
};
var prefaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	if (ctx.io !== "input") return;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json._prefault = value;
};
var catchProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	let catchValue;
	try {
		catchValue = def.catchValue(void 0);
	} catch {
		handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
		return;
	}
	json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	const inIsTransform = def.in._zod.traits.has("$ZodTransform");
	const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
// node_modules/zod/v4/classic/errors.js
var _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
	Object.defineProperty(proto, key, {
		configurable: true,
		enumerable: false,
		get() {
			const value = make(this);
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
			return value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
		}
	});
}
var initializer = (inst, issues) => {
	$ZodError.init(inst, issues);
	inst.name = "ZodError";
	const proto = Object.getPrototypeOf(inst);
	if (_installedErrorProtos.has(proto)) return;
	_installedErrorProtos.add(proto);
	_lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
	_lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
	_lazyMethod(proto, "addIssue", (self) => (issue) => {
		self.issues.push(issue);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	_lazyMethod(proto, "addIssues", (self) => (issues) => {
		self.issues.push(...issues);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	Object.defineProperty(proto, "isEmpty", {
		configurable: true,
		enumerable: false,
		get() {
			return this.issues.length === 0;
		}
	});
};
var ZodRealError = /*@__PURE__*/ $constructor("ZodError", initializer, void 0, { Parent: Error });
// node_modules/zod/v4/classic/parse.js
var parse = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
// node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
	if (!globalConfig.localeError) config(en_default());
}
function _ensureDefaultMemoizer() {
	if (!globalConfig.memoizer) config({ memoizer: memoizer() });
}
var ZodType = /*@__PURE__*/ $constructor("ZodType", (inst, def) => {
	_ensureDefaultLocale();
	$ZodType.init(inst, def);
	inst.def = def;
	inst.type = def.type;
	return inst;
}, {
	check(...chks) {
		const def = this.def;
		return this.clone(mergeDefs(def, { checks: [...def.checks ?? [], ...chks.map((ch) => typeof ch === "function" ? { _zod: {
			check: ch,
			def: { check: "custom" },
			onattach: []
		} } : ch)] }), { parent: true });
	},
	with(...chks) {
		return this.check(...chks);
	},
	clone(def, params) {
		return clone(this, def, params);
	},
	brand() {
		return this;
	},
	register(reg, meta) {
		reg.add(this, meta);
		return this;
	},
	refine(check, params) {
		return this.check(refine(check, params));
	},
	superRefine(refinement, params) {
		return this.check(superRefine(refinement, params));
	},
	overwrite(fn) {
		return this.check(/* @__PURE__ */ _overwrite(fn));
	},
	optional() {
		return optional(this);
	},
	exactOptional() {
		return exactOptional(this);
	},
	nullable() {
		return nullable(this);
	},
	nullish() {
		return optional(nullable(this));
	},
	nonoptional(params) {
		return nonoptional(this, params);
	},
	array() {
		return array(this);
	},
	or(arg) {
		return union([this, arg]);
	},
	and(arg) {
		return intersection(this, arg);
	},
	transform(tx) {
		return pipe(this, transform(tx));
	},
	default(d) {
		return _default(this, d);
	},
	prefault(d) {
		return prefault(this, d);
	},
	catch(params) {
		return _catch(this, params);
	},
	pipe(target) {
		return pipe(this, target);
	},
	readonly() {
		return readonly(this);
	},
	describe(description) {
		const cl = this.clone();
		globalRegistry.add(cl, { description });
		return cl;
	},
	meta(...args) {
		if (args.length === 0) return globalRegistry.get(this);
		const cl = this.clone();
		globalRegistry.add(cl, args[0]);
		return cl;
	},
	isOptional() {
		return this.safeParse(void 0).success;
	},
	isNullable() {
		return this.safeParse(null).success;
	},
	apply(fn, ...args) {
		return args.length === 0 ? fn(this) : fn(this, ...args);
	},
	get "~standard"() {
		return hide(this, "~standard", {
			...standardProps(this),
			jsonSchema: {
				input: createStandardJSONSchemaMethod(this, "input"),
				output: createStandardJSONSchemaMethod(this, "output")
			}
		});
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	},
	parse: function _parse(data, params) {
		return parse(this, data, params, { callee: _parse });
	},
	parseAsync: async function _parseAsync(data, params) {
		return await parseAsync(this, data, params, { callee: _parseAsync });
	},
	safeParse(data, params) {
		return safeParse(this, data, params);
	},
	async safeParseAsync(data, params) {
		return safeParseAsync(this, data, params);
	},
	get spa() {
		return this?.safeParseAsync;
	},
	set spa(value) {
		own(this, "spa", value);
	},
	validate(data, params) {
		return validate(this, data, params);
	},
	validateAsync(data, params) {
		return validateAsync$1(this, data, params);
	},
	encode: function _encode(data, params) {
		return encode(this, data, params, { callee: _encode });
	},
	decode: function _decode(data, params) {
		return decode(this, data, params, { callee: _decode });
	},
	encodeAsync: async function _encodeAsync(data, params) {
		return await encodeAsync(this, data, params, { callee: _encodeAsync });
	},
	decodeAsync: async function _decodeAsync(data, params) {
		return await decodeAsync(this, data, params, { callee: _decodeAsync });
	},
	safeEncode(data, params) {
		return safeEncode(this, data, params);
	},
	safeDecode(data, params) {
		return safeDecode(this, data, params);
	},
	async safeEncodeAsync(data, params) {
		return safeEncodeAsync(this, data, params);
	},
	async safeDecodeAsync(data, params) {
		return safeDecodeAsync(this, data, params);
	},
	toJSONSchema(params) {
		return createToJSONSchemaMethod(this, {})(params);
	},
	get description() {
		return globalRegistry.get(this)?.description;
	},
	get _def() {
		return this._zod.def;
	}
});
/** @internal */
var _ZodString = /*@__PURE__*/ $constructor("_ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /*@__PURE__*/ derived({
	format: (inst) => aggregateChecks(inst).format ?? null,
	minLength: (inst) => aggregateChecks(inst).minimum ?? null,
	maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
	regex(...args) {
		return this.check(/* @__PURE__ */ _regex(...args));
	},
	includes(...args) {
		return this.check(/* @__PURE__ */ _includes(...args));
	},
	startsWith(...args) {
		return this.check(/* @__PURE__ */ _startsWith(...args));
	},
	endsWith(...args) {
		return this.check(/* @__PURE__ */ _endsWith(...args));
	},
	min(...args) {
		return this.check(/* @__PURE__ */ _minLength(...args));
	},
	max(...args) {
		return this.check(/* @__PURE__ */ _maxLength(...args));
	},
	length(...args) {
		return this.check(/* @__PURE__ */ _length(...args));
	},
	nonempty(...args) {
		return this.check(/* @__PURE__ */ _minLength(1, ...args));
	},
	lowercase(params) {
		return this.check(/* @__PURE__ */ _lowercase(params));
	},
	uppercase(params) {
		return this.check(/* @__PURE__ */ _uppercase(params));
	},
	trim() {
		return this.check(/* @__PURE__ */ _trim());
	},
	normalize(...args) {
		return this.check(/* @__PURE__ */ _normalize(...args));
	},
	toLowerCase() {
		return this.check(/* @__PURE__ */ _toLowerCase());
	},
	toUpperCase() {
		return this.check(/* @__PURE__ */ _toUpperCase());
	},
	slugify() {
		return this.check(/* @__PURE__ */ _slugify());
	}
}));
var ZodString = /*@__PURE__*/ $constructor("ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	_ZodString.init(inst, def);
}, {
	email(params) {
		return this.check(/* @__PURE__ */ _email(ZodEmail, params));
	},
	url(params) {
		return this.check(/* @__PURE__ */ _url(ZodURL, params));
	},
	jwt(params) {
		return this.check(/* @__PURE__ */ _jwt(ZodJWT, params));
	},
	emoji(params) {
		return this.check(/* @__PURE__ */ _emoji(ZodEmoji, params));
	},
	guid(params) {
		return this.check(/* @__PURE__ */ _guid(ZodGUID, params));
	},
	uuid(params) {
		return this.check(/* @__PURE__ */ _uuid(ZodUUID, params));
	},
	uuidv4(params) {
		return this.check(/* @__PURE__ */ _uuidv4(ZodUUID, params));
	},
	uuidv6(params) {
		return this.check(/* @__PURE__ */ _uuidv6(ZodUUID, params));
	},
	uuidv7(params) {
		return this.check(/* @__PURE__ */ _uuidv7(ZodUUID, params));
	},
	nanoid(params) {
		return this.check(/* @__PURE__ */ _nanoid(ZodNanoID, params));
	},
	cuid(params) {
		return this.check(/* @__PURE__ */ _cuid(ZodCUID, params));
	},
	cuid2(params) {
		return this.check(/* @__PURE__ */ _cuid2(ZodCUID2, params));
	},
	ulid(params) {
		return this.check(/* @__PURE__ */ _ulid(ZodULID, params));
	},
	base64(params) {
		return this.check(/* @__PURE__ */ _base64(ZodBase64, params));
	},
	base64url(params) {
		return this.check(/* @__PURE__ */ _base64url(ZodBase64URL, params));
	},
	xid(params) {
		return this.check(/* @__PURE__ */ _xid(ZodXID, params));
	},
	ksuid(params) {
		return this.check(/* @__PURE__ */ _ksuid(ZodKSUID, params));
	},
	ipv4(params) {
		return this.check(/* @__PURE__ */ _ipv4(ZodIPv4, params));
	},
	ipv6(params) {
		return this.check(/* @__PURE__ */ _ipv6(ZodIPv6, params));
	},
	cidrv4(params) {
		return this.check(/* @__PURE__ */ _cidrv4(ZodCIDRv4, params));
	},
	cidrv6(params) {
		return this.check(/* @__PURE__ */ _cidrv6(ZodCIDRv6, params));
	},
	e164(params) {
		return this.check(/* @__PURE__ */ _e164(ZodE164, params));
	},
	datetime(params) {
		return this.check(/* @__PURE__ */ _isoDateTime(ZodISODateTime, params));
	},
	date(params) {
		return this.check(/* @__PURE__ */ _isoDate(ZodISODate, params));
	},
	time(params) {
		return this.check(/* @__PURE__ */ _isoTime(ZodISOTime, params));
	},
	duration(params) {
		return this.check(/* @__PURE__ */ _isoDuration(ZodISODuration, params));
	}
});
function string(params) {
	return /* @__PURE__ */ _string(ZodString, params);
}
var ZodStringFormat = /*@__PURE__*/ $constructor("ZodStringFormat", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	_ZodString.init(inst, def);
});
var ZodISODateTime = /*@__PURE__*/ $constructor("ZodISODateTime", (inst, def) => {
	$ZodISODateTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISODate = /*@__PURE__*/ $constructor("ZodISODate", (inst, def) => {
	$ZodISODate.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISOTime = /*@__PURE__*/ $constructor("ZodISOTime", (inst, def) => {
	$ZodISOTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISODuration = /*@__PURE__*/ $constructor("ZodISODuration", (inst, def) => {
	$ZodISODuration.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodEmail = /*@__PURE__*/ $constructor("ZodEmail", (inst, def) => {
	$ZodEmail.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodGUID = /*@__PURE__*/ $constructor("ZodGUID", (inst, def) => {
	$ZodGUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodUUID = /*@__PURE__*/ $constructor("ZodUUID", (inst, def) => {
	$ZodUUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodURL = /*@__PURE__*/ $constructor("ZodURL", (inst, def) => {
	$ZodURL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodEmoji = /*@__PURE__*/ $constructor("ZodEmoji", (inst, def) => {
	$ZodEmoji.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodNanoID = /*@__PURE__*/ $constructor("ZodNanoID", (inst, def) => {
	$ZodNanoID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var ZodCUID = /*@__PURE__*/ $constructor("ZodCUID", (inst, def) => {
	$ZodCUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /*@__PURE__*/ $constructor("ZodCUID2", (inst, def) => {
	$ZodCUID2.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodULID = /*@__PURE__*/ $constructor("ZodULID", (inst, def) => {
	$ZodULID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodXID = /*@__PURE__*/ $constructor("ZodXID", (inst, def) => {
	$ZodXID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodKSUID = /*@__PURE__*/ $constructor("ZodKSUID", (inst, def) => {
	$ZodKSUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /*@__PURE__*/ $constructor("ZodIPv4", (inst, def) => {
	$ZodIPv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /*@__PURE__*/ $constructor("ZodIPv6", (inst, def) => {
	$ZodIPv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /*@__PURE__*/ $constructor("ZodCIDRv4", (inst, def) => {
	$ZodCIDRv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /*@__PURE__*/ $constructor("ZodCIDRv6", (inst, def) => {
	$ZodCIDRv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodBase64 = /*@__PURE__*/ $constructor("ZodBase64", (inst, def) => {
	$ZodBase64.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /*@__PURE__*/ $constructor("ZodBase64URL", (inst, def) => {
	$ZodBase64URL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodE164 = /*@__PURE__*/ $constructor("ZodE164", (inst, def) => {
	$ZodE164.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodJWT = /*@__PURE__*/ $constructor("ZodJWT", (inst, def) => {
	$ZodJWT.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodNumber = /*@__PURE__*/ $constructor("ZodNumber", (inst, def) => {
	$ZodNumber.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
	inst.isFinite = true;
}, /*@__PURE__*/ derived({
	minValue: (inst) => {
		const { minimum, exclusiveMinimum } = aggregateChecks(inst);
		return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
	},
	maxValue: (inst) => {
		const { maximum, exclusiveMaximum } = aggregateChecks(inst);
		return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
	},
	isInt: (inst) => {
		const { isInt, multipleOf } = aggregateChecks(inst);
		return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
	},
	format: (inst) => aggregateChecks(inst).format ?? null
}, {
	gt(value, params) {
		return this.check(/* @__PURE__ */ _gt(value, params));
	},
	gte(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	min(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	lt(value, params) {
		return this.check(/* @__PURE__ */ _lt(value, params));
	},
	lte(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	max(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	int(params) {
		return this.check(int(params));
	},
	safe(params) {
		return this.check(int(params));
	},
	positive(params) {
		return this.check(/* @__PURE__ */ _gt(0, params));
	},
	nonnegative(params) {
		return this.check(/* @__PURE__ */ _gte(0, params));
	},
	negative(params) {
		return this.check(/* @__PURE__ */ _lt(0, params));
	},
	nonpositive(params) {
		return this.check(/* @__PURE__ */ _lte(0, params));
	},
	multipleOf(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	step(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	finite() {
		return this;
	}
}));
function number(params) {
	return /* @__PURE__ */ _number(ZodNumber, params);
}
var ZodNumberFormat = /*@__PURE__*/ $constructor("ZodNumberFormat", (inst, def) => {
	$ZodNumberFormat.init(inst, def);
	ZodNumber.init(inst, def);
});
function int(params) {
	return /* @__PURE__ */ _int(ZodNumberFormat, params);
}
var ZodBoolean = /*@__PURE__*/ $constructor("ZodBoolean", (inst, def) => {
	$ZodBoolean.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean(params) {
	return /* @__PURE__ */ _boolean(ZodBoolean, params);
}
var ZodUnknown = /*@__PURE__*/ $constructor("ZodUnknown", (inst, def) => {
	$ZodUnknown.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => void 0;
});
function unknown() {
	return /* @__PURE__ */ _unknown(ZodUnknown);
}
var ZodNever = /*@__PURE__*/ $constructor("ZodNever", (inst, def) => {
	$ZodNever.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
	return /* @__PURE__ */ _never(ZodNever, params);
}
var ZodArray = /*@__PURE__*/ $constructor("ZodArray", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodArray.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
	inst.element = def.element;
}, {
	min(n, params) {
		return this.check(/* @__PURE__ */ _minLength(n, params));
	},
	nonempty(params) {
		return this.check(/* @__PURE__ */ _minLength(1, params));
	},
	max(n, params) {
		return this.check(/* @__PURE__ */ _maxLength(n, params));
	},
	length(n, params) {
		return this.check(/* @__PURE__ */ _length(n, params));
	},
	unwrap() {
		return this.element;
	}
});
function array(element, params) {
	return /* @__PURE__ */ _array(ZodArray, element, params);
}
var ZodObject = /*@__PURE__*/ $constructor("ZodObject", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodObjectJIT.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
	installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
	keyof() {
		return _enum(Object.keys(this._zod.def.shape));
	},
	catchall(catchall) {
		return this.clone(mergeDefs(this._zod.def, { catchall }));
	},
	passthrough() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	loose() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	strict() {
		return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
	},
	strip() {
		return this.clone(mergeDefs(this._zod.def, { catchall: void 0 }));
	},
	extend(incoming) {
		return extend(this, incoming);
	},
	safeExtend(incoming) {
		return safeExtend(this, incoming);
	},
	merge(other) {
		return merge(this, other);
	},
	pick(mask) {
		return pick(this, mask);
	},
	omit(mask) {
		return omit(this, mask);
	},
	partial(...args) {
		return partial(ZodOptional, this, args[0]);
	},
	exactPartial(...args) {
		return partial(ZodExactOptional, this, args[0], "exactPartial");
	},
	required(...args) {
		return required(ZodNonOptional, this, args[0]);
	}
});
function object(shape, params) {
	return new ZodObject({
		type: "object",
		shape: shape ?? {},
		...normalizeParams(params)
	});
}
var ZodUnion = /*@__PURE__*/ $constructor("ZodUnion", (inst, def) => {
	$ZodUnion.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
	inst.options = def.options;
});
function union(options, params) {
	return new ZodUnion({
		type: "union",
		options,
		...normalizeParams(params)
	});
}
var ZodDiscriminatedUnion = /*@__PURE__*/ $constructor("ZodDiscriminatedUnion", (inst, def) => {
	ZodUnion.init(inst, def);
	$ZodDiscriminatedUnion.init(inst, def);
});
function discriminatedUnion(discriminator, options, params) {
	return new ZodDiscriminatedUnion({
		type: "union",
		options,
		discriminator,
		...normalizeParams(params)
	});
}
var ZodIntersection = /*@__PURE__*/ $constructor("ZodIntersection", (inst, def) => {
	$ZodIntersection.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
	return new ZodIntersection({
		type: "intersection",
		left,
		right
	});
}
var ZodEnum = /*@__PURE__*/ $constructor("ZodEnum", (inst, def) => {
	$ZodEnum.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
	inst.enum = def.entries;
	inst.options = [...inst._zod.values];
	const keys = new Set(Object.keys(def.entries));
	inst.extract = (values, params) => {
		const newEntries = {};
		for (const value of values) if (keys.has(value)) newEntries[value] = def.entries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
	inst.exclude = (values, params) => {
		const newEntries = { ...def.entries };
		for (const value of values) if (keys.has(value)) delete newEntries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
});
function _enum(values, params) {
	return new ZodEnum({
		type: "enum",
		entries: Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values,
		...normalizeParams(params)
	});
}
var ZodLiteral = /*@__PURE__*/ $constructor("ZodLiteral", (inst, def) => {
	$ZodLiteral.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
	inst.values = new Set(def.values);
	Object.defineProperty(inst, "value", { get() {
		if (def.values.length > 1) throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
		return def.values[0];
	} });
});
function literal(value, params) {
	return new ZodLiteral({
		type: "literal",
		values: Array.isArray(value) ? value : [value],
		...normalizeParams(params)
	});
}
var ZodTransform = /*@__PURE__*/ $constructor("ZodTransform", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodTransform.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
	inst._zod.parse = (payload, _ctx) => {
		if (_ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		payload.addIssue = (issue$1) => {
			if (typeof issue$1 === "string") payload.issues.push(issue(issue$1, payload.value, def));
			else {
				const _issue = issue$1;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = inst);
				payload.issues.push(issue(_issue));
			}
		};
		const output = def.transform(payload.value, payload);
		if (output instanceof Promise) return output.then((output) => {
			payload.value = output;
			return payload;
		});
		payload.value = output;
		return payload;
	};
});
function transform(fn) {
	return new ZodTransform({
		type: "transform",
		transform: fn
	});
}
var ZodOptional = /*@__PURE__*/ $constructor("ZodOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
	return new ZodOptional({
		type: "optional",
		innerType
	});
}
var ZodExactOptional = /*@__PURE__*/ $constructor("ZodExactOptional", (inst, def) => {
	$ZodExactOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
	return new ZodExactOptional({
		type: "optional",
		innerType
	});
}
var ZodNullable = /*@__PURE__*/ $constructor("ZodNullable", (inst, def) => {
	$ZodNullable.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
	return new ZodNullable({
		type: "nullable",
		innerType
	});
}
var ZodDefault = /*@__PURE__*/ $constructor("ZodDefault", (inst, def) => {
	$ZodDefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
	return new ZodDefault({
		type: "default",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
var ZodPrefault = /*@__PURE__*/ $constructor("ZodPrefault", (inst, def) => {
	$ZodPrefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
	return new ZodPrefault({
		type: "prefault",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
var ZodNonOptional = /*@__PURE__*/ $constructor("ZodNonOptional", (inst, def) => {
	$ZodNonOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
	return new ZodNonOptional({
		type: "nonoptional",
		innerType,
		...normalizeParams(params)
	});
}
var ZodCatch = /*@__PURE__*/ $constructor("ZodCatch", (inst, def) => {
	$ZodCatch.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
	return new ZodCatch({
		type: "catch",
		innerType,
		catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
	});
}
var ZodPipe = /*@__PURE__*/ $constructor("ZodPipe", (inst, def) => {
	$ZodPipe.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
	inst.in = def.in;
	inst.out = def.out;
});
function pipe(in_, out) {
	return new ZodPipe({
		type: "pipe",
		in: in_,
		out
	});
}
var ZodReadonly = /*@__PURE__*/ $constructor("ZodReadonly", (inst, def) => {
	$ZodReadonly.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
	return new ZodReadonly({
		type: "readonly",
		innerType
	});
}
var ZodCustom = /*@__PURE__*/ $constructor("ZodCustom", (inst, def) => {
	$ZodCustom.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
	return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
	return /* @__PURE__ */ _superRefine(fn, params);
}
// packages/contracts/src/brain.ts
var scope = {
	mcpServerId: string().min(1),
	brain: string().min(1).max(300)
};
discriminatedUnion("operation", [
	object({
		operation: literal("brains"),
		mcpServerId: scope.mcpServerId
	}),
	object({
		operation: literal("overview"),
		...scope
	}),
	object({
		operation: literal("search"),
		...scope,
		query: string().min(1).max(2e3)
	}),
	object({
		operation: literal("claim"),
		...scope,
		claim_id: string().min(8).max(200)
	}),
	object({
		operation: literal("explain"),
		...scope,
		claim_id: string().min(8).max(200)
	}),
	object({
		operation: literal("page"),
		...scope,
		path: string().min(1).max(1e3)
	}),
	object({
		operation: literal("files"),
		...scope,
		cursor: string().max(2e3).optional()
	}),
	object({
		operation: literal("file"),
		...scope,
		path: string().min(1).max(1e3)
	}),
	object({
		operation: literal("addFile"),
		...scope,
		path: string().min(1).max(1e3),
		content: string().max(7e5)
	}),
	object({
		operation: literal("remember"),
		...scope,
		text: string().min(3).max(2e4),
		page: string().max(1e3).optional()
	}),
	object({
		operation: literal("update"),
		...scope,
		claim_id: string().min(8).max(200),
		text: string().min(3).max(2e4)
	}),
	object({
		operation: literal("forget"),
		...scope,
		claim_id: string().min(8).max(200),
		reason: string().min(3).max(2e4)
	}),
	object({
		operation: literal("sessions"),
		...scope,
		query: string().max(2e3)
	}),
	object({
		operation: literal("session"),
		...scope,
		session: string().min(4).max(300),
		source: string().max(100).optional(),
		from_turn: number().int().min(1).optional()
	})
]);
var claim = object({
	id: string(),
	text: string(),
	page: string(),
	line: number(),
	authority: string().nullable(),
	verified_at: string().nullable(),
	commit: string(),
	url: string(),
	heading: string().nullable().optional()
});
var brainResponseSchema = object({
	brains: array(object({
		id: string(),
		repo: string()
	})).optional(),
	claims: array(claim).optional(),
	claim: claim.optional(),
	nearby: array(claim).optional(),
	pages: array(object({ path: string() })).optional(),
	text: string().optional(),
	path: string().optional(),
	url: string().nullable().optional(),
	commit: union([string(), object({
		sha: string(),
		url: string()
	})]).optional(),
	mode: string().optional(),
	recorded: boolean().optional(),
	pull_request: object({
		url: string(),
		number: number().optional()
	}).optional(),
	sources: array(object({
		path: string(),
		origin: string().nullable().optional(),
		sha256: string().optional()
	})).optional(),
	replaces: array(object({
		old_claim_id: string(),
		text: string().nullable(),
		page_path: string().nullable()
	})).optional(),
	replaced_by: array(claim).optional(),
	files: array(object({
		path: string(),
		size: number(),
		last_modified: string().nullable().optional()
	})).optional(),
	next_cursor: string().nullable().optional(),
	download_url: string().optional(),
	sessions: array(object({
		id: string(),
		title: string().nullable().optional(),
		source: string(),
		started_at: string().nullable().optional(),
		updated_at: string().nullable().optional(),
		turn_count: number().optional(),
		snippet: string().optional()
	})).optional(),
	session: object({
		id: string(),
		source: string().optional(),
		title: string().nullable().optional(),
		turns: array(object({
			role: string(),
			text: string()
		})).optional()
	}).optional(),
	next_from_turn: number().nullable().optional()
});
// src/preload/brain-decoding.ts
var decodeBrainFromMain = (value) => brainResponseSchema.parse(value);
// src/preload/browser-decoding.ts
var CONTROL_ACTIONS = [
	"open",
	"list-tabs",
	"snapshot",
	"click",
	"type",
	"key",
	"scroll",
	"back",
	"forward",
	"reload",
	"screenshot",
	"close-tab"
];
var CONTROL_DETAIL_ACTIONS = [
	"status",
	"navigate",
	"press",
	"hover",
	"select-option",
	"set-checked",
	"drag",
	"upload-files",
	"wait-for",
	"evaluate",
	"set-environment",
	"recording-start",
	"recording-stop"
];
var CONTROL_PHASES = ["acting", "waiting"];
var VIEWPORT_MODES = ["fill", "custom"];
var VIEWPORT_PRESETS = [
	"desktop",
	"tablet",
	"mobile"
];
var COLOR_SCHEMES = [
	"light",
	"dark",
	"system"
];
function decodeBrowserTab(value) {
	return browserTab(decodeRecord(value, "browser tab"));
}
function decodeBrowserTabs(value) {
	return decodeList$1(value, "browser tab list", browserTab);
}
function decodeBrowserDisplayState(value) {
	const state = decodeRecord(value, "browser display state");
	return {
		tabs: decodeBrowserTabs(state.tabs),
		activeTabId: nullableString$2(state, "activeTabId")
	};
}
function decodeBrowserControlState(value) {
	return { sessions: decodeList$1(decodeRecord(value, "browser control state").sessions, "browser control session list", controlSession) };
}
function decodeBrowserBounds(value) {
	const bounds = decodeRecord(value, "browser bounds");
	return {
		x: requiredNumber(bounds, "x"),
		y: requiredNumber(bounds, "y"),
		width: requiredNumber(bounds, "width"),
		height: requiredNumber(bounds, "height")
	};
}
function decodeBrowserLocalSignInEnd(value) {
	return { signedIn: requiredBoolean(decodeRecord(value, "browser sign-in end"), "signedIn") };
}
/** Null when the person cancelled the sign-in. */
function decodeBrowserLocalSignInResult(value) {
	if (value === null) return null;
	const result = decodeRecord(value, "browser sign-in result");
	return {
		cookies: requiredNumber(result, "cookies"),
		signedIn: requiredBoolean(result, "signedIn")
	};
}
function decodeBrowserLiveViewEvent(value) {
	const event = decodeRecord(value, "browser live view event");
	const tabId = requiredString(event, "tabId");
	switch (event.type) {
		case "frame":
			if (!(event.image instanceof Uint8Array)) throw new Error("Invalid image.");
			return {
				type: "frame",
				tabId,
				sequence: requiredNumber(event, "sequence"),
				width: requiredNumber(event, "width"),
				height: requiredNumber(event, "height"),
				image: event.image
			};
		case "stopped": return {
			type: "stopped",
			tabId,
			reason: requiredString(event, "reason")
		};
		case "copied": return {
			type: "copied",
			tabId,
			text: requiredString(event, "text")
		};
		case "copyTooLarge": return {
			type: "copyTooLarge",
			tabId
		};
		default: throw new Error("Invalid browser live view event type.");
	}
}
function decodeBrowserPictureInPictureEvent(value) {
	const event = decodeRecord(value, "picture-in-picture event");
	switch (event.type) {
		case "bounds-changed": return {
			type: "bounds-changed",
			bounds: decodeBrowserBounds(event.bounds)
		};
		case "dock":
		case "hide": return { type: event.type };
		default: throw new Error("Invalid picture-in-picture event type.");
	}
}
/** The steps that a person showed. A text that is not a string is left out. */
function decodeBrowserTeachSteps(value) {
	return decodeList$1(value, "browser teach steps", (entry) => {
		const step = decodeRecord(entry, "browser teach step");
		if (step.kind !== "page" && step.kind !== "click") throw new Error("Invalid browser teach step kind.");
		const { title, role, name } = step;
		return {
			kind: step.kind,
			host: requiredString(step, "host"),
			path: requiredString(step, "path"),
			...isString(title) ? { title } : {},
			...isString(role) ? { role } : {},
			...isString(name) ? { name } : {}
		};
	});
}
function browserTab(tab) {
	const { environment, recording, diagnosticErrorCount, openerTabId, popupFailure, userControl, canGoBack, canGoForward } = tab;
	if (recording !== void 0 && !isBoolean(recording)) throw new Error("Invalid recording.");
	if (canGoBack !== void 0 && !isBoolean(canGoBack)) throw new Error("Invalid canGoBack.");
	if (canGoForward !== void 0 && !isBoolean(canGoForward)) throw new Error("Invalid canGoForward.");
	if (diagnosticErrorCount !== void 0 && !isNumber(diagnosticErrorCount)) throw new Error("Invalid diagnosticErrorCount.");
	if (openerTabId !== void 0 && !isString(openerTabId)) throw new Error("Invalid openerTabId.");
	return {
		id: requiredString(tab, "id"),
		title: requiredString(tab, "title"),
		url: requiredString(tab, "url"),
		loading: requiredBoolean(tab, "loading"),
		ownerThreadId: nullableString$2(tab, "ownerThreadId"),
		ownerAgentId: nullableString$2(tab, "ownerAgentId"),
		...environment === void 0 ? {} : { environment: browserEnvironment(environment) },
		...recording === void 0 ? {} : { recording },
		...diagnosticErrorCount === void 0 ? {} : { diagnosticErrorCount },
		...openerTabId === void 0 ? {} : { openerTabId },
		...popupFailure === void 0 ? {} : { popupFailure: popupFailureOf(popupFailure) },
		...userControl === true ? { userControl } : {},
		...canGoBack === void 0 ? {} : { canGoBack },
		...canGoForward === void 0 ? {} : { canGoForward }
	};
}
function browserEnvironment(value) {
	const environment = decodeRecord(value, "browser environment");
	if (!isOneOf$1(COLOR_SCHEMES, environment.colorScheme)) throw new Error("Invalid colorScheme.");
	return {
		viewport: browserViewport(environment.viewport),
		colorScheme: environment.colorScheme,
		reducedMotion: requiredBoolean(environment, "reducedMotion")
	};
}
function browserViewport(value) {
	const viewport = decodeRecord(value, "browser viewport");
	const { mode, preset } = viewport;
	if (!isOneOf$1(VIEWPORT_MODES, mode)) throw new Error("Invalid mode.");
	if (preset !== null && !isOneOf$1(VIEWPORT_PRESETS, preset)) throw new Error("Invalid preset.");
	return {
		mode,
		width: requiredNumber(viewport, "width"),
		height: requiredNumber(viewport, "height"),
		deviceScaleFactor: requiredNumber(viewport, "deviceScaleFactor"),
		preset
	};
}
function popupFailureOf(value) {
	const failure = decodeRecord(value, "browser popup failure");
	return {
		id: requiredString(failure, "id"),
		message: requiredString(failure, "message")
	};
}
function controlSession(session) {
	const { action, detailAction, phase } = session;
	if (!isOneOf$1(CONTROL_ACTIONS, action)) throw new Error("Invalid action.");
	if (detailAction !== void 0 && !isOneOf$1(CONTROL_DETAIL_ACTIONS, detailAction)) throw new Error("Invalid detailAction.");
	if (!isOneOf$1(CONTROL_PHASES, phase)) throw new Error("Invalid phase.");
	return {
		id: requiredString(session, "id"),
		threadId: requiredString(session, "threadId"),
		turnId: requiredString(session, "turnId"),
		callId: requiredString(session, "callId"),
		tabId: nullableString$2(session, "tabId"),
		action,
		...detailAction === void 0 ? {} : { detailAction },
		phase,
		startedAt: requiredString(session, "startedAt")
	};
}
function decodeBrowserPreviewFromMain(value) {
	const preview = decodeRecord(value, "browser preview");
	const dataUrl = requiredString(preview, "dataUrl");
	const width = requiredNumber(preview, "width");
	const height = requiredNumber(preview, "height");
	if (dataUrl.length > 2e6 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl) || !Number.isSafeInteger(width) || width <= 0 || width > 960 || !Number.isSafeInteger(height) || height <= 0 || height > 600) throw new Error("Invalid browser preview.");
	return {
		dataUrl,
		width,
		height
	};
}
// src/preload/browser-dock-decoding.ts
/** Null hides the overlay. */
function decodeBrowserDockPresentation(value) {
	if (value === null) return null;
	if (!isBrowserDockPresentation(value)) throw new Error("Invalid browser dock presentation.");
	return value;
}
function decodeBrowserDockAction(value) {
	if (isBrowserDockAction(value)) return value;
	throw new Error("Invalid browser dock action.");
}
function decodeBrowserDockShown(value) {
	if (typeof value === "boolean") return value;
	throw new Error("Invalid browser dock state.");
}
// src/preload/channel-bridge-decoding.ts
/** The answer of `channelBridge.execute` from main: the link view, rooms, invite or new channel. */
function decodeChannelBridgeResultFromMain(value) {
	return decodeChannelBridgeResult(value);
}
// src/preload/clipboard-files.ts
function clipboardFiles(clipboard) {
	if (!clipboard) return [];
	const files = Array.from(clipboard.files ?? []);
	if (files.length > 0) return files;
	return Array.from(clipboard.items ?? []).flatMap((item) => {
		if (item.kind !== "file") return [];
		const file = item.getAsFile();
		return file && (item.type.startsWith("image/") || file.type.startsWith("image/")) ? [file] : [];
	});
}
// src/preload/computer-use-decoding.ts
function decodeComputerUseState(value) {
	if (!isDynamicRecord(value) || !isOneOf$1(COMPUTER_USE_STATUSES, value.status) || !Array.isArray(value.permissions) || value.message !== null && !isString(value.message)) throw new Error("Invalid Computer Use state.");
	return {
		status: value.status,
		permissions: value.permissions.map(decodeComputerUsePermission),
		message: value.message
	};
}
/** The longest agent name a cursor shows. A longer one is cut, so a label cannot cover the screen. */
var MAX_CURSOR_LABEL_LENGTH = 80;
/** A colour the overlay can put in a style unchanged: `#` and three, six or eight hex digits. */
var CURSOR_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
function decodeComputerUseAgentCursor(value) {
	if (!isDynamicRecord(value) || typeof value.x !== "number" || typeof value.y !== "number" || !isString(value.id) || !isString(value.label) || value.color !== null && !(isString(value.color) && CURSOR_COLOR.test(value.color))) throw new Error("Invalid Computer Use highlight placement.");
	return {
		id: value.id,
		x: value.x,
		y: value.y,
		label: value.label.slice(0, MAX_CURSOR_LABEL_LENGTH),
		color: value.color
	};
}
function decodeComputerUseHighlightPlacement(value) {
	if (!isDynamicRecord(value) || typeof value.x !== "number" || typeof value.y !== "number" || typeof value.width !== "number" || typeof value.height !== "number" || typeof value.cornerRadius !== "number" || typeof value.windowTitle !== "string" || !Array.isArray(value.cursors) || !Array.isArray(value.covered)) throw new Error("Invalid Computer Use highlight placement.");
	return {
		x: value.x,
		y: value.y,
		width: value.width,
		height: value.height,
		cornerRadius: value.cornerRadius,
		windowTitle: value.windowTitle,
		cursors: value.cursors.map(decodeComputerUseAgentCursor),
		covered: value.covered.map(decodeComputerUseCoveredArea)
	};
}
function decodeComputerUseCoveredArea(value) {
	if (!isDynamicRecord(value) || typeof value.x !== "number" || typeof value.y !== "number" || typeof value.width !== "number" || typeof value.height !== "number") throw new Error("Invalid Computer Use highlight placement.");
	return {
		x: value.x,
		y: value.y,
		width: value.width,
		height: value.height
	};
}
function decodeComputerUsePermissionApp(value) {
	if (value === null) return null;
	if (!isDynamicRecord(value) || !isString(value.name) || value.iconDataUrl !== null && !isString(value.iconDataUrl)) throw new Error("Invalid Computer Use application.");
	return {
		name: value.name,
		iconDataUrl: value.iconDataUrl
	};
}
function decodeComputerUsePermission(value) {
	if (!isDynamicRecord(value) || !isOneOf$1(["screen-recording", "accessibility"], value.id) || typeof value.granted !== "boolean") throw new Error("Invalid Computer Use permission.");
	return {
		id: value.id,
		granted: value.granted
	};
}
({ list: "/v1/agent-active-queues/list" }).list;
/** The delivery statuses that the list keeps. */
var ACTIVE_QUEUE_STATUSES = /* @__PURE__ */ new Set([
	"queued",
	"starting",
	"running",
	"failed"
]);
function isAgentActiveQueues(value) {
	return isDynamicRecord(value) && Array.isArray(value.queues) && value.queues.every((entry) => isQueueSnapshot(entry) && entry.deliveries.every((item) => isQueueDelivery(item) && ACTIVE_QUEUE_STATUSES.has(item.status))) && Array.isArray(value.omitted) && value.omitted.every(isString);
}
function decodeAgentActiveQueues(value) {
	if (!isAgentActiveQueues(value)) throw new Error("Invalid agent queues.");
	return value;
}
// src/preload/conversation-decoding.ts
function decodeAttachmentDownloadProgress(value) {
	const progress = decodeRecord(value, "attachment download progress");
	return {
		serverId: requiredString(progress, "serverId"),
		attachmentId: requiredString(progress, "attachmentId"),
		received: requiredNumber(progress, "received"),
		total: requiredNumber(progress, "total")
	};
}
function decodeAttachmentImportProgress(value) {
	const progress = decodeRecord(value, "attachment import progress");
	return {
		serverId: requiredString(progress, "serverId"),
		requestId: requiredString(progress, "requestId"),
		sent: requiredNumber(progress, "sent"),
		total: requiredNumber(progress, "total")
	};
}
/** The address of a temporary page that main keeps, or null when its page store is full. */
function decodeOptionalFilePreviewPageUrl(value) {
	if (value === null) return null;
	if (!isFilePreviewPageUrl(value)) throw new Error("Invalid file preview page URL response.");
	return value;
}
function decodeFilePreview(value) {
	const preview = decodeRecord(value, "file preview");
	if (!isString(preview.name) || !isNumber(preview.size) || !isString(preview.mimeType) || !isFilePreviewKind(preview.previewKind) || preview.bytes !== null && !(preview.bytes instanceof Uint8Array) || preview.pageUrl !== void 0 && !isFilePreviewPageUrl(preview.pageUrl)) throw new Error("Invalid file preview response.");
	return {
		name: preview.name,
		size: preview.size,
		mimeType: preview.mimeType,
		previewKind: preview.previewKind,
		bytes: preview.bytes,
		...preview.pageUrl === void 0 ? {} : { pageUrl: preview.pageUrl }
	};
}
function decodeConversation(value) {
	if (!isConversationWithReadState(value)) throw new Error("Invalid conversation response.");
	return value;
}
function decodeConversationPageFromMain(value) {
	if (!isDynamicRecord(value) || !isString(value.agentId) || !Array.isArray(value.messages)) throw new Error("Invalid conversation page response.");
	const pageInfo = decodeRecord(value.pageInfo, "conversation page info");
	return {
		agentId: value.agentId,
		threadId: nullableString$2(value, "threadId"),
		activeTurnId: nullableString$2(value, "activeTurnId"),
		revision: requiredNumber(value, "revision"),
		messages: decodeConversationMessages(value.messages),
		references: decodeConversationReferencesFromMain(value.references),
		pageInfo: {
			hasOlder: requiredBoolean(pageInfo, "hasOlder"),
			olderCursor: nullableString$2(pageInfo, "olderCursor"),
			...optionalHistoryExtent(pageInfo)
		},
		...value.readState === void 0 ? {} : { readState: decodeReadState(value.readState) }
	};
}
function decodeConversationFileSearchPage(value) {
	const item = decodeRecord(value, "conversation file search page");
	if (!Array.isArray(item.results)) throw new Error("Invalid conversation file search results.");
	return {
		results: item.results.map((value) => {
			const result = decodeRecord(value, "conversation file search result");
			if (!isAttachmentSummary(result.attachment)) throw new Error("Invalid conversation file search attachment.");
			return {
				agentId: requiredString(result, "agentId"),
				messageId: requiredString(result, "messageId"),
				createdAt: requiredString(result, "createdAt"),
				attachment: result.attachment
			};
		}),
		nextCursor: nullableString$2(item, "nextCursor")
	};
}
function decodeConversationSearchPageFromMain(value) {
	const item = decodeRecord(value, "conversation search page");
	if (!Array.isArray(item.results)) throw new Error("Invalid conversation search results.");
	return {
		results: item.results.map((value) => {
			const result = decodeRecord(value, "conversation search result");
			if (!isConversationMessage(result.message)) throw new Error("Invalid conversation search message.");
			return {
				agentId: requiredString(result, "agentId"),
				message: result.message,
				...result.taskId === void 0 ? {} : { taskId: requiredString(result, "taskId") }
			};
		}),
		total: requiredNumber(item, "total"),
		nextCursor: nullableString$2(item, "nextCursor")
	};
}
var decodeConversationMessages = guardedListDecoder(isConversationMessage, "conversation messages");
function decodeConversationReferencesFromMain(value) {
	const references = decodeRecord(value, "conversation references");
	const decoded = {};
	for (const [messageId, message] of Object.entries(references)) {
		if (!isConversationMessage(message)) throw new Error("Invalid conversation reference.");
		decoded[messageId] = message;
	}
	return decoded;
}
function decodeReadState(value) {
	if (!isConversationReadState(value)) throw new Error("Invalid conversation read state.");
	return value;
}
function decodeWithdrawFeedbackResult(value) {
	const result = decodeRecord(value, "feedback withdraw result");
	if (!isOneOf$1(WITHDRAW_FEEDBACK_STATUSES, result.status)) throw new Error("Invalid feedback withdraw result.");
	return { status: result.status };
}
function decodeReadStates(value) {
	const item = decodeRecord(value, "conversation reads");
	return Object.fromEntries(Object.entries(item).map(([agentId, state]) => [agentId, decodeReadState(state)]));
}
function decodeAttachments(value) {
	if (!Array.isArray(value) || !value.every(isAttachmentSummary)) throw new Error("Invalid attachment response.");
	return value;
}
function decodeAttachment(value) {
	if (!isAttachmentSummary(value)) throw new Error("Invalid attachment response.");
	return value;
}
function decodeReceipt(value) {
	if (!isQueuedMessageReceipt(value)) throw new Error("Invalid queued message response.");
	return value;
}
function decodeWaits(value) {
	if (!isAgentWaitsSnapshot(value)) throw new Error("Invalid open waits response.");
	return value;
}
function decodePinnedMessages(value) {
	if (!isPinnedMessagesSnapshot(value)) throw new Error("Invalid pinned messages response.");
	return value;
}
function decodeAgentTaskReadState(value) {
	if (!isAgentTaskReadState(value)) throw new Error("Invalid thread read state.");
	return value;
}
function decodeAgentTaskReadStates(value) {
	if (!Array.isArray(value) || !value.every(isAgentTaskReadState)) throw new Error("Invalid thread read states.");
	return value;
}
function decodeAgentTasks(value) {
	if (!isAgentTasksSnapshot(value)) throw new Error("Invalid task list response.");
	return value;
}
function decodeAgentTask(value) {
	if (!isAgentTask(value)) throw new Error("Invalid task response.");
	return value;
}
function decodeTaskConversation(value) {
	if (!isConversationSnapshot(value)) throw new Error("Invalid task conversation response.");
	return value;
}
function decodeTaskPage(value) {
	if (!isAgentTaskPage(value)) throw new Error("Invalid task page response.");
	return value;
}
function decodeTaskWindow(value) {
	if (!isAgentTaskWindow(value)) throw new Error("Invalid task part response.");
	return value;
}
function decodeActiveQueues(value) {
	return value === null ? null : decodeAgentActiveQueues(value);
}
function decodeQueue(value) {
	if (!isQueueSnapshot(value)) throw new Error("Invalid queue response.");
	return value;
}
function decodePendingApproval(value) {
	if (value !== null && !isAgentApproval(value)) throw new Error("Invalid pending approval response.");
	return value;
}
// src/preload/crm-decoding.ts
var decodeCrmOverview = guardedDecoder(isCrmOverview, "CRM overview response");
var decodeCrmCustomerPage = guardedDecoder(isCrmCustomerPage, "CRM customers response");
var decodeCrmPaymentPage = guardedDecoder(isCrmPaymentPage, "CRM payments response");
var decodeCrmActivityPage = guardedDecoder(isCrmActivityPage, "CRM activity response");
var decodeCrmApplyResult = guardedDecoder(isCrmApplyResult, "CRM change response");
var decodeCrmSettings = guardedDecoder(isCrmSettings, "CRM settings response");
// packages/contracts/src/team-protocol/device-view-v1.ts
var DEVICE_VIEW_ROUTES = {
	list: "/v1/devices/list",
	open: "/v1/devices/view/open",
	close: "/v1/devices/view/close"
};
DEVICE_VIEW_ROUTES.list, DEVICE_VIEW_ROUTES.open, DEVICE_VIEW_ROUTES.close;
function decodeDevice(value) {
	if (!isDynamicRecord(value) || !isIdentifier(value.id) || !isBoundedString(value.name, 200) || !isBoundedString(value.source, 32) || !isBoundedString(value.platform, 32) || !isBoundedString(value.osVersion, 64)) throw new Error("Invalid device.");
	return {
		id: value.id,
		name: value.name,
		source: value.source,
		platform: value.platform,
		osVersion: value.osVersion
	};
}
function decodeDeviceList(value) {
	if (!isDynamicRecord(value) || !Array.isArray(value.devices) || value.devices.length > 64) throw new Error("Invalid device list.");
	return { devices: value.devices.map(decodeDevice) };
}
// src/preload/device-decoding.ts
function decodeDeviceListFromMain(value) {
	const record = decodeRecord(value, "device list");
	return {
		available: requiredBoolean(record, "available"),
		devices: decodeDeviceList(record).devices
	};
}
function decodeDeviceViewEvent(value) {
	const event = decodeRecord(value, "device view event");
	const deviceId = requiredString(event, "deviceId");
	switch (event.type) {
		case "frame":
			if (!(event.image instanceof Uint8Array)) throw new Error("Invalid image.");
			return {
				type: "frame",
				deviceId,
				image: event.image
			};
		case "config": return {
			type: "config",
			deviceId,
			width: requiredNumber(event, "width"),
			height: requiredNumber(event, "height"),
			orientation: requiredString(event, "orientation")
		};
		case "stopped": return {
			type: "stopped",
			deviceId,
			reason: requiredString(event, "reason")
		};
		default: throw new Error("Invalid device view event type.");
	}
}
// src/preload/dynamic-island-decoding.ts
function decodeDynamicIslandPreference(value) {
	if (!isDynamicIslandPreference(value)) throw new Error("Invalid Dynamic Island preference response.");
	return value;
}
function decodeDynamicIslandGeometry(value) {
	if (value === null) return null;
	if (!isDynamicIslandNotchSize(value)) throw new Error("Invalid Dynamic Island geometry.");
	return value;
}
function decodeDynamicIslandPresentation(value) {
	if (!isDynamicIslandPresentation(value)) throw new Error("Invalid Dynamic Island presentation.");
	return value;
}
function decodeDynamicIslandAction(value) {
	if (isDynamicIslandAction(value)) return value;
	throw new Error("Invalid Dynamic Island action.");
}
// src/preload/home-agent-rules-decoding.ts
function decodeHomeAgentRulesFromMain(value) {
	if (!isDynamicRecord(value)) throw new Error("Invalid home agent rules setting.");
	return {
		...parseHomeAgentRulesPreference(value),
		availableFiles: parseHomeAgentRuleFiles(value.availableFiles)
	};
}
// src/preload/host-release-decoding.ts
/** Independent main-to-renderer boundary. Do not import the remote host decoder here. */
function decodeHostReleaseStatusFromMain(value) {
	if (!isDynamicRecord(value) || !isString(value.currentVersion) || value.currentVersion.length > 64 || value.latestVersion !== null && (!isString(value.latestVersion) || value.latestVersion.length > 64) || !isOneOf$1(HOST_RELEASE_PHASES, value.phase) || !isOneOf$1(HOST_RELEASE_METHODS, value.method)) throw new Error("Invalid release status from main.");
	return {
		currentVersion: value.currentVersion,
		latestVersion: value.latestVersion,
		phase: value.phase,
		method: value.method
	};
}
// src/preload/mac-automation-decoding.ts
function decodeMacAutomationResult(value) {
	if (!isDynamicRecord(value) || !isOneOf$1(MAC_AUTOMATION_TARGETS, value.target) || !isOneOf$1(MAC_AUTOMATION_STATUSES, value.status)) throw new Error("Invalid Automation answer.");
	return {
		target: value.target,
		status: value.status
	};
}
function decodeMacAutomationResults(value) {
	if (!Array.isArray(value)) throw new Error("Invalid Automation answers.");
	return value.map(decodeMacAutomationResult);
}
// src/preload/messaging-decoding.ts
/** The orchestrator that main created, and the sidebar section it went to. */
function decodeAddOrchestratorReply(value) {
	if (!isAddMessagingOrchestratorResult(value)) throw new Error("Invalid messaging orchestrator response.");
	return value;
}
function decodeMessagingOverviewReply(value) {
	if (!isMessagingOverview(value)) throw new Error("Invalid messaging overview response.");
	return value;
}
function decodeTelegramOverviewReply(value) {
	if (!isTelegramOverview(value)) throw new Error("Invalid Telegram overview response.");
	return value;
}
function decodeDiscordAccessReply(value) {
	if (!isDiscordAccess(value)) throw new Error("Invalid Discord access response.");
	return value;
}
function decodeDiscordRolesReply(value) {
	if (!isDiscordRoleList(value)) throw new Error("Invalid Discord roles response.");
	return value;
}
function decodeWhatsAppOverviewReply(value) {
	if (!isWhatsAppOverview(value)) throw new Error("Invalid WhatsApp overview response.");
	return value;
}
function decodeWhatsAppLinkStateReply(value) {
	if (!isWhatsAppLinkState(value)) throw new Error("Invalid WhatsApp link response.");
	return value;
}
function decodeWhatsAppGroupsReply(value) {
	if (!isWhatsAppGroupList(value)) throw new Error("Invalid WhatsApp groups response.");
	return value;
}
// src/preload/password-manager-decoding.ts
/** One status from main. Throws for a manager that this build does not know. */
function decodePasswordManagerResponse(value) {
	const status = decodePasswordManagerStatus(value);
	if (!status) throw new Error("Invalid password manager response.");
	return status;
}
/** The managers from main. Throws when one of them is not a status that this build knows. */
function decodePasswordManagerResponses(value) {
	if (!Array.isArray(value)) throw new Error("Invalid password manager list response.");
	return value.map(decodePasswordManagerResponse);
}
/** A `changed` event. Null drops an event for a manager that this build does not know. */
function decodePasswordManagerChange(value) {
	return decodePasswordManagerStatus(value);
}
// src/preload/provider-runtime.ts
function decodeProviderRuntimeSnapshot(value) {
	if (!isDynamicRecord(value) || !isNumber(value.revision) || !isDynamicRecord(value.providers) || !isDynamicRecord(value.toolRuntimes)) throw new Error("Invalid provider runtime response.");
	const providers = value.providers;
	const toolRuntimes = value.toolRuntimes;
	return {
		revision: value.revision,
		providers: {
			codex: decodeProviderRuntimeStatus(providers.codex),
			claude: decodeProviderRuntimeStatus(providers.claude),
			grok: decodeProviderRuntimeStatus(providers.grok),
			opencode: decodeProviderRuntimeStatus(providers.opencode),
			antigravity: decodeProviderRuntimeStatus(providers.antigravity),
			cursor: decodeProviderRuntimeStatus(providers.cursor),
			cline: decodeProviderRuntimeStatus(providers.cline),
			kimi: decodeProviderRuntimeStatus(providers.kimi),
			pi: decodeProviderRuntimeStatus(providers.pi),
			muse: decodeProviderRuntimeStatus(providers.muse),
			devin: decodeProviderRuntimeStatus(providers.devin),
			copilot: decodeProviderRuntimeStatus(providers.copilot),
			mistral: decodeProviderRuntimeStatus(providers.mistral),
			...providers.hermes === void 0 ? {} : { hermes: decodeProviderRuntimeStatus(providers.hermes) }
		},
		toolRuntimes: { bun: decodeProviderRuntimeStatus(toolRuntimes.bun) }
	};
}
function decodeProviderRuntimeStatus(status) {
	if (!isDynamicRecord(status) || !isOneOf$1([
		"not-downloaded",
		"downloading",
		"finishing",
		"ready",
		"download-error"
	], status.phase) || status.progress !== null && !isNumber(status.progress) || status.message !== null && !isString(status.message) || status.version !== null && !isString(status.version) || status.availableVersion !== void 0 && status.availableVersion !== null && !isString(status.availableVersion)) throw new Error("Invalid provider runtime response.");
	return {
		phase: status.phase,
		progress: status.progress,
		message: status.message,
		version: status.version,
		availableVersion: status.availableVersion ?? null
	};
}
// src/preload/rooms-decoding.ts
var text = (v) => typeof v === "string";
var nullableText = (v) => v === null || text(v);
var count = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
var room = (v) => isDynamicRecord(v) && text(v.id) && text(v.name) && text(v.notice) && typeof v.paused === "boolean" && nullableText(v.role) && (v.unread === void 0 || count(v.unread)) && (v.needs_you === void 0 || count(v.needs_you));
var message = (v) => isDynamicRecord(v) && count(v.id) && (v.thread === null || count(v.thread)) && text(v.author) && text(v.kind) && text(v.body) && Array.isArray(v.mentions) && v.mentions.every(text) && nullableText(v.at);
var memory = (v) => isDynamicRecord(v) && count(v.version) && text(v.about) && text(v.decided) && text(v.open);
var agent = (v) => isDynamicRecord(v) && text(v.label) && nullableText(v.status) && nullableText(v.status_note);
var task = (v) => isDynamicRecord(v) && count(v.id) && text(v.title) && text(v.status) && nullableText(v.claimed_by) && nullableText(v.blocked_reason) && typeof v.mine === "boolean";
function list(v, guard) {
	if (!Array.isArray(v) || v.length > 500 || !v.every(guard)) throw new Error("Invalid Rooms list.");
	return v;
}
function decodeRoomsResultFromMain(value) {
	if (!isDynamicRecord(value) || typeof value.connected !== "boolean") throw new Error("Invalid Rooms result.");
	const result = { connected: value.connected };
	if (value.rooms !== void 0) result.rooms = list(value.rooms, room);
	if (value.messages !== void 0) result.messages = list(value.messages, message);
	if (value.agents !== void 0) result.agents = list(value.agents, agent);
	if (value.tasks !== void 0) result.tasks = list(value.tasks, task);
	if (value.room !== void 0) {
		if (!room(value.room)) throw new Error("Invalid Rooms room.");
		result.room = value.room;
	}
	if (value.memory !== void 0) {
		if (value.memory !== null && !memory(value.memory)) throw new Error("Invalid Rooms memory.");
		result.memory = value.memory;
	}
	if (value.invite !== void 0) {
		if (!text(value.invite) || !value.invite.startsWith("https://rooms.mcpbox.dev/join/")) throw new Error("Invalid Rooms invite.");
		result.invite = value.invite;
	}
	return result;
}
// src/preload/routine-flow-decoding.ts
var decodeRoutineFlowCanvas = guardedDecoder(isRoutineFlowCanvas, "routine flow canvas response");
var decodeRoutineFlowLink = guardedDecoder(isRoutineFlowLink, "routine flow link response");
// src/preload/routine-result-decoding.ts
var decodeRoutineResultOptions = guardedDecoder(isRoutineResultConnectionOptions, "routine result options response");
var decodeRoutineResultDestination = guardedDecoder(isNullableRoutineResultDestination, "routine result destination response");
var decodeRoutineResultDeliveries = guardedDecoder(isRoutineResultDeliveries, "routine result deliveries response");
// src/preload/skills-decoding.ts
function decodeSkillSummary(value) {
	const item = decodeRecord(value, "marketplace skill");
	if (!isSkillCategory(item.category)) throw new Error("Invalid skill category.");
	return {
		id: requiredString(item, "id"),
		slug: requiredString(item, "slug"),
		name: requiredString(item, "name"),
		description: requiredString(item, "description"),
		category: item.category,
		creatorName: requiredString(item, "creatorName"),
		creatorAvatarUrl: item.creatorAvatarUrl === void 0 ? null : nullableString$2(item, "creatorAvatarUrl"),
		version: requiredNumber(item, "version"),
		installs: requiredNumber(item, "installs"),
		featured: requiredBoolean(item, "featured"),
		...isBoolean(item.verified) ? { verified: item.verified } : {},
		iconUrl: nullableString$2(item, "iconUrl"),
		updatedAt: requiredString(item, "updatedAt")
	};
}
function decodeSkillPage(value) {
	const page = decodeRecord(value, "marketplace page");
	if (!Array.isArray(page.skills)) throw new Error("Invalid marketplace skills.");
	return {
		skills: page.skills.map(decodeSkillSummary),
		nextCursor: nullableString$2(page, "nextCursor")
	};
}
function decodeSkillDetails(value) {
	if (!Array.isArray(value)) throw new Error("Invalid local skill list.");
	return value.map(decodeSkillDetail);
}
function decodeSkillDetail(value) {
	const item = decodeRecord(value, "skill detail");
	const summary = decodeSkillSummary(item);
	if (!Array.isArray(item.files) || !item.files.every(isString)) throw new Error("Invalid skill files.");
	return {
		...summary,
		versionId: requiredString(item, "versionId"),
		bundleSha256: requiredString(item, "bundleSha256"),
		files: item.files,
		instructions: requiredString(item, "instructions"),
		...isString(item.examplePrompt) && item.examplePrompt.trim().length <= 1e3 ? { examplePrompt: item.examplePrompt.trim() } : {}
	};
}
function decodeSubmission(value) {
	const item = decodeRecord(value, "skill submission");
	const status = item.status;
	if (!isSkillCategory(item.category) || !isOneOf$1([
		"pending",
		"approved",
		"rejected"
	], status)) throw new Error("Invalid skill submission state.");
	return {
		showCreatorAvatar: item.showCreatorAvatar === void 0 ? false : requiredBoolean(item, "showCreatorAvatar"),
		id: requiredString(item, "id"),
		skillId: requiredString(item, "skillId"),
		slug: requiredString(item, "slug"),
		name: requiredString(item, "name"),
		description: requiredString(item, "description"),
		category: item.category,
		version: requiredNumber(item, "version"),
		status,
		rejectionNote: nullableString$2(item, "rejectionNote"),
		iconUrl: nullableString$2(item, "iconUrl"),
		createdAt: requiredString(item, "createdAt")
	};
}
function decodeSubmissions(value) {
	if (!Array.isArray(value)) throw new Error("Invalid skill submissions.");
	return value.map(decodeSubmission);
}
function decodeSkillPreview(value) {
	if (value === null) return null;
	const item = decodeRecord(value, "skill package preview");
	if (!Array.isArray(item.files) || !item.files.every(isString)) throw new Error("Invalid skill package files.");
	return {
		draftId: requiredString(item, "draftId"),
		name: requiredString(item, "name"),
		description: requiredString(item, "description"),
		slug: requiredString(item, "slug"),
		files: item.files,
		size: requiredNumber(item, "size")
	};
}
function decodeInstalledSkill(value) {
	const item = decodeRecord(value, "installed skill");
	const state = item.state;
	if (!isOneOf$1([
		"installed",
		"update-available",
		"modified",
		"needs-repair"
	], state)) throw new Error("Invalid installed skill state.");
	const description = optionalSkillDescription(item.description);
	return {
		skillId: requiredString(item, "skillId"),
		slug: requiredString(item, "slug"),
		name: requiredString(item, "name"),
		installedVersion: requiredNumber(item, "installedVersion"),
		availableVersion: requiredNumber(item, "availableVersion"),
		state,
		...item.enabled === false ? { enabled: false } : item.enabled === true ? { enabled: true } : {},
		...isOneOf$1(INSTALLED_SKILL_ORIGINS, item.origin) ? { origin: item.origin } : {},
		...description ? { description } : {},
		...isSkillNote(item.location) ? { location: item.location } : {},
		...isSkillNote(item.problem) ? { problem: item.problem } : {}
	};
}
function optionalSkillDescription(value) {
	if (!isString(value)) return void 0;
	const description = value.trim();
	return description && description.length <= 1024 ? description : void 0;
}
function decodeGithubSkill(value) {
	const item = decodeRecord(value, "GitHub skill");
	const id = requiredString(item, "id");
	const instructions = requiredString(item, "instructions");
	if (!parseGithubSkillId(id) || instructions.length > 131072) throw new Error("Invalid GitHub skill.");
	if (!Array.isArray(item.files) || !item.files.every(isString)) throw new Error("Invalid GitHub skill files.");
	return {
		id,
		path: requiredString(item, "path"),
		slug: requiredString(item, "slug"),
		name: requiredString(item, "name"),
		description: requiredString(item, "description"),
		instructions,
		files: item.files
	};
}
function decodeGithubSkillSourceFromMain(value) {
	const item = decodeRecord(value, "GitHub skills");
	const commit = requiredString(item, "commit");
	if (!isGithubCommit(commit)) throw new Error("Invalid GitHub commit.");
	if (!Array.isArray(item.skills) || item.skills.length > 100) throw new Error("Invalid GitHub skills.");
	return {
		owner: requiredString(item, "owner"),
		repo: requiredString(item, "repo"),
		commit,
		committedAt: requiredString(item, "committedAt"),
		path: requiredString(item, "path"),
		skills: item.skills.map(decodeGithubSkill)
	};
}
function decodeInstalledSkillsFromMain(value) {
	if (!Array.isArray(value)) throw new Error("Invalid installed skills.");
	return value.map(decodeInstalledSkill);
}
function decodeMarketplaceAgentSummary(value) {
	const item = decodeRecord(value, "marketplace agent");
	if (!isAvatarSeed(item.avatarSeed) || item.avatarHue !== null && !isAvatarHue(item.avatarHue)) throw new Error("Invalid marketplace agent avatar.");
	if (item.category !== void 0 && !isSkillCategory(item.category)) throw new Error("Invalid agent category.");
	return {
		category: item.category ?? "other",
		id: requiredString(item, "id"),
		name: requiredString(item, "name"),
		title: requiredString(item, "title"),
		description: requiredString(item, "description"),
		creatorName: requiredString(item, "creatorName"),
		creatorAvatarUrl: item.creatorAvatarUrl === void 0 ? null : nullableString$2(item, "creatorAvatarUrl"),
		version: requiredNumber(item, "version"),
		installs: requiredNumber(item, "installs"),
		featured: requiredBoolean(item, "featured"),
		...isBoolean(item.verified) ? { verified: item.verified } : {},
		avatarSeed: item.avatarSeed,
		avatarHue: item.avatarHue,
		avatarUrl: nullableString$2(item, "avatarUrl"),
		skillCount: requiredNumber(item, "skillCount"),
		routineCount: requiredNumber(item, "routineCount"),
		activeRoutineCount: requiredNumber(item, "activeRoutineCount"),
		updatedAt: requiredString(item, "updatedAt")
	};
}
function decodeMarketplaceAgentPage(value) {
	const page = decodeRecord(value, "marketplace agent page");
	if (!Array.isArray(page.agents)) throw new Error("Invalid marketplace agents.");
	return {
		agents: page.agents.map(decodeMarketplaceAgentSummary),
		nextCursor: nullableString$2(page, "nextCursor")
	};
}
function decodeMarketplaceAgentDetail(value) {
	const item = decodeRecord(value, "marketplace agent detail");
	const summary = decodeMarketplaceAgentSummary(item);
	if (!Array.isArray(item.skills) || !item.skills.every((skill) => {
		if (!isDynamicRecord(skill)) return false;
		return [
			skill.skillId,
			skill.versionId,
			skill.slug,
			skill.name
		].every(isString) && isNumber(skill.version);
	})) throw new Error("Invalid marketplace agent skills.");
	if (!Array.isArray(item.routines) || !item.routines.every((routine) => isDynamicRecord(routine) && isString(routine.name) && isString(routine.instruction) && isBoolean(routine.active) && isRoutineSchedule(routine.schedule))) throw new Error("Invalid marketplace agent routines.");
	return {
		...summary,
		versionId: requiredString(item, "versionId"),
		...isBoolean(item.pending) ? { pending: item.pending } : {},
		skills: item.skills,
		routines: item.routines
	};
}
function decodeAgentSubmission(value) {
	const item = decodeRecord(value, "agent submission");
	if (!isOneOf$1([
		"pending",
		"approved",
		"rejected"
	], item.status) || !isAvatarSeed(item.avatarSeed) || item.avatarHue !== null && !isAvatarHue(item.avatarHue)) throw new Error("Invalid agent submission.");
	if (item.category !== void 0 && !isSkillCategory(item.category)) throw new Error("Invalid agent category.");
	return {
		showCreatorAvatar: item.showCreatorAvatar === void 0 ? false : requiredBoolean(item, "showCreatorAvatar"),
		category: item.category ?? "other",
		id: requiredString(item, "id"),
		listingId: requiredString(item, "listingId"),
		name: requiredString(item, "name"),
		title: requiredString(item, "title"),
		description: requiredString(item, "description"),
		version: requiredNumber(item, "version"),
		status: item.status,
		rejectionNote: nullableString$2(item, "rejectionNote"),
		avatarSeed: item.avatarSeed,
		avatarHue: item.avatarHue,
		avatarUrl: nullableString$2(item, "avatarUrl"),
		skillCount: requiredNumber(item, "skillCount"),
		routineCount: requiredNumber(item, "routineCount"),
		activeRoutineCount: requiredNumber(item, "activeRoutineCount"),
		createdAt: requiredString(item, "createdAt")
	};
}
function decodeAgentSubmissions(value) {
	if (!Array.isArray(value)) throw new Error("Invalid agent submissions.");
	return value.map(decodeAgentSubmission);
}
function decodeAgentInstallation(value) {
	return { agent: decodeAgent(decodeRecord(value, "agent installation").agent) };
}
function decodeAgentPublicationPreview(value) {
	const item = decodeRecord(value, "agent publication preview");
	const detail = decodeMarketplaceAgentDetail({
		...item,
		id: item.agentId,
		creatorName: "",
		version: 1,
		installs: 0,
		featured: false,
		skillCount: Array.isArray(item.skills) ? item.skills.length : -1,
		routineCount: Array.isArray(item.routines) ? item.routines.length : -1,
		activeRoutineCount: Array.isArray(item.routines) ? item.routines.filter((routine) => isDynamicRecord(routine) && routine.active === true).length : -1,
		updatedAt: "",
		versionId: "preview"
	});
	return {
		agentId: requiredString(item, "agentId"),
		name: detail.name,
		title: detail.title,
		description: detail.description,
		avatarSeed: detail.avatarSeed,
		avatarHue: detail.avatarHue,
		avatarUrl: detail.avatarUrl,
		skills: detail.skills,
		routines: detail.routines
	};
}
function decodeAgentTemplatePublication(value) {
	const item = decodeRecord(value, "agent template publication");
	const templateId = requiredString(item, "templateId");
	if (!isAgentTemplateId(templateId)) throw new Error("Invalid templateId.");
	let origin;
	try {
		origin = new URL(requiredString(item, "shareUrl")).origin;
	} catch {
		throw new Error("Invalid shareUrl.");
	}
	if (!isAgentTemplateShareOrigin(origin)) throw new Error("Invalid shareUrl.");
	return {
		templateId,
		shareUrl: createAgentTemplateShareUrl(templateId, origin),
		publishedAt: requiredString(item, "publishedAt")
	};
}
/** A preview may have empty instructions: publishing refuses that, not the dialog that shows it. */
function decodeAgentTemplatePreview(value) {
	const item = decodeRecord(value, "agent template preview");
	if (!isAvatarSeed(item.avatarSeed) || item.avatarHue !== null && !isAvatarHue(item.avatarHue) || !Array.isArray(item.skills) || !item.skills.every(isAgentTemplateSkill) || !Array.isArray(item.routines) || !item.routines.every(isAgentTemplateRoutine)) throw new Error("Invalid agent template preview.");
	return {
		...toAgentTemplateSnapshot({
			name: requiredString(item, "name"),
			title: requiredString(item, "title"),
			description: requiredString(item, "description"),
			avatarSeed: item.avatarSeed,
			avatarHue: item.avatarHue,
			skills: item.skills,
			routines: item.routines
		}),
		agentId: requiredString(item, "agentId"),
		avatarUrl: nullableString$2(item, "avatarUrl"),
		avatarImage: decodePreviewAvatarImage(item.avatarImage),
		updatedAt: nullableString$2(item, "updatedAt"),
		publication: item.publication === null ? null : decodeAgentTemplatePublication(item.publication),
		skillsError: nullableString$2(item, "skillsError")
	};
}
function decodePreviewAvatarImage(value) {
	if (value === null) return null;
	if (!isDynamicRecord(value) || !isOneOf$1([
		"image/png",
		"image/jpeg",
		"image/webp"
	], value.mimeType) || !(value.bytes instanceof Uint8Array)) throw new Error("Invalid agent template avatar.");
	return {
		mimeType: value.mimeType,
		bytes: value.bytes
	};
}
function decodeAgentTemplateDetail(value) {
	if (!isAgentTemplateDetail(value) || !isAgentTemplateId(value.id)) throw new Error("Invalid agent template.");
	return {
		...toAgentTemplateSnapshot(value),
		id: value.id,
		avatarUrl: value.avatarUrl,
		creatorName: value.creatorName,
		updatedAt: value.updatedAt
	};
}
// packages/contracts/src/team-protocol/host-appearance-v1.ts
var HOST_APPEARANCE_ROUTES = { appearance: "/v1/admin/host/appearance" };
/** The plush shapes a server can take, in picker order. The first is the automatic one. */
var SERVER_APPEARANCE_SHAPES = [
	"squircle",
	"cercle",
	"galet",
	"capsule",
	"carre",
	"losange",
	"triangle",
	"pentagone",
	"hexagone",
	"nuage"
];
var COLOR_PATTERN = /^#[0-9a-f]{6}$/;
function isServerAppearanceShape(value) {
	return SERVER_APPEARANCE_SHAPES.some((shape) => shape === value);
}
function isServerAppearanceColor(value) {
	return isString(value) && COLOR_PATTERN.test(value);
}
/** Null for a value that is not an appearance. Extra keys are dropped. */
function serverAppearanceOrNull(value) {
	if (!isDynamicRecord(value) || !isServerAppearanceShape(value.shape)) return null;
	if (value.color !== null && !isServerAppearanceColor(value.color)) return null;
	return {
		shape: value.shape,
		color: value.color
	};
}
[...SERVER_APPEARANCE_SHAPES];
HOST_APPEARANCE_ROUTES.appearance;
// src/preload/team-decoding.ts
var HOST_PHASES = [
	"unconfigured",
	"idle",
	"starting",
	"online",
	"stopping",
	"error"
];
var TEAM_ROLES = [
	"owner",
	"admin",
	"member"
];
var INVITE_ROLES = ["admin", "member"];
var REMOTE_DESKTOP_PHASES = [
	"starting_host",
	"connecting",
	"connected",
	"disconnecting",
	"error"
];
var REMOTE_DESKTOP_TRANSPORTS = [
	"unknown",
	"p2p",
	"relay"
];
var SERVER_KINDS = ["local", "remote"];
var SERVER_STATES = [
	"online",
	"connecting",
	"offline",
	"error",
	"incompatible"
];
var SERVER_ISSUE_CODES = [
	"client_update_required",
	"host_update_required",
	"protocol_error",
	"server_safe_mode",
	"authentication_required",
	"network_unavailable"
];
function decodeServer(value) {
	return server(decodeRecord(value, "server"));
}
function decodeServers(value) {
	return decodeList$1(value, "server list", server);
}
function decodeInvitePreview(value) {
	const preview = decodeRecord(value, "invite preview");
	if (!isOneOf$1(INVITE_ROLES, preview.role)) throw new Error("Invalid role.");
	return {
		serverId: requiredString(preview, "serverId"),
		serverName: requiredString(preview, "serverName"),
		apiHostname: requiredString(preview, "apiHostname"),
		role: preview.role,
		expiresAt: requiredString(preview, "expiresAt"),
		emailBound: requiredBoolean(preview, "emailBound"),
		permanent: requiredBoolean(preview, "permanent")
	};
}
function decodeInviteUrl(value) {
	if (!isString(value)) throw new Error("Invalid invite link.");
	return value;
}
function decodePendingInvite(value) {
	return value === null ? null : decodeInviteUrl(value);
}
function decodeHostStatus(value) {
	const status = decodeRecord(value, "host status");
	if (!isOneOf$1(HOST_PHASES, status.phase)) throw new Error("Invalid phase.");
	return {
		phase: status.phase,
		configured: requiredBoolean(status, "configured"),
		enabledOnLaunch: requiredBoolean(status, "enabledOnLaunch"),
		serverId: nullableString$2(status, "serverId"),
		serverName: nullableString$2(status, "serverName"),
		apiUrl: nullableString$2(status, "apiUrl"),
		logoUrl: nullableString$2(status, "logoUrl"),
		appearance: serverAppearance(status.appearance),
		apiOnline: requiredBoolean(status, "apiOnline"),
		remoteDesktopReady: requiredBoolean(status, "remoteDesktopReady"),
		remoteDesktopScreenRecordingDenied: requiredBoolean(status, "remoteDesktopScreenRecordingDenied"),
		remoteDesktopUnattended: requiredBoolean(status, "remoteDesktopUnattended"),
		remoteDesktopActiveSessions: requiredNumber(status, "remoteDesktopActiveSessions"),
		remoteDesktopMaxSessions: requiredNumber(status, "remoteDesktopMaxSessions"),
		message: nullableString$2(status, "message")
	};
}
function decodeRemoteControlPolicy(value) {
	const policy = decodeRecord(value, "remote control policy");
	if (!isRemoteControlAccess(policy.access)) throw new Error("Invalid remote control access.");
	return {
		access: policy.access,
		askOnHost: requiredBoolean(policy, "askOnHost")
	};
}
function decodeTeamMember(value) {
	return teamMember(decodeRecord(value, "team member"));
}
function decodeTeamMembers(value) {
	return decodeList$1(value, "team member list", teamMember);
}
function decodeTeamPresenceSnapshot(value) {
	const snapshot = decodeRecord(value, "team presence");
	return {
		serverId: nullableString$2(snapshot, "serverId"),
		members: decodeList$1(snapshot.members, "team presence member list", presenceMember),
		updatedAt: requiredString(snapshot, "updatedAt")
	};
}
function decodeScopedTeamPresence(value) {
	const scoped = decodeRecord(value, "server presence");
	return {
		serverId: requiredString(scoped, "serverId"),
		snapshot: decodeTeamPresenceSnapshot(scoped.snapshot)
	};
}
function decodeTeamSessions(value) {
	return decodeList$1(value, "team session list", (session) => ({
		id: requiredString(session, "id"),
		memberId: requiredString(session, "memberId"),
		username: requiredString(session, "username"),
		createdAt: requiredString(session, "createdAt"),
		expiresAt: requiredString(session, "expiresAt")
	}));
}
function decodeTeamInvites(value) {
	return decodeList$1(value, "team invite list", teamInvite);
}
function decodeInviteSummary(value) {
	const invite = decodeRecord(value, "invite");
	return {
		...teamInvite(invite),
		inviteUrl: requiredString(invite, "inviteUrl")
	};
}
function decodeDirectThreads(value) {
	return decodeList$1(value, "direct thread list", (thread) => ({
		threadId: requiredString(thread, "threadId"),
		otherMemberId: requiredString(thread, "otherMemberId"),
		lastMessage: decodeDirectMessage(thread.lastMessage),
		unreadCount: requiredNumber(thread, "unreadCount"),
		updatedAt: requiredString(thread, "updatedAt")
	}));
}
function decodeDirectConversation(value) {
	const conversation = decodeRecord(value, "direct conversation");
	return {
		threadId: requiredString(conversation, "threadId"),
		otherMemberId: requiredString(conversation, "otherMemberId"),
		messages: decodeList$1(conversation.messages, "direct message list", directMessage),
		revision: requiredNumber(conversation, "revision"),
		...optionalReadState(conversation)
	};
}
function decodeDirectConversationPage(value) {
	const page = decodeRecord(value, "direct conversation page");
	const pageInfo = decodeRecord(page.pageInfo, "direct conversation page info");
	return {
		threadId: requiredString(page, "threadId"),
		otherMemberId: requiredString(page, "otherMemberId"),
		messages: decodeList$1(page.messages, "direct message list", directMessage),
		revision: requiredNumber(page, "revision"),
		pageInfo: {
			hasOlder: requiredBoolean(pageInfo, "hasOlder"),
			olderCursor: nullableString$2(pageInfo, "olderCursor"),
			...optionalHistoryExtent(pageInfo)
		},
		...optionalReadState(page)
	};
}
function decodeDirectMessage(value) {
	return directMessage(decodeRecord(value, "direct message"));
}
function decodeDirectReadState(value) {
	const state = decodeRecord(value, "direct read state");
	return {
		unreadCount: requiredNumber(state, "unreadCount"),
		firstUnreadMessageId: nullableString$2(state, "firstUnreadMessageId"),
		throughSequence: requiredNumber(state, "throughSequence")
	};
}
function decodeScopedDirectMessage(value) {
	const scoped = decodeRecord(value, "direct message event");
	const event = decodeRecord(scoped.event, "direct message event");
	if (event.type !== "team-direct-message") throw new Error("Invalid direct message event.");
	const memberIds = Array.isArray(event.memberIds) ? event.memberIds : [];
	const [senderMemberId, recipientMemberId] = memberIds;
	if (memberIds.length !== 2 || !isString(senderMemberId) || !isString(recipientMemberId)) throw new Error("Invalid memberIds.");
	return {
		serverId: requiredString(scoped, "serverId"),
		event: {
			type: event.type,
			message: decodeDirectMessage(event.message),
			memberIds: [senderMemberId, recipientMemberId]
		}
	};
}
function decodeScopedDirectTyping(value) {
	const scoped = decodeRecord(value, "direct typing event");
	const event = decodeRecord(scoped.event, "direct typing event");
	if (event.type !== "team-direct-typing") throw new Error("Invalid direct typing event.");
	return {
		serverId: requiredString(scoped, "serverId"),
		event: {
			type: event.type,
			senderMemberId: requiredString(event, "senderMemberId"),
			recipientMemberId: requiredString(event, "recipientMemberId"),
			typing: requiredBoolean(event, "typing")
		}
	};
}
function decodeRemoteDesktopSessions(value) {
	return decodeList$1(value, "remote desktop session list", remoteDesktopSession);
}
function decodeRemoteDesktopConnectResult(value) {
	const result = decodeRecord(value, "remote desktop connection");
	switch (result.status) {
		case "connected": return {
			status: "connected",
			session: remoteDesktopSession(decodeRecord(result.session, "remote desktop session"))
		};
		case "refused":
			if (!isOneOf$1(REMOTE_DESKTOP_ERROR_CODES, result.errorCode)) throw new Error("Invalid errorCode.");
			return {
				status: "refused",
				errorCode: result.errorCode,
				message: requiredString(result, "message")
			};
		default: throw new Error("Invalid remote desktop connection status.");
	}
}
function server(summary) {
	const { notificationLevel, kind, state, role, compatibility, issue, connectionSequence, capabilitiesPending, hostRestart, hostedSleep, hostedIssue, hostedStart, memberLimit, hosted, restartAvailable, storageGb, keyChangedAt, thisComputer, appearance } = summary;
	if (!isOneOf$1(SERVER_NOTIFICATION_LEVELS, notificationLevel)) throw new Error("Invalid notificationLevel.");
	if (!isOneOf$1(SERVER_KINDS, kind)) throw new Error("Invalid kind.");
	if (!isOneOf$1(SERVER_STATES, state)) throw new Error("Invalid state.");
	if (connectionSequence !== void 0 && !isNumber(connectionSequence)) throw new Error("Invalid connectionSequence.");
	if (memberLimit !== void 0 && !(isNumber(memberLimit) && Number.isSafeInteger(memberLimit) && memberLimit >= 1)) throw new Error("Invalid memberLimit.");
	if (hosted !== void 0 && !isBoolean(hosted)) throw new Error("Invalid hosted.");
	if (restartAvailable !== void 0 && !isBoolean(restartAvailable)) throw new Error("Invalid restartAvailable.");
	if (storageGb !== void 0 && !(isNumber(storageGb) && Number.isSafeInteger(storageGb) && storageGb >= 1)) throw new Error("Invalid storageGb.");
	if (keyChangedAt !== void 0 && !(isNumber(keyChangedAt) && Number.isSafeInteger(keyChangedAt) && keyChangedAt >= 0)) throw new Error("Invalid keyChangedAt.");
	if (thisComputer !== void 0 && thisComputer !== true) throw new Error("Invalid thisComputer.");
	if (capabilitiesPending !== void 0 && capabilitiesPending !== true) throw new Error("Invalid capabilitiesPending.");
	return {
		notificationsMuted: requiredBoolean(summary, "notificationsMuted"),
		notificationsMutedUntil: nullableNumber$1(summary, "notificationsMutedUntil"),
		notificationLevel,
		id: requiredString(summary, "id"),
		name: requiredString(summary, "name"),
		kind,
		state,
		apiUrl: nullableString$2(summary, "apiUrl"),
		remoteDesktopAvailable: requiredBoolean(summary, "remoteDesktopAvailable"),
		logoUrl: nullableString$2(summary, "logoUrl"),
		...appearance === void 0 ? {} : { appearance: serverAppearance(appearance) },
		role: role === null ? null : teamRole(role),
		active: requiredBoolean(summary, "active"),
		...compatibility === void 0 ? {} : { compatibility: compatibility === null ? null : serverCompatibility(compatibility) },
		...issue === void 0 ? {} : { issue: issue === null ? null : serverIssue(issue) },
		...connectionSequence === void 0 ? {} : { connectionSequence },
		...capabilitiesPending === void 0 ? {} : { capabilitiesPending },
		...hostRestart === void 0 ? {} : { hostRestart: hostRestart === null ? null : serverHostRestart(hostRestart) },
		...hostedSleep === void 0 ? {} : { hostedSleep: hostedSleep === "sleeping" || hostedSleep === "waking" ? hostedSleep : null },
		...hostedIssue === void 0 ? {} : { hostedIssue: decodeHostedIssue(hostedIssue) },
		...hostedStart === void 0 ? {} : { hostedStart: decodeHostedStart(hostedStart) },
		...memberLimit === void 0 ? {} : { memberLimit },
		...hosted === void 0 ? {} : { hosted },
		...restartAvailable === void 0 ? {} : { restartAvailable },
		...storageGb === void 0 ? {} : { storageGb },
		...keyChangedAt === void 0 ? {} : { keyChangedAt },
		...thisComputer === void 0 ? {} : { thisComputer }
	};
}
/** Null for the automatic look. Main sends only a checked value, so another value fails closed. */
function serverAppearance(value) {
	if (value === null) return null;
	const appearance = serverAppearanceOrNull(value);
	if (!appearance) throw new Error("Invalid appearance.");
	return appearance;
}
function serverHostRestart(value) {
	const restart = decodeRecord(value, "server host restart");
	const { state } = restart;
	if (state !== "waiting" && state !== "restarting") throw new Error("Invalid hostRestart.");
	return {
		state,
		version: nullableString$2(restart, "version")
	};
}
function serverCompatibility(value) {
	const compatibility = decodeRecord(value, "server compatibility");
	const { capabilities, hostProtocol } = compatibility;
	if (!Array.isArray(capabilities) || !capabilities.every(isString)) throw new Error("Invalid capabilities.");
	return {
		localAppVersion: requiredString(compatibility, "localAppVersion"),
		hostAppVersion: nullableString$2(compatibility, "hostAppVersion"),
		localProtocol: protocolRange(compatibility.localProtocol),
		hostProtocol: hostProtocol === null ? null : protocolRange(hostProtocol),
		negotiatedProtocol: nullableNumber$1(compatibility, "negotiatedProtocol"),
		capabilities
	};
}
function protocolRange(value) {
	const range = decodeRecord(value, "protocol range");
	return {
		minimum: requiredNumber(range, "minimum"),
		maximum: requiredNumber(range, "maximum")
	};
}
function serverIssue(value) {
	const issue = decodeRecord(value, "server connection issue");
	if (!isOneOf$1(SERVER_ISSUE_CODES, issue.code)) throw new Error("Invalid code.");
	const { reference } = issue;
	if (reference !== void 0 && !isString(reference)) throw new Error("Invalid reference.");
	return {
		code: issue.code,
		message: requiredString(issue, "message"),
		retryable: requiredBoolean(issue, "retryable"),
		...reference === void 0 ? {} : { reference }
	};
}
function directMessage(message) {
	return {
		id: requiredString(message, "id"),
		threadId: requiredString(message, "threadId"),
		senderMemberId: requiredString(message, "senderMemberId"),
		recipientMemberId: requiredString(message, "recipientMemberId"),
		text: requiredString(message, "text"),
		createdAt: requiredString(message, "createdAt"),
		sequence: requiredNumber(message, "sequence")
	};
}
function optionalReadState(conversation) {
	return conversation.readState === void 0 ? {} : { readState: decodeDirectReadState(conversation.readState) };
}
function teamMember(member) {
	const { avatarUrl, chatColor } = member;
	if (avatarUrl !== void 0 && avatarUrl !== null && !isString(avatarUrl)) throw new Error("Invalid avatarUrl.");
	if (chatColor !== void 0 && !isAvatarColor(chatColor)) throw new Error("Invalid chatColor.");
	return {
		id: requiredString(member, "id"),
		username: requiredString(member, "username"),
		email: nullableString$2(member, "email"),
		name: nullableString$2(member, "name"),
		...avatarUrl === void 0 ? {} : { avatarUrl },
		role: teamRole(member.role),
		createdAt: requiredString(member, "createdAt"),
		disabled: requiredBoolean(member, "disabled"),
		...chatColor === void 0 ? {} : { chatColor }
	};
}
function presenceMember(member) {
	return {
		...teamMember(member),
		online: requiredBoolean(member, "online"),
		typingAgentId: nullableString$2(member, "typingAgentId")
	};
}
function teamInvite(invite) {
	if (!isOneOf$1(INVITE_ROLES, invite.role)) throw new Error("Invalid role.");
	return {
		id: requiredString(invite, "id"),
		role: invite.role,
		expiresAt: requiredString(invite, "expiresAt"),
		usedAt: nullableString$2(invite, "usedAt"),
		email: nullableString$2(invite, "email"),
		permanent: requiredBoolean(invite, "permanent"),
		useCount: requiredNumber(invite, "useCount")
	};
}
function remoteDesktopSession(session) {
	const { phase, transport, errorCode } = session;
	if (!isOneOf$1(REMOTE_DESKTOP_PHASES, phase)) throw new Error("Invalid phase.");
	if (!isOneOf$1(REMOTE_DESKTOP_TRANSPORTS, transport)) throw new Error("Invalid transport.");
	if (errorCode !== null && !isOneOf$1(REMOTE_DESKTOP_ERROR_CODES, errorCode)) throw new Error("Invalid errorCode.");
	return {
		id: requiredString(session, "id"),
		serverId: requiredString(session, "serverId"),
		viewerUrl: requiredString(session, "viewerUrl"),
		viewerGrant: requiredString(session, "viewerGrant"),
		displays: decodeList$1(session.displays, "remote desktop display list", remoteDesktopDisplay),
		selectedDisplayId: nullableString$2(session, "selectedDisplayId"),
		phase,
		transport,
		errorCode,
		message: nullableString$2(session, "message"),
		createdAt: requiredString(session, "createdAt"),
		grantExpiresAt: requiredString(session, "grantExpiresAt")
	};
}
function remoteDesktopDisplay(display) {
	return {
		id: requiredString(display, "id"),
		label: requiredString(display, "label"),
		width: requiredNumber(display, "width"),
		height: requiredNumber(display, "height"),
		primary: requiredBoolean(display, "primary")
	};
}
function teamRole(value) {
	if (!isOneOf$1(TEAM_ROLES, value)) throw new Error("Invalid role.");
	return value;
}
function decodeHostedIssue(value) {
	if (value === null || value === "plan_ended" || value === "wake_failed" || value === "start_timeout") return value;
	throw new Error("Invalid hostedIssue.");
}
function decodeHostedStart(value) {
	if (value === null) return null;
	const start = decodeRecord(value, "hosted start");
	const { step } = start;
	if (step !== "machine" && step !== "openbot" && step !== "provider_limit") throw new Error("Invalid hostedStart.");
	return {
		step,
		startedAt: requiredNumber(start, "startedAt")
	};
}
// src/preload/vault-decoding.ts
var STATUSES = [
	"ready",
	"unavailable",
	"unreadable"
];
var BRANDS = [
	"visa",
	"mastercard",
	"amex",
	"discover"
];
var SECRET_KEYS = [
	"password",
	"number",
	"securityCode",
	"key",
	"twoStepKey"
];
var decodeFillSites = guardedListDecoder(isString, "fillSites");
var decodeAgents = guardedListDecoder(isString, "agents");
function contactFields(item) {
	return {
		label: requiredString(item, "label"),
		fullName: requiredString(item, "fullName"),
		address: requiredString(item, "address"),
		address2: requiredString(item, "address2"),
		city: requiredString(item, "city"),
		region: requiredString(item, "region"),
		postalCode: requiredString(item, "postalCode"),
		country: requiredString(item, "country"),
		phone: requiredString(item, "phone"),
		email: requiredString(item, "email")
	};
}
function addedBy(item) {
	if (item.addedBy === void 0) return {};
	if (!isString(item.addedBy)) throw new Error("Invalid addedBy.");
	return { addedBy: item.addedBy };
}
/** The agents that can use the item. Absent when every agent can. */
function agents(item) {
	if (item.agents === void 0) return {};
	return { agents: decodeAgents(item.agents) };
}
function vaultItem(item) {
	return {
		...vaultItemFields(item),
		...agents(item)
	};
}
function vaultItemFields(item) {
	if (SECRET_KEYS.some((key) => key in item)) throw new Error("Invalid Vault item.");
	const id = requiredString(item, "id");
	switch (item.kind) {
		case "login": return {
			id,
			...addedBy(item),
			kind: "login",
			website: requiredString(item, "website"),
			username: requiredString(item, "username"),
			notes: requiredString(item, "notes"),
			hasPassword: requiredBoolean(item, "hasPassword"),
			hasTwoStep: requiredBoolean(item, "hasTwoStep")
		};
		case "card": {
			const brand = item.brand;
			if (brand !== null && !isOneOf$1(BRANDS, brand)) throw new Error("Invalid brand.");
			const last4 = requiredString(item, "last4");
			if (!/^\d{4}$/u.test(last4)) throw new Error("Invalid last4.");
			return {
				id,
				...addedBy(item),
				kind: "card",
				label: requiredString(item, "label"),
				nameOnCard: requiredString(item, "nameOnCard"),
				brand,
				last4,
				expMonth: requiredNumber(item, "expMonth"),
				expYear: requiredNumber(item, "expYear"),
				billingContactId: nullableString$2(item, "billingContactId"),
				fillSites: decodeFillSites(item.fillSites)
			};
		}
		case "contact": return {
			id,
			...addedBy(item),
			kind: "contact",
			...contactFields(item)
		};
		case "apiKey": return {
			id,
			...addedBy(item),
			kind: "apiKey",
			name: requiredString(item, "name"),
			notes: requiredString(item, "notes"),
			hasKey: requiredBoolean(item, "hasKey")
		};
		default: throw new Error("Invalid Vault item kind.");
	}
}
function decodeVaultState(value) {
	const state = decodeRecord(value, "Vault state");
	if (!isOneOf$1(STATUSES, state.status)) throw new Error("Invalid Vault status.");
	if (state.agentScope !== void 0 && typeof state.agentScope !== "boolean") throw new Error("Invalid Vault agent scope.");
	return {
		status: state.status,
		items: decodeList$1(state.items, "Vault item", vaultItem),
		...state.agentScope === void 0 ? {} : { agentScope: state.agentScope }
	};
}
function decodeVaultImportResult(value) {
	if (value === null) return null;
	const result = decodeRecord(value, "Vault import result");
	return {
		imported: requiredNumber(result, "imported"),
		skipped: requiredNumber(result, "skipped"),
		state: decodeVaultState(result.state)
	};
}
function twoStepCode(item) {
	const code = requiredString(item, "code");
	if (!/^\d{6,8}$/u.test(code)) throw new Error("Invalid two-step code.");
	return {
		id: requiredString(item, "id"),
		code,
		period: requiredNumber(item, "period"),
		remainingMs: requiredNumber(item, "remainingMs")
	};
}
function decodeVaultCodes(value) {
	return { codes: decodeList$1(decodeRecord(value, "Vault codes").codes, "Vault code", twoStepCode) };
}
function decodeVaultSecret(value) {
	if (!isString(value)) throw new Error("Invalid Vault secret.");
	return value;
}
// src/preload/workflow-decoding.ts
var decodeWorkflowSummaries = guardedListDecoder(isWorkflowSummary, "workflow list response");
var decodeWorkflowSummary = guardedDecoder(isWorkflowSummary, "workflow summary response");
var decodeWorkflowDetail = guardedDecoder(isWorkflowDetail, "workflow response");
var decodeWorkflowGraph = guardedDecoder(isWorkflowGraph, "workflow version response");
var decodeWorkflowSaveResult = guardedDecoder(isWorkflowSaveResult, "workflow save response");
var decodeWorkflowVersions = guardedListDecoder(isWorkflowVersion, "workflow versions response");
var decodeWorkflowRunDetail = guardedDecoder(isWorkflowRunDetail, "workflow run response");
var decodeWorkflowRunPage = guardedDecoder(isWorkflowRunPage, "workflow runs response");
var decodeWorkflowStep = guardedDecoder(isWorkflowStep, "workflow step response");
var decodeWorkflowWebhookSecret = guardedDecoder(isWorkflowWebhookSecret, "workflow webhook secret response");
var decodeWorkflowGitHubCatalog = guardedDecoder(isWorkflowGitHubCatalog, "workflow GitHub catalog response");
var decodeWorkflowGitHubOptions = guardedDecoder(isWorkflowGitHubRepositoryOptions, "workflow GitHub options response");
var decodeWorkflowGitHubHistory = guardedDecoder(isWorkflowGitHubHistory, "workflow GitHub history response");
var decodeWorkflowMediaCredits = guardedDecoder(isWorkflowMediaCredits, "workflow media credits response");
var decodeWorkflowMediaCatalog = guardedDecoder(isWorkflowMediaCatalog, "workflow media catalog response");
var decodeWorkflowMediaPrice = guardedDecoder(isWorkflowMediaPrice, "workflow media price response");
var decodeWorkflowMediaProviders = guardedDecoder(isWorkflowMediaProviders, "workflow media providers response");
/** The file id of a picture that the host kept for an asset step. */
function decodeWorkflowPictureId(value) {
	if (typeof value !== "string" || !value) throw new Error("Invalid workflow picture response.");
	return value;
}
// src/preload/index.ts
/** A value from main that `isValid` accepts, else a failure that names what was wrong. */
function guarded(value, isValid, name) {
	if (!isValid(value)) throw new Error(`Invalid ${name} from main.`);
	return value;
}
var attachmentImportListeners = /* @__PURE__ */ new Set();
/**
* The server of a window that main opened for one chat (#2964), from its `?window=chat&server=<id>`
* URL. The window never selects a server, so it keeps this one while the main window selects others.
*/
var chatWindowServerId = (() => {
	const query = new URLSearchParams(window.location.search);
	return query.get("window") === "chat" ? query.get("server") : null;
})();
var selectedServerId = chatWindowServerId ?? "local";
function invokeAgentForServer(serverId, endpoint, payload, decode) {
	const request = {
		serverId,
		payload
	};
	return electron.ipcRenderer.invoke(endpoint.channel, request).then(decode);
}
function listen(endpoint, onValue) {
	const handler = (_event, value) => onValue(value);
	electron.ipcRenderer.on(endpoint.channel, handler);
	return () => electron.ipcRenderer.removeListener(endpoint.channel, handler);
}
function dropInvalid(decode) {
	return { drop: decode };
}
function bridgeGroup(group, decoders) {
	for (const key of Object.keys(decoders)) if (!Object.hasOwn(group, key)) throw new Error(`The preload has a decoder for no endpoint: ${key}.`);
	const api = {};
	for (const [key, endpoint] of Object.entries(group)) {
		const decode = decoders[key];
		if (decode === void 0) throw new Error(`The preload has no decoder for ${endpoint.channel}.`);
		const name = groupApiMethodName(key, endpoint);
		if (Object.hasOwn(api, name)) throw new Error(`The preload has two methods named ${name}.`);
		if (endpoint.kind === "request") {
			if (typeof decode !== "function") throw new Error(`The preload cannot drop the result of ${endpoint.channel}.`);
			const { scope } = endpoint;
			api[name] = scope === void 0 ? (...args) => electron.ipcRenderer.invoke(endpoint.channel, ...args.slice(0, 1)).then(decode) : (...args) => electron.ipcRenderer.invoke(endpoint.channel, scopedRequest(scope, args)).then(decode);
		} else if (typeof decode === "function") api[name] = (listener) => listen(endpoint, (value) => listener(decode(value)));
		else api[name] = (listener) => listen(endpoint, (value) => {
			const payload = decode.drop(value);
			if (payload !== null) listener(payload);
		});
	}
	return api;
}
function scopedRequest(scope, args) {
	const [payload, server] = scope === "empty" ? [null, args[0]] : [args[0], args[1]];
	return {
		serverId: typeof server === "string" ? server : selectedServerId,
		payload
	};
}
function rememberActiveServer(servers) {
	const pinned = chatWindowServerId;
	if (pinned !== null && servers.some((server) => server.id === pinned)) {
		selectedServerId = pinned;
		return servers.map((server) => ({
			...server,
			active: server.id === pinned
		}));
	}
	selectedServerId = servers.find((server) => server.active)?.id ?? "local";
	return servers;
}
function emitAttachmentImport(event) {
	for (const listener of attachmentImportListeners) listener(event);
}
/**
* The files of each import that this window started, by request id, until the import lands. A
* failed import keeps its files for `retryAttachmentImport` until the renderer discards it.
*/
var attachmentImportFiles = /* @__PURE__ */ new Map();
listen(IPC_ENDPOINTS.attachmentImports.importProgress, (value) => {
	const progress = decodeAttachmentImportProgress(value);
	if (attachmentImportFiles.has(progress.requestId)) emitAttachmentImport({
		type: "progress",
		...progress
	});
});
/**
* Each file is its own import, so a failed file does not drop the others and can be sent again. A
* set over the count or total size limit stays one import, so main refuses it whole, as before. The
* total counts only the files under the file size limit: the files over it do not come.
*/
async function importFiles(files) {
	if (files.length === 0) return;
	const serverId = selectedServerId;
	const named = files.map((file) => ({
		file,
		name: file.name || `pasted-${Date.now()}.png`
	}));
	const fits = ({ file }) => file.size <= ATTACHMENT_LIMITS.fileBytes;
	const fitting = named.filter(fits);
	const tooLarge = named.filter((file) => !fits(file));
	if (files.length > INPUT_LIMITS.attachments || fitting.reduce((sum, { file }) => sum + file.size, 0) > ATTACHMENT_LIMITS.totalBytes) {
		await runAttachmentImport(crypto.randomUUID(), serverId, named, false);
		return;
	}
	const imports = fitting.map((file) => runAttachmentImport(crypto.randomUUID(), serverId, [file], true));
	if (tooLarge.length > 0) imports.push(runAttachmentImport(crypto.randomUUID(), serverId, tooLarge, false, Promise.all(imports)));
	await Promise.all(imports);
}
/**
* `retryable` imports name their files, so the composer shows a chip for each, and keep them for a
* retry. A set over a limit names none: a retry cannot pass, and the banner says why. A failure is
* reported after `reportAfter` settles.
*/
async function runAttachmentImport(requestId, serverId, named, retryable, reportAfter = Promise.resolve()) {
	if (retryable) attachmentImportFiles.set(requestId, {
		serverId,
		files: named
	});
	emitAttachmentImport({
		type: "started",
		requestId,
		serverId,
		files: retryable ? named.map(({ file, name }) => ({
			name,
			size: file.size
		})) : []
	});
	try {
		const input = {
			paths: [],
			data: [],
			requestId
		};
		for (const { file, name } of named) {
			const path = electron.webUtils.getPathForFile(file);
			if (path) input.paths.push(path);
			else input.data.push({
				name,
				mimeType: file.type,
				bytes: new Uint8Array(await file.arrayBuffer())
			});
		}
		const attachments = await invokeAgentForServer(serverId, IPC_ENDPOINTS.attachmentImports.importAttachments, input, decodeAttachments);
		attachmentImportFiles.delete(requestId);
		emitAttachmentImport({
			type: "completed",
			requestId,
			serverId,
			attachments
		});
	} catch (error) {
		await reportAfter;
		emitAttachmentImport({
			type: "error",
			requestId,
			serverId,
			message: error instanceof Error ? error.message : String(error)
		});
	}
}
function isConversationDropTarget(target) {
	const conversation = document.querySelector(".conversation-panel");
	return target instanceof Node && Boolean(conversation?.contains(target));
}
window.addEventListener("dragover", (event) => {
	if (!isConversationDropTarget(event.target)) return;
	if ([...event.dataTransfer?.items ?? []].some((item) => item.kind === "file")) event.preventDefault();
});
window.addEventListener("drop", (event) => {
	if (!isConversationDropTarget(event.target)) return;
	const files = [...event.dataTransfer?.files ?? []];
	if (!files.length) return;
	event.preventDefault();
	importFiles(files);
});
window.addEventListener("paste", (event) => {
	const files = clipboardFiles(event.clipboardData);
	if (files.length) {
		event.preventDefault();
		importFiles(files);
	}
});
window.addEventListener("change", (event) => {
	const input = event.target;
	if (!(input instanceof HTMLInputElement) || input.dataset.openbotAttachmentPicker !== "true") return;
	importFiles([...input.files ?? []]);
});
var agentGroup = bridgeGroup(IPC_ENDPOINTS.agent, {
	getStatus: decodeAgentStatusFromMain,
	getRuntimeSnapshot: decodeAgentRuntimeSnapshot,
	getHostAnalytics: decodeHostAnalyticsFromMain,
	getAnalytics: decodeAgentAnalyticsFromMain,
	getUsage: decodeAccountUsageFromMain,
	listModels: decodeAgentModels,
	listAgents: decodeAgents$1,
	readAgentSessionSettings: decodeAgentSessionSettingsFromMain,
	setAgentSessionSetting: decodeAgentSessionSettingsFromMain,
	resetAgentSessionSetting: decodeAgentSessionSettingsFromMain,
	listHiddenAgents: decodeHiddenAgentsFromMain,
	setAgentHidden: decodeHiddenAgentsFromMain,
	listAgentNotificationLevels: decodeAgentNotificationLevelsFromMain,
	setAgentNotificationLevel: decodeAgentNotificationLevelsFromMain,
	listInstalledSkills: decodeInstalledSkillsFromMain,
	listChannels: decodeChannelSummaries,
	readChannel: decodeChannelPage,
	channelCommand: decodeChannel,
	deleteChannel: decodeVoid,
	deleteChannelMessage: decodeVoid,
	setChannelImage: decodeChannel,
	clearChannelContext: decodeVoid,
	deleteChannelHistory: decodeVoid,
	compactChannelContext: decodeVoid,
	getSidebarLayout: decodeSidebarLayout,
	mutateSidebarLayout: decodeSidebarLayout,
	getSidebarPins: decodeSidebarPinsFromMain,
	setSidebarPins: decodeSidebarPinsFromMain,
	seedSidebarPins: decodeSidebarPinsFromMain,
	getThreadSettlement: decodeThreadSettlementFromMain,
	updateThreadSettlement: decodeThreadSettlementFromMain,
	seedThreadSettlement: decodeThreadSettlementFromMain,
	generateProfile: decodeAgentProfileDraft,
	saveProfile: decodeSaveAgentProfileResult,
	askSideQuestion: decodeSideQuestionAnswer,
	saveSkillSuggestion: decodeSaveSkillSuggestionResult,
	createAgent: decodeAgent,
	duplicateAgent: decodeDuplicateAgentResultFromMain,
	updateAgent: decodeAgent,
	setAvatar: decodeAgent,
	deleteAgent: decodeVoid,
	readConversation: decodeConversation,
	readConversationPage: decodeConversationPageFromMain,
	searchConversationMessages: decodeConversationSearchPageFromMain,
	openMessageLink: decodeMcpSignInRelayPage,
	pasteMessageLink: decodeVoid,
	cancelMessageLink: decodeVoid,
	searchConversationFiles: decodeConversationFileSearchPage,
	listConversationReads: decodeReadStates,
	markConversationRead: decodeReadState,
	markConversationUnread: decodeReadState,
	sendMessage: decodeReceipt,
	setMessageReaction: decodeVoid,
	deleteConversationMessage: decodeVoid,
	withdrawFeedback: decodeWithdrawFeedbackResult,
	listQueue: decodeQueue,
	listActiveQueues: decodeActiveQueues,
	listWaits: decodeWaits,
	listPinnedMessages: decodePinnedMessages,
	setMessagePinned: decodePinnedMessages,
	cancelWait: decodeVoid,
	listTasks: decodeAgentTasks,
	readTask: decodeTaskConversation,
	readTaskPage: decodeTaskPage,
	readTaskAround: decodeTaskWindow,
	startTask: decodeAgentTask,
	runQueuedMessageAsTask: decodeAgentTask,
	branchTask: decodeAgentTask,
	stopTask: decodeVoid,
	closeTask: decodeVoid,
	reopenTask: decodeVoid,
	renameTask: decodeVoid,
	updateTaskRuntime: decodeVoid,
	listSessionMachines: (value) => guarded(value, isSessionMachines, "session machines"),
	listSessionPlacements: (value) => guarded(value, isAgentSessionPlacements, "session placements"),
	updateSessionPlacement: (value) => guarded(value, isSessionPlacementResult, "session placement"),
	deleteTask: decodeVoid,
	listTaskReads: decodeAgentTaskReadStates,
	markTaskRead: decodeAgentTaskReadState,
	acknowledgeFailedTurn: decodeVoid,
	cancelQueuedMessage: decodeVoid,
	steerQueuedMessage: decodeVoid,
	editQueuedMessage: decodeQueue,
	updateQueuedMessage: decodeVoid,
	reorderQueue: decodeVoid,
	interrupt: decodeVoid,
	clearContext: decodeVoid,
	deleteHistory: decodeVoid,
	compactContext: decodeVoid,
	compactTaskContext: decodeVoid,
	respondToPrompt: decodeVoid,
	respondToApproval: decodeVoid,
	readPendingApproval: decodePendingApproval,
	respondToBrowserSecret: decodeVoid,
	respondToBrowserTakeover: decodeVoid,
	scopedEvent: decodeScopedAgentEvent
});
var agentFoldersGroup = bridgeGroup(IPC_ENDPOINTS.agentFolders, {
	listAgentFolders: decodeAgentFolderListFromMain,
	chooseAgentFolder: decodeAgentFolderChangeFromMain,
	addAgentFolder: decodeAgentFolderChangeFromMain,
	removeAgentFolder: decodeAgentFolderChangeFromMain,
	chooseAgentExclusion: decodeAgentExclusionChangeFromMain,
	addAgentExclusion: decodeAgentExclusionChangeFromMain,
	removeAgentExclusion: decodeAgentExclusionChangeFromMain,
	browseAgentFolders: decodeAgentFolderBrowse
});
var serversGroup = bridgeGroup(IPC_ENDPOINTS.servers, {
	list: decodeServers,
	select: decodeServers,
	reorder: decodeServers,
	setMuted: decodeServers,
	setNotificationLevel: decodeServers,
	join: decodeServer,
	previewInvite: decodeInvitePreview,
	takePendingInvite: decodePendingInvite,
	login: decodeServer,
	retryConnection: decodeServer,
	remove: decodeVoid,
	getPresence: decodeTeamPresenceSnapshot,
	getPresenceFor: decodeTeamPresenceSnapshot,
	refreshIdentity: decodeServer,
	listMembers: decodeTeamMembers,
	updateMember: decodeTeamMember,
	removeMember: decodeVoid,
	listInvites: decodeTeamInvites,
	revokeInvite: decodeVoid,
	createInvite: decodeInviteSummary,
	setTyping: decodeVoid,
	scopedPresence: decodeScopedTeamPresence,
	listDirectThreads: decodeDirectThreads,
	readDirectConversation: decodeDirectConversation,
	readDirectConversationPage: decodeDirectConversationPage,
	sendDirectMessage: decodeDirectMessage,
	markDirectRead: decodeDirectReadState,
	setDirectTyping: decodeVoid,
	scopedDirectMessage: decodeScopedDirectMessage,
	scopedDirectTyping: decodeScopedDirectTyping,
	event: decodeServers,
	invite: decodeInviteUrl
});
function selectJoinedServer(server) {
	selectedServerId = server.id;
	return server;
}
var openbotApi = {
	...bridgeGroup(IPC_ENDPOINTS.app, {
		getAppInfo: decodeAppInfo,
		getSetupState: decodeAppSetupState,
		saveSetup: decodeAppSetupState,
		setupState: decodeAppSetupState,
		getAnalyticsPreference: decodeAnalyticsPreference,
		getAnalyticsDefault: decodeAnalyticsPreference,
		analyticsPreference: decodeAnalyticsPreference,
		setAnalyticsPreference: decodeAnalyticsPreference,
		reportRendererTiming: decodeVoid,
		recordConnectionLog: decodeVoid,
		getApprovalAutomation: decodeApprovalAutomationPreference,
		approvalAutomation: decodeApprovalAutomationPreference,
		getBusyMessageModePreference: decodeBusyMessageModePreference,
		getAgentDefaults: decodeAgentDefaults,
		getAgentMemoryLimitPreference: decodeAgentMemoryLimitPreference,
		agentMemoryLimitPreference: decodeAgentMemoryLimitPreference,
		getAppBehaviorPreference: decodeAppBehaviorPreference,
		setAppBehaviorPreference: decodeAppBehaviorPreference,
		getRemoteSessionReusePreference: decodeRemoteSessionReusePreference,
		setRemoteSessionReusePreference: decodeRemoteSessionReusePreference,
		getRemoteNetworkRoute: decodeRemoteNetworkRouteState,
		setRemoteNetworkRoute: decodeRemoteNetworkRouteState,
		getAppLanguagePreference: decodeAppLanguagePreference,
		setAppLanguagePreference: decodeAppLanguagePreference,
		appLanguagePreference: decodeAppLanguagePreference,
		getAppLogoColorPreference: decodeAppLogoColorPreference,
		setAppLogoColorPreference: decodeAppLogoColorPreference,
		appLogoColorPreference: decodeAppLogoColorPreference,
		getAppAppearancePreference: decodeAppAppearancePreference,
		setAppAppearancePreference: decodeAppAppearancePreference,
		appAppearancePreference: decodeAppAppearancePreference,
		listInstalledFonts: decodeInstalledFonts,
		getAppInterfaceSizePreference: decodeAppInterfaceSizePreference,
		setAppInterfaceSizePreference: decodeAppInterfaceSizePreference,
		appInterfaceSizePreference: decodeAppInterfaceSizePreference,
		openSettings: decodeVoid,
		openUpdateSettings: decodeVoid,
		runShortcut: decodeAppShortcutCommand,
		openLinkInPanel: decodeLinkInPanelUrl,
		takePendingEntityLink: decodePendingEntityLink,
		openEntityLink: dropInvalid(decodeEntityLink),
		openExternal: decodeVoid,
		getSentMessageStats: decodeSentMessageStats,
		openUrl: decodeVoid,
		getExternalLinkPreference: decodeExternalLinkPreference,
		setExternalLinkPreference: decodeExternalLinkPreference,
		listExternalLinkBrowsers: decodeExternalLinkBrowsers,
		chooseExternalLinkApp: decodeExternalLinkBrowserOrNull,
		externalLinkFallback: decodeExternalLinkFallback,
		openChatWindow: decodeVoid,
		getChatWindows: decodeChatWindowTargets,
		chatWindows: decodeChatWindowTargets,
		quitShortcutHint: decodeQuitShortcutHint
	}),
	...bridgeGroup(IPC_ENDPOINTS.providers, {
		connectProvider: decodeAgentStatusFromMain,
		connectProviderInMainlandChina: decodeAgentStatusFromMain,
		cancelProviderSignIn: decodeAgentStatusFromMain,
		refreshAgentProviders: decodeAgentStatusFromMain,
		setProviderOn: decodeAgentStatusFromMain,
		restartProvider: decodeAgentStatusFromMain,
		cancelProviderRestart: decodeAgentStatusFromMain,
		chooseInstalledCli: decodeAgentStatusFromMain,
		updateProviderCli: decodeAgentStatusFromMain,
		setProviderApiKey: decodeAgentStatusFromMain,
		clearProviderApiKey: decodeAgentStatusFromMain,
		getProviderApiKeyState: decodeProviderApiKeyState,
		startProviderCodeLogin: decodeProviderCodeLoginStart,
		cancelProviderCodeLogin: decodeAgentStatusFromMain,
		connectProviderAccount: decodeAgentStatusFromMain,
		connectProviderAccountKey: decodeAgentStatusFromMain,
		cancelProviderAccountSignIn: decodeAgentStatusFromMain,
		renameProviderAccount: decodeAgentStatusFromMain,
		removeProviderAccount: decodeAgentStatusFromMain,
		setProviderAccountPool: decodeAgentStatusFromMain,
		signOutProvider: decodeAgentStatusFromMain,
		providerUsageResets: decodeProviderUsageResetsFromMain,
		resetProviderUsage: decodeProviderUsageResetOutcomeFromMain
	}),
	browserDock: bridgeGroup(IPC_ENDPOINTS.browserDock, {
		publishPresentation: decodeVoid,
		getPresentation: decodeBrowserDockPresentation,
		presentation: decodeBrowserDockPresentation,
		performAction: decodeVoid,
		action: decodeBrowserDockAction,
		setFrame: decodeVoid,
		shown: decodeBrowserDockShown
	}),
	agentDock: bridgeGroup(IPC_ENDPOINTS.agentDock, {
		publishPresentation: decodeVoid,
		getPresentation: decodeAgentDockPresentation,
		presentation: decodeAgentDockPresentation,
		performAction: decodeVoid,
		action: decodeAgentDockAction,
		setInteractive: decodeVoid,
		setInputRegion: decodeVoid,
		setXWayland: decodeVoid,
		closeChat: decodeVoid,
		listDisplays: decodeAgentDockDisplays,
		drag: decodeVoid,
		moved: decodeAgentDockOffset
	}),
	dynamicIsland: bridgeGroup(IPC_ENDPOINTS.dynamicIsland, {
		getPreference: decodeDynamicIslandPreference,
		setPreference: decodeDynamicIslandPreference,
		publishPresentation: decodeVoid,
		getPresentation: decodeDynamicIslandPresentation,
		preference: decodeDynamicIslandPreference,
		presentation: decodeDynamicIslandPresentation,
		geometry: decodeDynamicIslandGeometry,
		getBuiltInDisplayGeometry: decodeDynamicIslandGeometry,
		performAction: decodeVoid,
		performHaptic: decodeVoid,
		action: decodeDynamicIslandAction,
		openBrowserTakeover: decodeVoid,
		setInteractive: decodeVoid,
		setInputRegion: decodeVoid,
		setXWayland: decodeVoid
	}),
	computerUse: bridgeGroup(IPC_ENDPOINTS.computerUse, {
		getState: decodeComputerUseState,
		openPermissionPane: decodeComputerUseState,
		closePermissionHelp: decodeVoid,
		getPermissionApp: decodeComputerUsePermissionApp,
		startPermissionAppDrag: decodeVoid,
		revealPermissionApp: decodeVoid,
		highlightPlacement: decodeComputerUseHighlightPlacement,
		listRemoteServers: decodeRemoteComputerServers,
		setRemoteServer: decodeRemoteComputerServers,
		setRemoteTerminal: decodeRemoteComputerServers,
		remoteServers: decodeRemoteComputerServers,
		getRemoteSessions: decodeRemoteComputerSessions,
		stopRemoteSession: decodeVoid,
		remoteSessions: decodeRemoteComputerSessions,
		listSessionRunnerServers: decodeSessionRunnerServers,
		setSessionRunnerServer: decodeSessionRunnerServers,
		sessionRunnerServers: decodeSessionRunnerServers,
		getSessionRunnerSessions: decodeSessionRunnerSessions,
		stopSessionRunnerSessions: decodeVoid,
		sessionRunnerSessions: decodeSessionRunnerSessions
	}),
	macAutomation: bridgeGroup(IPC_ENDPOINTS.macAutomation, { request: decodeMacAutomationResults }),
	device: bridgeGroup(IPC_ENDPOINTS.device, {
		list: decodeDeviceListFromMain,
		startView: decodeVoid,
		stopView: decodeVoid,
		sendInput: decodeVoid,
		viewEvent: decodeDeviceViewEvent
	}),
	backgroundProcesses: bridgeGroup(IPC_ENDPOINTS.backgroundProcesses, {
		list: decodeBackgroundProcesses,
		stop: decodeVoid
	}),
	providerRuntimes: bridgeGroup(IPC_ENDPOINTS.providerRuntimes, {
		getStatus: decodeProviderRuntimeSnapshot,
		download: decodeProviderRuntimeSnapshot,
		cancel: decodeProviderRuntimeSnapshot,
		measureDownload: decodeProviderRuntimeDownload,
		removeDownload: decodeProviderRuntimeSnapshot,
		checkForUpdates: decodeProviderRuntimeSnapshot,
		event: decodeProviderRuntimeSnapshot
	}),
	routineFlows: bridgeGroup(IPC_ENDPOINTS.routineFlows, {
		canvas: decodeRoutineFlowCanvas,
		savePosition: decodeVoid,
		removePosition: decodeVoid,
		connect: decodeRoutineFlowLink,
		disconnect: decodeVoid,
		updateLink: decodeRoutineFlowLink,
		stopRun: decodeVoid
	}),
	workflows: bridgeGroup(IPC_ENDPOINTS.workflows, {
		list: decodeWorkflowSummaries,
		get: decodeWorkflowDetail,
		create: decodeWorkflowDetail,
		rename: decodeWorkflowSummary,
		delete: decodeVoid,
		saveGraph: decodeWorkflowSaveResult,
		versions: decodeWorkflowVersions,
		versionGraph: decodeWorkflowGraph,
		restoreVersion: decodeWorkflowDetail,
		startRun: decodeWorkflowRunDetail,
		runStep: decodeWorkflowStep,
		stopStep: decodeVoid,
		stopRun: decodeVoid,
		retryStep: decodeWorkflowStep,
		decide: decodeVoid,
		runs: decodeWorkflowRunPage,
		run: decodeWorkflowRunDetail,
		rotateWebhookSecret: decodeWorkflowWebhookSecret,
		githubCatalog: decodeWorkflowGitHubCatalog,
		githubOptions: decodeWorkflowGitHubOptions,
		githubHistory: decodeWorkflowGitHubHistory,
		githubRunLastEvent: decodeWorkflowRunDetail,
		keepPicture: decodeWorkflowPictureId,
		mediaProviders: decodeWorkflowMediaProviders,
		mediaCredits: decodeWorkflowMediaCredits,
		mediaCatalog: decodeWorkflowMediaCatalog,
		mediaPrice: decodeWorkflowMediaPrice
	}),
	crm: bridgeGroup(IPC_ENDPOINTS.crm, {
		overview: decodeCrmOverview,
		customers: decodeCrmCustomerPage,
		payments: decodeCrmPaymentPage,
		activity: decodeCrmActivityPage,
		apply: decodeCrmApplyResult,
		sourceConnect: decodeCrmApplyResult,
		sourceDisconnect: decodeCrmApplyResult,
		sourceSync: decodeCrmApplyResult,
		settings: decodeCrmSettings,
		setSettings: decodeCrmSettings
	}),
	routineResults: bridgeGroup(IPC_ENDPOINTS.routineResults, {
		options: decodeRoutineResultOptions,
		destination: decodeRoutineResultDestination,
		setDestination: decodeRoutineResultDestination,
		deliveries: decodeRoutineResultDeliveries,
		resend: decodeVoid
	}),
	voice: bridgeGroup(IPC_ENDPOINTS.voice, {
		getModelStatus: decodeVoiceModelStatus,
		getModelStatuses: decodeVoiceModelStatuses,
		downloadModel: decodeVoiceModelStatus,
		cancelModelDownload: decodeVoiceModelStatus,
		removeModel: decodeVoiceModelStatus,
		getSettings: decodeVoiceSettings,
		setSettings: decodeVoiceSettings,
		prepareModel: decodeVoiceModelStatus,
		transcribe: decodeVoiceTranscriptionResult,
		setApiKey: decodeVoiceModelStatus,
		startStream: decodeVoiceStream,
		appendStream: decodeVoid,
		finishStream: decodeVoiceTranscriptionResult,
		cancelStream: decodeVoid,
		modelStatus: decodeVoiceModelStatus,
		streamTranscript: decodeVoiceStreamTranscript,
		getSpeechSettings: decodeSpeechSettings,
		setSpeechSettings: decodeSpeechSettings,
		getSpeechModelStatus: decodeSpeechModelStatus,
		setSpeechApiKey: decodeSpeechModelStatus,
		downloadSpeechModel: decodeSpeechModelStatus,
		cancelSpeechModelDownload: decodeSpeechModelStatus,
		removeSpeechModel: decodeSpeechModelStatus,
		speak: decodeSpeechAudio,
		warmSpeech: decodeVoid,
		keepRecording: decodeAttachment,
		speechModelStatus: decodeSpeechModelStatus,
		getServer: decodeVoiceServerSettings,
		probeServer: decodeVoiceServerProbe,
		setServer: decodeVoiceServerSettings,
		serverSettings: decodeVoiceServerSettings,
		startLive: decodeVoiceLiveSession,
		stopLive: decodeVoid,
		liveEvent: decodeVoiceLiveEvent,
		geminiLiveAvailable: decodeGeminiLiveAvailable,
		geminiLiveToken: decodeGeminiLiveToken,
		geminiLiveAsk: decodeGeminiLiveAskId,
		geminiLiveReply: decodeGeminiLiveReply,
		getDictionary: decodeVoiceDictionarySnapshot,
		setDictionary: decodeVoiceDictionarySnapshot,
		learnDictionaryEdit: decodeVoiceDictionarySnapshot,
		cleanupTranscript: decodeVoiceTranscriptionResult
	}),
	auth: bridgeGroup(IPC_ENDPOINTS.auth, {
		getState: decodeCentralAuthState,
		retry: decodeCentralAuthState,
		requestEmailCode: decodeCentralAuthState,
		verifyEmailCode: decodeCentralAuthState,
		updateName: decodeCentralAuthState,
		updateAvatar: decodeCentralAuthState,
		updateChatColor: decodeCentralAuthState,
		createMobileConnect: decodeMobileConnectTicket,
		cancelMobileConnect: decodeVoid,
		getMobileConnectLink: (value) => value === null ? null : decodeMobileConnectLink(value),
		createMobileConnectLink: decodeMobileConnectLink,
		revokeMobileConnectLink: decodeVoid,
		listMobileConnectedDevices: decodeMobileConnectedDevices,
		listAccountSessions: decodeAccountSessions,
		revokeAccountSession: decodeVoid,
		revokeMobileConnectedDevice: decodeVoid,
		logout: decodeCentralAuthState,
		openCompanySignIn: decodeCentralAuthState,
		getCompanySignIn: decodeCompanySignInSettings,
		testCompanySignIn: decodeTestCompanySignInResult,
		cancelCompanySignInTest: decodeVoid,
		setCompanySignInEnabled: decodeCompanySignInSettings,
		removeCompanySignIn: decodeCompanySignInSettings,
		createCompanySignInScimToken: decodeCompanySignInScimToken,
		revokeCompanySignInScimToken: decodeCompanySignInSettings,
		event: decodeCentralAuthState
	}),
	skills: bridgeGroup(IPC_ENDPOINTS.skills, {
		localList: decodeSkillDetails,
		localGet: decodeSkillDetail,
		localCreate: decodeSkillDetail,
		localRevise: decodeSkillDetail,
		localInstall: decodeInstalledSkill,
		list: decodeSkillPage,
		get: decodeSkillDetail,
		getBySlug: decodeSkillDetail,
		listMine: decodeSubmissions,
		choosePackage: decodeSkillPreview,
		submit: decodeSubmission,
		listInstalled: decodeInstalledSkillsFromMain,
		install: decodeInstalledSkill,
		uninstall: decodeVoid,
		setEnabled: decodeInstalledSkill
	}),
	hostedSites: bridgeGroup(IPC_ENDPOINTS.hostedSites, {
		list: decodeHostedSiteList,
		chooseDirectory: decodeNullablePath,
		publish: decodeHostedSite,
		replace: decodeHostedSite,
		delete: decodeVoid
	}),
	githubConnector: bridgeGroup(IPC_ENDPOINTS.githubConnector, {
		status: decodeGitHubConnectorStatus,
		connect: decodeGitHubConnectorStatus,
		cancel: decodeGitHubConnectorStatus,
		disconnect: decodeGitHubConnectorStatus,
		repositories: decodeGitHubConnectorRepositories,
		openVerification: decodeVoid,
		openInstall: decodeVoid,
		changed: decodeGitHubConnectorStatus,
		hostStatus: decodeGitHubConnectorStatus,
		hostConnect: decodeGitHubConnectorStatus,
		hostCancel: decodeGitHubConnectorStatus,
		hostDisconnect: decodeGitHubConnectorStatus,
		hostRepositories: decodeGitHubConnectorRepositories,
		hostOpenVerification: decodeVoid,
		hostOpenInstall: decodeVoid
	}),
	linkAccount: bridgeGroup(IPC_ENDPOINTS.linkAccount, {
		status: decodeLinkAccountStatus,
		connect: decodeLinkAccountStatus,
		cancel: decodeLinkAccountStatus,
		disconnect: decodeLinkAccountStatus,
		changed: decodeLinkAccountStatus
	}),
	passwordManagers: bridgeGroup(IPC_ENDPOINTS.passwordManagers, {
		list: decodePasswordManagerResponses,
		connect: decodePasswordManagerResponse,
		cancel: decodePasswordManagerResponse,
		disconnect: decodePasswordManagerResponse,
		openSignIn: decodeVoid,
		changed: dropInvalid(decodePasswordManagerChange),
		hostList: decodePasswordManagerResponses,
		hostConnect: decodePasswordManagerResponse,
		hostCancel: decodePasswordManagerResponse,
		hostDisconnect: decodePasswordManagerResponse,
		hostOpenSignIn: decodeVoid
	}),
	rooms: bridgeGroup(IPC_ENDPOINTS.rooms, { execute: decodeRoomsResultFromMain }),
	channelBridge: bridgeGroup(IPC_ENDPOINTS.channelBridge, { execute: decodeChannelBridgeResultFromMain }),
	independent: bridgeGroup(IPC_ENDPOINTS.independent, { request: decodeIndependentResponse }),
	agentComputer: bridgeGroup(IPC_ENDPOINTS.agentComputer, {
		manage: decodeComputerManagementResultFromMain,
		status: decodeAgentComputerStatusFromMain,
		allowance: decodeAgentComputerAllowanceFromMain,
		connect: decodeAgentComputerStatusFromMain,
		test: decodeAgentComputerStatusFromMain,
		disconnect: decodeAgentComputerStatusFromMain,
		machines: decodeAgentComputerMachineListFromMain,
		liveView: decodeComputerLiveViewFromMain
	}),
	bitwardenConnector: bridgeGroup(IPC_ENDPOINTS.bitwardenConnector, {
		status: decodeBitwardenConnectorStatus,
		connect: decodeBitwardenConnectorStatus,
		disconnect: decodeBitwardenConnectorStatus,
		changed: decodeBitwardenConnectorStatus,
		hostStatus: decodeBitwardenConnectorStatus,
		hostConnect: decodeBitwardenConnectorStatus,
		hostDisconnect: decodeBitwardenConnectorStatus
	}),
	vault: bridgeGroup(IPC_ENDPOINTS.vault, {
		list: decodeVaultState,
		save: decodeVaultState,
		delete: decodeVaultState,
		reveal: decodeVaultSecret,
		copy: decodeVoid,
		importCsv: decodeVaultImportResult,
		reset: decodeVaultState,
		codes: decodeVaultCodes,
		changed: decodeVaultState,
		hostList: decodeVaultState,
		hostSave: decodeVaultState,
		hostDelete: decodeVaultState,
		hostReveal: decodeVaultSecret,
		hostCopy: decodeVoid,
		hostReset: decodeVaultState,
		hostCodes: decodeVaultCodes,
		hostImportCsv: decodeVaultImportResult
	}),
	onePasswordConnector: bridgeGroup(IPC_ENDPOINTS.onePasswordConnector, {
		status: decodeOnePasswordConnectorStatus,
		checkSetup: decodeOnePasswordConnectorStatus,
		installCli: decodeOnePasswordConnectorStatus,
		openApp: decodeVoid,
		connect: decodeOnePasswordConnectorStatus,
		connectWithToken: decodeOnePasswordConnectorStatus,
		cancel: decodeOnePasswordConnectorStatus,
		disconnect: decodeOnePasswordConnectorStatus,
		changed: decodeOnePasswordConnectorStatus,
		hostStatus: decodeOnePasswordConnectorStatus,
		hostConnectWithToken: decodeOnePasswordConnectorStatus,
		hostDisconnect: decodeOnePasswordConnectorStatus,
		machines: decodeOnePasswordMachines,
		connectMachine: decodeOnePasswordMachines,
		connectAllMachines: decodeOnePasswordMachines,
		removeMachine: decodeOnePasswordMachines,
		setAutomaticMachines: decodeOnePasswordMachines,
		machinesChanged: decodeOnePasswordMachines
	}),
	routineFeed: bridgeGroup(IPC_ENDPOINTS.routineFeed, {
		get: decodeRoutineFeed,
		create: decodeRoutineFeed,
		remove: decodeRoutineFeed
	}),
	billing: bridgeGroup(IPC_ENDPOINTS.billing, {
		getState: decodeBillingState,
		openPortal: decodeVoid,
		buyStorage: decodeBillingState,
		getDetails: decodeBillingDetails,
		setDetails: decodeBillingDetails
	}),
	license: bridgeGroup(IPC_ENDPOINTS.license, {
		getState: decodeLicenseState,
		openCheckout: decodeVoid,
		setUsers: decodeLicenseState,
		changePlan: decodeLicenseState,
		setRenewal: decodeLicenseState
	}),
	hostedServers: bridgeGroup(IPC_ENDPOINTS.hostedServers, {
		lifecycle: decodeVoid,
		list: decodeHostedServerList,
		plans: decodeHostedServerCatalog,
		create: decodeHostedServer,
		openCheckout: decodeHostedServer,
		delete: decodeVoid,
		wake: decodeHostedServer,
		restart: decodeHostedServer,
		createServerClaim: decodeServerClaim
	}),
	localServers: bridgeGroup(IPC_ENDPOINTS.localServers, {
		create: decodeServer,
		restart: decodeVoid,
		delete: decodeVoid
	}),
	customProviders: bridgeGroup(IPC_ENDPOINTS.customProviders, {
		list: decodeCustomProviders,
		save: decodeCustomProviderResult,
		delete: decodeCustomProviderResult,
		update: decodeCustomProviderResult
	}),
	acpRegistry: bridgeGroup(IPC_ENDPOINTS.acpRegistry, {
		search: decodeRegistryEntries,
		installed: decodeRegistryInstallations,
		status: decodeRegistryOperations,
		install: decodeRegistryInstallResult,
		cancel: decodeVoid,
		remove: decodeVoid
	}),
	customAgents: bridgeGroup(IPC_ENDPOINTS.customAgents, {
		list: decodeCustomAgents,
		save: decodeCustomAgentResult,
		delete: decodeCustomAgentResult,
		check: decodeCustomAgentCheckResult,
		usage: decodeCustomAgentUsage
	}),
	providerDetection: bridgeGroup(IPC_ENDPOINTS.providerDetection, {
		scanModelServers: decodeDetectedModelServers,
		scanAgents: decodeDetectedAcpAgents,
		discoverModels: decodeDiscoverModelsResult,
		getSettings: decodeProviderDetectionSettings,
		setSettings: decodeProviderDetectionSettings
	}),
	providerAdmin: bridgeGroup(IPC_ENDPOINTS.providerAdmin, {
		startCodeLogin: decodeProviderCodeLoginStart,
		submitCodeLogin: decodeAgentStatusFromMain,
		cancelCodeLogin: decodeAgentStatusFromMain,
		startHostSignIn: decodeVoid,
		hostSignInStatus: decodeProviderHostSignInStatus,
		cancelHostSignIn: decodeAgentStatusFromMain,
		accounts: decodeHostProviderAccountsFromMain,
		accountUsage: decodeAccountUsageFromMain,
		startAccountSignIn: decodeVoid,
		accountSignInStatus: decodeProviderHostSignInStatus,
		cancelAccountSignIn: decodeVoid,
		connectAccountKey: decodeVoid,
		startAccountCodeLogin: decodeProviderAccountCodeLoginStart,
		submitAccountCodeLogin: decodeVoid,
		accountCodeLoginStatus: decodeProviderAccountCodeLoginStatus,
		cancelAccountCodeLogin: decodeVoid,
		renameAccount: decodeVoid,
		removeAccount: decodeVoid,
		setAccountPool: decodeVoid,
		hostDefaultProvider: decodeHostDefaultProviderFromMain,
		setHostDefaultProvider: decodeHostDefaultProviderFromMain,
		usageResets: decodeProviderUsageResetsFromMain,
		resetUsage: decodeProviderUsageResetOutcomeFromMain,
		signOut: decodeVoid,
		startRelaySignIn: decodeVoid,
		startAccountRelaySignIn: decodeVoid,
		relaySignInStatus: decodeProviderRelaySignInStatus,
		openRelaySignIn: decodeVoid,
		pasteRelaySignIn: decodeVoid,
		cancelRelaySignIn: decodeAgentStatusFromMain,
		getApiKeyState: decodeProviderApiKeyState,
		setApiKey: decodeAgentStatusFromMain,
		clearApiKey: decodeAgentStatusFromMain,
		getRuntimes: decodeProviderRuntimeSnapshot,
		downloadRuntime: decodeProviderRuntimeSnapshot,
		cancelRuntime: decodeProviderRuntimeSnapshot,
		checkRuntimeUpdates: decodeProviderRuntimeSnapshot,
		listCustomProviders: decodeCustomProviders,
		saveCustomProvider: decodeCustomProviderResult,
		updateCustomProvider: decodeCustomProviderResult,
		deleteCustomProvider: decodeCustomProviderResult,
		providerUse: decodeProviderUseFromMain,
		setProviderUse: decodeProviderUseFromMain
	}),
	messaging: bridgeGroup(IPC_ENDPOINTS.messaging, {
		getSlackOverview: decodeMessagingOverviewReply,
		connectSlackWorkspace: decodeVoid,
		disconnectSlackWorkspace: decodeVoid,
		reconnectSlackWorkspace: decodeVoid,
		setSlackEnabled: decodeVoid,
		addSlackOrchestrator: decodeAddOrchestratorReply,
		getDiscordOverview: decodeMessagingOverviewReply,
		connectDiscordGuild: decodeVoid,
		disconnectDiscordGuild: decodeVoid,
		reconnectDiscordGuild: decodeVoid,
		setDiscordEnabled: decodeVoid,
		addDiscordOrchestrator: decodeAddOrchestratorReply,
		getDiscordAccess: decodeDiscordAccessReply,
		listDiscordRoles: decodeDiscordRolesReply,
		setDiscordAccess: decodeDiscordAccessReply,
		getTelegramOverview: decodeTelegramOverviewReply,
		connectTelegramChat: decodeVoid,
		disconnectTelegramChat: decodeVoid,
		reconnectTelegramChat: decodeVoid,
		setTelegramEnabled: decodeVoid,
		addTelegramOrchestrator: decodeAddOrchestratorReply,
		getWhatsAppOverview: decodeWhatsAppOverviewReply,
		startWhatsAppLink: decodeWhatsAppLinkStateReply,
		getWhatsAppLinkState: decodeWhatsAppLinkStateReply,
		cancelWhatsAppLink: decodeVoid,
		disconnectWhatsAppNumber: decodeVoid,
		reconnectWhatsAppNumber: decodeVoid,
		setWhatsAppEnabled: decodeVoid,
		addWhatsAppOrchestrator: decodeAddOrchestratorReply,
		listWhatsAppGroups: decodeWhatsAppGroupsReply,
		addWhatsAppSender: decodeVoid,
		removeWhatsAppSender: decodeVoid,
		answerWhatsAppRequest: decodeVoid,
		setWhatsAppOwnNumber: decodeVoid,
		setWhatsAppWorkingMessage: decodeVoid,
		setWhatsAppStatusReactions: decodeVoid,
		hostOverview: decodeTelegramOverviewReply,
		hostConnect: decodeVoid,
		hostDisconnect: decodeVoid,
		hostReconnect: decodeVoid,
		hostSetEnabled: decodeVoid,
		hostAddOrchestrator: decodeAddOrchestratorReply,
		hostGetDiscordAccess: decodeDiscordAccessReply,
		hostListDiscordRoles: decodeDiscordRolesReply,
		hostSetDiscordAccess: decodeDiscordAccessReply,
		hostGetWhatsAppOverview: decodeWhatsAppOverviewReply,
		hostStartWhatsAppLink: decodeWhatsAppLinkStateReply,
		hostGetWhatsAppLinkState: decodeWhatsAppLinkStateReply,
		hostCancelWhatsAppLink: decodeVoid,
		hostDisconnectWhatsAppNumber: decodeVoid,
		hostReconnectWhatsAppNumber: decodeVoid,
		hostSetWhatsAppEnabled: decodeVoid,
		hostAddWhatsAppOrchestrator: decodeAddOrchestratorReply,
		hostListWhatsAppGroups: decodeWhatsAppGroupsReply,
		hostAddWhatsAppSender: decodeVoid,
		hostRemoveWhatsAppSender: decodeVoid,
		hostAnswerWhatsAppRequest: decodeVoid,
		hostSetWhatsAppOwnNumber: decodeVoid,
		hostSetWhatsAppWorkingMessage: decodeVoid,
		hostSetWhatsAppStatusReactions: decodeVoid
	}),
	hostAdmin: bridgeGroup(IPC_ENDPOINTS.hostAdmin, {
		updateIdentity: decodeServer,
		rotateHostKey: decodeVoid,
		restartHost: decodeVoid,
		getUpdateStatus: decodeHostUpdateStatus,
		getReleaseStatus: (value) => value === null ? null : decodeHostReleaseStatusFromMain(value),
		checkRelease: decodeHostReleaseStatusFromMain,
		checkForUpdate: decodeHostUpdateStatus,
		startUpdate: decodeHostUpdateStatus,
		cancelUpdate: decodeHostUpdateStatus,
		setUpdateSettings: decodeHostUpdateStatus,
		getProviderUpdates: decodeHostProviderUpdates,
		setProviderUpdates: decodeHostProviderUpdates,
		getTimezone: decodeHostTimezoneSettings,
		setTimezone: decodeHostTimezoneSettings,
		getTurnLimits: decodeHostTurnLimits,
		setTurnLimits: decodeHostTurnLimits,
		getPersonality: decodeHostPersonality,
		setPersonality: decodeHostPersonality,
		getAgentMemoryLimit: decodeHostAgentMemoryLimit,
		setAgentMemoryLimit: decodeHostAgentMemoryLimit,
		getMemoryReview: decodeHostMemoryReview,
		setMemoryReview: decodeHostMemoryReview,
		getSkillLearning: decodeHostSkillLearning,
		setSkillLearning: decodeHostSkillLearning,
		getBrowsingMemory: decodeHostBrowsingMemory,
		setBrowsingMemory: decodeHostBrowsingMemory,
		getMachineAlerts: decodeMachineAlertSettings,
		setMachineAlerts: decodeMachineAlertSettings,
		getPromptCacheTtl: decodePromptCacheTtlSetting,
		setPromptCacheTtl: decodePromptCacheTtlSetting,
		getClaudeUserSetup: decodeClaudeUserSetupSetting,
		getBrainContext: decodeBrainContextSetting,
		setBrainContext: decodeBrainContextSetting,
		getRoomsListening: decodeRoomsListeningSetting,
		setRoomsListening: decodeRoomsListeningSetting,
		getIntegrationStatus: decodeIntegrationStatus,
		getHomeAgentRules: decodeHomeAgentRulesFromMain,
		setHomeAgentRules: decodeHomeAgentRulesFromMain,
		getThreadAutoArchive: parseThreadAutoArchiveSetting,
		setThreadAutoArchive: parseThreadAutoArchiveSetting,
		setClaudeUserSetup: decodeClaudeUserSetupSetting,
		getClaudeAiTools: decodeClaudeAiToolsSetting,
		setClaudeAiTools: decodeClaudeAiToolsSetting,
		getClaudeCompactWindow: decodeClaudeCompactWindowSetting,
		setClaudeCompactWindow: decodeClaudeCompactWindowSetting,
		getProviderEnvironment: decodeProviderEnvironment,
		setProviderEnvironment: decodeProviderEnvironment,
		getModelVisibility: decodeProviderModelVisibility,
		setModelVisibility: decodeProviderModelVisibility,
		getAgentAccess: decodeAgentAccessSnapshot,
		setAgentAccess: decodeAgentAccessSnapshot,
		getAuditLog: decodeServerAuditLog
	}),
	agentImport: bridgeGroup(IPC_ENDPOINTS.agentImport, {
		choose: decodeAgentImportPreview,
		apply: decodeAgentImportResult,
		discard: decodeVoid,
		readSkill: decodeAgentImportSkill,
		saveSkill: decodeExportResult,
		readHermes: decodeHermesImportPreview,
		chooseHermes: decodeHermesImportPreview,
		applyHermes: decodeHermesImportResult,
		discardHermes: decodeVoid
	}),
	instanceTransfer: bridgeGroup(IPC_ENDPOINTS.instanceTransfer, {
		summary: decodeInstanceTransferSummary,
		export: decodeInstanceExportResult,
		showExport: decodeVoid,
		choose: decodeInstanceTransferPreview,
		apply: decodeInstanceTransferResult,
		discard: decodeVoid,
		copy: decodeInstanceTransferResult,
		uploadProgress: decodeInstanceTransferUploadProgress
	}),
	marketplaceAgents: bridgeGroup(IPC_ENDPOINTS.marketplaceAgents, {
		list: decodeMarketplaceAgentPage,
		get: decodeMarketplaceAgentDetail,
		getListing: decodeMarketplaceAgentDetail,
		listMine: decodeAgentSubmissions,
		preview: decodeAgentPublicationPreview,
		submit: decodeAgentSubmission,
		install: decodeAgentInstallation
	}),
	agentTemplates: bridgeGroup(IPC_ENDPOINTS.agentTemplates, {
		preview: decodeAgentTemplatePreview,
		publish: decodeAgentTemplatePublication,
		unpublish: decodeVoid,
		get: decodeAgentTemplateDetail,
		install: decodeAgentInstallation,
		takePendingLink: decodePendingAgentTemplate,
		openLink: dropInvalid(decodePendingAgentTemplate)
	}),
	agent: {
		...agentGroup,
		...bridgeGroup(IPC_ENDPOINTS.agentMemories, {
			getMemorySelection: decodeOptionalMemorySelection,
			setMemoryInclusion: decodeMemorySelection,
			listMemories: decodeMemories,
			createMemory: decodeMemory,
			updateMemory: decodeMemory,
			deleteMemory: decodeVoid,
			clearMemories: decodeVoid
		}),
		...bridgeGroup(IPC_ENDPOINTS.sharedTables, {
			listTables: decodeTables,
			deleteTable: decodeVoid
		}),
		...bridgeGroup(IPC_ENDPOINTS.agentRoutines, {
			listRoutines: decodeRoutines,
			createRoutine: decodeRoutine,
			updateRoutine: decodeRoutine,
			deleteRoutine: decodeVoid,
			testRoutine: decodeRoutineRun,
			listRoutineRuns: decodeRoutineRuns,
			automationRunCommand: decodeAutomationRunCommand,
			routineCalendar: decodeRoutineCalendar
		}),
		...bridgeGroup(IPC_ENDPOINTS.channelMemories, {
			listChannelMemories: decodeChannelMemories,
			createChannelMemory: decodeChannelMemory,
			updateChannelMemory: decodeChannelMemory,
			deleteChannelMemory: decodeVoid,
			clearChannelMemories: decodeVoid
		}),
		...bridgeGroup(IPC_ENDPOINTS.channelRoutines, {
			listChannelRoutines: decodeChannelRoutines,
			createChannelRoutine: decodeChannelRoutine,
			updateChannelRoutine: decodeChannelRoutine,
			deleteChannelRoutine: decodeVoid,
			testChannelRoutine: decodeChannelRoutineRun,
			listChannelRoutineRuns: decodeChannelRoutineRuns
		}),
		...bridgeGroup(IPC_ENDPOINTS.mcpServers, {
			listMcpServers: decodeMcpServerConfigs,
			saveMcpServer: decodeMcpServerConfigs,
			removeMcpServer: decodeMcpServerConfigs,
			setMcpServerEnabled: decodeMcpServerConfigs,
			getMcpAccess: decodeMcpAccessSnapshot,
			setMcpAccess: decodeMcpAccessSnapshot,
			testMcpServer: decodeMcpTestResult,
			signInMcpServer: decodeMcpTestResult,
			mcpSignInPage: decodeMcpSignInPage,
			mcpSignInRelay: decodeMcpSignInRelayPage,
			openMcpSignInRelay: decodeVoid,
			completeMcpSignInRelay: decodeVoid,
			cancelMcpSignIn: decodeVoid,
			copyMcpSignInLink: decodeVoid,
			signOutMcpServer: decodeMcpSignInStates,
			listMcpSignIns: decodeMcpSignInStates,
			mcpSignInApp: decodeMcpSignInAppState,
			saveMcpSignInApp: decodeMcpSignInAppState,
			removeMcpSignInApp: decodeMcpSignInAppState
		}),
		...bridgeGroup(IPC_ENDPOINTS.agentAdmin, {
			getAgentAdminSettings: decodeAgentAdminSettings,
			getAgentHostSettings: decodeAgentHostSettingsFromMain,
			updateAgentHostSettings: decodeAgentHostSettingsFromMain,
			getAgentBackupModels: decodeAgentBackupModelSettings,
			updateAgentBackupModels: decodeAgentBackupModelSettings,
			getAgentNewChat: decodeAgentNewChatSettings,
			updateAgentNewChat: decodeAgentNewChatSettings,
			previewAgentTemplate: decodeAgentTemplatePreview,
			publishAgentTemplate: decodeAgentTemplatePublication,
			unpublishAgentTemplate: decodeVoid,
			getAgentPlanCard: decodeAgentPlanCardSettings,
			updateAgentPlanCard: decodeAgentPlanCardSettings,
			getAgentFastMode: decodeAgentFastModeSettings,
			updateAgentFastMode: decodeAgentFastModeSettings,
			listBrowserProfiles: decodeBrowserProfileList,
			createBrowserProfile: decodeBrowserProfileSummary,
			updateBrowserProfile: decodeBrowserProfileSummary,
			clearBrowserData: decodeVoid,
			deleteBrowserProfile: decodeVoid,
			getAgentBrowserProfile: decodeAgentBrowserProfile,
			updateAgentBrowserProfile: decodeAgentBrowserProfile,
			getAgentDefaultsOverview: decodeAgentDefaultsOverview,
			updateAgentDefaultsOverview: decodeAgentDefaultsOverview,
			setAgentDefaultChoice: decodeAgentDefaultsOverview,
			listBrowserProxies: decodeOptionalBrowserProxyList,
			saveBrowserProxy: decodeBrowserProxySummary,
			deleteBrowserProxy: decodeVoid,
			setBrowserProfileProxy: decodeVoid,
			getBrowserComputerSharing: decodeOptionalBrowserComputerSharing,
			setBrowserComputerSharing: decodeVoid,
			listBrowserTabProfiles: decodeBrowserTabProfiles,
			updateAgentAdminSettings: decodeAgentAdminSettings,
			listAgentSkills: decodeInstalledSkillsFromMain,
			installAgentSkill: decodeInstalledSkill,
			uninstallAgentSkill: decodeVoid,
			setAgentSkillEnabled: decodeInstalledSkill,
			readGithubSkills: decodeGithubSkillSourceFromMain,
			addMarketplaceAgent: decodeAddedAgent,
			addTemplateAgent: decodeAddedAgent
		}),
		...bridgeGroup(IPC_ENDPOINTS.agentAttachments, {
			importAttachmentData: decodeAttachments,
			chooseAttachments: decodeAttachments,
			discardDraftAttachment: decodeVoid,
			downloadAttachments: decodeVoid,
			openAttachment: decodeVoid,
			stopAttachmentDownload: decodeVoid,
			attachmentDownload: decodeAttachmentDownloadProgress,
			openSharedFile: decodeVoid,
			openWorkspaceFile: decodeVoid,
			previewSharedFile: decodeFilePreview,
			previewWorkspaceFile: decodeFilePreview,
			releaseFilePreview: decodeVoid,
			addPreviewPage: decodeOptionalFilePreviewPageUrl,
			listWorkspaceDirectory: decodeWorkspaceDirectory
		}),
		...agentFoldersGroup,
		...bridgeGroup(IPC_ENDPOINTS.agentInstructions, {
			readAgentInstructions: decodeAgentInstructionsFileFromMain,
			saveAgentInstructions: decodeAgentInstructionsFileFromMain,
			revealAgentInstructions: decodeVoid
		}),
		addDroppedAgentFolder: async (agentId, folder) => {
			const path = electron.webUtils.getPathForFile(folder);
			if (!path) return {
				outcome: "refused",
				path: folder.name,
				refusal: "missing",
				list: await agentFoldersGroup.listAgentFolders(agentId)
			};
			return agentFoldersGroup.addAgentFolder({
				agentId,
				path
			});
		},
		onAttachmentImport: (listener) => {
			attachmentImportListeners.add(listener);
			return () => attachmentImportListeners.delete(listener);
		},
		retryAttachmentImport: (requestId) => {
			const entry = attachmentImportFiles.get(requestId);
			if (entry) runAttachmentImport(requestId, entry.serverId, entry.files, true);
		},
		discardAttachmentImport: (requestId) => {
			attachmentImportFiles.delete(requestId);
		},
		onEvent: (listener) => agentGroup.onScopedEvent((scoped) => {
			if (scoped.serverId === selectedServerId) listener(scoped.event);
		})
	},
	browser: {
		...bridgeGroup(IPC_ENDPOINTS.browser, {
			open: decodeBrowserTab,
			activate: decodeVoid,
			navigate: decodeVoid,
			reload: decodeVoid,
			stop: decodeVoid,
			setColorScheme: decodeVoid,
			close: decodeVoid,
			takeControl: decodeVoid,
			releaseControl: decodeVoid,
			startTeach: decodeVoid,
			stopTeach: decodeBrowserTeachSteps,
			listTabs: decodeBrowserTabs,
			getDisplayState: decodeBrowserDisplayState,
			getControlState: decodeBrowserControlState,
			capturePreview: decodeBrowserPreviewFromMain,
			setVisible: decodeVoid,
			startLiveView: decodeVoid,
			stopLiveView: decodeVoid,
			liveViewEvent: decodeBrowserLiveViewEvent,
			displayState: decodeBrowserDisplayState,
			openPictureInPicture: decodeBrowserBounds,
			closePictureInPicture: decodeVoid,
			dockPictureInPicture: decodeVoid,
			hidePictureInPicture: decodeVoid,
			pictureInPictureEvent: decodeBrowserPictureInPictureEvent,
			openLocalSignIn: decodeBrowserLocalSignInEnd,
			finishLocalSignIn: decodeBrowserLocalSignInResult
		}),
		sendLiveViewInput: (input) => electron.ipcRenderer.invoke(IPC_ENDPOINTS.browserInput.sendLiveViewInput.channel, input).then(decodeVoid)
	},
	update: bridgeGroup(IPC_ENDPOINTS.update, {
		getStatus: decodeUpdateStatus,
		check: decodeUpdateStatus,
		download: decodeUpdateStatus,
		install: decodeVoid,
		getPreference: decodeUpdatePreference,
		setPreference: decodeUpdatePreference,
		cancelScheduledRestart: decodeUpdateStatus,
		restartWhenIdle: decodeUpdateStatus,
		cancelIdleRestart: decodeUpdateStatus,
		event: decodeUpdateStatus,
		preference: decodeUpdatePreference
	}),
	notifications: bridgeGroup(IPC_ENDPOINTS.notifications, {
		getPreference: decodeNotificationPreference,
		setPreference: decodeNotificationPreference,
		test: decodeVoid,
		openSettings: decodeVoid,
		opened: decodeNotificationOpenedEvent,
		workflowOpened: decodeWorkflowNotificationOpenedEvent
	}),
	maintenance: bridgeGroup(IPC_ENDPOINTS.maintenance, {
		exportData: decodeExportResult,
		exportDiagnostics: decodeExportResult
	}),
	servers: {
		...serversGroup,
		list: async () => rememberActiveServer(await serversGroup.list()),
		select: async (serverId) => rememberActiveServer(await serversGroup.select(serverId)),
		reorder: async (input) => rememberActiveServer(await serversGroup.reorder(input)),
		setMuted: async (input) => rememberActiveServer(await serversGroup.setMuted(input)),
		setNotificationLevel: async (input) => rememberActiveServer(await serversGroup.setNotificationLevel(input)),
		join: async (input) => selectJoinedServer(await serversGroup.join(input)),
		login: async (input) => selectJoinedServer(await serversGroup.login(input)),
		onPresence: (listener, serverId) => serversGroup.onScopedPresence((scoped) => {
			if (scoped.serverId === (serverId ?? selectedServerId)) listener(scoped.snapshot);
		}),
		onDirectMessage: (listener) => serversGroup.onScopedDirectMessage((scoped) => {
			if (scoped.serverId === selectedServerId) listener(scoped.event);
		}),
		onDirectTyping: (listener) => serversGroup.onScopedDirectTyping((scoped) => {
			if (scoped.serverId === selectedServerId) listener(scoped.event);
		}),
		onEvent: (listener) => serversGroup.onEvent((servers) => listener(rememberActiveServer(servers)))
	},
	plugins: bridgeGroup(IPC_ENDPOINTS.plugins, {
		takePendingListing: decodePendingListing,
		openListing: dropInvalid(decodePendingListing)
	}),
	brain: bridgeGroup(IPC_ENDPOINTS.brain, { request: decodeBrainFromMain }),
	marketplace: bridgeGroup(IPC_ENDPOINTS.marketplace, {
		takePendingListing: decodePendingMarketplaceListing,
		openListing: dropInvalid(decodePendingMarketplaceListing)
	}),
	host: bridgeGroup(IPC_ENDPOINTS.host, {
		getStatus: decodeHostStatus,
		configure: decodeHostStatus,
		updateIdentity: decodeHostStatus,
		rotateIdentityKey: decodeHostStatus,
		getPresence: decodeTeamPresenceSnapshot,
		start: decodeHostStatus,
		stop: decodeHostStatus,
		recheckScreenRecording: decodeHostStatus,
		listMembers: decodeTeamMembers,
		updateMember: decodeTeamMember,
		removeMember: decodeVoid,
		listSessions: decodeTeamSessions,
		revokeSession: decodeVoid,
		getRemoteControlPolicy: decodeRemoteControlPolicy,
		setRemoteControlPolicy: decodeRemoteControlPolicy,
		stopRemoteControl: decodeHostStatus,
		listInvites: decodeTeamInvites,
		revokeInvite: decodeVoid,
		createInvite: decodeInviteSummary,
		event: decodeHostStatus
	}),
	events: bridgeGroup(IPC_ENDPOINTS.events, {
		getStatus: decodeEventStatus,
		listRoutines: decodeEventRoutines,
		saveRoutine: decodeSaveEventRoutineResult,
		deleteRoutine: decodeVoid,
		testRoutine: decodeVoid,
		rotateSecret: decodeWebhookSecret,
		setSecret: decodeVoid,
		giveSecretToAgent: decodeAgentWebhookSecret,
		sendTestEvent: decodeWebhookTestResult,
		listActivity: decodeEventActivity,
		listRoutineRuns: decodeEventRoutineRuns
	}),
	storage: bridgeGroup(IPC_ENDPOINTS.storage, {
		getUsage: decodeOptionalStorageUsage,
		getDisk: decodeOptionalStorageDisk,
		getMachineMetrics: decodeOptionalMachineMetrics,
		deleteFile: decodeVoid,
		clear: decodeVoid,
		openFile: decodeVoid,
		openLocation: decodeVoid,
		getLibraryFolders: decodeOptionalLibraryFoldersSnapshot,
		changeLibraryFolders: decodeLibraryFoldersSnapshot,
		getRemovableRuntimes: decodeRemovableRuntimes,
		removeRemovableRuntimes: decodeRemovableRuntimes
	}),
	remoteDesktop: bridgeGroup(IPC_ENDPOINTS.remoteDesktop, {
		checkSetup: decodeRemoteDesktopSetupFromMain,
		openSetup: decodeVoid,
		test: decodeRemoteDesktopTestFromMain,
		list: decodeRemoteDesktopSessions,
		connect: decodeRemoteDesktopConnectResult,
		selectDisplay: decodeVoid,
		disconnect: decodeVoid,
		event: decodeRemoteDesktopSessions
	})
};
electron.contextBridge.exposeInMainWorld("openbot", openbotApi);
