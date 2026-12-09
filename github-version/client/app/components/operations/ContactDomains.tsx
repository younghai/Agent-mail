// The domains mail came from, each a way to see only that customer's work on
// this page. It narrows the request, campaign and report sections at once.
import { Empty, Loader } from "@cloudflare/kumo";
import { Link } from "react-router";
import { formatMoment } from "~/lib/pipeline";
import { useContacts } from "~/queries/pipeline";

const chip = "cursor-pointer rounded-full border px-3 py-1.5 text-sm transition-colors";

interface ContactDomainsProps {
	mailboxId: string;
	/** The chosen contact domain, or an empty string for every customer. */
	contact: string;
	onContact: (domain: string) => void;
	/** The Inbox of this mailbox, where customer conversations are opened. */
	inboxHref: string;
}

export default function ContactDomains({ mailboxId, contact, onContact, inboxHref }: ContactDomainsProps) {
	const domains = useContacts(mailboxId);

	if (domains.isPending) return <p className="flex items-center gap-2 py-2 text-sm text-kumo-subtle" role="status"><Loader size="sm" /> 불러오는 중…</p>;
	if (domains.error) return <p className="text-sm text-kumo-subtle">고객별 대화를 불러오지 못했습니다.</p>;
	if (domains.data.items.length === 0) {
		return (
			<Empty
				size="sm"
				title="아직 정리된 고객 대화가 없습니다"
				description="고객 대화에서 단계를 실행하면 고객 도메인별로 여기에 정리되고, 고객을 골라 그 고객의 요청·캠페인·리포트만 볼 수 있습니다."
				contents={<Link to={inboxHref} className="rounded-lg border border-kumo-line bg-kumo-base px-3 py-1.5 text-sm font-medium text-kumo-default no-underline hover:bg-kumo-tint">받은편지함 열기</Link>}
			/>
		);
	}
	return (
		<div className="space-y-2">
			<div className="flex flex-wrap gap-2" role="group" aria-label="고객별 대화">
				<button type="button" aria-pressed={contact === ""} onClick={() => onContact("")} className={`${chip} ${contact === "" ? "border-kumo-line bg-kumo-fill font-semibold text-kumo-default" : "border-transparent text-kumo-subtle hover:bg-kumo-tint"}`}>
				전체 고객
				</button>
				{domains.data.items.map((item) => {
					const chosen = contact === item.domain;
					return (
						<button
							key={item.domain}
							type="button"
							aria-pressed={chosen}
							onClick={() => onContact(chosen ? "" : item.domain)}
							className={`${chip} ${chosen ? "border-kumo-line bg-kumo-fill font-semibold text-kumo-default" : "border-kumo-line bg-kumo-base text-kumo-default hover:bg-kumo-tint"}`}
						>
							{item.domain}
							<span className="ml-1.5 text-xs text-kumo-subtle">대화 {item.threads}</span>
							<span className="sr-only">, 최근 {formatMoment(item.latest)}</span>
						</button>
					);
				})}
			</div>
			<p className="text-xs text-kumo-subtle">
				{contact ? `${contact}의 요청·캠페인·리포트만 보고 있습니다. 고객을 다시 누르면 전체를 봅니다.` : "고객을 누르면 그 고객의 요청·캠페인·리포트만 봅니다."}
			</p>
		</div>
	);
}
