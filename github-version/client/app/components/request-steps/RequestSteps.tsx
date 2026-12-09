// The four steps on one customer conversation, and the cards they leave.
//
// Opening the conversation reads it whole from Microsoft. A step runs only when
// its button is pressed, and asking for it again on the same conversation shows
// the saved card instead of paying for it again. Everything here is review
// material: a decision approves a result, never an email or a campaign.
import { Badge, Banner, Button, Empty, Loader, type BadgeVariant } from "@cloudflare/kumo";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link } from "react-router";
import StepCard from "~/components/request-steps/StepCard";
import { useMailboxParams } from "~/hooks/useMailboxParams";
import { useUIStore } from "~/hooks/useUIStore";
import { APPROVAL_BADGE, APPROVAL_LABELS, STEP_GROUP_OF, STEP_LABELS, STEP_NOTES, STEP_ORDER, STEP_STATE_LABELS, latestAnswered, replyAsHtml, stepState, type StepState } from "~/lib/pipeline";
import { useCanEditSteps, useConversation, useRunStep } from "~/queries/pipeline";
import type { AiCard, StepAction } from "~/types/pipeline";
import type { Email } from "~/types";

const STATE_BADGE: Record<StepState, BadgeVariant> = {
	empty: "outline",
	saved: "success",
	stale: "warning",
	running: "info",
	failed: "destructive",
};

interface RequestStepsProps {
	mailboxId: string;
	mailboxEmail?: string;
	threadId: string;
	/** The customer's latest message, which a reply draft answers. */
	lastReceived?: Email;
	/** Shows a message of the conversation the panel is displaying. */
	onJump?: (providerMessageId: string) => void;
}

