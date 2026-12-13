import { localDayKey, parseCalendarDate } from '../../services/calendarDate';

export type PeriodPreset = 'month' | 'quarter' | 'year' | 'all' | 'custom';

function monthsBefore(date: Date, count: number) {
  const last = new Date(date.getFullYear(), date.getMonth() - count + 1, 0);
  last.setDate(Math.min(date.getDate(), last.getDate()));
  return last;
}

// Both charts and the turnover delta use the same non-overlapping calendar days.
export function groupByPeriod<T extends { date: string }>(
  estimates: T[], preset: PeriodPreset, from: string, to: string, now: Date,
) {
  const dated = estimates.map(row => ({ row, day: localDayKey(row.date) })).filter(entry => entry.day);
  const today = localDayKey(now);
  const first = dated.reduce((min, e) => e.day < min ? e.day : min, dated[0]?.day ?? today);
  const last = dated.reduce((max, e) => e.day > max ? e.day : max, today);
  const months = preset === 'month' ? 1 : preset === 'quarter' ? 3 : 12;
  const custom = preset === 'custom';
  const all = preset === 'all';
  const endKey = custom ? localDayKey(to) || last : all ? last : today;
  const end = parseCalendarDate(endKey);
  const startKey = custom ? localDayKey(from) || first : all ? first : localDayKey(monthsBefore(end, months));
  const start = parseCalendarDate(startKey);
  const previousStart = monthsBefore(start, months);
  if (custom) {
    const days = (Date.parse(endKey) - Date.parse(startKey)) / 86400000 + 1;
    previousStart.setTime(start.getTime());
    previousStart.setDate(start.getDate() - days);
  }
  const previousKey = localDayKey(previousStart);
  const current: T[] = [];
  const previous: T[] = [];
  for (const { day, row } of dated) {
    if (day >= startKey && day <= endKey) current.push(row);
    else if (!all && day >= previousKey && day < startKey) previous.push(row);
  }
  return { start, end, current, previous };
}
