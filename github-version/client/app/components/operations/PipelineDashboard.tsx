// The first look of the Operations page: what was made from the mail in a
// period, how its approvals stand, what it used, and the latest requests and
// campaign review material. Every figure is counted from saved results.
import { Banner, Button, Empty, Loader } from "@cloudflare/kumo";
import { useState } from "react";
import { Link } from "react-router";
import { StatCard } from "~/admin/statCard";
import Bars from "~/components/operations/Bars";
import { CardFacts, ConversationLink } from "~/components/operations/CardList";
import PeriodPicker from "~/components/operations/PeriodPicker";
import { STEP_LABELS, formatMoment } from "~/lib/pipeline";
import { useReport, useRequestCards } from "~/queries/pipeline";
import type { AiCard, ReportPeriod } from "~/types/pipeline";

const cardClass = "rounded-2xl border border-kumo-line bg-kumo-base p-4 text-left shadow-sm";

/** A figure that is also the way to what it counts. */
function StatLink({ label, value, detail, onClick }: { label: string; value: number; detail: string; onClick: () => void }) {
	return (
		<button type="button" onClick={onClick} className={`${cardClass} cursor-pointer transition-colors hover:bg-kumo-tint`}>
			<div className="text-xs uppercase tracking-[0.16em] text-kumo-subtle">{label}</div>
			<div className="mt-2 text-3xl font-semibold text-kumo-default">{value}</div>
			<div className="mt-1 text-sm text-kumo-subtle">{detail}</div>
		</button>
	);
}

function Recent({ title, more, hash, items, mailboxId, onSection }: {
	title: string;
	more: string;
	hash: string;
	items: AiCard[];
	mailboxId: string;
	onSection: (hash: string) => void;
}) {
	return (
		<div className="rounded-2xl border border-kumo-line bg-kumo-base p-5">
			<div className="mb-3 flex items-center justify-between gap-3">
				<h3 className="text-base font-semibold text-kumo-default">{title}</h3>
				<Button variant="ghost" size="xs" onClick={() => onSection(hash)}>{more}</Button>
			</div>
			{items.length === 0 ? (
				<p className="rounded-lg border border-dashed border-kumo-line px-3 py-4 text-sm text-kumo-subtle">아직 없습니다.</p>
			) : (
				<ul className="divide-y divide-kumo-line">
					{items.slice(0, 5).map((card) => (
						<li key={card.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
							<div className="min-w-0 flex-1">
								<ConversationLink mailboxId={mailboxId} card={card}>{card.subject || "(제목 없음)"}</ConversationLink>
								<div className="text-xs text-kumo-subtle">{card.contactDomain || "—"} · {formatMoment(card.generatedAt)}</div>
							</div>
							<CardFacts card={card} />
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

interface PipelineDashboardProps {
	mailboxId: string;
	inboxHref: string;
	onSection: (hash: string) => void;
}

export default function PipelineDashboard({ mailboxId, inboxHref, onSection }: PipelineDashboardProps) {
	const [period, setPeriod] = useState<ReportPeriod>("week");
	const report = useReport(mailboxId, { period });
	const requests = useRequestCards(mailboxId, "check_request");
	const campaigns = useRequestCards(mailboxId, "prepare_campaign");

	const approvals = report.data?.approvals ?? [];
	const countOf = (status: string) => approvals.find((row) => row.status === status)?.count ?? 0;
	const usage = report.data?.usage ?? [];
	const tokens = usage.reduce((sum, row) => sum + (row.input ?? 0) + (row.output ?? 0), 0);
	const unreported = usage.reduce((sum, row) => sum + row.unknown, 0);
	const requestsFound = report.data?.categories.reduce((sum, row) => sum + row.cards, 0) ?? 0;
	const data = report.data;

	return (
		<div className="space-y-5">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<PeriodPicker value={period} onChange={setPeriod} />
				<span className="text-xs text-kumo-subtle">{data ? `${data.range.day} 기준 · 저장된 결과를 기준으로 셉니다` : ""}</span>
			</div>

			{report.error && (
				<Banner variant="error" title="대시보드를 불러오지 못했습니다." description={report.error instanceof Error ? report.error.message : ""} />
			)}
			{report.isPending && <p className="flex items-center gap-2 py-2 text-sm text-kumo-subtle" role="status"><Loader size="sm" /> 불러오는 중…</p>}

			{data && (
				<>
					{countOf("pending") > 0 && (
						<Banner
							variant="alert"
							title={`승인 대기 ${countOf("pending")}건`}
							description="상신된 결과가 결정을 기다리고 있습니다."
							action={<Button size="sm" variant="secondary" onClick={() => onSection("approvals")}>내부 승인 열기</Button>}
						/>
					)}

					<section className="grid gap-4 md:grid-cols-2 xl:grid-cols-6" aria-label="이 기간의 수치">
						<StatCard label="저장된 결과" value={data.savedResults} detail="네 단계 합계" />
						<StatCard label="확인된 요청" value={requestsFound} detail="Check Request 결과" />
						<StatLink label="승인 대기" value={countOf("pending")} detail="내부 승인에서 결정" onClick={() => onSection("approvals")} />
						<StatCard label="승인" value={countOf("approved")} detail="이 기간에 상신된 건 중" />
						<StatCard label="반려" value={countOf("rejected")} detail="이 기간에 상신된 건 중" />
						<StatCard label="사용 토큰" value={tokens.toLocaleString()} detail={unreported > 0 ? `미보고 ${unreported}건 포함` : "입력 + 출력"} />
					</section>

					{data.savedResults === 0 && (
						<Empty
							size="sm"
							icon={<span aria-hidden="true">①②③④</span>}
							title="이 기간에 저장된 결과가 없습니다"
							description="받은편지함에서 고객 대화를 열고 Summarize부터 시작하세요. 요약·답장·요청 확인·캠페인 준비 결과가 여기에 쌓입니다."
							contents={(
								<Link to={inboxHref} className="rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline hover:bg-kumo-tint">
									받은편지함 열기
								</Link>
							)}
						/>
					)}

					<section className="grid gap-5 xl:grid-cols-2">
						<Recent title="최근 요청" more="요청 전체 보기" hash="requests" items={requests.data?.items ?? []} mailboxId={mailboxId} onSection={onSection} />
						<Recent title="최근 캠페인 검토 자료" more="캠페인 전체 보기" hash="campaigns" items={campaigns.data?.items ?? []} mailboxId={mailboxId} onSection={onSection} />
					</section>

					<section className="rounded-2xl border border-kumo-line bg-kumo-base p-5">
						<h3 className="mb-3 text-base font-semibold text-kumo-default">단계별 저장 결과</h3>
						<Bars rows={data.byAction.map((row) => ({ label: STEP_LABELS[row.action], count: row.cards }))} />
					</section>
				</>
			)}
		</div>
	);
}
