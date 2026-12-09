// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

// What the server keeps of the four steps: one saved result per conversation,
// step, input and settings ("a card"), the conversation it was made from, the
// internal approval of it, and the figures the reports count.

import type { Email } from "./index";

export type StepAction = "summarize" | "draft_reply" | "check_request" | "prepare_campaign";
/** Summarize, Draft Reply and Check Request share one model choice; Prepare Campaign has its own. */
export type StepGroup = "fast" | "campaign";
export type CampaignOperation = "new" | "update" | "terminate" | "no_request";
export type ApprovalStatus = "pending" | "approved" | "rejected";
/** What a list shows: a stored decision, or a submission still waiting for a card a later result replaced. */
export type ListedState = ApprovalStatus | "superseded";
export type CardState = "running" | "done";

export interface AiProviderInfo {
	id: string;
	label: string;
	baseUrl: string;
	/** Name of the secret the key is read from. The key itself never reaches the browser. */
	keyEnv: string;
	defaultModel: string;
	configured: boolean;
}

export interface AiChoice {
	provider: string;
	/** Empty means the provider's preset model. */
	model: string;
}

export interface AiSettings {
	providers: AiProviderInfo[];
	selected: { fast: AiChoice | null; campaign: AiChoice | null };
	/** What a call would use: the mailbox's own choice, when that provider has a key. */
	effective: { fast: AiChoice | null; campaign: AiChoice | null };
	budget: {
		/** Null when no monthly limit is named. */
		limitUsd: number | null;
		spentUsd: number;
		/** Whether the model in use has prices to count with. Without them, spend stays at zero. */
		priced: { fast: boolean; campaign: boolean };
	};
}

export interface CardTimelineEntry {
	/** The message's own id at Microsoft (provider_message_id of the stored email). */
	messageId: string;
	date: string | null;
	receivedAt: string | null;
	sender: string;
	summary: string;
}

export interface CardEvidence {
	messageId: string;
	quote: string;
	/** False when the quote is not in the message it says it is from. */
	verified: boolean;
}

export interface CardTask {
	title: string;
	status: "draft";
	owner: string | null;
	dueAt: string | null;
	evidenceMessageIds: string[];
	/** False when no evidence message the card names is one the model was given. */
	verified: boolean;
}

export type CampaignSetting = string | number | boolean | null | string[];

export interface StepResult {
	action: StepAction;
	summary: string;
	timeline: CardTimelineEntry[];
	evidence: CardEvidence[];
	tasks: CardTask[];
	openQuestions: string[];
	/** Every result is review material: nothing is sent, published or deployed because of it. */
	draftOnly: true;

	decisions?: string[];
	nextActions?: string[];

	replySubject?: string;
	replyBody?: string;
	requiresHumanReview?: boolean;
	tone?: string;
	questionsAsked?: string[];
	confidence?: number | null;

	isRequest?: boolean;
	category?: string;
	changes?: string[];
	requestType?: string;
	campaignType?: string;
	trigger?: string;
	targetUrls?: string[];
	targetSegment?: string;
	urgency?: string;
	keyDates?: string[];
	stakeholders?: string[];
	missingInfo?: string[];

	operation?: CampaignOperation;
	campaignName?: string;
	objective?: string;
	brief?: string;
	html?: string;
	css?: string;
	javascript?: string;
	trigger_settings?: Record<string, CampaignSetting>;
	segment_settings?: Record<string, CampaignSetting>;
	goal_settings?: Record<string, CampaignSetting>;
	deploymentStatus?: "not_deployed";
}

export interface CardReview {
	state: "in_progress" | "reviewed";
	owner: string;
	version: number;
	updatedAt: string;
}

export interface CardApproval {
	status: ApprovalStatus;
	submittedBy: string;
	submittedEmail: string;
	submittedAt: string | null;
	decidedBy: string | null;
	decidedEmail: string | null;
	decidedAt: string | null;
	/** A rejection says why. */
	reason: string | null;
}

