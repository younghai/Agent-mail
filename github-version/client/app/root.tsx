// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import {
	LinkProvider,
	Loader,
	Toasty,
	TooltipProvider,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { forwardRef, useCallback, useEffect, useState } from "react";
// Sentry init lives in app/entry.client.tsx so it never runs during SSR.
import {
	isRouteErrorResponse,
	Links,
	Meta,
	Outlet,
	Link as RouterLink,
	Scripts,
	ScrollRestoration,
} from "react-router";
import CommandPalette from "~/components/CommandPalette";
import ErrorFallback from "~/components/ErrorFallback";
import { useKeyboardShortcut } from "~/hooks/useKeyboardShortcut";
import { useUIStore } from "~/hooks/useUIStore";
import { reportMutationError, subscribeMutationErrors } from "~/lib/mutation-errors";
import { captureBrowserError } from "~/lib/observability/sentry";
import { ApiError } from "~/services/api";
import "./index.css";

function makeQueryClient() {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: 0,
				refetchOnMount: true,
				refetchOnWindowFocus: true,
				retry: (failureCount, error) => {
					// Don't retry 4xx errors (not found, unauthorized, etc.)
					if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
						return false;
					}
					return failureCount < 2;
				},
			},
		},
		mutationCache: new MutationCache({
			onError: (error, _variables, _context, mutation) => {
				// A mutation that shows its own error (the composer does) opts out.
				if (mutation.meta?.errorHandled) return;
				reportMutationError(error);
			},
		}),
	});
}

// Lazy singleton for the browser — avoids module-scope instantiation that
// leaks cache across SSR requests.
let browserQueryClient: QueryClient | undefined;
function getQueryClient() {
	if (typeof window === "undefined") {
		// SSR: always create a fresh client per request to prevent cross-user cache leaks
		return makeQueryClient();
	}
	// Browser: reuse the same client across navigations
	if (!browserQueryClient) browserQueryClient = makeQueryClient();
	return browserQueryClient;
}

const KumoLink = forwardRef<
	HTMLAnchorElement,
	React.AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string }
>(function KumoLink({ href, ...props }, ref) {
	if (href && !href.startsWith("http")) {
		return (
			<RouterLink to={href} ref={ref} {...(props as Record<string, unknown>)} />
		);
	}
	return <a href={href} ref={ref} {...props} />;
});

export function Layout({ children }: { children: React.ReactNode }) {
	return (
		<html lang="ko">
			<head>
				<meta charSet="UTF-8" />
				<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
				<link
					rel="icon"
					type="image/x-icon"
					href="/favicon.ico"
					sizes="48x48 32x32 16x16"
				/>
				<meta name="viewport" content="width=device-width, initial-scale=1.0" />
				<title>Agentic Inbox</title>
				<Meta />
				<Links />
			</head>
			<body className="bg-kumo-recessed text-kumo-default antialiased">
				{children}
				<ScrollRestoration />
				<Scripts />
			</body>
		</html>
	);
}

export function HydrateFallback() {
	return (
		<div className="flex items-center justify-center h-screen">
			<Loader size="lg" />
		</div>
	);
}

function MutationErrorToasts() {
	const toastManager = useKumoToastManager();
	useEffect(() => subscribeMutationErrors((message) => {
		toastManager.add({ title: message, variant: "error" });
	}), [toastManager]);
	return null;
}

function GlobalShortcuts() {
	const {
		toggleCommandPalette,
		isCommandPaletteOpen,
		closeCommandPalette,
		selectedEmailId,
		isComposing,
		closePanel,
	} = useUIStore();
	const togglePalette = useCallback(
		() => toggleCommandPalette(),
		[toggleCommandPalette],
	);
	// Escape priority: palette → email panel. A composer handles its own Escape
	// so that unsaved text is confirmed; this never closes one.
	const onEscape = useCallback(() => {
		if (isCommandPaletteOpen) {
			closeCommandPalette();
			return;
		}
		if (isComposing) return;
		if (selectedEmailId) {
			closePanel();
		}
	}, [
		isCommandPaletteOpen,
		closeCommandPalette,
		selectedEmailId,
		isComposing,
		closePanel,
	]);
	useKeyboardShortcut("mod+k", togglePalette, { allowInInputs: true });
	useKeyboardShortcut("Escape", onEscape);
	return null;
}

export default function App() {
	// Use useState to ensure each SSR request gets a fresh client while the
	// browser reuses the same singleton across navigations.
	const [queryClient] = useState(getQueryClient);
	return (
		<QueryClientProvider client={queryClient}>
			<LinkProvider component={KumoLink}>
				<TooltipProvider>
					<Toasty>
						<MutationErrorToasts />
						<GlobalShortcuts />
						<CommandPalette />
						<Outlet />
					</Toasty>
				</TooltipProvider>
			</LinkProvider>
		</QueryClientProvider>
	);
}

export function ErrorBoundary({ error }: { error: unknown }) {
	let title = "Something went wrong";
	let description = "An unexpected error occurred. Please try again.";
	let status: number | null = null;
	let isRuntimeError = false;

	if (isRouteErrorResponse(error)) {
		status = error.status;
		if (error.status === 404) {
			title = "Page not found";
			description =
				"The page you're looking for doesn't exist or has been moved.";
		} else {
			title = `Error ${error.status}`;
			description = error.statusText || description;
		}
	} else if (error instanceof Error) {
		isRuntimeError = true;
		if (import.meta.env.DEV) {
			description = error.message;
		}
	}

	const [eventId, setEventId] = useState<string | undefined>();
	useEffect(() => {
		if (isRuntimeError && error instanceof Error) {
			captureBrowserError(error).then(setEventId);
		}
	}, [error, isRuntimeError]);

	return (
		<ErrorFallback
			title={title}
			description={description}
			status={status}
			eventId={eventId}
			onRetry={isRuntimeError ? () => window.location.reload() : undefined}
		/>
	);
}
