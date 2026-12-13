import { describe, expect, it } from 'vitest';
import { groupByPeriod } from './period';

describe('analytics calendar windows', () => {
  it('counts each boundary day once and clamps the monthly start to February', () => {
    const rows = [
      { date: '2024-02-28' },
      { date: '2024-02-29' },
      { date: new Date(2024, 2, 31, 22).toISOString() },
      { date: '2024-04-01' },
    ];
    const result = groupByPeriod(rows, 'month', '', '', new Date(2024, 2, 31, 11));
    expect(result.current).toEqual(rows.slice(1, 3));
    expect(result.previous).toEqual([rows[0]]);
  });

  it('compares a custom range with the same number of preceding local days', () => {
    const rows = ['2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09'].map(date => ({ date }));
    const result = groupByPeriod(rows, 'custom', '2026-03-08', '2026-03-09', new Date(2026, 11, 13));
    expect(result.current).toEqual(rows.slice(3));
    expect(result.previous).toEqual(rows.slice(1, 3));
  });
});