export interface AiCard {
	id: string;
	threadId: string;
	/** The conversation's latest stored message; the page opens the conversation through it. */
	emailId: string | null;
	action: StepAction;
	actionLabel: string;
	state: CardState;
	generatedAt: string;
	actorEmail: string;
	subject: string;
	contactDomain: string;
	provider: string;
	model: string;
	configuredModel: string;
	usage: { inputTokens: number | null; outputTokens: number | null };
	costUsd: number;
	sourceCoverage: {
		complete: boolean;
		includedMessages: number;
		fetchedAt: string;
		nextCursorAvailable: boolean;
		truncationReason: string | null;
	} | null;
	isRequest: boolean | null;
	operation: CampaignOperation | null;
	summary: string;
	taskTitles: string[];
	result: StepResult;
	inputFingerprint: string;
	settingsFingerprint: string;
	review: CardReview | null;
	approval: CardApproval | null;
	listedState: ListedState | null;
	/** It is a request that was found in the mail, or campaign review material: it can be sent up. */
	eligible: boolean;
	/** No later card answers the same step from another conversation. */
	current: boolean;
	/** It was made from the conversation and settings as they stand now. */
	matches: boolean;
}

export interface ConversationCards {
	configured: { fast: boolean; campaign: boolean };
	current: Partial<Record<StepAction, AiCard>>;
	history: AiCard[];
	complete: boolean;
}

export interface ConversationState {
	thread: {
		id: string;
		subject: string;
		fetchedAt: string;
		complete: boolean;
		truncationReason: string | null;
	};
	messages: Email[];
	cards: ConversationCards;
}

export interface OutlookAttachment {
	id: string;
	name: string;
	contentType: string;
	size: number;
	isInline: boolean;
	/** False for an attached contact or event: only a file can be downloaded. */
	isFile: boolean;
}

export type GraphState = "not_configured" | "incomplete" | "invalid" | "ready";

export interface IntakeStatus {
	graph: {
		state: GraphState;
		missing: string[];
		invalid: string | null;
		bootstrapDays: number | null;
		user: string;
		/** Null when mail is not read on a schedule. */
		scheduleMinutes: number | null;
	};
	syncing: boolean;
	last: {
		state: string;
		status: string;
		pages: number;
		changed: number;
		generation: number;
		runs: number;
		reason: string | null;
		at: string;
		error: string;
	} | null;
	intake: {
		generation: number;
		updatedAt: string;
		bootstrapAfter: string;
		complete: boolean;
		indexed: number;
		desyncReason: string | null;
	} | null;
}

export interface SyncResult {
	state: string;
	status: string;
	pages: number;
	changed: number;
	generation: number;
	runs: number;
	reason: string | null;
	at: string;
	error: string;
	intake: IntakeStatus["intake"];
}

export type ReportPeriod = "day" | "week" | "month" | "configured";

export interface ReportRange {
	day: string;
	period: ReportPeriod;
	start: string;
	end: string;
}

export interface UsageGroup {
	action: StepAction;
	actionLabel: string;
	provider: string;
	model: string;
	cards: number;
	threads: number;
	/** Null when the provider reported no tokens. */
	input: number | null;
	output: number | null;
	unknown: number;
}

export interface AiReport {
	range: ReportRange;
	savedResults: number;
	byAction: Array<{ action: StepAction; cards: number; threads: number }>;
	categories: Array<{ category: string; cards: number }>;
	approvals: Array<{ status: ListedState; label: string; count: number }>;
	usage: UsageGroup[];
	entries: { items: AiCard[]; more: boolean; page: number };
}

export interface ApprovalDetail {
	card: AiCard;
	messages: Email[];
	canSubmit: boolean;
	canDecide: boolean;
}

export interface SessionInfo {
	authenticated: boolean;
	configured: boolean;
	approverConfigured: boolean;
	/** Which of the two logins this session is. Null for the Cloudflare build, which has no login. */
	login: "admin" | "approver" | null;
}
