import type { AdminTaskStatus } from "~/types";

export const STATUS_LABELS: Record<AdminTaskStatus, string> = {
	new: "New",
	triaged: "Triaged",
	assigned: "Assigned",
	in_progress: "In progress",
	waiting_client: "Waiting client",
	waiting_internal: "Waiting internal",
	done: "Done",
	closed: "Closed",
	blocked: "Blocked",
};

export const OPERATION_SECTIONS = [
	{
		key: "requests",
		label: "Requests",
		hash: "requests",
		title: "Requests",
		description: "Customer requests, issues, needs-reply mail, blockers, and waiting-client work.",
	},
	{
		key: "tasks",
		label: "Tasks",
		hash: "tasks",
		title: "Tasks",
		description: "Filter, update status, adjust completion, and export task/report data.",
	},
	{
		key: "clients",
		label: "Clients",
		hash: "clients",
		title: "Clients",
		description: "Client profiles, owners, notes, task counts, completion rates, and client creation.",
	},
	{
		key: "timeline",
		label: "Timeline",
		hash: "timeline",
		title: "Daily / weekly timeline dashboard",
		description: "Bar and line charts for daily operations and weekly task progress.",
	},
	{
		key: "draft-review",
		label: "Draft Review",
		hash: "draft-review",
		title: "Draft Review",
		description: "AI/user drafts waiting for review plus source emails that need a reply.",
	},
	{
		key: "ai-agents",
		label: "AI Agents",
		hash: "ai-agents",
		title: "AI Agents",
		description: "AI agent calls, token usage, chat hits, cost, errors, blocked calls, and limits.",
	},
	{
		key: "reports",
		label: "Reports",
		hash: "reports",
		title: "Mail volume by day / Request status",
		description: "Open this section to inspect mail volume and request state distribution.",
	},
] as const;

export type OperationSectionKey = (typeof OPERATION_SECTIONS)[number]["key"];

/** The sections of the build that works customer mail by the four steps, in the order the work goes: see it, check it, decide it, count it. */
export const PIPELINE_SECTIONS = [
	{
		key: "dashboard",
		label: "대시보드",
		hash: "dashboard",
		title: "대시보드",
		description: "이 기간에 저장된 결과, 승인 상태, 사용량과 최근 요청·캠페인.",
	},
	{
		key: "requests",
		label: "요청",
		hash: "requests",
		title: "요청",
		description: "Check Request로 확인된 고객 요청을 분류별로. 제목을 누르면 대화가 열립니다.",
	},
	{
		key: "campaigns",
		label: "캠페인",
		hash: "campaigns",
		title: "캠페인 검토 자료",
		description: "Prepare Campaign 결과(새 캠페인·변경·종료). 미리보기와 JSON은 검토용이며 배포되지 않습니다.",
	},
	{
		key: "approvals",
		label: "내부 승인",
		hash: "approvals",
		title: "내부 승인",
		description: "상신된 결과를 다른 승인권자가 승인하거나 사유를 적어 반려합니다. 결정은 한 번만 기록됩니다.",
	},
	{
		key: "reports",
		label: "리포트 · 사용량",
		hash: "reports",
		title: "리포트 · 사용량",
		description: "기간별 저장 결과, 요청 분류, 승인 상태와 단계·모델별 토큰 사용량.",
	},
	{
		key: "clients",
		label: "고객",
		hash: "clients",
		title: "고객",
		description: "고객 도메인별로 정리된 대화와 고객 정보.",
	},
	{
		key: "tasks",
		label: "작업",
		hash: "tasks",
		title: "작업",
		description: "요청 카드와 할 일의 상태를 갱신하고 리포트를 내보냅니다.",
	},
] as const;

export type PipelineSectionKey = (typeof PIPELINE_SECTIONS)[number]["key"];

export function getPipelineSection(key: PipelineSectionKey) {
	return PIPELINE_SECTIONS.find((section) => section.key === key)!;
}

export function getOperationSection(key: OperationSectionKey) {
	return OPERATION_SECTIONS.find((section) => section.key === key)!;
}
