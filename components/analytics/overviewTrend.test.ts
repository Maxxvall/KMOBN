import { describe, expect, it } from 'vitest';
import { EstimateCategory } from '../../types';
import { groupTrend, trendIntervals } from './overviewTrend';

describe('estimate trend', () => {
  it('aligns complete weeks to the last local day and keeps earlier amounts in a partial week', () => {
    const { first, last, step, ends } = trendIntervals(new Date(2026, 2, 1), new Date(2026, 2, 15), 7);
    const dates = ['2026-03-01', '2026-03-02', new Date(2026, 2, 8, 23, 59).toISOString(), '2026-03-09', '2026-03-15'];
    const rows = dates.map((date, i) => ({ date, total: i + 1, items: [] }));
    expect(groupTrend(rows, last, ends.length, step, '')).toEqual([1, 5, 9]);
    const prior = ['2026-02-12', '2026-02-14', '2026-02-15', '2026-02-28'];
    expect(groupTrend(prior.map(date => ({ date, total: 1, items: [] })), first - 1, ends.length, step, ''))
      .toEqual([2, 1, 1]);
  });

  it('sums stored section amounts before display rounding and preserves empty intervals', () => {
    const { last, step, ends } = trendIntervals(new Date(2026, 0, 1), new Date(2026, 0, 3), 1);
    const item = { name: 'Доска', price: 25, quantity: 1, unit: 'шт.' };
    const row = { date: '2026-01-02', total: 35, items: [
      { ...item, id: 'a', category: EstimateCategory.WALLS, total: 10.25 },
      { ...item, id: 'b', category: EstimateCategory.ROOF, total: 24.75 },
    ] };
    expect(groupTrend([row, row], last, ends.length, step, EstimateCategory.WALLS)).toEqual([0, 20.5, 0]);
  });
});
