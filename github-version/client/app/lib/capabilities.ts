// What this build can actually do. The Replit production build cannot deliver
// mail and does not run the Python AI service: its server answers those
// requests with 403 and 503. It is the build that reads Outlook and runs the
// four steps itself. Components ask for a capability, never for the platform.
const isReplitProduction = import.meta.env.VITE_REPLIT_PRODUCTION === "true";

export const capabilities = {
	/** Deliver a message. Off means a message can only be saved as a draft. */
	sendMail: !isReplitProduction,
	/** Draft replies and chat with the AI service. */
	aiAssistant: !isReplitProduction,
	/** Workers AI is reached only from the Cloudflare deployment, never from Replit. */
	workersAi: !isReplitProduction,
	/** Administrator password login with a server session. */
	sessionLogin: isReplitProduction,
	/** Outlook mail, the four steps on a conversation, internal approval and the reports made from them. */
	requestPipeline: isReplitProduction,
};
