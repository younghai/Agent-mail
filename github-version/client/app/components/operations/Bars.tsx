// Figures side by side as bars: a label, its share of the largest, and its count.
export default function Bars({ rows }: { rows: Array<{ label: string; count: number }> }) {
	const max = Math.max(...rows.map((row) => row.count), 1);
	if (rows.length === 0) return <p className="text-sm text-kumo-subtle">없음</p>;
	return (
		<div className="space-y-3">
			{rows.map((row) => (
				<div key={row.label} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-3 text-sm">
					<div className="truncate text-kumo-subtle" title={row.label}>{row.label}</div>
					<div className="h-3 overflow-hidden rounded-full bg-kumo-fill">
						<div className="h-full rounded-full bg-kumo-brand" style={{ width: `${Math.max((row.count / max) * 100, row.count > 0 ? 6 : 0)}%` }} />
					</div>
					<div className="text-right font-medium text-kumo-default">{row.count}</div>
				</div>
			))}
		</div>
	);
}
