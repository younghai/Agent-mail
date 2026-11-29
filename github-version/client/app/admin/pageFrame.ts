// Admin pages render in two places: on their own at /admin, and inside the mailbox layout,
// below its banner. A viewport-sized minimum only fits the first. Inside the layout it makes
// the page taller than its container, and the first scrollIntoView slides the page top under
// the banner, where the back link disappears.
export function adminPageFill(mailboxSlug: string | undefined) {
	return mailboxSlug ? "h-full" : "h-full min-h-screen";
}
