// Settings of the build that reads Outlook and runs the four steps: the Outlook
// connection, the model each kind of step uses, and the internal approval and
// monthly limit around them. Keys themselves are deployment secrets: this page
// only says which are set.
import { Badge, Banner, Button, Input, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowsClockwiseIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import {
	GRAPH_STATE_LABELS,
	GROUP_LABELS,
	formatUsd,
	graphStateNote,
	syncSummary,
} from "~/lib/pipeline";
import { useAiSettings, useIntake, useIsAdministrator, useSaveAiChoice, useSession, useSyncOutlook } from "~/queries/pipeline";
import api from "~/services/api";
import type { AiChoice, AiSettings, GraphState, StepGroup, SyncResult } from "~/types/pipeline";

const card = "rounded-lg border border-kumo-line bg-kumo-base p-5";
const cardTitle = "text-sm font-medium text-kumo-default";
const note = "text-xs leading-5 text-kumo-subtle";
const selectClass = "w-full rounded-lg border border-kumo-line bg-kumo-recessed px-3 py-2 text-sm text-kumo-default focus:outline-none focus:ring-1 focus:ring-kumo-ring";
const code = "rounded bg-kumo-recessed px-1 py-0.5 font-mono text-[11px] text-kumo-default";

const GRAPH_BADGE: Record<GraphState, "success" | "warning" | "destructive" | "secondary"> = {
	ready: "success",
	incomplete: "warning",
	invalid: "destructive",
	not_configured: "secondary",
};
const GROUPS: StepGroup[] = ["fast", "campaign"];

function OutlookCard({ mailboxId }: { mailboxId: string }) {
	const toastManager = useKumoToastManager();
	const intake = useIntake(mailboxId);
	const { sync, resync } = useSyncOutlook(mailboxId);
	// Reading Outlook on request, and again from the start, is the administrator's.
	const isAdmin = useIsAdministrator();

	if (intake.isPending) return <div className={`${card} flex items-center gap-2 py-5 text-sm text-kumo-subtle`}><Loader size="sm" /> Outlook 연결 상태를 확인하는 중…</div>;
	if (intake.error || !intake.data) {
		return <div className={card}><Banner variant="error" title="Outlook 연결 상태를 불러오지 못했습니다." description={intake.error instanceof Error ? intake.error.message : ""} /></div>;
	}
	const { graph, last, intake: index } = intake.data;
	const expired = index?.desyncReason === "cursor_expired";
	// Runs a read and says in one sentence what it did.
	const run = async (work: () => Promise<SyncResult>) => {
		try {
			toastManager.add({ title: syncSummary(await work()) });
		} catch (error) {
			toastManager.add({ title: error instanceof Error ? error.message : "읽지 못했습니다. 다시 시도해 주세요.", variant: "error" });
		}
	};

	return (
		<section className={`${card} space-y-4`} aria-labelledby="outlook-title">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<h2 id="outlook-title" className={cardTitle}>Outlook 연결 (Microsoft 365)</h2>
				<Badge variant={GRAPH_BADGE[graph.state]}>{GRAPH_STATE_LABELS[graph.state]}</Badge>
			</div>
			<p className="text-sm text-kumo-default">{graph.user}</p>
			<p className={note}>{graphStateNote(graph)}</p>

			<dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
				<div className="flex gap-2"><dt className="w-20 shrink-0 text-kumo-subtle">자동 읽기</dt><dd className="text-kumo-default">{graph.scheduleMinutes == null ? "끄기 · 직접 가져올 때만 읽습니다" : `${graph.scheduleMinutes}분마다`}</dd></div>
				<div className="flex gap-2"><dt className="w-20 shrink-0 text-kumo-subtle">처음 읽기</dt><dd className="text-kumo-default">{index ? (index.complete ? "완료" : "진행 중") : "아직 읽지 않았습니다"}</dd></div>
				<div className="flex gap-2"><dt className="w-20 shrink-0 text-kumo-subtle">받은편지함</dt><dd className="text-kumo-default">{index ? `${index.indexed}건 색인` : "—"}</dd></div>
				<div className="flex gap-2"><dt className="w-20 shrink-0 text-kumo-subtle">마지막 읽기</dt><dd className="text-kumo-default">{last ? syncSummary(last) : "—"}</dd></div>
			</dl>

			{expired && (
				<Banner
					variant="alert"
					title="Outlook이 읽던 위치를 더는 기억하지 못합니다."
					description="새 메일이 없는 것으로 보이지 않도록 읽기를 멈췄습니다. “처음부터 다시 읽기”를 하면 최근 기간의 받은편지함을 다시 읽습니다. 이미 가져온 메일과 저장된 결과는 그대로 남습니다."
				/>
			)}

			{isAdmin && (
				<div className="flex flex-wrap gap-2">
					<Button
						variant="primary"
						icon={<ArrowsClockwiseIcon size={14} className={sync.isPending ? "animate-spin" : ""} />}
						loading={sync.isPending}
						disabled={graph.state !== "ready" || expired || intake.data.syncing}
						onClick={() => void run(() => sync.mutateAsync())}
					>
						Outlook에서 지금 가져오기
					</Button>
					<Button
						variant="secondary"
						loading={resync.isPending}
						disabled={graph.state !== "ready" || intake.data.syncing}
						onClick={() => {
							if (!window.confirm("받은편지함의 최근 메일을 처음부터 다시 읽을까요? 이미 가져온 메일과 저장된 결과는 그대로 있습니다.")) return;
							void run(() => resync.mutateAsync().then(() => sync.mutateAsync()));
						}}
					>
						처음부터 다시 읽기
					</Button>
				</div>
			)}

			<details className="rounded-lg border border-kumo-line p-3">
				<summary className="cursor-pointer text-sm font-medium text-kumo-default">연결 방법</summary>
				<ol className={`${note} mt-2 list-decimal space-y-1 pl-5`}>
					<li>Microsoft Entra에 앱을 등록하고 응용 프로그램 권한 <span className={code}>Mail.Read</span>에 관리자 동의를 받습니다.</li>
					<li>Replit Secrets에 <span className={code}>GRAPH_TENANT_ID</span>, <span className={code}>GRAPH_CLIENT_ID</span>, <span className={code}>GRAPH_CLIENT_SECRET</span>을 추가하고 다시 배포합니다.</li>
					<li>자동으로 읽으려면 <span className={code}>GRAPH_SYNC_MINUTES</span>(분)을 추가합니다. 처음 읽는 기간은 <span className={code}>GRAPH_BOOTSTRAP_DAYS</span>(1~30일)로 정합니다.</li>
				</ol>
				<p className={`${note} mt-2`}>받은편지함 목록만 색인하고 메일 본문은 대화를 열 때 읽습니다. 다시 열람하는 것만으로 AI 사용량이 늘지 않습니다.</p>
			</details>
		</section>
	);
}

function ModelGroup({ mailboxId, group, settings, editable }: { mailboxId: string; group: StepGroup; settings: AiSettings; editable: boolean }) {
	const toastManager = useKumoToastManager();
	const save = useSaveAiChoice(mailboxId);
	const chosen = settings.selected[group] ?? settings.effective[group] ?? { provider: "openai", model: "" };
	const [provider, setProvider] = useState(chosen.provider);
	const [model, setModel] = useState(chosen.model);
	// What is saved elsewhere shows here too; typing is kept until then.
	const savedKey = `${chosen.provider}\u0000${chosen.model}`;
	useEffect(() => {
		setProvider(chosen.provider);
		setModel(chosen.model);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [savedKey]);

	const dirty = provider !== chosen.provider || model.trim() !== chosen.model;
	const info = settings.providers.find((item) => item.id === provider);
	const effective = settings.effective[group];
	const checking = async () => {
		try {
			const answer = await api.checkAiConnection(mailboxId, group);
			toastManager.add({ title: `${info?.label ?? provider} 연결 확인: ${answer.model} · ${answer.latencyMs}ms` });
		} catch (error) {
			toastManager.add({ title: error instanceof Error ? error.message : "연결을 확인하지 못했습니다.", variant: "error" });
		}
	};

	return (
		<fieldset className="space-y-3" disabled={save.isPending || !editable}>
			<legend className="text-sm font-medium text-kumo-default">{GROUP_LABELS[group]}</legend>
			<div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
				<label className="block text-xs font-medium text-kumo-default">
					제공업체
					<select value={provider} onChange={(event) => setProvider(event.target.value)} className={`${selectClass} mt-1`}>
						{settings.providers.map((item) => (
							<option key={item.id} value={item.id}>{item.label}{item.configured ? "" : " · 키 없음"}</option>
						))}
					</select>
				</label>
				<Input
					label="모델"
					value={model}
					onChange={(event) => setModel(event.target.value)}
					placeholder={info?.defaultModel ? `기본값 ${info.defaultModel}` : "기본 모델"}
					maxLength={120}
				/>
			</div>
			<p className={note}>
				{info && !info.configured
					? <>선택한 {info.label}의 키가 없습니다. Replit Secrets에 <span className={code}>{info.keyEnv}</span>을 추가하거나 다른 제공업체를 선택해 주세요.</>
					: effective
						? <>지금 호출에 쓰이는 모델: {settings.providers.find((item) => item.id === effective.provider)?.label ?? effective.provider} {model.trim() || info?.defaultModel}</>
						: <>아직 호출에 쓸 모델이 없습니다.</>}
			</p>
			{editable && (
				<div className="space-y-2">
				<div className="flex flex-wrap gap-2">
					<Button
						variant="primary"
						loading={save.isPending}
						disabled={!dirty}
						onClick={() => save.mutate({ group, choice: { provider, model: model.trim() } }, { onSuccess: () => toastManager.add({ title: `${GROUP_LABELS[group]} 모델을 저장했습니다.` }) })}
					>
						저장
					</Button>
					<Button variant="secondary" disabled={dirty || !effective} onClick={() => void checking()}>연결 확인</Button>
				</div>
				<p className={note}>연결 확인은 아주 작은 호출 한 번을 보내 응답 시간을 재는 것이므로 소액이 청구될 수 있습니다.</p>
				</div>
			)}
		</fieldset>
	);
}

function ModelsCard({ mailboxId }: { mailboxId: string }) {
	const settings = useAiSettings(mailboxId);
	// Choosing the model a step calls is the administrator's.
	const editable = useIsAdministrator();
	if (settings.isPending) return <div className={`${card} flex items-center gap-2 py-5 text-sm text-kumo-subtle`}><Loader size="sm" /> 모델 설정을 불러오는 중…</div>;
	if (settings.error || !settings.data) {
		return <div className={card}><Banner variant="error" title="모델 설정을 불러오지 못했습니다." description={settings.error instanceof Error ? settings.error.message : ""} /></div>;
	}
	return (
		<section className={`${card} space-y-5`} aria-labelledby="models-title">
			<div>
				<h2 id="models-title" className={cardTitle}>AI 모델</h2>
				<p className={`${note} mt-1`}>요약·답장·요청 확인과 캠페인 준비는 각각 다른 모델을 쓸 수 있습니다. 키는 서버의 비밀 값으로만 들어가며 이 화면에 표시되지 않습니다.</p>
			</div>
			{GROUPS.map((group) => <ModelGroup key={group} mailboxId={mailboxId} group={group} settings={settings.data!} editable={editable} />)}
		</section>
	);
}

function ApprovalAndBudgetCard({ mailboxId }: { mailboxId: string }) {
	const session = useSession();
	const approverConfigured = session.data?.approverConfigured ?? false;
	const isApprover = session.data?.login === "approver";
	return (
		<section className={`${card} space-y-4`} aria-labelledby="approval-budget-title">
			<h2 id="approval-budget-title" className={cardTitle}>내부 승인과 예산</h2>
			<div className="space-y-1">
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-sm text-kumo-default">승인권자 로그인</span>
					<Badge variant={approverConfigured ? "success" : "warning"}>{approverConfigured ? "설정됨" : "미설정"}</Badge>
					{isApprover && <Badge variant="info">이 창은 승인권자입니다</Badge>}
				</div>
				<p className={note}>
					상신한 사람은 자기가 올린 결과를 결정할 수 없습니다. 관리자 비밀번호와 다른 16자 이상의 비밀번호를 Replit Secrets의 <span className={code}>INBOX_APPROVER_PASSWORD</span>로 추가하면 승인권자 로그인이 생깁니다.
				</p>
			</div>
			<BudgetLine mailboxId={mailboxId} />
		</section>
	);
}

function BudgetLine({ mailboxId }: { mailboxId: string }) {
	// The limit is a deployment secret; the settings of any mailbox report it beside the prices.
	const settings = useAiSettings(mailboxId);
	const budget = settings.data?.budget;
	return (
		<div className="space-y-1">
			<span className="text-sm text-kumo-default">월 예산</span>
			<p className={note}>
				{!budget ? "불러오는 중…"
					: budget.limitUsd == null
						? <>한도 없음 · <span className={code}>AI_MONTHLY_BUDGET_USD</span>를 설정하면 그 금액에 도달하기 전에 단계 실행을 멈춥니다.</>
						: <>한도 {formatUsd(budget.limitUsd)} · 이번 달 사용 {formatUsd(budget.spentUsd)}</>}
			</p>
			{budget && (!budget.priced.fast || !budget.priced.campaign) && (
				<p className={`${note} text-kumo-warning`}>
					선택한 모델의 토큰 단가가 없어 비용을 셀 수 없습니다. 한도를 걸려면 <span className={code}>AI_PRICE_&lt;제공업체&gt;_INPUT_PER_1M</span>, <span className={code}>_OUTPUT_PER_1M</span>도 함께 설정해야 단계가 실행됩니다.
				</p>
			)}
		</div>
	);
}

export default function PipelineSettings({ mailboxId }: { mailboxId: string }) {
	return (
		<div className="space-y-6">
			<OutlookCard mailboxId={mailboxId} />
			<ModelsCard mailboxId={mailboxId} />
			<ApprovalAndBudgetCard mailboxId={mailboxId} />
		</div>
	);
}
