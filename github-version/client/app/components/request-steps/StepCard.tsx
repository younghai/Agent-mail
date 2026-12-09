// One saved result of a step, as the person working on the conversation reads it:
// what it says, which messages it says it from, the to-dos it gives, and where
// it stands on the way to a decision. It is review material: nothing here sends,
// publishes or deploys anything.
import { Badge, Banner, Button, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowSquareOutIcon, DownloadSimpleIcon, PlusIcon, QuotesIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import { APPROVAL_BADGE, APPROVAL_LABELS, OPERATION_LABELS, formatMoment, formatTokens, settingLines } from "~/lib/pipeline";
import { getCardJsonUrl, getCardOutputUrl } from "~/lib/utils";
import { useCardActions } from "~/queries/pipeline";
import type { AiCard } from "~/types/pipeline";

const heading = "text-xs font-semibold uppercase tracking-wide text-kumo-subtle";
const list = "space-y-1.5 text-sm leading-6 text-kumo-default";

// An address the browser opens or downloads itself, drawn like a button.
const buttonLink = "inline-flex items-center gap-1.5 rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-tint";

function DownloadLink({ href, icon, children }: { href: string; icon: React.ReactNode; children: React.ReactNode }) {
	return <a href={href} target="_blank" rel="noopener noreferrer" className={buttonLink}>{icon}{children}</a>;
}

// The two service logins are roles, not people.
function actorName(email: string | null | undefined): string {
	if (!email) return "—";
	if (email === "inbox-admin@replit.local") return "관리자";
	if (email === "inbox-approver@replit.local") return "승인권자";
	return email;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section className="space-y-2">
			<h4 className={heading}>{title}</h4>
			{children}
		</section>
	);
}

function Facts({ rows }: { rows: Array<[string, React.ReactNode]> }) {
	if (rows.length === 0) return null;
	return (
		<dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
			{rows.map(([term, detail]) => (
				<div key={term} className="flex min-w-0 gap-2">
					<dt className="w-24 shrink-0 text-kumo-subtle">{term}</dt>
					<dd className="min-w-0 break-words text-kumo-default">{detail}</dd>
				</div>
			))}
		</dl>
	);
}

function Bullets({ items }: { items: string[] | undefined }) {
	if (!items?.length) return <p className="text-sm text-kumo-subtle">없음</p>;
	return (
		<ul className={`${list} list-disc pl-5`}>
			{items.map((item) => <li key={item}>{item}</li>)}
		</ul>
	);
}

function Quote({
	quote,
	verified,
	onJump,
}: {
	quote: string;
	verified: boolean;
	onJump?: () => void;
}) {
	return (
		<blockquote className="border-l-2 border-kumo-line pl-3 text-sm leading-6 text-kumo-default">
			<p className="whitespace-pre-wrap break-words">“{quote}”</p>
			<div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
				{!verified && <Badge variant="warning">원문에서 확인되지 않음</Badge>}
				{onJump && (
						<button type="button" onClick={onJump} className="inline-flex min-h-6 items-center cursor-pointer bg-transparent border-0 p-0 text-kumo-brand hover:underline">
						원문 보기
					</button>
				)}
			</div>
		</blockquote>
	);
}

interface StepCardProps {
	mailboxId: string;
	card: AiCard;
	/** Whether this login may send the result up, add its to-dos and mark it reviewed. */
	editable: boolean;
	/** Scrolls the conversation to the message a line cites, when the conversation is on screen. */
	onJump?: (providerMessageId: string) => void;
	/** Starts a reply in the composer with the card's draft. */
	onUseReply?: (card: AiCard) => void;
	/** Where the internal approvals of this mailbox are listed. */
	approvalsHref?: string;
}

