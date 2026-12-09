// The files attached to a message read from Outlook. Microsoft is asked for the
// list only when the person reading asks to see it, and for a file only when
// that file is opened. Nothing is kept on this server.
import { Button, Loader } from "@cloudflare/kumo";
import { FileIcon, PaperclipIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { capabilities } from "~/lib/capabilities";
import { formatBytes, getOutlookAttachmentUrl } from "~/lib/utils";
import api from "~/services/api";
import type { Email } from "~/types";
import type { OutlookAttachment } from "~/types/pipeline";

interface OutlookAttachmentsProps {
	email: Email;
	mailboxId?: string;
	className?: string;
}

export default function OutlookAttachments({ email, mailboxId, className }: OutlookAttachmentsProps) {
	// Only a message read from Outlook has files Microsoft keeps; one listed without attachments has none to ask for.
	if (!capabilities.requestPipeline || email.provider !== "graph" || !email.has_attachments || !mailboxId || !email.thread_id || !email.provider_message_id) return null;
	const threadId = email.thread_id;
	const messageId = email.provider_message_id;
	const [files, setFiles] = useState<OutlookAttachment[] | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");

	const show = async () => {
		setLoading(true);
		setError("");
		try {
			// A picture placed inside the mail is shown with the mail; it is not a file to download.
			const listed = await api.listOutlookAttachments(mailboxId, threadId, messageId);
			setFiles(listed.attachments.filter((item) => item.isFile && !item.isInline));
		} catch (err) {
			setError(err instanceof Error ? err.message : "첨부파일을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.");
		} finally {
			setLoading(false);
		}
	};

	if (!files) {
		return (
			<div className={`${className ?? ""} flex flex-wrap items-center gap-2 text-sm`}>
				<Button variant="secondary" size="sm" icon={<PaperclipIcon size={14} />} loading={loading} onClick={() => void show()}>
					첨부파일 보기
				</Button>
				{error && <span role="alert" className="text-xs text-kumo-destructive">{error}</span>}
				{loading && <Loader size="sm" />}
			</div>
		);
	}
	if (files.length === 0) {
		return <p className={`${className ?? ""} text-xs text-kumo-subtle`}>다운로드할 첨부 파일이 없습니다.</p>;
	}
	return (
		<div className={className}>
			<div className="mb-2 flex items-center gap-2">
				<PaperclipIcon size={14} className="text-kumo-subtle" />
				<span className="text-sm font-medium text-kumo-default">첨부 파일 {files.length}개</span>
			</div>
			<div className="flex flex-wrap gap-2">
				{files.map((file) => (
					<a
						key={file.id}
						href={getOutlookAttachmentUrl(mailboxId, threadId, messageId, file.id)}
						className="flex items-center gap-2 rounded-md border border-kumo-line px-3 py-2 text-sm no-underline transition-colors hover:bg-kumo-tint"
					>
						<FileIcon size={16} className="shrink-0 text-kumo-subtle" />
						<span className="max-w-[180px] truncate font-medium text-kumo-default">{file.name}</span>
						<span className="text-kumo-subtle">{formatBytes(file.size)}</span>
					</a>
				))}
			</div>
		</div>
	);
}
