import { localDayKey } from '../../services/calendarDate';
import type { Estimate } from '../../types';

const DAY_MS = 86_400_000;
// Day numbers count local calendar days even when a daylight-saving change
// makes an elapsed day shorter or longer than 24 hours.
const dayNumber = (date: Date | string) => Date.parse(localDayKey(date)) / DAY_MS;
const label = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const trendDate = (day: number) => label.format(day * DAY_MS).replace('.', '');

export function trendIntervals(start: Date, end: Date, interval: number) {
  const first = dayNumber(start);
  const last = dayNumber(end);
  const days = Math.max(1, last - first + 1);
  const steps = [1, 3, 7, 14, 30, 60, 90, 180, 365].filter(size => days / size <= 28 && days / size >= 2);
  const step = steps.includes(interval) ? interval : steps[0] ?? Math.ceil(days / 12);
  const count = Math.ceil(days / step);
  const ends = Array.from({ length: count }, (_, i) => last - (count - 1 - i) * step);
  return { first, last, steps, step, ends };
}

// The caller has already filtered both time windows. Align their ends so
// a partial week falls at the beginning and a longer prior month is retained.
export function groupTrend(
  rows: Pick<Estimate, 'date' | 'total' | 'items'>[],
  lastDay: number,
  count: number,
  step: number,
  category: string,
) {
  const bins = Array<number>(count).fill(0);
  for (const row of rows) {
    const day = dayNumber(row.date);
    if (!Number.isFinite(day)) continue;
    const index = Math.max(0, Math.min(count - 1, count - 1 - Math.floor((lastDay - day) / step)));
    bins[index] += category
      ? row.items.reduce((sum, item) => item.category === category ? sum + item.total : sum, 0)
      : row.total;
  }
  return bins;
}