export default function StepCard({ mailboxId, card, editable, onJump, onUseReply, approvalsHref }: StepCardProps) {
	const toastManager = useKumoToastManager();
	const actions = useCardActions(mailboxId);
	const result = card.result;
	const jump = (messageId: string) => (onJump ? () => onJump(messageId) : undefined);
	const fail = (error: unknown) => toastManager.add({
		title: error instanceof Error ? error.message : "저장하지 못했습니다. 다시 시도해 주세요.",
		variant: "error",
	});
	const run = async (work: () => Promise<unknown>, done: string) => {
		try {
			await work();
			if (done) toastManager.add({ title: done });
		} catch (error) {
			fail(error);
		}
	};

	const isCampaign = card.action === "prepare_campaign";
	const isRequest = card.action === "check_request";
	const campaignName = result.campaignName || card.subject;

	return (
		<article className="space-y-5" aria-label={`${card.actionLabel} 결과`}>
			<header className="space-y-1">
				<div className="flex flex-wrap items-center gap-2">
					<h3 className="text-base font-semibold text-kumo-default">{card.actionLabel}</h3>
					{!card.current && <Badge variant="outline">이전 버전 결과</Badge>}
				</div>
				<p className="text-xs text-kumo-subtle">
					{formatMoment(card.generatedAt)} 저장 · {card.model || card.configuredModel} · 입력 {formatTokens(card.usage.inputTokens)} / 출력 {formatTokens(card.usage.outputTokens)} 토큰
				</p>
			</header>

			<Section title="요약">
				<p className="whitespace-pre-wrap text-sm leading-6 text-kumo-default">{result.summary}</p>
			</Section>

			<Section title="변경 Timeline">
				{result.timeline.length === 0 ? (
					<p className="text-sm text-kumo-subtle">기록된 변경이 없습니다.</p>
				) : (
					<ol className="relative space-y-3 border-l border-kumo-line pl-4">
						{result.timeline.map((entry) => (
							<li key={`${entry.messageId}-${entry.summary}`} className="relative">
								<span className="absolute -left-[21px] top-2 h-2.5 w-2.5 rounded-full border-2 border-kumo-brand bg-kumo-base" aria-hidden="true" />
								<div className="text-xs text-kumo-subtle">{formatMoment(entry.receivedAt ?? entry.date)} · {entry.sender || "—"}</div>
								<div className="text-sm leading-6 text-kumo-default">{entry.summary}</div>
								{jump(entry.messageId) && (
										<button type="button" onClick={jump(entry.messageId)} className="inline-flex min-h-6 items-center cursor-pointer bg-transparent border-0 p-0 text-xs text-kumo-brand hover:underline">
										해당 메일 보기
									</button>
								)}
							</li>
						))}
					</ol>
				)}
			</Section>

			<Section title="원문 근거">
				<div className="space-y-3">
					{result.evidence.length === 0 && <p className="text-sm text-kumo-subtle">인용된 원문이 없습니다.</p>}
					{result.evidence.map((item, index) => (
						<Quote key={`${item.messageId}-${index}`} quote={item.quote} verified={item.verified} onJump={jump(item.messageId)} />
					))}
				</div>
				{result.evidence.some((item) => !item.verified) && (
					<p className="text-xs text-kumo-subtle">표시된 인용은 그 메일 원문에서 찾지 못한 문장입니다. 원문을 직접 확인해 주세요.</p>
				)}
			</Section>

			{card.action === "summarize" && (
				<div className="grid gap-5 md:grid-cols-2">
					<Section title="결정된 사항"><Bullets items={result.decisions} /></Section>
					<Section title="다음에 할 일"><Bullets items={result.nextActions} /></Section>
				</div>
			)}

			{card.action === "draft_reply" && (
				<Section title="답장 초안">
					<div className="space-y-3">
						<Facts rows={[
							["제목", result.replySubject],
							["어조", result.tone || "—"],
							["신뢰도", result.confidence == null ? "—" : `${Math.round(result.confidence * 100)}%`],
						]} />
						<div className="whitespace-pre-wrap rounded-xl border border-kumo-line bg-kumo-recessed p-3 text-sm leading-6 text-kumo-default">
							{result.replyBody}
						</div>
						{result.questionsAsked?.length ? (
							<div>
								<h4 className={`${heading} mb-2`}>고객에게 확인할 질문</h4>
								<Bullets items={result.questionsAsked} />
							</div>
						) : null}
						<Banner
							variant="default"
							title="사람이 검토해야 하는 초안입니다."
							description="확정되지 않은 일정이나 조건이 있는지 확인한 뒤 다듬어 주세요. 이 초안은 어디에도 발송되지 않습니다."
							action={onUseReply ? (
								<Button size="sm" variant="secondary" onClick={() => onUseReply(card)}>
									이 초안으로 답장 작성
								</Button>
							) : undefined}
						/>
					</div>
				</Section>
			)}

			{isRequest && (
				<Section title="요청 확인">
					<div className="space-y-3">
						<div className="flex flex-wrap items-center gap-2">
							<Badge variant={result.isRequest ? "success" : "secondary"}>
								{result.isRequest ? "업무 요청" : "업무 요청 아님"}
							</Badge>
							{result.isRequest && <Badge variant="outline">{result.category}</Badge>}
							{result.urgency && <span className="text-xs text-kumo-subtle">긴급도 {result.urgency}</span>}
						</div>
						{result.isRequest ? (
							<>
								<Facts rows={[
									["요청 종류", result.requestType],
									["캠페인", result.campaignType],
									["노출 조건", result.trigger],
									["대상 고객", result.targetSegment],
									["핵심 날짜", result.keyDates?.join(", ")],
									["관계자", result.stakeholders?.join(", ")],
									["대상 URL", result.targetUrls?.length ? (
										<ul className="space-y-0.5">
											{result.targetUrls.map((url) => (
												<li key={url}><a href={url} target="_blank" rel="noopener noreferrer" className="break-all text-kumo-brand hover:underline">{url}</a></li>
											))}
										</ul>
									) : "—"],
								]} />
								<div>
									<h4 className={`${heading} mb-2`}>고객이 바꾸거나 추가한 요청</h4>
									<Bullets items={result.changes} />
								</div>
								<div>
									<h4 className={`${heading} mb-2`}>아직 없는 정보</h4>
									<Bullets items={result.missingInfo} />
								</div>
							</>
						) : (
							<p className="text-sm leading-6 text-kumo-subtle">
								참고·광고·일반 안내로 보입니다. 요청을 처리할 필요가 없다고 판단되면 내부 승인 대상이 아닙니다.
							</p>
						)}
					</div>
				</Section>
			)}

			{isCampaign && (
				<Section title="캠페인 검토 자료">
					<div className="space-y-3">
						<div className="flex flex-wrap items-center gap-2">
							<Badge variant={result.operation === "no_request" ? "secondary" : "info"}>{OPERATION_LABELS[result.operation ?? "no_request"]}</Badge>
							<span className="text-xs text-kumo-subtle">배포되지 않은 검토 자료입니다</span>
						</div>
						{result.operation === "no_request" ? (
							<p className="text-sm leading-6 text-kumo-subtle">메일에 캠페인으로 준비할 요청이 없습니다.</p>
						) : (
							<>
								<Facts rows={[["이름", campaignName], ["목표", result.objective]]} />
								<div className="whitespace-pre-wrap rounded-xl border border-kumo-line bg-kumo-recessed p-3 text-sm leading-6 text-kumo-default">
									{result.brief || "브리프가 없습니다."}
								</div>
								{(["trigger_settings", "segment_settings", "goal_settings"] as const).map((key) => (
									<details key={key} className="rounded-lg border border-kumo-line p-3">
										<summary className="cursor-pointer text-sm font-medium text-kumo-default">
											{{ trigger_settings: "노출 조건", segment_settings: "대상 설정", goal_settings: "목표 설정" }[key]}
										</summary>
										<dl className="mt-2 space-y-1 text-sm">
											{settingLines(result[key]).map(([name, value]) => (
												<div key={name} className="flex gap-2"><dt className="w-32 shrink-0 break-words text-kumo-subtle">{name}</dt><dd className="min-w-0 break-words text-kumo-default">{value}</dd></div>
											))}
										</dl>
									</details>
								))}
								<div className="flex flex-wrap gap-2">
									{result.html && (
										<DownloadLink href={getCardOutputUrl(mailboxId, card.id)} icon={<ArrowSquareOutIcon size={14} />}>미리보기 열기</DownloadLink>
									)}
									<DownloadLink href={getCardJsonUrl(mailboxId, card.id)} icon={<DownloadSimpleIcon size={14} />}>JSON 내려받기</DownloadLink>
								</div>
								<p className="text-xs text-kumo-subtle">미리보기는 저장된 HTML과 CSS만 보여 주며 스크립트는 실행되지 않습니다. 페이지와 JSON에는 스크립트 초안이 그대로 담겨 있습니다.</p>
							</>
						)}
					</div>
				</Section>
			)}

			<Section title="담당자 할 일">
				{result.tasks.length === 0 ? (
					<p className="text-sm text-kumo-subtle">이 결과가 제안하는 할 일이 없습니다.</p>
				) : (
					<ul className="divide-y divide-kumo-line rounded-xl border border-kumo-line">
						{result.tasks.map((task, index) => (
							<li key={`${task.title}-${index}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
								<div className="min-w-0 flex-1">
									<div className="break-words text-kumo-default">{task.title}</div>
									<div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-kumo-subtle">
										<span>{task.owner ? `담당 ${task.owner}` : "담당자 미정"}{task.dueAt ? ` · ${formatMoment(task.dueAt)}` : ""}</span>
										{task.evidenceMessageIds.map((id, at) => jump(id) ? (
												<button key={id} type="button" onClick={jump(id)} className="inline-flex min-h-6 items-center cursor-pointer bg-transparent border-0 p-0 text-kumo-brand hover:underline">
												근거 메시지 {at + 1} 보기
											</button>
										) : null)}
									</div>
								</div>
								{editable && (
									<Button
										size="sm"
										variant="secondary"
										icon={<PlusIcon size={14} />}
										loading={actions.pending}
										onClick={() => void run(() => actions.addTodo(card, index), "요청 카드 아래에 할 일로 추가했습니다.")}
									>
										할 일로 추가
									</Button>
								)}
							</li>
						))}
					</ul>
				)}
			</Section>

			{result.openQuestions.length > 0 && (
				<Section title="확인할 사항"><Bullets items={result.openQuestions} /></Section>
			)}

			{(isRequest || isCampaign) && (
				<Section title="검토와 내부 승인">
					<ApprovalAndReview card={card} editable={editable} actions={actions} approvalsHref={approvalsHref} fail={fail} />
				</Section>
			)}

			<p className="flex items-start gap-1.5 text-xs text-kumo-subtle">
				<QuotesIcon size={14} className="mt-0.5 shrink-0" />
				모든 결과는 검토 자료입니다. 메일을 보내거나 캠페인을 실행하지 않습니다.
			</p>
		</article>
	);
}

function ApprovalAndReview({
	card,
	editable,
	actions,
	approvalsHref,
	fail,
}: {
	card: AiCard;
	editable: boolean;
	actions: ReturnType<typeof useCardActions>;
	approvalsHref?: string;
	fail: (error: unknown) => void;
}) {
	const toastManager = useKumoToastManager();
	const approval = card.approval;
	const review = card.review;

	const reviewLine = () => {
		if (!review) {
			return editable && card.eligible ? (
				<Button size="sm" variant="secondary" loading={actions.pending} onClick={() => void actions.takeReview(card).catch(fail)}>검토 인수</Button>
			) : <span className="text-sm text-kumo-subtle">아직 검토하지 않았습니다.</span>;
		}
		return (
			<div className="flex flex-wrap items-center gap-2 text-sm">
				<Badge variant={review.state === "reviewed" ? "success" : "info"}>
					{review.state === "reviewed" ? "검토 완료" : "검토 중"}
				</Badge>
				<span className="text-kumo-subtle">{actorName(review.owner)}</span>
				{review.state === "in_progress" && editable && (
					<Button size="sm" variant="ghost" loading={actions.pending} onClick={() => void actions.finishReview(card).catch(fail)}>검토 완료</Button>
				)}
			</div>
		);
	};

	const approvalLine = () => {
		if (!approval) {
			if (!card.eligible) return <span className="text-sm text-kumo-subtle">상신 대상이 아닙니다. 요청으로 확인된 결과나 캠페인 검토 자료만 상신할 수 있습니다.</span>;
			if (!card.current) return <span className="text-sm text-kumo-subtle">더 최신에 저장된 결과가 있어 이 버전은 상신할 수 없습니다. 최신 결과에서 상신해 주세요.</span>;
			if (!editable) return <span className="text-sm text-kumo-subtle">담당자가 상신하면 승인권자가 결정합니다.</span>;
			return (
				<Button
					size="sm"
					variant="primary"
					loading={actions.pending}
					onClick={() => void actions.submit(card).then(
						() => toastManager.add({ title: "내부 승인에 상신했습니다. 승인권자가 결정합니다." }),
						fail,
					)}
				>
					내부 승인에 상신
				</Button>
			);
		}
		const state = card.listedState ?? approval.status;
		return (
			<div className="space-y-1.5">
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<Badge variant={APPROVAL_BADGE[state]}>{APPROVAL_LABELS[state]}</Badge>
					{approval.submittedAt && <span className="text-kumo-subtle">{actorName(approval.submittedEmail)} · {formatMoment(approval.submittedAt)} 상신</span>}
					{approval.decidedAt && <span className="text-kumo-subtle">{actorName(approval.decidedEmail)} · {formatMoment(approval.decidedAt)} 결정</span>}
				</div>
				{state === "superseded" && (
					<p className="text-sm leading-6 text-kumo-subtle">더 최근에 저장된 결과가 있어 이 버전은 읽기 전용입니다.</p>
				)}
				{state === "pending" && !editable && approvalsHref && (
					<Link to={approvalsHref} className="text-sm text-kumo-brand hover:underline">내부 승인에서 결정하기</Link>
				)}
				{state === "pending" && editable && approvalsHref && (
					<Link to={approvalsHref} className="text-sm text-kumo-brand hover:underline">승인 목록에서 보기</Link>
				)}
				{approval.reason && (
					<p className="rounded-lg bg-kumo-recessed px-3 py-2 text-sm leading-6 text-kumo-default">
						{state === "rejected" ? "반려 사유" : "결정 메모"}: {approval.reason}
					</p>
				)}
			</div>
		);
	};

	return (
		<div className="grid gap-4 md:grid-cols-2">
			<div className="space-y-1.5">
				<h4 className={`${heading} mb-2`}>검토</h4>
				{reviewLine()}
			</div>
			<div className="space-y-1.5">
				<h4 className={`${heading} mb-2`}>내부 승인</h4>
				{approvalLine()}
			</div>
		</div>
	);
}
