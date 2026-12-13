import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Estimate, EstimateCategory, EstimateStatus, EstimateSubgroup } from '../../types';
import Analytics from '../Analytics';

vi.mock('@devigner-ui/icons', () => ({ IconDocument: () => null }));
vi.mock('../ui/date-range-picker', () => ({ DateRangePicker: () => null }));

const house = (id: string, total: number): Estimate => ({
  id, estimateNumber: id, version: 1, date: '2026-06-03', client: 'Тест',
  status: EstimateStatus.APPROVED, buildingType: 'Каркасный дом', area: 100,
  labelIds: ['system:typical-projects'], sqmPackage: 'warm-shell', total,
  items: [{ id: 'i', name: 'Стены', category: EstimateCategory.WALLS,
    subgroup: EstimateSubgroup.MATERIALS, quantity: 1, unit: 'шт', price: total, total }],
});

const showJune = (estimates: Estimate[]) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 30, 12));
  return renderToStaticMarkup(createElement(Analytics, { estimates, onUpdateSqmFields: () => {} })).replaceAll('\u00a0', ' ');
};

describe('обзор цены за м²', () => {
  afterEach(() => { vi.useRealTimers(); });
  const first = house('A', 3_000_000);
  const next = { ...first, version: 2, id: 'A2', status: EstimateStatus.DRAFT };

  it.each(['2026-06-04', '2026-07-04'])('не возвращает старую цену архивной сметы: %s', date => {
    const view = showJune([first, { ...next, date, isArchived: true }, house('B', 5_000_000)]);
    expect(view.includes('50 000 ₽/м²')).toBe(true);
    expect(view).toContain('Согласовано · 1 проект');
  });

  it('показывает цену выбранного периода, даже если в обороте последняя версия уже за июль', () => {
    const view = showJune([first, { ...next, date: '2026-07-04' }]);
    expect(view.includes('30 000 ₽/м²')).toBe(true);
    expect(view).toContain('Согласовано · 1 проект');
    expect(view).not.toMatch(/NaN|Infinity|∞/);
  });
});
