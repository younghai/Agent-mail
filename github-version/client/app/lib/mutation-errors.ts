// Mutations that fail without their own error UI are reported here. The root
// listens once and shows a toast, so a failed star, folder or save is not
// silent just because the caller forgot an onError.
import { ApiError } from "~/services/api";

type Listener = (message: string) => void;

const listeners = new Set<Listener>();
let lastMessage = "";
let lastAt = 0;

export function mutationErrorMessage(error: unknown): string {
	if (error instanceof ApiError && error.message) return error.message;
	if (error instanceof Error && error.message) return error.message;
	return "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
}

export function reportMutationError(error: unknown): void {
	const message = mutationErrorMessage(error);
	// The same failure can reach here from a retry or a burst of clicks; one
	// toast is enough.
	const now = Date.now();
	if (message === lastMessage && now - lastAt < 2000) return;
	lastMessage = message;
	lastAt = now;
	for (const listener of listeners) listener(message);
}

export function subscribeMutationErrors(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
