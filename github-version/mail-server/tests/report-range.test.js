import test from 'node:test';
import assert from 'node:assert/strict';
import { csvOf, dateRange } from '../src/lib/report-range.js';

const iso = (range) => [range.day, range.period, range.start.toISOString(), range.end.toISOString()];
// 2026-12-04 is a Friday. A Seoul day starts at 15:00 UTC the day before.
const SEOUL_MIDNIGHT = 'T15:00:00.000Z';

test('a period is counted in Seoul time, from the day named or today there', () => {
  assert.deepEqual(iso(dateRange({ date: '2026-12-04', period: 'day' })), ['2026-12-04', 'day', `2026-12-03${SEOUL_MIDNIGHT}`, `2026-12-04${SEOUL_MIDNIGHT}`]);
  assert.deepEqual(iso(dateRange({ date: '2026-12-04', period: 'week' })), ['2026-12-04', 'week', `2026-11-29${SEOUL_MIDNIGHT}`, `2026-12-06${SEOUL_MIDNIGHT}`], 'Monday to Sunday');
  assert.deepEqual(iso(dateRange({ date: '2026-12-04', period: 'month' })), ['2026-12-04', 'month', `2026-11-30${SEOUL_MIDNIGHT}`, `2026-12-31${SEOUL_MIDNIGHT}`]);
  assert.deepEqual(iso(dateRange({ date: '2026-12-04', period: 'configured', days: 30 })), ['2026-12-04', 'configured', `2026-11-04${SEOUL_MIDNIGHT}`, `2026-12-04${SEOUL_MIDNIGHT}`], 'the named day is the last of the thirty');
  // Half past one on December 4 in Seoul is still December 3 elsewhere.
  assert.equal(dateRange({ period: 'day', now: new Date('2026-12-03T16:30:00Z') }).day, '2026-12-04');
  // A month that turns, and a leap day.
  assert.deepEqual(iso(dateRange({ date: '2027-03-01', period: 'month' })), ['2027-03-01', 'month', '2027-02-28T15:00:00.000Z', '2027-03-31T15:00:00.000Z']);
  assert.equal(dateRange({ date: '2028-02-29', period: 'day' }).start.toISOString(), '2028-02-28T15:00:00.000Z');
});

test('a period that cannot be read is refused as the caller\'s mistake', () => {
  for (const asked of [{ period: 'year' }, { date: '2026-02-30' }, { date: '2026-13-01' }, { date: 'abc' }, { date: '2026-12-04', period: 'configured', days: 0 }, { days: 4000 }, { days: 1.5 }]) {
    assert.throws(() => dateRange({ date: '2026-12-04', period: 'day', ...asked }), (error) => error.code === 'VALIDATION_ERROR' && error.status === 400 && error.expose === true, JSON.stringify(asked));
  }
});

test('a report is written as spreadsheet text that no cell can turn into a formula', () => {
  assert.equal(csvOf([['단계', '건수'], ['Check Request', 3], [null, undefined]]), '\uFEFF"단계","건수"\r\n"Check Request","3"\r\n"",""');
  assert.equal(csvOf([['그가 "확정"이라 썼음', '줄\n바꿈']]), '\uFEFF"그가 ""확정""이라 썼음","줄\n바꿈"');
  // A value a spreadsheet would evaluate keeps its first character as text.
  assert.equal(csvOf([['=1+1', '+SUM(A1)', '-2', '@cmd', '  =HYPERLINK("x")', '보통', '-']]),
    '\uFEFF"\'=1+1","\'+SUM(A1)","\'-2","\'@cmd","\'  =HYPERLINK(""x"")","보통","\'-"');
});
