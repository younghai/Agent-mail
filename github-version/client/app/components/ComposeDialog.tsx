import { useCallback, useEffect, useRef } from "react";
import ComposePanel from "~/components/ComposePanel";
import { useUIStore } from "~/hooks/useUIStore";

/**
 * The composer on views that have no split pane for it: settings, admin
 * pages, Inbox Zero. Where a view renders ComposePanel inline, pass `hidden`.
 *
 * The dialog keeps the keyboard inside itself, restores focus and the page
 * scroll on close, and asks the panel itself to close so that unsaved text is
 * confirmed and its local snapshot cleared in one place.
 */
export default function ComposeDialog({ hidden = false }: { hidden?: boolean }) {
	const isComposing = useUIStore((state) => state.isComposing);
	const closeCompose = useUIStore((state) => state.closeCompose);
	const open = isComposing && !hidden;
	const containerRef = useRef<HTMLDivElement>(null);
	const closeRef = useRef<() => void>(closeCompose);

	const registerClose = useCallback((close: () => void) => {
		closeRef.current = close;
	}, []);
	const requestClose = useCallback(() => closeRef.current(), []);

	useEffect(() => {
		if (!open) return;
		const container = containerRef.current;
		const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";

		const focusable = () => Array.from(container?.querySelectorAll<HTMLElement>(
			'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
		) ?? []).filter((element) => element.offsetParent !== null);
		focusable()[0]?.focus();

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				requestClose();
				return;
			}
			if (event.key !== "Tab") return;
			const nodes = focusable();
			if (!nodes.length) return;
			const first = nodes[0];
			const last = nodes[nodes.length - 1];
			if (event.shiftKey && document.activeElement === first) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && document.activeElement === last) {
				event.preventDefault();
				first.focus();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			document.body.style.overflow = previousOverflow;
			previous?.focus();
		};
	}, [open, requestClose]);

	if (!open) return null;

	return (
		<div
			ref={containerRef}
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 md:p-10"
			role="dialog"
			aria-modal="true"
			aria-label="메일 작성"
			onClick={(event) => {
				if (event.target === event.currentTarget) requestClose();
			}}
		>
			<div className="h-full max-h-[760px] w-full max-w-3xl overflow-hidden rounded-xl border border-kumo-line bg-kumo-base shadow-xl">
				<ComposePanel insideDialog onRegisterClose={registerClose} />
			</div>
		</div>
	);
}
