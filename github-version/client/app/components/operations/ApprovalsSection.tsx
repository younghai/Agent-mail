// Internal approval of saved results: one version of a Check Request or Prepare
// Campaign result, sent up by the person who made it and decided by someone
// else. A decision records that the result was reviewed; nothing is sent,
// published or changed anywhere because of it.
import { Badge, Banner, Button, Empty, Loader, Tabs, Textarea, useKumoToastManager } from "@cloudflare/kumo";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import StepCard from "~/components/request-steps/StepCard";
import { APPROVAL_BADGE, APPROVAL_LABELS, APPROVAL_ORDER, formatMoment } from "~/lib/pipeline";
import { conversationUrl } from "~/lib/utils";
import { useApprovals, useApprovalDetail, useCardActions, useSession } from "~/queries/pipeline";
import { queryKeys } from "~/queries/keys";
import { useMailbox } from "~/queries/mailboxes";
import api from "~/services/api";
import type { ApprovalDetail, AiCard, ListedState } from "~/types/pipeline";

interface ApprovalsSectionProps {
	mailboxId: string;
	settingsHref: string;
	inboxHref: string;
}

function SubmittedLine({ card }: { card: AiCard }) {
	const approval = card.approval;
	if (!approval) return null;
	return (
		<span className="text-xs text-kumo-subtle">
			{approval.submittedEmail === "inbox-admin@replit.local" ? "관리자" : approval.submittedEmail} · {formatMoment(approval.submittedAt)} 상신
			{approval.decidedAt ? ` · ${approval.decidedEmail === "inbox-approver@replit.local" ? "승인권자" : approval.decidedEmail} ${formatMoment(approval.decidedAt)} 결정` : ""}
		</span>
	);
}

function DecisionBox({ detail, mailboxId }: { detail: ApprovalDetail; mailboxId: string }) {
	const toastManager = useKumoToastManager();
	const actions = useCardActions(mailboxId);
	const [reason, setReason] = useState("");
	const [error, setError] = useState("");
	const card = detail.card;

	if (card.listedState !== "pending") return null;
	if (!detail.canDecide) {
		return <p className="rounded-lg bg-kumo-recessed px-3 py-2 text-sm text-kumo-subtle">내가 상신한 건은 결정할 수 없습니다. 다른 승인권자가 결정합니다.</p>;
	}
	const decide = async (decision: "approved" | "rejected") => {
		setError("");
		if (decision === "rejected" && !reason.trim()) {
			setError("반려할 때는 사유를 적어 주세요. 상신한 담당자가 사유를 보게 됩니다.");
			return;
		}
		try {
			await actions.decide(card.id, decision, reason.trim());
			setReason("");
			toastManager.add({ title: decision === "approved" ? "승인했습니다." : "반렸습니다. 사유가 함께 기록되었습니다." });
		} catch (err) {
			setError(err instanceof Error ? err.message : "결정을 저장하지 못했습니다. 다시 시도해 주세요.");
		}
	};

	return (
		<form
			className="space-y-3 rounded-xl border border-kumo-line bg-kumo-recessed p-4"
			onSubmit={(event) => { event.preventDefault(); void decide("rejected"); }}
		>
			<div>
				<p className="text-sm font-medium text-kumo-default">결정하기</p>
				<p className="mt-0.5 text-xs leading-5 text-kumo-subtle">승인은 이 버전의 결과가 검토되었음을 기록합니다. 메일을 보내거나 캠페인을 실행하지 않습니다. 결정은 한 번만 할 수 있습니다.</p>
			</div>
			<Textarea
				label="반려 사유"
				value={reason}
				onChange={(event) => setReason(event.target.value)}
				placeholder="반려할 때만 필요합니다. 확인해야 할 점을 적어 주세요."
				maxLength={1200}
			/>
			{error && <Banner variant="error" text={error} />}
			<div className="flex flex-wrap gap-2">
				<Button variant="primary" loading={actions.pending} onClick={() => void decide("approved")}>승인</Button>
				<Button type="submit" variant="secondary" loading={actions.pending}>반려</Button>
			</div>
		</form>
	);
}

