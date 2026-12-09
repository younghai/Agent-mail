// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { capabilities } from "~/lib/capabilities";
import api from "~/services/api";
import type {
	AiCard,
	AiChoice,
	AiReport,
	AiSettings,
	ApprovalDetail,
	ConversationState,
	IntakeStatus,
	ListedState,
	ReportPeriod,
	SessionInfo,
	StepAction,
	StepGroup,
	SyncResult,
	UsageGroup,
} from "~/types/pipeline";
import { queryKeys } from "./keys";

// ---------- Reading ----------

/** Which login this is. An approver reads and decides; running steps and sending results up are not theirs. */
export function useSession() {
	return useQuery<SessionInfo>({
		queryKey: queryKeys.session,
		queryFn: () => api.getSession(),
		enabled: capabilities.sessionLogin,
		staleTime: 60_000,
		retry: false,
	});
}

/** Whether steps may be run and results sent up. Unknown yet counts as no: the server refuses anyway. */
export function useCanEditSteps() {
	const { data } = useSession();
	return capabilities.sessionLogin ? data?.login === "admin" : true;
}

/**
 * The approver's login. The server refuses every change it makes except a decision,
 * so nothing that changes is offered to it.
 */
export function useReadOnlyLogin() {
	const session = useSession();
	if (!capabilities.sessionLogin) return false;
	// Not known yet counts as read-only. A click before the answer must not write and then be refused.
	if (!session.isSuccess) return true;
	return session.data?.login === "approver";
}

/** The administrator's login. Not known yet counts as not: the server refuses anyway. */
export function useIsAdministrator() {
	return capabilities.sessionLogin ? useSession().data?.login === "admin" : true;
}

/**
 * The conversation as it stands in Microsoft, with the cards made from it.
 * Reading it stores every message whole, so the thread the panel shows is fetched again after.
 */
export function useConversation(mailboxId: string, threadId: string | null | undefined) {
	const queryClient = useQueryClient();
	const conversation = useQuery<ConversationState>({
		queryKey: queryKeys.pipeline.conversation(mailboxId, threadId ?? ""),
		queryFn: ({ signal }) => api.getConversation(mailboxId, threadId!, { signal }),
		enabled: Boolean(threadId),
		retry: false,
		// Each read asks Microsoft for the conversation. Nothing is charged for it, so it is not repeated on every focus.
		refetchOnWindowFocus: false,
	});
	const fetchedAt = conversation.data?.thread.fetchedAt;
	useEffect(() => {
		if (!fetchedAt) return;
		void queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
		void queryClient.invalidateQueries({ queryKey: queryKeys.folders.list(mailboxId) });
	}, [fetchedAt, mailboxId, queryClient]);
	return conversation;
}

export type ReportQuery = { period: ReportPeriod; date?: string; days?: string; contact?: string };

export function useReport(mailboxId: string, params: ReportQuery) {
	return useQuery<AiReport>({
		queryKey: queryKeys.pipeline.report(mailboxId, params),
		queryFn: () => api.getReport(mailboxId, params),
	});
}

export function useRequestCards(mailboxId: string, step: "all" | "check_request" | "prepare_campaign", contact = "", page = 0) {
	const params = { step, contact, page: String(page) };
	return useQuery<{ items: AiCard[]; more: boolean; page: number }>({
		queryKey: queryKeys.pipeline.requestCards(mailboxId, params),
		queryFn: () => api.listRequestCards(mailboxId, params),
	});
}

export function useUsage(mailboxId: string, params: ReportQuery) {
	return useQuery<{ groups: UsageGroup[] }>({
		queryKey: queryKeys.pipeline.usage(mailboxId, params),
		queryFn: () => api.getUsage(mailboxId, params),
	});
}

export function useContacts(mailboxId: string) {
	return useQuery<{ items: Array<{ domain: string; threads: number; latest: string | null }>; more: boolean }>({
		queryKey: queryKeys.pipeline.contacts(mailboxId),
		queryFn: () => api.listContacts(mailboxId),
	});
}

export function useApprovals(mailboxId: string, status: ListedState, page = 0) {
	return useQuery<{ items: AiCard[]; more: boolean; page: number; label: string }>({
		queryKey: queryKeys.pipeline.approvals(mailboxId, status, page),
		queryFn: () => api.listApprovals(mailboxId, status, page),
	});
}

/** One submission with the conversation it was made from, for deciding. */
export function useApprovalDetail(mailboxId: string, cardId: string | null) {
	return useQuery<ApprovalDetail>({
		queryKey: queryKeys.pipeline.approval(mailboxId, cardId ?? ""),
		queryFn: () => api.getApproval(mailboxId, cardId!),
		enabled: Boolean(cardId),
	});
}

export function useAiSettings(mailboxId: string) {
	return useQuery<AiSettings>({
		queryKey: queryKeys.pipeline.aiSettings(mailboxId),
		queryFn: () => api.getAiSettings(mailboxId),
	});
}

