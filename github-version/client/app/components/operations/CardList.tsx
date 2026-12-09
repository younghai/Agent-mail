// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Badge, Banner, Empty, Loader, Pagination } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { APPROVAL_BADGE, APPROVAL_LABELS, OPERATION_LABELS, formatMoment } from "~/lib/pipeline";
import { conversationUrl } from "~/lib/utils";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { AiCard } from "~/types/pipeline";

// The server lists fifty saved results on a page.
const PAGE = 50;

/** What a saved result says about the customer and its state, for a list row. */
export function CardFacts({ card }: { card: AiCard }) {
	return (
		<span className="flex flex-wrap items-center gap-1.5">
			{card.action === "check_request" && card.isRequest && card.result.category && <Badge variant="outline">{card.result.category}</Badge>}
			{card.action === "prepare_campaign" && card.operation && <Badge variant="info">{OPERATION_LABELS[card.operation]}</Badge>}
			{card.listedState && <Badge variant={APPROVAL_BADGE[card.listedState]}>{APPROVAL_LABELS[card.listedState]}</Badge>}
		</span>
	);
}

/** Opens the conversation a card was made from. */
export function ConversationLink({ mailboxId, card, children }: { mailboxId: string; card: AiCard; children: React.ReactNode }) {
	if (!card.emailId) return <span className="text-kumo-subtle">{children}</span>;
	return (
		<Link to={conversationUrl(mailboxId, card.emailId)} className="font-medium text-kumo-brand no-underline hover:underline">
			{children}
		</Link>
	);
}

interface CardListProps {
	mailboxId: string;
	step: "check_request" | "prepare_campaign";
	/** Only cards of this contact domain, when one is chosen. */
	contact: string;
	emptyTitle: string;
	emptyDescription: string;
	inboxHref: string;
}

/** The requests found in the mail, or the campaign review material made from it: one row per saved result, newest first. */
export default function CardList({ mailboxId, step, contact, emptyTitle, emptyDescription, inboxHref }: CardListProps) {
	const [page, setPage] = useState(0);
	const params = { step, contact, page: String(page) };
	const list = useQuery<{ items: AiCard[]; more: boolean }>({
		queryKey: queryKeys.pipeline.requestCards(mailboxId, params),
		queryFn: () => api.listRequestCards(mailboxId, params),
	});

	if (list.isPending) return <p className="flex items-center gap-2 py-4 text-sm text-kumo-subtle" role="status"><Loader size="sm" /> 불러오는 중…</p>;
	if (list.error) return <Banner variant="error" title="목록을 불러오지 못했습니다." description={list.error instanceof Error ? list.error.message : ""} />;
	const items = list.data.items;

	if (items.length === 0) {
		return (
			<Empty
				size="sm"
				title={contact ? `${contact}의 결과가 없습니다.` : emptyTitle}
				description={emptyDescription}
				contents={<Link to={inboxHref} className="rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline hover:bg-kumo-tint">받은편지함 열기</Link>}
			/>
		);
	}

	return (
		<div className="space-y-3">
			<div className="overflow-hidden rounded-xl border border-kumo-line">
				<table className="w-full text-left text-sm">
					<thead className="bg-kumo-recessed text-xs uppercase tracking-wide text-kumo-subtle">
						<tr>
							<th className="px-4 py-3">제목</th>
							<th className="px-4 py-3">고객</th>
							<th className="px-4 py-3">분류 · 승인</th>
							<th className="px-4 py-3">저장</th>
						</tr>
					</thead>
					<tbody>
						{items.map((card) => (
							<tr key={card.id} className="border-t border-kumo-line align-top">
								<td className="max-w-md px-4 py-3">
									<ConversationLink mailboxId={mailboxId} card={card}>{card.subject || "(제목 없음)"}</ConversationLink>
									{card.result.summary && <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-kumo-subtle">{card.result.summary}</p>}
								</td>
								<td className="px-4 py-3 text-kumo-subtle">{card.contactDomain || "—"}</td>
								<td className="px-4 py-3"><CardFacts card={card} /></td>
								<td className="whitespace-nowrap px-4 py-3 text-kumo-subtle">{formatMoment(card.generatedAt)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{(list.data.more || page > 0) && (
				<div className="flex justify-center">
					<Pagination page={page + 1} setPage={(value) => setPage(value - 1)} perPage={PAGE} totalCount={page * PAGE + items.length + (list.data.more ? 1 : 0)} />
				</div>
			)}
		</div>
	);
}
