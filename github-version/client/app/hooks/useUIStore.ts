// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { create } from "zustand";
import type { Email } from "~/types";

export type ComposeMode = "new" | "reply" | "reply-all" | "forward";
export type AgentResultPlacement = "side" | "below";
export type AgentPanelTab = "conversation" | "drafts" | "verification";

export interface ComposeOptions {
	mode: ComposeMode;
	originalEmail?: Email | null;
	/** When editing a draft, this holds the draft email to pre-fill the composer */
	draftEmail?: Email | null;
	/** What the composer is writing, when it is neither a new message nor an edit of a stored draft. */
	title?: string;
}

interface UIState {
	// Side panel state
	selectedEmailId: string | null;
	isComposing: boolean;
	_previousEmailId: string | null;
	selectEmail: (id: string | null) => void;
	startCompose: (options?: ComposeOptions) => void;
	closePanel: () => void;
	closeCompose: () => void;

	// Compose options
	composeOptions: ComposeOptions;
	composeDirty: boolean;
	setComposeDirty: (dirty: boolean) => void;

	// Mobile sidebar
	isSidebarOpen: boolean;
	openSidebar: () => void;
	closeSidebar: () => void;
	toggleSidebar: () => void;

	// Agent panel
	isAgentPanelOpen: boolean;
	agentResultPlacement: AgentResultPlacement;
	toggleAgentPanel: () => void;
	setAgentResultPlacement: (placement: AgentResultPlacement) => void;

	// Command palette (⌘K)
	isCommandPaletteOpen: boolean;
	openCommandPalette: () => void;
	closeCommandPalette: () => void;
	toggleCommandPalette: () => void;

	// Agent panel active tab
	agentPanelTab: AgentPanelTab;
	setAgentPanelTab: (tab: AgentPanelTab) => void;
}

export const useUIStore = create<UIState>((set, get) => ({
	selectedEmailId: null,
	isComposing: false,
	_previousEmailId: null,
	composeOptions: { mode: "new", originalEmail: null },
	composeDirty: false,
	setComposeDirty: (dirty) => set({ composeDirty: dirty }),
	isSidebarOpen: false,
	isAgentPanelOpen: true,
	agentResultPlacement: "below",

	selectEmail: (id) => set({ selectedEmailId: id, isComposing: false }),

	startCompose: (options) =>
		set((state) => {
			const mode = options?.mode || "new";
			const isReplyOrForward = mode === "reply" || mode === "reply-all" || mode === "forward";
			return {
				isComposing: true,
				composeDirty: false,
				_previousEmailId: state.selectedEmailId,
				// Keep selectedEmailId when replying/forwarding so the thread stays visible
				selectedEmailId: isReplyOrForward ? state.selectedEmailId : null,
				composeOptions: options || { mode: "new", originalEmail: null },
				isSidebarOpen: false,
			};
		}),

	closePanel: () => set({ selectedEmailId: null, isComposing: false, composeDirty: false, _previousEmailId: null, composeOptions: { mode: "new" as const, originalEmail: null } }),

	closeCompose: () =>
		set((state) => ({
			isComposing: false,
			composeDirty: false,
			selectedEmailId: state._previousEmailId,
			_previousEmailId: null,
			composeOptions: { mode: "new" as const, originalEmail: null },
		})),

	openSidebar: () => set({ isSidebarOpen: true }),
	closeSidebar: () => set({ isSidebarOpen: false }),
	toggleSidebar: () => set({ isSidebarOpen: !get().isSidebarOpen }),

	toggleAgentPanel: () =>
		set((state) => ({
			isAgentPanelOpen: !state.isAgentPanelOpen,
			agentResultPlacement: !state.isAgentPanelOpen ? "side" : state.agentResultPlacement,
		})),

	setAgentResultPlacement: (placement) =>
		set({
			agentResultPlacement: placement,
			isAgentPanelOpen: placement === "side",
		}),

	isCommandPaletteOpen: false,
	openCommandPalette: () => set({ isCommandPaletteOpen: true }),
	closeCommandPalette: () => set({ isCommandPaletteOpen: false }),
	toggleCommandPalette: () =>
		set((state) => ({ isCommandPaletteOpen: !state.isCommandPaletteOpen })),

	agentPanelTab: "conversation",
	setAgentPanelTab: (tab) => set({ agentPanelTab: tab }),
}));