export default function ApprovalsSection({ mailboxId, settingsHref, inboxHref }: ApprovalsSectionProps) {
	const [status, setStatus] = useState<ListedState>("pending");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const list = useApprovals(mailboxId, status);
	const detail = useApprovalDetail(mailboxId, selectedId);
	const session = useSession();
	const { data: mailbox } = useMailbox(mailboxId);
	// How many submissions stand in each state, for the tabs.
	const counts = useQueries({
		queries: APPROVAL_ORDER.map((value) => ({
			queryKey: queryKeys.pipeline.approvals(mailboxId, value, 0),
			queryFn: () => api.listApprovals(mailboxId, value, 0),
		})),
	});
	const countOf = (value: ListedState) => {
		const found = counts[APPROVAL_ORDER.indexOf(value)];
		return found?.data ? (found.data.more ? "50+" : String(found.data.items.length)) : "";
	};

	const show = (id: string) => setSelectedId((current) => (current === id ? null : id));
	const jump = (providerMessageId: string) => {
		document.getElementById(`approval-message-${providerMessageId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
	};
	const card = detail.data?.card;
	const messages = detail.data?.messages ?? [];
	const own = mailbox?.email?.toLowerCase();

	return (
		<div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
			<div className="min-w-0 space-y-3">
				<Tabs
					variant="underline"
					value={status}
					onValueChange={(value) => { setStatus(value as ListedState); setSelectedId(null); }}
					tabs={APPROVAL_ORDER.map((value) => ({ value, label: `${APPROVAL_LABELS[value]}${countOf(value) ? ` ${countOf(value)}` : ""}` }))}
				/>
				{session.data?.login === "admin" && !session.data.approverConfigured && (
					<Banner
						variant="alert"
						title="승인권자 로그인이 아직 없습니다."
						description="상신한 건은 상신한 사람이 결정할 수 없습니다. 승인권자 비밀번호를 설정해야 다른 사람이 승인·반려할 수 있습니다."
						action={<Link to={settingsHref} className="text-kumo-brand hover:underline">설정에서 안내 보기</Link>}
					/>
				)}
				{list.isPending ? (
					<p className="flex items-center gap-2 py-4 text-sm text-kumo-subtle" role="status"><Loader size="sm" /> 불러오는 중…</p>
				) : list.error ? (
					<Banner variant="error" title="목록을 불러오지 못했습니다." description={list.error instanceof Error ? list.error.message : ""} />
				) : list.data.items.length === 0 ? (
					<Empty
						size="sm"
						title={status === "pending" ? "승인 대기 중인 결과가 없습니다" : `${APPROVAL_LABELS[status]} 건이 없습니다`}
						description="담당자가 대화에서 Check Request 또는 Prepare Campaign 결과를 “내부 승인에 상신”하면 여기에 표시됩니다."
						contents={<Link to={inboxHref} className="rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline hover:bg-kumo-tint">받은편지함 열기</Link>}
					/>
				) : (
					<ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line">
						{list.data.items.map((item) => (
							<li key={item.id}>
								<button
									type="button"
									onClick={() => show(item.id)}
									aria-pressed={selectedId === item.id}
									className={`w-full cursor-pointer px-4 py-3 text-left transition-colors ${selectedId === item.id ? "bg-kumo-tint" : "hover:bg-kumo-tint"}`}
								>
									<div className="flex flex-wrap items-center gap-2">
										<Badge variant="secondary">{item.actionLabel}</Badge>
										{item.listedState && <Badge variant={APPROVAL_BADGE[item.listedState]}>{APPROVAL_LABELS[item.listedState]}</Badge>}
										<span className="text-xs text-kumo-subtle">{item.contactDomain || "—"}</span>
									</div>
									<div className="mt-1 break-words text-sm font-medium text-kumo-default">{item.subject || "(제목 없음)"}</div>
									<SubmittedLine card={item} />
								</button>
							</li>
						))}
					</ul>
				)}
				{list.data?.more && <p className="text-xs text-kumo-subtle">처음 50건만 보여 줍니다.</p>}
			</div>

			<div className="min-w-0 space-y-4">
				{!selectedId && (
					<Empty size="sm" title="상신 건을 선택하세요" description="목록에서 선택하면 결과와 원문 대화가 여기에 표시되고, 승인권자라면 결정할 수 있습니다." />
				)}
				{selectedId && detail.isPending && <p className="flex items-center gap-2 py-4 text-sm text-kumo-subtle" role="status"><Loader size="sm" /> 불러오는 중…</p>}
				{selectedId && detail.error && (
					<Banner variant="error" title="상신 건을 불러오지 못했습니다." description={detail.error instanceof Error ? detail.error.message : ""} />
				)}
				{card && (
					<>
						<header className="space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<h3 className="text-base font-semibold text-kumo-default">{card.subject || "(제목 없음)"}</h3>
								{card.listedState && <Badge variant={APPROVAL_BADGE[card.listedState]}>{APPROVAL_LABELS[card.listedState]}</Badge>}
							</div>
							<p className="text-xs text-kumo-subtle"><SubmittedLine card={card} /></p>
						</header>
						{card.listedState === "superseded" && (
							<Banner
								variant="alert"
								title="더 최근에 저장된 결과가 있어 이 버전은 읽기 전용입니다."
								description="상신 기록은 그대로 남아 있습니다. 최신 결과에서 다시 상신해 주세요."
								action={card.emailId ? (
									<Link to={conversationUrl(mailboxId, card.emailId)} className="text-kumo-brand hover:underline">대화에서 최신 결과 보기</Link>
								) : undefined}
							/>
						)}
						{card.listedState === "rejected" && card.approval?.reason && (
							<p className="rounded-lg bg-kumo-recessed px-3 py-2 text-sm leading-6 text-kumo-default">반려 사유: {card.approval.reason}</p>
						)}
						<div className="max-h-[32dvh] overflow-y-auto overscroll-contain rounded-xl border border-kumo-line bg-kumo-base p-4">
							<StepCard mailboxId={mailboxId} card={card} editable={false} onJump={jump} />
						</div>
						{messages.length > 0 && (
							<details className="rounded-xl border border-kumo-line bg-kumo-base" open>
								<summary className="cursor-pointer px-4 py-3 text-sm font-medium text-kumo-default">원문 대화 {messages.length}개</summary>
								<ol className="divide-y divide-kumo-line border-t border-kumo-line">
									{messages.map((message) => (
										<li
											key={message.id}
											id={`approval-message-${message.provider_message_id}`}
											className="scroll-mt-24 px-4 py-3 text-sm"
										>
											<div className="text-xs text-kumo-subtle">
												{message.sender_name || message.sender} · {formatMoment(message.date)}
												{own && message.sender.toLowerCase() === own ? " · 보낸 메일" : ""}
											</div>
											<p className="mt-1 whitespace-pre-wrap break-words leading-6 text-kumo-default">{message.body_text || message.body || message.snippet || ""}</p>
										</li>
									))}
								</ol>
							</details>
						)}
						<DecisionBox detail={detail.data!} mailboxId={mailboxId} />
					</>
				)}
			</div>
		</div>
	);
}
