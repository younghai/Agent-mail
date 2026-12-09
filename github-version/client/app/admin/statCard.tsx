// One figure of the Operations pages.
export interface StatCardProps {
	label: string;
	value: string | number;
	detail?: string;
}

export function StatCard({ label, value, detail }: StatCardProps) {
	return (
		<div className="rounded-2xl border border-kumo-line bg-kumo-base p-4 shadow-sm">
			<div className="text-xs uppercase tracking-[0.16em] text-kumo-subtle">{label}</div>
			<div className="mt-2 text-3xl font-semibold text-kumo-default">{value}</div>
			{detail && <div className="mt-1 text-sm text-kumo-subtle">{detail}</div>}
		</div>
	);
}
