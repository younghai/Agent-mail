// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
	APPROVAL_LABELS,
	graphStateNote,
	latestAnswered,
	replyAsHtml,
	settingLines,
	stepState,
	syncSummary,
} from "../app/lib/pipeline.ts";

const card = (action: string, id: string) => ({ action, id } as any);

test("a step's state follows the conversation and the cards made from it", () => {
	const cards = { current: { summarize: card("summarize", "a") }, history: [card("summarize", "a"), card("check_request", "old")] };
	assert.deepEqual(
		[
			stepState("summarize", cards, false, false),
			stepState("check_request", cards, false, false),
			stepState("draft_reply", cards, false, false),
			stepState("prepare_campaign", cards, true, false),
			stepState("draft_reply", cards, false, true),
		],
		["saved", "stale", "empty", "running", "failed"],
	);
	// Running or failed outranks an answer that exists.
	assert.equal(stepState("summarize", cards, true, false), "running");
	assert.equal(stepState("summarize", cards, false, true), "failed");
});

test("the card shown first is the last step that has an answer, in the order the steps are run", () => {
	assert.equal(latestAnswered({ current: {} }), null);
	assert.equal(latestAnswered({ current: { summarize: card("summarize", "a") } }), "summarize");
	assert.equal(
		latestAnswered({ current: { summarize: card("summarize", "a"), check_request: card("check_request", "b") } }),
		"check_request",
	);
	assert.equal(
		latestAnswered({ current: { draft_reply: card("draft_reply", "c"), prepare_campaign: card("prepare_campaign", "d") } }),
		"prepare_campaign",
	);
});

test("a read of the Inbox is described in one sentence", () => {
	assert.equal(syncSummary({ status: "completed", pages: 1, changed: 0, reason: null }), "새 메일이 없습니다. 받은편지함은 최신 상태입니다.");
	assert.equal(syncSummary({ status: "completed", pages: 2, changed: 4, reason: null }), "Outlook에서 메일 4건을 가져왔습니다.");
	assert.match(syncSummary({ status: "page_limit", pages: 2, changed: 4, reason: null }), /아직 다 읽지 못했습니다\(2페이지, 4건\)/);
	const expired = syncSummary({ status: "resync_required", pages: 0, changed: 0, reason: "cursor_expired" });
	assert.match(expired, /처음부터 다시 읽기/);
	assert.match(expired, /그대로 있습니다/);
	assert.doesNotMatch(syncSummary({ status: "race_lost", pages: 0, changed: 0, reason: null }), /새 메일이 없습니다/);
});

test("the Outlook connection state says what to do, by the name of a secret and never its value", () => {
	const ready = graphStateNote({ state: "ready", missing: [], invalid: null, bootstrapDays: 7, user: "insider@bizmatrixx.com", scheduleMinutes: null });
	assert.match(ready, /insider@bizmatrixx\.com/);
	assert.match(ready, /본문은 대화를 열 때만/);
	const missing = graphStateNote({ state: "incomplete", missing: ["GRAPH_CLIENT_SECRET", "GRAPH_TENANT_ID"], invalid: null, bootstrapDays: null, user: "", scheduleMinutes: null });
	assert.match(missing, /GRAPH_CLIENT_SECRET, GRAPH_TENANT_ID/);
	const invalid = graphStateNote({ state: "invalid", missing: [], invalid: "GRAPH_PAGE_SIZE", bootstrapDays: null, user: "", scheduleMinutes: null });
	assert.match(invalid, /GRAPH_PAGE_SIZE 값이/);
	assert.equal(
		graphStateNote({ state: "not_configured", missing: [], invalid: null, bootstrapDays: null, user: "", scheduleMinutes: null }).includes("MAIL"),
		false,
		"the mail permission is described in the settings card, not here",
	);
});

test("a reply draft becomes escaped paragraphs, with line breaks kept", () => {
	assert.equal(replyAsHtml("안녕하세요.\n확인했습니다.\n\n감사합니다."), "<p>안녕하세요.<br>확인했습니다.</p><p>감사합니다.</p>");
	assert.equal(replyAsHtml(`<b>"가격"</b> & 일정`), "<p>&lt;b&gt;&quot;가격&quot;&lt;/b&gt; &amp; 일정</p>");
});

test("campaign settings become readable lines", () => {
	assert.deepEqual(settingLines({ page: "/oled", seconds: 15, on: true, none: null, list: ["mobile", "pc"] }), [
		["page", "/oled"],
		["seconds", "15"],
		["on", "true"],
		["none", "—"],
		["list", "mobile, pc"],
	]);
	assert.deepEqual(settingLines(undefined), []);
});

test("every state a submission can be listed in has the words the approver reads", () => {
	assert.deepEqual(Object.keys(APPROVAL_LABELS).sort(), ["approved", "pending", "rejected", "superseded"]);
	assert.equal(APPROVAL_LABELS.superseded, "새 결과로 대체");
});
