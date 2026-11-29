import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { adminPageFill } from "../app/admin/pageFrame.ts";

const appDir = join(import.meta.dirname, "..", "app");

// The route files mounted under the mailbox layout, following the one-line re-exports
// such as routes/mailbox-admin.tsx to the page they render.
function pagesUnderMailboxLayout(): string[] {
	const routes = readFileSync(join(appDir, "routes.ts"), "utf8");
	const layout = routes.match(/route\("mailbox\/:mailboxId"[^\n]*\n([\s\S]*?)\n\t\]\),/);
	assert.ok(layout, "routes.ts must list the children of the mailbox layout on the lines after it");
	const files = [...layout[1].matchAll(/"routes\/[^"]+"/g)].map((match) => join(appDir, match[0].replaceAll('"', "")));
	const resolvePage = (file: string): string => {
		assert.ok(existsSync(file), `${file} is declared in routes.ts but does not exist`);
		const reexport = readFileSync(file, "utf8").match(/^export \{[^}]*\} from "(\.\/[^"]+)";/m);
		return reexport ? resolvePage(join(dirname(file), `${reexport[1]}.tsx`)) : file;
	};
	return files.map(resolvePage);
}

describe("admin page frame", () => {
	it("asks for the viewport height only when the page stands alone", () => {
		assert.equal(adminPageFill(undefined).includes("min-h-screen"), true);
		assert.equal(adminPageFill("a-mailbox").includes("min-h-screen"), false);
		assert.equal(adminPageFill("a-mailbox").includes("h-full"), true);
	});

	it("no page under the mailbox layout asks for the viewport height", () => {
		// The layout hands each page the space below its banner. A viewport-sized page is
		// taller than that, and the first scrollIntoView slides the page top under the banner.
		const pages = pagesUnderMailboxLayout();
		assert.ok(pages.length > 0, "found no pages under the mailbox layout");
		const tooTall = pages
			.filter((file) => readFileSync(file, "utf8").includes("min-h-screen"))
			.map((file) => file.slice(appDir.length + 1));
		assert.deepEqual(tooTall, []);
	});
});
