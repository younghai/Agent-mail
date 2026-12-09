// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Pagination, Tooltip, useKumoToastManager } from "@cloudflare/kumo";
import {
	ArchiveIcon,
	ArrowBendUpLeftIcon,
	ArrowsClockwiseIcon,
	DownloadSimpleIcon,
	EnvelopeOpenIcon,
	EnvelopeSimpleIcon,
	FileIcon,
	PaperclipIcon,
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	StarIcon,
	TrashIcon,
	TrayIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useMailboxParams } from "~/hooks/useMailboxParams";
import { Folders } from "shared/folders";
import { formatListDate } from "shared/dates";
import { DEMO_CAMPAIGNS } from "../../shared/campaign-demo.js";
import MailboxSplitView from "~/components/MailboxSplitView";
import { capabilities } from "~/lib/capabilities";
import { getSnippetText } from "~/lib/utils";
import {
	useDeleteEmail,
	useEmails,
	useMarkThreadRead,
	useUpdateEmail,
} from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { useSeedCampaignSamples } from "~/queries/campaign-demo";
import { syncSummary } from "~/lib/pipeline";
import { useReadOnlyLogin, useSyncOutlook } from "~/queries/pipeline";
import { queryKeys } from "~/queries/keys";
import { useUIStore } from "~/hooks/useUIStore";
import type { Email } from "~/types";

const PAGE_SIZE = 25;

const FOLDER_EMPTY_STATES: Record<
	string,
	{
		icon: React.ReactNode;
		title: string;
		description: string;
		showCompose?: boolean;
	}
> = {
	[Folders.INBOX]: {
		icon: <TrayIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "받은 메일함이 비어 있습니다",
		description: `샘플 캠페인 ${DEMO_CAMPAIGNS.length}건을 불러와 요약, 회신 초안, 요구사항, 캠페인 초안 검토를 시작할 수 있습니다.`,
		showCompose: true,
	},
	[Folders.SENT]: {
		icon: (
			<PaperPlaneTiltIcon size={48} weight="thin" className="text-kumo-subtle" />
		),
		title: "No sent emails",
		// Where delivery is off, promising that sent mail will appear would be false.
		description: capabilities.sendMail
			? "Emails you send will show up here."
			: "Mail is not sent from this environment. Anything ever delivered would be listed here.",
		showCompose: true,
	},
	[Folders.DRAFT]: {
		icon: <FileIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "No drafts",
		description: "Emails you're still working on will be saved here.",
		showCompose: true,
	},
	[Folders.ARCHIVE]: {
		icon: <ArchiveIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "Archive is empty",
		description:
			"Move emails here to keep your inbox clean without deleting them.",
	},
	[Folders.SPAM]: {
		icon: <TrayIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "No spam",
		description:
			"Mail marked as spam is kept here. Nothing here means the inbox has no unwanted mail.",
	},
	[Folders.TRASH]: {
		icon: <TrashIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "Trash is empty",
		description:
			"Deleted emails will appear here. You can restore them or permanently delete them.",
	},
};

function EmailListSkeleton() {
	return (
		<div className="animate-pulse space-y-1 p-2">
			{Array.from({ length: 8 }).map((_, i) => (
				<div key={i} className="flex items-center gap-3 px-3 py-3">
					<div className="w-4 h-4 rounded bg-kumo-fill" />
					<div className="w-5 h-5 rounded bg-kumo-fill" />
					<div className="flex-1 space-y-2">
						<div className="flex items-center gap-2">
							<div className="h-3 w-24 rounded bg-kumo-fill" />
							<div className="h-3 w-4 rounded bg-kumo-fill" />
							<div className="h-3 flex-1 rounded bg-kumo-fill" />
							<div className="h-3 w-12 rounded bg-kumo-fill" />
						</div>
						<div className="h-2.5 w-3/4 rounded bg-kumo-fill" />
					</div>
				</div>
			))}
		</div>
	);
}

