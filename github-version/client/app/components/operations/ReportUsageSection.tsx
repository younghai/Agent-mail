// Reports and Usage count the same saved results: what was made from the mail
// in a period, what kind of requests they were, and what the models used to
// make it. The usage spreadsheet is the same table, downloaded.
import { Banner, Empty, Loader } from "@cloudflare/kumo";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { StatCard } from "~/admin/statCard";
import Bars from "~/components/operations/Bars";
import PeriodPicker from "~/components/operations/PeriodPicker";
import { STEP_LABELS, formatTokens } from "~/lib/pipeline";
import { getUsageCsvUrl } from "~/lib/utils";
import { useReport, useUsage, type ReportQuery } from "~/queries/pipeline";
import type { ReportPeriod, UsageGroup } from "~/types/pipeline";

const buttonLink = "inline-flex items-center gap-1.5 rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-tint";
const cell = "px-4 py-3";

function UsageTable({ groups }: { groups: UsageGroup[] }) {
	const input = groups.reduce((sum, row) => sum + (row.input ?? 0), 0);
	const output = groups.reduce((sum, row) => sum + (row.output ?? 0), 0);
	const unknown = groups.reduce((sum, row) => sum + row.unknown, 0);
	return (
		<div className="overflow-hidden rounded-xl border border-kumo-line">
			<table className="w-full text-left text-sm">
				<thead className="bg-kumo-recessed text-xs uppercase tracking-wide text-kumo-subtle">
					<tr>
						<th className={cell}>단계</th>
						<th className={cell}>제공업체</th>
						<th className={cell}>모델</th>
						<th className={cell}>저장 건수</th>
						<th className={cell}>대화 수</th>
						<th className={cell}>입력 토큰</th>
						<th className={cell}>출력 토큰</th>
						<th className={cell}>토큰 미보고</th>
					</tr>
				</thead>
				<tbody>
					{groups.length === 0 ? (
						<tr><td colSpan={8} className="px-4 py-6 text-center text-kumo-subtle">이 기간에 저장된 결과가 없습니다.</td></tr>
					) : (
						<>
							{groups.map((row) => (
								<tr key={`${row.action}-${row.provider}-${row.model}`} className="border-t border-kumo-line">
									<td className={cell}>{row.actionLabel}</td>
									<td className={cell}>{row.provider}</td>
									<td className={`${cell} text-kumo-subtle`}>{row.model || "—"}</td>
									<td className={cell}>{row.cards}</td>
									<td className={cell}>{row.threads}</td>
									<td className={cell}>{formatTokens(row.input)}</td>
									<td className={cell}>{formatTokens(row.output)}</td>
									<td className={cell}>{row.unknown}</td>
								</tr>
							))}
							<tr className="border-t border-kumo-line font-medium">
								<td className={cell} colSpan={3}>합계</td>
								<td className={cell}>{groups.reduce((sum, row) => sum + row.cards, 0)}</td>
								<td className={cell}>—</td>
								<td className={cell}>{formatTokens(input)}</td>
								<td className={cell}>{formatTokens(output)}</td>
								<td className={cell}>{unknown}</td>
							</tr>
						</>
					)}
				</tbody>
			</table>
		</div>
	);
}

interface ReportUsageSectionProps {
	mailboxId: string;
	inboxHref: string;
	/** Only one contact's results, when one is chosen on the page. */
	contact: string;
}

export default function ReportUsageSection({ mailboxId, inboxHref, contact }: ReportUsageSectionProps) {
	const [period, setPeriod] = useState<ReportPeriod>("week");
	const params: ReportQuery = { period, ...(contact ? { contact } : {}) };
	const report = useReport(mailboxId, params);
	const usage = useUsage(mailboxId, params);
	const csvParams: Record<string, string> = { period, ...(contact ? { contact } : {}) };
	const data = report.data;
	const countOf = (status: string) => data?.approvals.find((row) => row.status === status)?.count ?? 0;

	return (
		<div className="space-y-5">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<PeriodPicker value={period} onChange={setPeriod} />
				<span className="text-xs text-kumo-subtle">
					{data ? `${data.range.day} 기준` : ""}{contact ? ` · 고객 도메인 ${contact}` : ""}
				</span>
			</div>

			{report.error && <Banner variant="error" title="리포트를 불러오지 못했습니다." description={report.error instanceof Error ? report.error.message : ""} />}
			{usage.error && <Banner variant="error" title="사용량을 불러오지 못했습니다." description={usage.error instanceof Error ? usage.error.message : ""} />}
			{(report.isPending || usage.isPending) && <p className="flex items-center gap-2 py-2 text-sm text-kumo-subtle" role="status"><Loader size="sm" /> 불러오는 중…</p>}

			{data && data.savedResults === 0 && (
				<Empty
					size="sm"
					title={contact ? `${contact}의 결과가 이 기간에 없습니다` : "이 기간에 저장된 결과가 없습니다"}
					description="리포트와 사용량은 저장된 AI 결과를 셉니다. 받은편지함에서 고객 대화를 열고 단계를 실행하면 채워집니다."
					contents={(
						<a href={inboxHref} className="rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline hover:bg-kumo-tint">
							받은편지함 열기
						</a>
					)}
				/>
			)}

			{data && data.savedResults > 0 && (
				<>
						<section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5" aria-label="이 기간의 수치" aria-busy={report.isFetching || usage.isFetching}>
						<StatCard label="저장된 결과" value={data.savedResults} detail="네 단계 합계" />
						<StatCard label="승인 대기" value={countOf("pending")} />
						<StatCard label="승인" value={countOf("approved")} />
						<StatCard label="반려" value={countOf("rejected")} />
						<StatCard label="새 결과로 대체" value={countOf("superseded")} detail="상신 뒤 더 최신 결과가 저장됨" />
					</section>

					<section className="grid gap-5 xl:grid-cols-2">
						<div className="rounded-2xl border border-kumo-line bg-kumo-base p-5">
							<h3 className="mb-3 text-base font-semibold text-kumo-default">단계별 저장 결과</h3>
							<Bars rows={data.byAction.map((row) => ({ label: STEP_LABELS[row.action], count: row.cards }))} />
						</div>
						<div className="rounded-2xl border border-kumo-line bg-kumo-base p-5">
							<h3 className="mb-3 text-base font-semibold text-kumo-default">요청 분류</h3>
							<Bars rows={data.categories.map((row) => ({ label: row.category, count: row.cards }))} />
						</div>
					</section>

					<section className="space-y-3 rounded-2xl border border-kumo-line bg-kumo-base p-5">
						<div className="flex flex-wrap items-center justify-between gap-3">
							<div>
								<h3 className="text-base font-semibold text-kumo-default">사용량</h3>
								<p className="text-sm text-kumo-subtle">저장된 결과를 만드는 데 쓴 토큰입니다. 실패해 저장되지 않은 호출은 여기에 들어오지 않습니다.</p>
							</div>
							<a href={getUsageCsvUrl(mailboxId, csvParams)} className={buttonLink}>
								<DownloadSimpleIcon size={14} /> CSV 내려받기
							</a>
						</div>
						<UsageTable groups={usage.data?.groups ?? []} />
					</section>
				</>
			)}
		</div>
	);
}
