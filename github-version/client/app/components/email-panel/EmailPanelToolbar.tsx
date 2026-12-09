// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Tooltip } from "@cloudflare/kumo";
import { useEffect, useRef, useState } from "react";
import {
	ArrowBendUpLeftIcon,
	ArrowBendUpRightIcon,
	ArrowLeftIcon,
	ChatCircleIcon,
	CodeIcon,
	EnvelopeOpenIcon,
	EnvelopeSimpleIcon,
	FolderSimpleIcon,
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	RobotIcon,
	StarIcon,
	TrashIcon,
	XIcon,
} from "@phosphor-icons/react";
import type { Folder, Email } from "~/types";
import type { AgentResultPlacement } from "~/hooks/useUIStore";
import { capabilities } from "~/lib/capabilities";

interface EmailPanelToolbarProps {
	email: Email;
	mailboxId?: string;
	isDraftFolder: boolean;
	isSending: boolean;
	/** The approver's login reads and decides; it changes nothing here. */
	readOnly?: boolean;
	moveToFolders: Folder[];
	lastReceivedMessage?: Email;
	agentPlacement: AgentResultPlacement;
	onBack: () => void;
	onSendDraft: () => void;
	onEditDraft: () => void;
	onReply: () => void;
	onReplyAll: () => void;
	onForward: () => void;
	onToggleStar: () => void;
	onToggleRead: () => void;
	onMove: (folderId: string) => void;
	onViewSource: () => void;
	onDelete: () => void;
	onSetAgentPlacement: (placement: AgentResultPlacement) => void;
}

export default function EmailPanelToolbar({
	email,
	mailboxId,
	isDraftFolder,
	isSending,
	readOnly = false,
	moveToFolders,
	agentPlacement,
	onBack,
	onSendDraft,
	onEditDraft,
	onReply,
	onReplyAll,
	onForward,
	onToggleStar,
	onToggleRead,
	onMove,
	onViewSource,
	onDelete,
	onSetAgentPlacement,
}: EmailPanelToolbarProps) {
	return (
		<div className="flex items-center gap-1 px-3 py-2 border-b border-kumo-line shrink-0 md:px-4">
			<Button
				variant="ghost"
				shape="square"
				size="sm"
				icon={<ArrowLeftIcon size={18} />}
				onClick={onBack}
				aria-label="Back to list"
				className="md:hidden shrink-0"
			/>

			{readOnly ? null : isDraftFolder ? (
				<>
					{capabilities.sendMail && (
						<Button
							variant="primary"
							size="sm"
							icon={<PaperPlaneTiltIcon size={16} />}
							onClick={onSendDraft}
							loading={isSending}
						>
							{isSending ? "Sending..." : "Send"}
						</Button>
					)}
					<Button
						variant={capabilities.sendMail ? "secondary" : "primary"}
						size="sm"
						icon={<PencilSimpleIcon size={16} />}
						onClick={onEditDraft}
					>
						Edit
					</Button>
				</>
			) : (
				<>
					<Tooltip content="Reply" side="bottom" asChild>
						<Button
							variant="ghost"
							shape="square"
							size="sm"
							icon={<ArrowBendUpLeftIcon size={18} />}
							onClick={onReply}
							aria-label="Reply"
						/>
					</Tooltip>
					<Tooltip content="Reply All" side="bottom" asChild>
						<Button
							variant="ghost"
							shape="square"
							size="sm"
							icon={<ChatCircleIcon size={18} />}
							onClick={onReplyAll}
							aria-label="Reply All"
						/>
					</Tooltip>
					<Tooltip content="Forward" side="bottom" asChild>
						<Button
							variant="ghost"
							shape="square"
							size="sm"
							icon={<ArrowBendUpRightIcon size={18} />}
							onClick={onForward}
							aria-label="Forward"
						/>
					</Tooltip>
				</>
			)}

			{!readOnly && (<>
			<div className="h-5 w-px bg-kumo-fill mx-0.5" />

			<Tooltip content={email.starred ? "Unstar" : "Star"} side="bottom" asChild>
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					icon={
						<StarIcon
							size={18}
							weight={email.starred ? "fill" : "regular"}
							className={email.starred ? "text-kumo-warning" : ""}
						/>
					}
					onClick={onToggleStar}
					aria-label={email.starred ? "Unstar" : "Star"}
				/>
			</Tooltip>

			<Tooltip content={email.read ? "Mark as unread" : "Mark as read"} side="bottom" asChild>
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					icon={email.read ? <EnvelopeSimpleIcon size={18} /> : <EnvelopeOpenIcon size={18} />}
					onClick={onToggleRead}
					aria-label={email.read ? "Mark as unread" : "Mark as read"}
				/>
			</Tooltip>

			<MoveToFolderMenu folders={moveToFolders} onMove={onMove} />
			</>)}

			{/* The agent panel is the thing these place; without it they would be buttons that do nothing. */}
			{capabilities.aiAssistant && (<>
				<div className="h-5 w-px bg-kumo-fill mx-0.5 hidden sm:block" />

				<div className="flex items-center gap-1 rounded-lg bg-kumo-recessed p-1">
					<span className="hidden items-center gap-1 px-1.5 text-xs font-medium text-kumo-subtle sm:flex">
						<RobotIcon size={14} />
						Agent
					</span>
					<Button
						variant={agentPlacement === "side" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => onSetAgentPlacement("side")}
					>
						Right
					</Button>
					<Button
						variant={agentPlacement === "below" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => onSetAgentPlacement("below")}
					>
						Below
					</Button>
				</div>
			</>)}

			<div className="ml-auto flex items-center gap-0.5">
				<Tooltip content="View source" side="bottom" asChild>
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						icon={<CodeIcon size={18} />}
						onClick={onViewSource}
						aria-label="View source"
					/>
				</Tooltip>
				{!readOnly && (
					<Tooltip content="Delete" side="bottom" asChild>
						<Button
							variant="ghost"
							shape="square"
							size="sm"
							icon={<TrashIcon size={18} />}
							onClick={onDelete}
							aria-label="Delete"
						/>
					</Tooltip>
				)}
				<Tooltip content="Close" side="bottom" asChild>
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						icon={<XIcon size={18} />}
						onClick={onBack}
						aria-label="Close"
						className="hidden md:inline-flex"
					/>
				</Tooltip>
			</div>
		</div>
	);
}