export function useIntake(mailboxId: string) {
	return useQuery<IntakeStatus>({
		queryKey: queryKeys.pipeline.intake(mailboxId),
		queryFn: () => api.getOutlookStatus(mailboxId),
		// A read in progress is worth watching; a standing connection is not.
		refetchInterval: (query) => (query.state.data?.syncing ? 2_000 : false),
	});
}

// ---------- Writing ----------

// A change to one card is put where the conversation shows it, instead of
// reading the conversation from Microsoft again for it.
function patchCard(queryClient: ReturnType<typeof useQueryClient>, mailboxId: string, card: AiCard) {
	queryClient.setQueryData<ConversationState>(queryKeys.pipeline.conversation(mailboxId, card.threadId), (state) => {
		if (!state) return state;
		const current = { ...state.cards.current };
		if (current[card.action]?.id === card.id) current[card.action] = card;
		return {
			...state,
			cards: { ...state.cards, history: [card, ...state.cards.history.filter((item) => item.id !== card.id)], current },
		};
	});
}

/** What a saved result changes: the lists and figures made from saved results. `everywhere` reads the conversation again too. */
function useRefreshCards(mailboxId: string) {
	const queryClient = useQueryClient();
	return (card: AiCard, everywhere: boolean) => {
		patchCard(queryClient, mailboxId, card);
		void queryClient.invalidateQueries({
			queryKey: queryKeys.pipeline.all(mailboxId),
			predicate: (query) => everywhere || query.queryKey[2] !== "conversation",
		});
	};
}

/** Runs one step. The same conversation, settings and step answer with the saved card. */
export function useRunStep(mailboxId: string) {
	const queryClient = useQueryClient();
	const refresh = useRefreshCards(mailboxId);
	return useMutation({
		mutationFn: ({ thread, step, again = false }: { thread: string; step: StepAction; again?: boolean }) => api.runStep(mailboxId, thread, step, again),
		onSuccess: ({ card }) => {
			// The step read the conversation again to run on it: what it read is stored, and the other steps may be older than it now.
			refresh(card, true);
			void queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
			void queryClient.invalidateQueries({ queryKey: queryKeys.folders.list(mailboxId) });
			void queryClient.invalidateQueries({ queryKey: ["admin", "overview"] });
			void queryClient.invalidateQueries({ queryKey: ["admin", "action-queue"] });
		},
	});
}

export function useCardActions(mailboxId: string) {
	const queryClient = useQueryClient();
	const refresh = useRefreshCards(mailboxId);
	const refreshWork = () => {
		void queryClient.invalidateQueries({ queryKey: ["admin", "overview"] });
		void queryClient.invalidateQueries({ queryKey: ["admin", "action-queue"] });
	};
	const ofCard = useMutation({
		mutationFn: ({ card, kind }: {
			card: AiCard;
			kind: "submit" | "in_progress" | "reviewed";
		}) => kind === "submit"
			? api.submitApproval(mailboxId, card.id)
			: api.setCardReview(mailboxId, card.id, { state: kind, version: card.review?.version ?? 0 }),
		onSuccess: (next, { card }) => refresh(next ?? card, false),
	});
	const decide = useMutation({
		mutationFn: ({ cardId, decision, reason }: { cardId: string; decision: "approved" | "rejected"; reason: string }) =>
			api.decideApproval(mailboxId, cardId, { decision, reason }),
		onSuccess: (next) => refresh(next, false),
	});
	const addTodo = useMutation({
		mutationFn: ({ card, index }: { card: AiCard; index: number }) => api.addCardTodo(mailboxId, card.id, index),
		onSuccess: () => refreshWork(),
	});
	return {
		submit: (card: AiCard) => ofCard.mutateAsync({ card, kind: "submit" }),
		takeReview: (card: AiCard) => ofCard.mutateAsync({ card, kind: "in_progress" }),
		finishReview: (card: AiCard) => ofCard.mutateAsync({ card, kind: "reviewed" }),
		decide: (cardId: string, decision: "approved" | "rejected", reason = "") => decide.mutateAsync({ cardId, decision, reason }),
		addTodo: (card: AiCard, index: number) => addTodo.mutateAsync({ card, index }),
		pending: ofCard.isPending || decide.isPending || addTodo.isPending,
	};
}

export function useSaveAiChoice(mailboxId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ group, choice }: { group: StepGroup; choice: AiChoice }) => api.setAiChoice(mailboxId, group, choice),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.pipeline.aiSettings(mailboxId) }),
	});
}

export function useSyncOutlook(mailboxId: string) {
	const queryClient = useQueryClient();
	const done = (_result: SyncResult) => {
		void queryClient.invalidateQueries({ queryKey: queryKeys.pipeline.intake(mailboxId) });
		void queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
		void queryClient.invalidateQueries({ queryKey: queryKeys.folders.list(mailboxId) });
	};
	return {
		sync: useMutation({ mutationFn: () => api.syncOutlook(mailboxId), onSuccess: done }),
		resync: useMutation({
			mutationFn: () => api.resyncOutlook(mailboxId),
			onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.pipeline.intake(mailboxId) }),
		}),
	};
}