// An Inbox nothing was read into yet. In the build that reads Outlook this is
// the first thing seen after signing in: where the mail comes from, and how to read it now.
	function ListFailed({ onRetry }: { onRetry: () => void }) {
		return (
			<div className="flex flex-col items-center justify-center px-6 py-24 text-center">
				<h3 className="mb-1.5 text-base font-semibold text-kumo-default">메일 목록을 불러오지 못했습니다</h3>
				<p className="mb-5 max-w-xs text-sm text-kumo-subtle">
					연결을 확인한 뒤 다시 시도해 주세요. 메일이 없는 것이 아닙니다.
				</p>
				<Button variant="primary" size="sm" onClick={onRetry}>다시 시도</Button>
			</div>
		);
	}

	function UnreadInbox({ readOnly, onSync, syncing, settingsHref }: {
	readOnly: boolean;
	onSync: () => void;
	syncing: boolean;
	settingsHref: string;
}) {
	return (
		<div className="flex flex-col items-center justify-center px-6 py-24 text-center">
			<div className="mb-4"><TrayIcon size={48} weight="thin" className="text-kumo-subtle" /></div>
			<h3 className="mb-1.5 text-base font-semibold text-kumo-default">Outlook에서 가져온 메일이 아직 없습니다</h3>
			<p className="mb-5 max-w-xs text-sm text-kumo-subtle">
				{readOnly
					? "관리자가 Microsoft 365를 연결하면 고객 메일이 여기에 표시됩니다."
					: "Microsoft 365의 받은편지함을 읽으면 고객 메일이 여기에 표시됩니다. 지금 읽거나 설정에서 연결을 확인하세요."}
			</p>
			{!readOnly && (
				<div className="flex flex-wrap justify-center gap-2">
					<Button
						variant="primary"
						size="sm"
						icon={<ArrowsClockwiseIcon size={16} className={syncing ? "animate-spin" : ""} />}
						onClick={onSync}
						disabled={syncing}
					>
						{syncing ? "읽는 중…" : "Outlook에서 지금 가져오기"}
					</Button>
					<Link
						to={settingsHref}
						className="rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline hover:bg-kumo-tint"
					>
						연결 설정 보기
					</Link>
				</div>
			)}
		</div>
	);
}

function FolderEmptyState({
	folder,
	onCompose,
	onSeedSamples,
	seeding,
	readOnly,
	onSync,
	syncing,
	settingsHref,
}: {
	folder?: string;
	onCompose: () => void;
	onSeedSamples: () => void;
	seeding: boolean;
	readOnly: boolean;
	onSync: () => void;
	syncing: boolean;
	settingsHref: string;
}) {
	if (capabilities.requestPipeline && folder === Folders.INBOX) {
		return <UnreadInbox readOnly={readOnly} onSync={onSync} syncing={syncing} settingsHref={settingsHref} />;
	}
	const config = (folder && FOLDER_EMPTY_STATES[folder]) || {
		icon: (
			<EnvelopeSimpleIcon size={48} weight="thin" className="text-kumo-subtle" />
		),
		title: "No emails",
		description: "This folder is empty.",
	};
	const showCompose = "showCompose" in config && config.showCompose;

	return (
		<div className="flex flex-col items-center justify-center py-24 px-6 text-center">
			<div className="mb-4">{config.icon}</div>
			<h3 className="text-base font-semibold text-kumo-default mb-1.5">
				{config.title}
			</h3>
			<p className="text-sm text-kumo-subtle max-w-xs mb-5">
				{config.description}
			</p>
			{!readOnly && (folder === Folders.INBOX || showCompose) && (
				<div className="flex flex-wrap justify-center gap-2">
					{folder === Folders.INBOX && (
						<Button
							variant="primary"
							size="sm"
							icon={<DownloadSimpleIcon size={16} />}
							onClick={onSeedSamples}
							disabled={seeding}
						>
							{seeding ? "불러오는 중…" : `샘플 캠페인 ${DEMO_CAMPAIGNS.length}건 불러오기`}
						</Button>
					)}
					{showCompose && (capabilities.sendMail || folder === Folders.DRAFT) && (
						<Button
							variant={folder === Folders.INBOX ? "secondary" : "primary"}
							size="sm"
							icon={<PencilSimpleIcon size={16} />}
							onClick={onCompose}
						>
							Compose
						</Button>
					)}
				</div>
			)}
		</div>
	);
}