function MoveToFolderMenu({ folders, onMove }: { folders: Folder[]; onMove: (id: string) => void }) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);

		useEffect(() => {
			if (!open) return;
			const handler = (e: MouseEvent) => {
				if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
			};
			// Capture runs before the page shortcut that closes the conversation.
			const onKey = (e: KeyboardEvent) => {
				if (e.key !== "Escape") return;
				e.preventDefault();
				e.stopImmediatePropagation();
				setOpen(false);
			};
			document.addEventListener("mousedown", handler);
			window.addEventListener("keydown", onKey, true);
			return () => {
				document.removeEventListener("mousedown", handler);
				window.removeEventListener("keydown", onKey, true);
			};
		}, [open]);

	return (
		<div ref={ref} className="relative">
				<Tooltip content="폴더로 이동" side="bottom" asChild>
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						icon={<FolderSimpleIcon size={18} />}
						onClick={() => setOpen((o) => !o)}
						aria-label="폴더로 이동"
						aria-expanded={open}
						aria-haspopup="menu"
					/>
				</Tooltip>
				{open && (
					<div role="menu" aria-label="폴더로 이동" className="absolute top-full left-0 z-50 mt-1 min-w-[160px] rounded-lg border border-kumo-line bg-kumo-elevated shadow-lg py-1">
						<div className="px-3 py-1.5 text-xs font-medium text-kumo-subtle">이동</div>
					<div className="h-px bg-kumo-line my-1" />
					{folders.map((f) => (
						<button
							key={f.id}
							type="button"
								role="menuitem"
								className="w-full text-left px-3 py-1.5 text-sm text-kumo-default hover:bg-kumo-overlay transition-colors min-h-6"
							onClick={() => { onMove(f.id); setOpen(false); }}
						>
							{f.name}
						</button>
					))}
				</div>
			)}
		</div>
	);
}
