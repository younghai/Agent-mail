// A period to count a report over, as the server counts it: a day, the week of
// that day, its month, or the thirty days ending on it, all in Seoul time.
import { Tabs } from "@cloudflare/kumo";
import type { ReportPeriod } from "~/types/pipeline";
import { PERIOD_LABELS } from "~/lib/pipeline";

export const PERIODS: ReportPeriod[] = ["day", "week", "month", "configured"];

export default function PeriodPicker({ value, onChange }: { value: ReportPeriod; onChange: (value: ReportPeriod) => void }) {
	return (
		<Tabs
			value={value}
			onValueChange={(next) => onChange(next as ReportPeriod)}
			aria-label="기간"
			tabs={PERIODS.map((period) => ({ value: period, label: PERIOD_LABELS[period] }))}
		/>
	);
}
