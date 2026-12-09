// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/** Centralised query key factories for cache invalidation. */
export const queryKeys = {
	mailboxes: {
		all: ["mailboxes"] as const,
		detail: (id: string) => ["mailboxes", id] as const,
	},
	emails: {
		list: (mailboxId: string, params: Record<string, string>) =>
			["emails", mailboxId, params] as const,
		detail: (mailboxId: string, emailId: string) =>
			["emails", mailboxId, emailId] as const,
		thread: (mailboxId: string, threadId: string) =>
			["emails", mailboxId, "thread", threadId] as const,
	},
	folders: {
		list: (mailboxId: string) => ["folders", mailboxId] as const,
	},
	templates: {
		list: (mailboxId: string) => ["templates", mailboxId] as const,
	},
	search: {
		results: (mailboxId: string, query: string, page: number) =>
			["search", mailboxId, query, page] as const,
	},
	config: ["config"] as const,
	segments: {
		list: (mailboxId: string) => ["segments", mailboxId] as const,
	},
	sla: {
		metrics: (mailboxId: string, window: string) =>
			["sla", mailboxId, window] as const,
	},
	pipeline: {
		all: (mailboxId: string) => ["pipeline", mailboxId] as const,
		conversation: (mailboxId: string, threadId: string) =>
			["pipeline", mailboxId, "conversation", threadId] as const,
		approvals: (mailboxId: string, status: string, page: number) =>
			["pipeline", mailboxId, "approvals", status, page] as const,
		approval: (mailboxId: string, cardId: string) =>
			["pipeline", mailboxId, "approval", cardId] as const,
		report: (mailboxId: string, params: Record<string, string>) =>
			["pipeline", mailboxId, "report", params] as const,
		requestCards: (mailboxId: string, params: Record<string, string>) =>
			["pipeline", mailboxId, "request-cards", params] as const,
		usage: (mailboxId: string, params: Record<string, string>) =>
			["pipeline", mailboxId, "usage", params] as const,
		contacts: (mailboxId: string) => ["pipeline", mailboxId, "contacts"] as const,
		aiSettings: (mailboxId: string) => ["pipeline", mailboxId, "ai-settings"] as const,
		intake: (mailboxId: string) => ["pipeline", mailboxId, "intake"] as const,
	},
	session: ["auth", "session"] as const,
};
