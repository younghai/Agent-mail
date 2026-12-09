// A period asked for by a day and a length, counted in Seoul time.
//
//   day          the day itself, or today in Seoul when none is named
//   week         the Monday-to-Sunday week of that day
//   month        the calendar month of that day
//   configured   the `days` days ending on that day
//
// The answer is the half-open interval [start, end) as instants, so that it
// can be compared with stored times whatever the server's own zone is.

const SEOUL = 9 * 3600_000;
const PERIODS = ['day', 'week', 'month', 'configured'];

export class RangeError extends Error {
  constructor() {
    super('기준일 또는 기간이 잘못되었습니다.');
    this.code = 'VALIDATION_ERROR';
    this.status = 400;
    this.expose = true;
  }
}

export function dateRange({ date, period = 'week', now = new Date(), days = 30 } = {}) {
  const seoulDay = new Date(now.getTime() + SEOUL).toISOString().slice(0, 10);
  const day = String(date || '').trim() || seoulDay;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !PERIODS.includes(period) || !Number.isSafeInteger(days) || days < 1 || days > 3650) throw new RangeError();
  // Calendar arithmetic on the day as a plain date; the zone is put back at the end.
  const start = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== day) throw new RangeError();
  const end = new Date(start);
  if (period === 'configured') {
    start.setUTCDate(start.getUTCDate() - days + 1);
    end.setUTCDate(end.getUTCDate() + 1);
  } else if (period === 'month') {
    start.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 1, 1);
  } else if (period === 'week') {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    end.setUTCDate(end.getUTCDate() - ((end.getUTCDay() + 6) % 7) + 7);
  } else {
    end.setUTCDate(end.getUTCDate() + 1);
  }
  return { day, period, start: new Date(start.getTime() - SEOUL), end: new Date(end.getTime() - SEOUL) };
}

// The cells of a spreadsheet, as text: every value quoted, and a value that a
// spreadsheet would take as a formula kept as the text it is.
export function csvOf(rows) {
  const cell = (value) => {
    const text = String(value ?? '');
    return `"${(/^[\s]*[=+@-]/u.test(text) ? "'" : '')}${text.replaceAll('"', '""')}"`;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`;
}
