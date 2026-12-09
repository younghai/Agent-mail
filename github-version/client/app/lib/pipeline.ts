// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

// The words of the four steps, and what the server's answers mean to the person
// reading them. Nothing here reads the network or the build; the pages do that.

import type {
	AiCard,
	ApprovalStatus,
	CampaignOperation,
	GraphState,
	IntakeStatus,
	ListedState,
	StepAction,
	StepGroup,
	SyncResult,
} from "~/types/pipeline";

/** The order the steps are meant to be run in. */
export const STEP_ORDER: StepAction[] = ["summarize", "draft_reply", "check_request", "prepare_campaign"];
export const STEP_LABELS: Record<StepAction, string> = {
	summarize: "Summarize",
	draft_reply: "Draft Reply",
	check_request: "Check Request",
	prepare_campaign: "Prepare Campaign",
};
/** What each step gives the person reading, in their words. */
export const STEP_NOTES: Record<StepAction, string> = {
	summarize: "요약과 변경 Timeline",
	draft_reply: "검토용 답장 초안",
	check_request: "요청 분류·변경 사항·빠진 정보",
	prepare_campaign: "검토용 캠페인 초안",
};
export const STEP_GROUP_OF: Record<StepAction, StepGroup> = {
	summarize: "fast",
	draft_reply: "fast",
	check_request: "fast",
	prepare_campaign: "campaign",
};
export const GROUP_LABELS: Record<StepGroup, string> = {
	fast: "요약 · 답장 · 요청 확인",
	campaign: "캠페인 준비",
};

export type StepState = "empty" | "saved" | "stale" | "running" | "failed";
export const STEP_STATE_LABELS: Record<StepState, string> = {
	empty: "미실행",
	saved: "저장됨",
	stale: "갱신 필요",
	running: "진행 중",
	failed: "실패",
};

/** How a step stands for a conversation: answered as it stands now, answered before it changed, or not yet. */
export function stepState(
	action: StepAction,
	cards: { current: Partial<Record<StepAction, AiCard>>; history: AiCard[] },
	running: boolean,
	failed: boolean,
): StepState {
	if (running) return "running";
	if (failed) return "failed";
	if (cards.current[action]) return "saved";
	return cards.history.some((card) => card.action === action) ? "stale" : "empty";
}

/** The step whose card is shown when none was picked: the last one that has an answer. */
export function latestAnswered(cards: { current: Partial<Record<StepAction, AiCard>> }): StepAction | null {
	for (const action of [...STEP_ORDER].reverse()) if (cards.current[action]) return action;
	return null;
}

export const APPROVAL_LABELS: Record<ListedState, string> = {
	pending: "승인 대기",
	approved: "승인",
	rejected: "반려",
	superseded: "새 결과로 대체",
};
export const APPROVAL_ORDER: ListedState[] = ["pending", "approved", "rejected", "superseded"];
/** Kumo badge variants carry no "pending" colour; each state says its weight another way. */
export const APPROVAL_BADGE: Record<ListedState, "secondary" | "success" | "destructive" | "outline" | "warning"> = {
	pending: "warning",
	approved: "success",
	rejected: "destructive",
	superseded: "outline",
};

export const OPERATION_LABELS: Record<CampaignOperation, string> = {
	new: "새 캠페인",
	update: "캠페인 변경",
	terminate: "캠페인 종료",
	no_request: "요청 없음",
};

export const GRAPH_STATE_LABELS: Record<GraphState, string> = {
	not_configured: "연결 안 됨",
	incomplete: "설정 미완",
	invalid: "설정 오류",
	ready: "연결됨",
};

/** What to do about the state of the Outlook connection, in the operator's words. Secret names only, never values. */
export function graphStateNote(graph: IntakeStatus["graph"]): string {
	switch (graph.state) {
		case "ready":
			return `${graph.user}의 받은편지함을 Microsoft 365에서 읽습니다. 메일 본문은 대화를 열 때만 읽습니다.`;
		case "not_configured":
			return "Outlook 연결이 설정되지 않았습니다. Replit Secrets에 GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET을 추가하고 다시 배포해 주세요.";
		case "incomplete":
			return `설정이 완료되지 않았습니다. ${graph.missing.join(", ")} 값이 없습니다.`;
		case "invalid":
			return `${graph.invalid} 값이 허용 범위를 벗어났습니다. 배포 설정을 확인해 주세요.`;
	}
}

/** One sentence for what a read of the Inbox did. */
export function syncSummary(result: Pick<SyncResult, "status" | "pages" | "changed" | "reason">): string {
	switch (result.status) {
		case "completed":
			return result.changed > 0
				? `Outlook에서 메일 ${result.changed}건을 가져왔습니다.`
				: "새 메일이 없습니다. 받은편지함은 최신 상태입니다.";
		case "page_limit":
			return `아직 다 읽지 못했습니다(${result.pages}페이지, ${result.changed}건). 다시 누르면 이어서 읽습니다.`;
		case "resync_required":
			return result.reason === "cursor_expired"
				? "Outlook이 읽던 위치를 더는 기억하지 못합니다. 관리자가 “처음부터 다시 읽기”를 해야 합니다. 이미 가져온 메일과 저장된 결과는 그대로 있습니다."
				: "Outlook을 다시 읽을 수 없습니다. 관리자가 “처음부터 다시 읽기”를 해 주세요.";
		case "race_lost":
			return "다른 작업이 먼저 읽었습니다. 잠시 후 상태를 확인해 주세요.";
		default:
			return "읽지 못했습니다. 잠시 후 다시 시도해 주세요.";
	}
}

export const PERIOD_LABELS: Record<"day" | "week" | "month" | "configured", string> = {
	day: "오늘",
	week: "이번 주",
	month: "이번 달",
	configured: "최근 30일",
};

/** A moment as the reader's own clock writes it; a dash when there is none. */
export function formatMoment(value: string | null | undefined): string {
	if (!value) return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return String(value);
	return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function formatTokens(value: number | null | undefined): string {
	return value == null ? "미보고" : value.toLocaleString();
}

export function formatUsd(value: number | null | undefined): string {
	return value == null ? "—" : `$${value.toFixed(4)}`;
}

/** The reply a card proposes, as the paragraphs the composer edits. The text is the model's, so it is escaped first. */
export function replyAsHtml(text: string): string {
	const escape = (value: string) => value.replace(/[&<>"']/g, (character) => (
		{ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character
	));
	return text
		.split(/\n{2,}/)
		.map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, "<br>")}</p>`)
		.join("");
}

/** A campaign setting as readable lines: one value a line, lists one item a line. */
export function settingLines(setting: Record<string, string | number | boolean | null | string[]> | undefined): Array<[string, string]> {
	return Object.entries(setting ?? []).map(([key, value]) => [
		key,
		Array.isArray(value) ? value.join(", ") : value === null ? "—" : String(value),
	]);
}

export function isApprovalStatus(value: string): value is ApprovalStatus {
	return value === "pending" || value === "approved" || value === "rejected";
}