export default function RequestSteps({ mailboxId, mailboxEmail, threadId, lastReceived, onJump }: RequestStepsProps) {
	const { mailboxSlug } = useMailboxParams();
	const editable = useCanEditSteps();
	const conversation = useConversation(mailboxId, threadId);
	const run = useRunStep(mailboxId);
	const startCompose = useUIStore((state) => state.startCompose);
	// The step whose card is open; none picked means the last step that has an answer.
	const [picked, setPicked] = useState<StepAction | null>(null);
	const [viewingId, setViewingId] = useState<string | null>(null);
	const [failures, setFailures] = useState<Partial<Record<StepAction, string>>>({});

	const cards = conversation.data?.cards ?? { configured: { fast: true, campaign: true }, current: {}, history: [], complete: true };
	const shown = picked ?? latestAnswered(cards);
	const current = shown ? cards.current[shown] : undefined;
	const viewed = viewingId ? cards.history.find((card) => card.id === viewingId) : undefined;
	const older = shown ? cards.history.filter((card) => card.action === shown && !card.current) : [];
	const failure = shown ? failures[shown] : undefined;

	const choose = (action: StepAction) => {
		setViewingId(null);
		if (cards.current[action]) {
			setPicked((value) => (value === action ? null : action));
			return;
		}
		if (!editable) return;
		setPicked(action);
		setFailures((value) => ({ ...value, [action]: undefined }));
		run.mutate({ thread: threadId, step: action }, {
			onError: (error) => setFailures((value) => ({
				...value,
				[action]: error instanceof Error ? error.message : "실행하지 못했습니다. 다시 시도해 주세요.",
			})),
		});
	};

	const useReply = (card: AiCard) => {
		if (!lastReceived || !card.result.replySubject) return;
		startCompose({
			mode: "reply",
			originalEmail: lastReceived,
			// A draft the composer starts from, not one that is stored yet: the first save creates it.
			draftEmail: {
				id: "",
				subject: card.result.replySubject,
				sender: mailboxEmail || "",
				recipient: lastReceived.sender,
				date: new Date().toISOString(),
				read: true,
				starred: false,
				body: replyAsHtml(card.result.replyBody || ""),
				in_reply_to: lastReceived.id,
				thread_id: threadId,
			},
			title: "답장 초안 검토",
		});
	};

	// The newest result was made with other settings than the ones in force: on
	// purpose, the step is run with these, and a result they already made is the latest again.
	const settingsChanged = (card: AiCard) => editable && !card.matches && cards.configured[STEP_GROUP_OF[card.action]];
	const rerun = (card: AiCard) => {
		setFailures((value) => ({ ...value, [card.action]: undefined }));
		run.mutate({ thread: threadId, step: card.action, again: true }, {
			onError: (error) => setFailures((value) => ({
				...value,
				[card.action]: error instanceof Error ? error.message : "실행하지 못했습니다. 다시 시도해 주세요.",
			})),
		});
	};

	const reread = () => {
		setViewingId(null);
		void conversation.refetch();
	};
	const settingsHref = `/mailbox/${mailboxSlug}/settings`;
	const approvalsHref = `/mailbox/${mailboxSlug}/admin#approvals`;
	const error = conversation.error instanceof Error ? conversation.error : null;

	return (
		<section aria-label="요청 작업" className="border-b border-kumo-line bg-kumo-recessed px-4 py-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap gap-2" role="group" aria-label="네 단계">
					{STEP_ORDER.map((action, index) => {
						const saved = cards.current[action];
						const state = stepState(action, cards, run.isPending && run.variables?.step === action, Boolean(failures[action]));
						const open = Boolean(saved) && shown === action && !viewed;
						const unavailable = !editable && !saved;
						const approval = saved?.listedState;
						return (
							<button
								key={action}
								type="button"
								aria-pressed={open}
								disabled={unavailable || (run.isPending && run.variables?.step !== action)}
								onClick={() => choose(action)}
								title={unavailable ? "승인권자는 단계를 실행할 수 없습니다." : undefined}
								className={`flex min-w-0 flex-col gap-0.5 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-kumo-ring disabled:cursor-default ${
									open ? "border-kumo-brand bg-kumo-base ring-2 ring-kumo-brand/20" : "border-kumo-line bg-kumo-base hover:bg-kumo-tint"
								} ${unavailable ? "opacity-60" : ""}`}
							>
								<span className="flex items-center gap-1.5 text-sm font-semibold text-kumo-default">
									<span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-kumo-fill text-xs tabular-nums">{index + 1}</span>
									{STEP_LABELS[action]}
								</span>
								<span className="pl-[26px] text-xs text-kumo-subtle">{STEP_NOTES[action]}</span>
								<span className="flex pl-[26px] flex-wrap gap-1 pt-0.5">
									<Badge variant={STATE_BADGE[state]}>{STEP_STATE_LABELS[state]}</Badge>
									{approval && <Badge variant={APPROVAL_BADGE[approval]}>{APPROVAL_LABELS[approval]}</Badge>}
								</span>
							</button>
						);
					})}
				</div>
				<Button
					variant="ghost"
					size="sm"
					icon={<ArrowsClockwiseIcon size={14} className={conversation.isFetching ? "animate-spin" : ""} />}
					onClick={reread}
					disabled={conversation.isFetching}
				>
					대화 다시 읽기
				</Button>
			</div>

			<div className="mt-3 space-y-2 text-sm">
				{conversation.isPending && !conversation.data && (
					<p className="flex items-center gap-2 text-kumo-subtle" role="status"><Loader size="sm" /> Microsoft 365에서 대화를 읽는 중…</p>
				)}
				{error && (
					<Banner
						variant="error"
						title="이 대화를 읽지 못했습니다."
						description={error.message}
						action={<Button size="sm" variant="secondary" onClick={reread}>다시 시도</Button>}
					/>
				)}
				{conversation.data && !conversation.data.thread.complete && (
					<Banner
						variant="alert"
						title="이 대화를 전부 읽지 못했습니다."
						description="원문 일부만으로는 단계를 실행할 수 없습니다. 다시 읽어 보세요."
						action={<Button size="sm" variant="secondary" onClick={reread}>다시 읽기</Button>}
					/>
				)}
				{conversation.data && !editable && (
					<p className="text-kumo-subtle">승인권자는 저장된 결과를 읽고 결정할 수 있습니다. 단계 실행과 상신은 담당자가 합니다.</p>
				)}
				{conversation.data && editable && (!cards.configured.fast || !cards.configured.campaign) && (
					<Banner
						variant="alert"
						title={!cards.configured.fast ? "요약·답장·요청 확인에 쓸 모델이 없습니다." : "캠페인 준비에 쓸 모델이 없습니다."}
						description="선택한 제공업체의 키가 서버에 없습니다. 설정에서 제공업체를 바꾸거나 키를 추가해 주세요."
						action={<Link to={settingsHref} className="text-kumo-brand hover:underline">설정 열기</Link>}
					/>
				)}
			</div>

			<div role="region" aria-label="단계 결과" aria-busy={run.isPending} className="mt-3 scroll-mt-2">
				{run.isPending && !current && (
					<p className="flex items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-4 py-3 text-kumo-subtle" role="status">
						<Loader size="sm" /> {STEP_LABELS[run.variables?.step ?? "summarize"]}을 실행하는 중… 모델이 대화를 읽고 있습니다.
					</p>
				)}
				{!run.isPending && failure && (
					<Banner
						variant="error"
						title={`${STEP_LABELS[shown ?? "summarize"]}을 실행하지 못했습니다.`}
						description={failure}
						action={editable ? <Button size="sm" variant="secondary" onClick={() => shown && choose(shown)}>다시 시도</Button> : undefined}
					/>
				)}
				{viewed && (
					<div className="space-y-3">
						<p className="text-xs text-kumo-subtle">
							이전 버전의 결과입니다. 읽기 전용입니다.
							{current && <Button variant="ghost" size="xs" className="ml-2" onClick={() => setViewingId(null)}>최신 결과로 돌아가기</Button>}
						</p>
						<div className="rounded-xl border border-kumo-line bg-kumo-base p-4">
							<StepCard mailboxId={mailboxId} card={viewed} editable={false} onJump={onJump} approvalsHref={approvalsHref} />
						</div>
					</div>
				)}
				{!viewed && current && settingsChanged(current) && (
					<Banner
						variant="alert"
						title={`${STEP_LABELS[current.action]} 결과는 다른 모델 설정으로 저장되었습니다.`}
						description="지금 설정으로 다시 실행하면 그 설정의 결과를 새로 저장합니다. 같은 설정으로 저장된 결과가 있으면 모델을 부르지 않고 그 결과를 최신으로 합니다."
						action={<Button size="sm" variant="secondary" loading={run.isPending} onClick={() => rerun(current)}>지금 설정으로 다시 실행</Button>}
					/>
				)}
				{!viewed && current && (
					<div className="rounded-xl border border-kumo-line bg-kumo-base p-4">
						<StepCard
							mailboxId={mailboxId}
							card={current}
							editable={editable}
							onJump={onJump}
							onUseReply={editable ? useReply : undefined}
							approvalsHref={approvalsHref}
						/>
						{older.length > 0 && (
							<details className="mt-4 rounded-lg border border-kumo-line p-3">
								<summary className="cursor-pointer text-sm font-medium text-kumo-default">이전 버전 {older.length}개</summary>
								<ul className="mt-2 space-y-1 text-sm">
									{older.map((card) => (
										<li key={card.id} className="flex flex-wrap items-center justify-between gap-2">
											<span className="text-kumo-subtle">{card.generatedAt ? new Date(card.generatedAt).toLocaleString() : ""} 저장</span>
											<Button variant="ghost" size="xs" onClick={() => setViewingId(card.id)}>보기</Button>
										</li>
									))}
								</ul>
							</details>
						)}
					</div>
				)}
				{conversation.data && !viewed && !current && !run.isPending && !failure && (
					<Empty
						size="sm"
						icon={<span aria-hidden="true">①②③④</span>}
						title="아직 저장된 결과가 없습니다"
						description="Summarize부터 시작해 이 대화를 정리하세요. 같은 대화에서 다시 누르면 저장된 결과를 보여 주고 모델을 다시 부르지 않습니다."
						contents={editable ? (
							<Button variant="primary" size="sm" onClick={() => choose("summarize")}>Summarize 실행</Button>
						) : undefined}
					/>
				)}
			</div>
		</section>
	);
}
