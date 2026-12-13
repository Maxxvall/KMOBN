import { describe, expect, it } from 'vitest';
import { Estimate, EstimateCategory, EstimateItem, EstimateStatus, EstimateSubgroup } from '../types';
import {
  buildActualItemComparison,
  buildActualComparisons,
  orderActualComparisonsForExport,
  calculateActualSummary,
  copyPlanToActual,
  invalidateChangedActuals,
  shouldShowActualRow,
} from './estimateActuals';

const makeItem = (patch: Partial<EstimateItem> = {}): EstimateItem => ({
  id: 'i1',
  name: 'Утеплитель',
  unit: 'м2',
  quantity: 10,
  price: 100,
  total: 1000,
  category: EstimateCategory.WALLS,
  subgroup: EstimateSubgroup.MATERIALS,
  ...patch,
});

const makeEstimate = (items: EstimateItem[]): Estimate => ({
  id: 'e1',
  estimateNumber: 'SM-1',
  client: 'Client',
  date: '2026-07-11',
  status: EstimateStatus.DRAFT,
  version: 1,
  items,
  total: items.reduce((sum, item) => sum + item.total, 0),
  buildingType: 'Дом',
  area: 100,
});

describe('estimateActuals', () => {
  it('invalidates a verified scope for changes to work or amounts, not notes or row order', () => {
    const first = makeItem({ actual: { source: 'verified', price: 100, quantity: 10 } });
    const second = makeItem({ ...first, id: 'i2' });
    const saved: Estimate = { ...makeEstimate([first, second]), houseExecutionStatus: 'actual-verified', houseActualVerifiedAt: '2026-12-13' };
    const edits = [[first], [first, second, makeItem({ id: 'third' })], ...[
      { name: 'Новая работа' }, { quantity: 20 }, { price: 500 }, { unit: 'шт' }, { actual: undefined },
    ].map(patch => [{ ...first, ...patch }, second])];
    for (const items of edits) {
      const changed = invalidateChangedActuals(saved, { ...saved, items });
      expect(changed.houseExecutionStatus).toBe('completed');
      expect(changed.houseActualVerifiedAt).toBeUndefined();
      expect(changed.items).toEqual(items);
    }
    const reordered = { ...saved, items: [second, { ...first, note: 'Проверено' }] };
    expect(invalidateChangedActuals(saved, reordered)).toBe(reordered);
    expect(saved.houseActualVerifiedAt).toBe('2026-12-13');
  });
  it('groups PlanFact export rows in estimate order without changing row values or screen order', () => {
    const estimate = makeEstimate([
      makeItem({ id: 'wall-1' }),
      makeItem({ id: 'roof', category: EstimateCategory.ROOF, actual: { quantity: 2, price: 30 } }),
      makeItem({ id: 'wall-2', price: 40, total: 400 }),
    ]);
    estimate.selectedSections = [EstimateCategory.LOGISTICS];
    estimate.sectionSnapshot = [
      { id: EstimateCategory.ROOF, label: 'Кровля', order: 0 },
      { id: EstimateCategory.LOGISTICS, label: 'Доставка', order: 1 },
      { id: EstimateCategory.WALLS, label: 'Стены', order: 2 },
    ];
    const rows = buildActualComparisons(estimate);
    const result = orderActualComparisonsForExport(estimate, rows);
    expect(result.map(row => row.id)).toEqual(['roof', 'wall-1', 'wall-2']);
    expect(rows.map(row => row.id)).toEqual(['wall-1', 'roof', 'wall-2']);
    expect(result[0]).toBe(rows[1]);
    expect(result.reduce((sum, row) => sum + row.planTotal, 0)).toBe(2400);
    expect(result[0].actualTotal).toBe(60);
  });
  it('uses actual totals in forecast when actual is complete', () => {
    const row = buildActualItemComparison(makeItem({
      actual: { unit: 'м2', quantity: 12, price: 110 },
    }));

    expect(row.planTotal).toBe(1000);
    expect(row.actualTotal).toBe(1320);
    expect(row.forecastTotal).toBe(1320);
    expect(row.diff).toBe(320);
    expect(row.diffPct).toBe(32);
  });

  it('falls back to plan in forecast when actual is not complete', () => {
    const row = buildActualItemComparison(makeItem({
      actual: { unit: 'м2', quantity: 12 },
    }));

    expect(row.actualTotal).toBeNull();
    expect(row.forecastTotal).toBe(1000);
    expect(row.diff).toBe(0);
    expect(row.hasActual).toBe(true);
    expect(row.isActualComplete).toBe(false);
  });

  it('counts actual-only rows only in actual and forecast totals', () => {
    const estimate = makeEstimate([
      makeItem({ actual: { unit: 'м2', quantity: 8, price: 100 } }),
      makeItem({
        id: 'i2',
        name: 'Сетка от грызунов',
        unit: 'уп',
        quantity: 0,
        price: 0,
        total: 0,
        actual: { unit: 'уп', quantity: 3, price: 500 },
        isActualOnly: true,
      }),
    ]);

    expect(calculateActualSummary(estimate)).toMatchObject({
      planTotal: 1000,
      actualFilledTotal: 2300,
      forecastTotal: 2300,
      diff: 1300,
      actualOnlyItems: 1,
    });
  });

  it('copies plan values to actual fields', () => {
    const copied = copyPlanToActual(makeItem());

    expect(copied.actual?.unit).toBe('м2');
    expect(copied.actual?.quantity).toBe(10);
    expect(copied.actual?.price).toBe(100);
    expect(copied.actual?.total).toBe(1000);
    expect(copied.actual?.updatedAt).toBeTruthy();
  });

  it('filters missing and different rows', () => {
    const completeSame = copyPlanToActual(makeItem());
    const missing = makeItem({ id: 'i2', actual: { quantity: 1 } });
    const different = makeItem({ id: 'i3', actual: { unit: 'м2', quantity: 11, price: 100 } });

    expect(shouldShowActualRow(completeSame, 'different')).toBe(false);
    expect(shouldShowActualRow(missing, 'missing')).toBe(true);
    expect(shouldShowActualRow(different, 'different')).toBe(true);
  });
});
