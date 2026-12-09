// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Banner, Button, Input } from "@cloudflare/kumo";
import { FloppyDiskIcon, PaperPlaneTiltIcon, XIcon } from "@phosphor-icons/react";
import { useEffect } from "react";
import { useParams } from "react-router";
import { useMailboxParams } from "~/hooks/useMailboxParams";
import { useComposeForm } from "~/hooks/useComposeForm";
import { capabilities } from "~/lib/capabilities";
import RichTextEditor from "./RichTextEditor";

export default function ComposePanel({ insideDialog = false, onRegisterClose }: {
	/** The dialog around it already handles Escape and focus. */
	insideDialog?: boolean;
	/** Lets the dialog ask this composer to close, with the same confirmation. */
	onRegisterClose?: (close: () => void) => void;
}) {
	const { folder } = useParams<{ folder: string }>();
	const { mailboxId } = useMailboxParams();

	const {
		to,
		setTo,
		cc,
		setCc,
		bcc,
		setBcc,
		showCcBcc,
		setShowCcBcc,
		subject,
		setSubject,
		body,
		setBody,
		error,
		isSavingDraft,
		isSending,
		formTitle,
		handleSaveDraft,
		handleSend,
		closePanel,
		autosaveStatus,
		requestClose,
	} = useComposeForm(mailboxId, folder);

	useEffect(() => {
		onRegisterClose?.(requestClose);
	}, [onRegisterClose, requestClose]);

	// Inline composer: Escape leaves only when the focus is not in a field, and
	// asks before discarding anything typed.
	useEffect(() => {
		if (insideDialog) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			const target = event.target;
			if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
			requestClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [insideDialog, requestClose]);

	const autosaveLabel =
		autosaveStatus === "saving"
			? "Autosaving…"
			: autosaveStatus === "saved"
			? "Autosaved locally"
			: autosaveStatus === "error"
			? "Autosave failed"
			: null;

	return (
		<div className="flex flex-col h-full bg-kumo-base">
			<div className="flex items-center justify-between px-4 py-3 border-b border-kumo-line shrink-0 md:px-6">
				<h2 className="text-base font-semibold text-kumo-default">
					{formTitle}
				</h2>
				<div className="flex items-center gap-1">
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						icon={<XIcon size={18} />}
						onClick={requestClose}
						disabled={isSending}
						aria-label="Close compose"
					/>
				</div>
			</div>

			<form
				onSubmit={(e) => handleSend(e, closePanel)}
				className="flex flex-col flex-1 min-h-0 overflow-y-auto"
			>
				<div className="p-4 md:p-6 space-y-4">
					{error && <Banner variant="error" text={error} />}

					<div className="space-y-3">
						<div className="flex items-center gap-2">
							<label className="text-sm font-medium text-kumo-subtle w-14 shrink-0">
								To
							</label>
							<div className="flex-1 flex items-center gap-2 min-w-0">
								<Input
									type="text"
									placeholder="recipient@bizmatrixx.com"
									size="sm"
									value={to}
									onChange={(e) => setTo(e.target.value)}
									required
								/>
								{!showCcBcc && (
									<button
										type="button"
										onClick={() => setShowCcBcc(true)}
										className="shrink-0 text-xs text-kumo-link hover:text-kumo-link-hover font-medium"
									>
										CC / BCC
									</button>
								)}
							</div>
						</div>

						{showCcBcc && (
							<div className="flex items-center gap-2">
								<label className="text-sm font-medium text-kumo-subtle w-14 shrink-0">
									CC
								</label>
								<div className="flex-1">
									<Input
										type="text"
										size="sm"
										value={cc}
										onChange={(e) => setCc(e.target.value)}
										placeholder="Separate multiple addresses with commas"
									/>
								</div>
							</div>
						)}

						{showCcBcc && (
							<div className="flex items-center gap-2">
								<label className="text-sm font-medium text-kumo-subtle w-14 shrink-0">
									BCC
								</label>
								<div className="flex-1">
									<Input
										type="text"
										size="sm"
										value={bcc}
										onChange={(e) => setBcc(e.target.value)}
										placeholder="Separate multiple addresses with commas"
									/>
								</div>
							</div>
						)}

						<div className="flex items-center gap-2">
							<label className="text-sm font-medium text-kumo-subtle w-14 shrink-0">
								Subject
							</label>
							<div className="flex-1">
								<Input
									type="text"
									placeholder="Email subject"
									size="sm"
									value={subject}
									onChange={(e) => setSubject(e.target.value)}
									required
								/>
							</div>
						</div>
					</div>

					<div className="border border-kumo-line rounded-md overflow-hidden bg-kumo-base">
						<RichTextEditor
							value={body}
							onChange={setBody}
						/>
					</div>
				</div>

				{/* Footer actions */}
				<div className="mt-auto px-4 py-3 border-t border-kumo-line bg-kumo-fill/30 shrink-0 md:px-6">
					<div className="flex items-center justify-between">
						<div className="flex items-center gap-3">
							<Button type="button" variant="ghost" size="sm" onClick={requestClose} disabled={isSending}>
								Discard
							</Button>
							{autosaveLabel && (
								<span
									className="text-xs text-kumo-subtle"
									role="status"
									aria-live="polite"
								>
									{autosaveLabel}
								</span>
							)}
						</div>
						<div className="flex items-center gap-2">
							{!capabilities.sendMail && (
								<span className="text-xs text-kumo-subtle">
									이 환경에서는 메일을 보내지 않습니다. 작성한 내용은 초안으로 저장됩니다.
								</span>
							)}
							<Button
								type="button"
								variant={capabilities.sendMail ? "secondary" : "primary"}
								size="sm"
								loading={isSavingDraft}
								disabled={isSending}
								icon={<FloppyDiskIcon size={14} />}
								onClick={handleSaveDraft}
							>
								{isSavingDraft ? "Saving..." : "Save as Draft"}
							</Button>
							{capabilities.sendMail && (
								<Button
									type="submit"
									variant="primary"
									size="sm"
									loading={isSending}
									disabled={isSavingDraft || isSending}
									icon={<PaperPlaneTiltIcon size={14} />}
								>
									{isSending ? "Sending..." : "Send"}
								</Button>
							)}
						</div>
					</div>
				</div>
			</form>
		</div>
	);
}