export default function EmailListRoute() {
	const { mailboxId, mailboxSlug } = useMailboxParams();
	const { folder } = useParams<{ folder: string }>();
	const {
		selectedEmailId,
		isComposing,
		selectEmail,
		closePanel,
		startCompose,
	} = useUIStore();
	const [page, setPage] = useState(1);
	// A link from a request card, a to-do or the Operations page names the message to open.
	const askedEmail = useSearchParams()[0].get("email");

	const queryClient = useQueryClient();
	const updateEmail = useUpdateEmail();
	const markThreadRead = useMarkThreadRead();
	const deleteEmail = useDeleteEmail();
	// The approver's login changes nothing: not the read state of a message, and not what is read into the Inbox.
	const readOnly = useReadOnlyLogin();
	const { sync } = useSyncOutlook(mailboxId ?? "");

	const params = useMemo(
		() => ({
			folder: folder || "",
			page: String(page),
			limit: String(PAGE_SIZE),
		}),
		[folder, page],
	);

		const {
			data: emailData,
			isFetching: isRefreshing,
			isError: listFailed,
			refetch: refetchList,
		} = useEmails(mailboxId, params, { refetchInterval: 30_000 });

	const emails = emailData?.emails ?? [];
	const totalCount = emailData?.totalCount ?? 0;

	const { data: folders = [] } = useFolders(mailboxId);

	const folderName = useMemo(() => {
		const found = folders.find((f) => f.id === folder);
		if (found) return found.name;
		return folder ? folder.charAt(0).toUpperCase() + folder.slice(1) : "Inbox";
	}, [folders, folder]);

	const isPanelOpen = selectedEmailId !== null || isComposing;

	// Track folder identity to detect folder changes vs page changes
	const prevFolderRef = useRef<string | undefined>(undefined);

	useEffect(() => {
		const folderChanged = prevFolderRef.current !== `${mailboxId}/${folder}`;
		prevFolderRef.current = `${mailboxId}/${folder}`;

		if (folderChanged) {
			closePanel();
			setPage(1);
		}
	}, [mailboxId, folder, closePanel]);

		// The effect above closes the panel on arrival, so the message a link named is opened after it.
		useEffect(() => {
			if (askedEmail) selectEmail(askedEmail);
		}, [askedEmail, selectEmail]);
		// Opening, including a link, marks the thread read once the login is known. Unknown stays read-only.
		const openedRef = useRef("");
		useEffect(() => {
			if (!mailboxId || readOnly || !selectedEmailId) return;
			const email = emails.find((item) => item.id === selectedEmailId);
			if (!email) return;
			const unread = email.thread_unread_count !== undefined ? email.thread_unread_count > 0 : !email.read;
			if (!unread) return;
			const key = `${email.id}:${email.thread_unread_count ?? 0}`;
			if (openedRef.current === key) return;
			openedRef.current = key;
			if (email.thread_id && email.thread_count && email.thread_count > 1) {
				markThreadRead.mutate({ mailboxId, threadId: email.thread_id });
			} else {
				updateEmail.mutate({ mailboxId, id: email.id, data: { read: true } });
			}
		}, [emails, mailboxId, markThreadRead, readOnly, selectedEmailId, updateEmail]);

	const toggleStar = (e: React.MouseEvent, email: Email) => {
		e.preventDefault();
		e.stopPropagation();
		if (mailboxId)
			updateEmail.mutate({
				mailboxId,
				id: email.id,
				data: { starred: !email.starred },
			});
	};

	const handleDelete = (e: React.MouseEvent, emailId: string) => {
		e.preventDefault();
		e.stopPropagation();
		if (mailboxId) {
				const confirmed = window.confirm("이 메일을 삭제할까요? 삭제한 메일은 되살릴 수 없습니다.");
			if (!confirmed) return;
			deleteEmail.mutate({ mailboxId, id: emailId });
			if (selectedEmailId === emailId) closePanel();
		}
	};

	const handleRefresh = () => {
		if (mailboxId) {
			queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
			queryClient.invalidateQueries({
				queryKey: queryKeys.folders.list(mailboxId),
			});
		}
	};

	const toastManager = useKumoToastManager();
	const seedSamples = useSeedCampaignSamples();
	const handleSeedSamples = () => {
		if (!mailboxId) return;
		seedSamples.mutate(mailboxId, {
			onSuccess: ({ created }) => toastManager.add({
				title: created > 0
					? `샘플 캠페인 ${created}건을 불러왔습니다. 메일을 열어 검토를 시작하세요.`
					: "샘플 캠페인은 이미 있습니다. 받은 메일함에서 확인하세요.",
			}),
			onError: (err) => toastManager.add({
				title: err instanceof Error ? err.message : "샘플 캠페인을 불러오지 못했습니다. 다시 시도해 주세요.",
				variant: "error",
			}),
		});
	};

	const handleSyncOutlook = () => {
		if (!mailboxId) return;
		sync.mutate(undefined, {
			onSuccess: (result) => toastManager.add({ title: syncSummary(result) }),
			onError: (err) => toastManager.add({
				title: err instanceof Error ? err.message : "Outlook을 읽지 못했습니다. 설정에서 연결을 확인해 주세요.",
				variant: "error",
			}),
		});
	};

	// Thread-aware helpers
	const hasUnread = (email: Email): boolean => {
		if (email.thread_unread_count !== undefined) {
			return email.thread_unread_count > 0;
		}
		return !email.read;
	};

		const handleRowClick = (email: Email) => {
			selectEmail(email.id);
		};

	const resolveParticipantName = (p: string): string => {
		const trimmed = p.trim();
		if (!trimmed.includes("@")) return "Me";
		return trimmed.split("@")[0];
	};

	const formatParticipants = (email: Email): string => {
		if (email.participants) {
			const names = email.participants
				.split(",")
				.map(resolveParticipantName)
				.filter((name, idx, arr) => arr.indexOf(name) === idx);
			if (names.length <= 3) return names.join(", ");
			return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
		}
		return resolveParticipantName(email.sender);
	};

	return (
		<MailboxSplitView
			selectedEmailId={selectedEmailId}
			isComposing={isComposing}
		>
				{/* Folder header */}
				<div className="flex items-center justify-between px-4 py-3.5 border-b border-kumo-line shrink-0 md:px-5">
					<h1 className="text-lg font-semibold text-kumo-default">
						{folderName}
					</h1>
					<div className="flex items-center gap-1">
						{totalCount > 0 && (
							<button
								type="button"
								onClick={handleRefresh}
								disabled={isRefreshing}
								className="text-sm text-kumo-subtle mr-2 hidden sm:inline cursor-pointer hover:text-kumo-default transition-colors bg-transparent border-0 p-0 disabled:opacity-50 disabled:cursor-default"
							>
									메일 {totalCount}건
							</button>
						)}
						<Tooltip
							content={isRefreshing ? "Refreshing..." : "Refresh"}
							side="bottom"
							asChild
						>
							<Button
								variant="ghost"
								shape="square"
								size="sm"
								icon={
									<ArrowsClockwiseIcon
										size={18}
										className={isRefreshing ? "animate-spin" : ""}
									/>
								}
								onClick={handleRefresh}
								disabled={isRefreshing}
								aria-label="Refresh"
							/>
						</Tooltip>
					</div>
				</div>

				{/* Email rows */}
				<div className="flex-1 overflow-y-auto">
					{listFailed && emails.length === 0 ? (
						<ListFailed onRetry={() => { void refetchList(); }} />
					) : isRefreshing && emails.length === 0 ? (
					<EmailListSkeleton />
				) : emails.length > 0 ? (
						<div>
							{emails.map((email) => {
								const isSelected = selectedEmailId === email.id;
								const snippet = getSnippetText(email.snippet);
								return (
									<div
										key={email.id}
										role="button"
										tabIndex={0}
										onClick={() => handleRowClick(email)}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === " ") {
												e.preventDefault();
												handleRowClick(email);
											}
										}}
										className={`group flex items-center gap-3 w-full text-left cursor-pointer transition-colors border-b border-kumo-line px-4 py-2.5 md:px-6 md:py-3 ${
											isPanelOpen ? "md:px-4 md:py-2.5" : ""
										} ${isSelected ? "bg-kumo-tint" : "hover:bg-kumo-tint"}`}
									>
										{/* Unread dot */}
										<div className="w-2.5 shrink-0 flex justify-center">
											{hasUnread(email) && (
												<div className="h-2 w-2 rounded-full bg-kumo-brand" />
											)}
										</div>

										{/* Star */}
										<button
											type="button"
												aria-label={email.starred ? "별표 해제" : "별표"}
												disabled={readOnly}
												className="inline-flex h-6 w-6 shrink-0 items-center justify-center bg-transparent border-0 cursor-pointer disabled:cursor-default"
												onClick={(e) => {
													e.stopPropagation();
													if (!readOnly) toggleStar(e, email);
												}}
										>
											<StarIcon
												size={16}
												weight={email.starred ? "fill" : "regular"}
												className={
													email.starred
														? "text-kumo-warning"
														: "text-kumo-subtle hover:text-kumo-warning"
												}
											/>
										</button>

										{/* Content */}
										<div className="min-w-0 flex-1">
											<div className="flex items-center gap-2">
												<span
													className={`truncate text-sm ${hasUnread(email) ? "font-semibold text-kumo-default" : "text-kumo-strong"}`}
												>
													{formatParticipants(email)}
												</span>
												{(email.thread_count ?? 1) > 1 && (
													<span className="shrink-0 text-xs text-kumo-subtle bg-kumo-fill rounded-full px-1.5 py-0.5 font-medium">
														{email.thread_count}
													</span>
												)}
												{(email.attachment_count ?? 0) > 0 && (
													<Tooltip content={`${email.attachment_count} attachment${(email.attachment_count ?? 0) > 1 ? "s" : ""}`} asChild>
														<span className="shrink-0 flex items-center gap-0.5 text-xs text-kumo-subtle">
															<PaperclipIcon size={12} />
															{(email.attachment_count ?? 0) > 1 && (
																<span>{email.attachment_count}</span>
															)}
														</span>
													</Tooltip>
												)}
												{email.has_draft && (
													<span className="shrink-0 text-xs text-kumo-destructive font-medium">
														Draft
													</span>
												)}
												{email.needs_reply && !email.has_draft && (
													<Tooltip content="Needs reply" asChild>
														<span className="shrink-0 text-kumo-warning">
															<ArrowBendUpLeftIcon size={14} weight="bold" />
														</span>
													</Tooltip>
												)}
												<span className="text-sm text-kumo-subtle shrink-0 ml-auto">
													{formatListDate(email.date)}
												</span>
											</div>
											<div className="truncate text-sm mt-0.5">
												<span
													className={hasUnread(email) ? "font-medium text-kumo-default" : "text-kumo-subtle"}
												>
													{email.subject}
												</span>
											{snippet && (
												<span className="text-kumo-subtle font-normal">
													{" "}&mdash; {snippet}
												</span>
											)}
										</div>
									</div>

										{/* Hover actions */}
										{/* Always present on touch; on desktop it fades in with the row. */}
										<div className="flex items-center shrink-0 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
											<Tooltip content={email.read ? "Mark unread" : "Mark read"} asChild>
												<Button
													variant="ghost"
													shape="square"
													size="sm"
													icon={email.read ? <EnvelopeSimpleIcon size={14} /> : <EnvelopeOpenIcon size={14} />}
													onClick={(e) => {
														e.stopPropagation();
														if (mailboxId)
															updateEmail.mutate({
																mailboxId,
																id: email.id,
																data: { read: !email.read },
															});
													}}
													aria-label={email.read ? "Mark unread" : "Mark read"}
												/>
											</Tooltip>
											<Tooltip content="Delete" asChild>
												<Button
													variant="ghost"
													shape="square"
													size="sm"
													icon={<TrashIcon size={14} />}
													onClick={(e) => handleDelete(e, email.id)}
													aria-label="Delete"
												/>
											</Tooltip>
										</div>
									</div>
								);
							})}
						</div>
					) : (
						<FolderEmptyState
							folder={folder}
							onCompose={() => startCompose()}
							onSeedSamples={handleSeedSamples}
							seeding={seedSamples.isPending}
							readOnly={readOnly}
							onSync={handleSyncOutlook}
							syncing={sync.isPending}
							settingsHref={mailboxSlug ? `/mailbox/${mailboxSlug}/settings` : "/"}
						/>
					)}
				</div>

				{/* Pagination */}
				{totalCount > PAGE_SIZE && (
					<div className="flex justify-center py-3 border-t border-kumo-line shrink-0">
						<Pagination
							page={page}
							setPage={setPage}
							perPage={PAGE_SIZE}
							totalCount={totalCount}
						/>
					</div>
				)}
		</MailboxSplitView>
	);
}
