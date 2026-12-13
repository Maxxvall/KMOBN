import { describe, expect, it } from 'vitest';
import {
  EstimateCategory,
  EstimateStatus,
  EstimateSubgroup,
  type Estimate,
  type EstimateItem,
  type Material,
} from '../types';
import { applyCatalogMaterialPrice, buildMaterialPriceIndex, calculateEstimateTotal, checkMaterialPrice, recalculateEstimateWorkPrices } from './estimatePricing';

const makeMaterial = (id: string, patch: Partial<Material> = {}): Material => ({
  id,
  name: 'OSB 9 mm',
  price: 800,
  lastUpdated: '2026-07-30T00:00:00.000Z',
  category: EstimateCategory.WALLS,
  ...patch,
});

const makeItem = (patch: Partial<EstimateItem> = {}): EstimateItem => ({
  id: 'item-1',
  name: 'OSB 9 mm',
  unit: 'sheet',
  quantity: 2,
  price: 700,
  total: 1400,
  category: EstimateCategory.WALLS,
  subgroup: EstimateSubgroup.MATERIALS,
  ...patch,
});

const makeEstimate = (items: EstimateItem[]): Estimate => ({
  id: 'estimate-1',
  estimateNumber: 'SM-1',
  client: 'Client',
  date: '2026-07-30',
  status: EstimateStatus.DRAFT,
  version: 1,
  items,
  total: items.reduce((sum, item) => sum + item.total, 0),
  buildingType: 'House',
  area: 100,
});

describe('calculateEstimateTotal', () => {
  it('is the single total formula: the estimate total equals the sum of item totals', () => {
    const items = [
      makeItem({ quantity: 2, price: 700, total: 1400 }),
      makeItem({ id: 'item-2', name: 'Плинтус', quantity: 0.5, price: 300, total: 150 }),
      makeItem({ id: 'item-3', name: 'Доставка', quantity: 3, price: 0, total: 0 }),
    ];

    expect(calculateEstimateTotal(items)).toBe(1550);
  });

  it('returns 0 for an empty estimate', () => {
    expect(calculateEstimateTotal([])).toBe(0);
  });

  it('does not recompute quantity × price, so a stale total still wins over a product', () => {
    // The invariant "estimate total = Σ item.total" is the ownership boundary:
    // callers keep item.total = quantity × price, the total function sums totals.
    const inconsistent = makeItem({ quantity: 4, price: 100, total: 123 });

    expect(calculateEstimateTotal([inconsistent])).toBe(123);
  });
});

describe('checkMaterialPrice', () => {
  it('resolves by catalogMaterialId even when the item name changed', () => {
    const linked = makeMaterial('material-1', { name: 'Catalog name' });
    const result = checkMaterialPrice(
      makeItem({ name: 'Edited estimate name', catalogMaterialId: linked.id }),
      [makeMaterial('other'), linked],
    );

    expect(result).toMatchObject({
      status: 'outdated',
      material: linked,
      catalogPrice: 800,
      matchedBy: 'id',
    });
  });

  it('falls back to one normalized name match', () => {
    const material = makeMaterial('material-1', { name: '  OSB   9 MM  ' });

    expect(checkMaterialPrice(makeItem({ name: 'osb 9 mm' }), [material])).toMatchObject({
      status: 'outdated',
      material,
      matchedBy: 'name',
    });
  });

  it('returns missing when no material matches', () => {
    expect(checkMaterialPrice(makeItem({ name: 'Plywood' }), [makeMaterial('material-1')]))
      .toEqual({ status: 'missing' });
  });

  it('returns ambiguous for duplicate normalized names', () => {
    const duplicates = [
      makeMaterial('material-1', { name: 'OSB 9 mm' }),
      makeMaterial('material-2', { name: '  osb   9 MM ' }),
    ];

    expect(checkMaterialPrice(makeItem(), duplicates)).toEqual({ status: 'ambiguous' });
  });

  it.each([
    { itemPrice: 800, catalogPrice: 800, expected: 'current' },
    { itemPrice: 700, catalogPrice: 800, expected: 'outdated' },
    { itemPrice: 0, catalogPrice: 0, expected: 'current' },
    { itemPrice: 700, catalogPrice: 0, expected: 'outdated' },
  ] as const)('reports $expected for item price $itemPrice and catalog price $catalogPrice', ({
    itemPrice,
    catalogPrice,
    expected,
  }) => {
    const result = checkMaterialPrice(
      makeItem({ price: itemPrice }),
      [makeMaterial('material-1', { price: catalogPrice })],
    );

    expect(result.status).toBe(expected);
  });
});

describe('checkMaterialPrice with a prebuilt name index', () => {
  // ё/е, case, and whitespace must match exactly like the linear scan.
  const catalog = [
    makeMaterial('m1', { name: 'OSB 9 mm' }),
    makeMaterial('m2', { name: 'Ёлка обрезная' }),
    makeMaterial('m3', { name: 'ёлка Обрезная' }),
    makeMaterial('m4', { name: 'Плёнка  200 мкм' }),
    makeMaterial('m5', { name: 'Плёнка 200 мкм' }),
    makeMaterial('m6', { name: 'Уникальная позиция' }),
  ];
  const index = buildMaterialPriceIndex(catalog);
  const items = [
    makeItem({ name: 'osb 9 MM', price: 800 }),
    makeItem({ name: 'ЁЛКА ОБРЕЗНАЯ', price: 700 }),
    makeItem({ name: 'плёнка 200 мкм' }),
    makeItem({ name: 'Нет в каталоге' }),
    makeItem({ name: '   ' }),
    makeItem({ name: 'Catalog name', catalogMaterialId: 'm1' }),
  ];

  it('returns the same verdicts as the linear scan for every item', () => {
    for (const item of items) {
      expect(checkMaterialPrice(item, catalog, index)).toEqual(checkMaterialPrice(item, catalog));
    }
  });

  it('keeps the ambiguous verdict for duplicate names', () => {
    // m2 and m3 normalize to the same key (normalizeKey keeps ё but lowercases).
    expect(checkMaterialPrice(items[1], catalog, index)).toEqual({ status: 'ambiguous' });
  });

  it('reports missing for absent and empty names', () => {
    expect(checkMaterialPrice(items[3], catalog, index)).toEqual({ status: 'missing' });
    expect(checkMaterialPrice(items[4], catalog, index)).toEqual({ status: 'missing' });
  });

  it('respects the edited item price for current/outdated without rescans', () => {
    expect(checkMaterialPrice(items[0], catalog, index)).toMatchObject({
      status: 'current',
      matchedBy: 'name',
    });
  });
});

describe('checkMaterialPrice with a prebuilt ID index', () => {
  it('reproduces every checkMaterialPrice verdict through the index', () => {
    const materials = [
      makeMaterial('material-1', { name: 'OSB 9 mm', price: 800 }),
      makeMaterial('material-2', { name: '  osb   9 MM ', price: 700 }),
      makeMaterial('material-3', { name: 'Plywood', price: 500 }),
    ];
    const index = buildMaterialPriceIndex(materials);

    const cases: Array<Parameters<typeof checkMaterialPrice>[0]> = [
      makeItem({ name: 'OSB 9 mm', price: 800 }), // current by name
      makeItem({ name: 'OSB 9 mm', price: 600 }), // outdated by name
      makeItem({ name: ' plywood ', price: 500 }), // normalized whitespace/case match
      makeItem({ name: 'Missing panel', price: 100 }), // missing
      makeItem(), // ambiguous: two materials normalize to "osb 9 mm"
      makeItem({ name: 'Edited name', catalogMaterialId: 'material-3', price: 500 }), // current by id
      makeItem({ name: 'Edited name', catalogMaterialId: 'material-3', price: 499 }), // outdated by id
      makeItem({ name: 'Edited name', catalogMaterialId: 'gone-id' }), // id misses, name misses
      makeItem({ name: 'Edited name', catalogMaterialId: 'gone-id' }),
    ];

    for (const item of cases) {
      expect(checkMaterialPrice(item, materials, index)).toEqual(checkMaterialPrice(item, materials));
    }

    expect(checkMaterialPrice(makeItem(), materials, index).status).toBe('ambiguous');
    expect(checkMaterialPrice(makeItem({ name: 'Missing panel' }), materials, index).status).toBe('missing');
    expect(checkMaterialPrice(makeItem({ name: ' plywood ', price: 500 }), materials, index)).toMatchObject({
      status: 'current',
      matchedBy: 'name',
    });
    expect(checkMaterialPrice(makeItem({ name: 'Edited name', catalogMaterialId: 'material-3', price: 500 }), materials, index))
      .toMatchObject({ status: 'current', matchedBy: 'id', material: materials[2] });
  });

  it('matches by normalizeKey the same way the list scan does', () => {
    const materials = [makeMaterial('material-1', { name: '  Доска   ОБРЕЗНАЯ ', price: 800 })];
    const index = buildMaterialPriceIndex(materials);

    expect(checkMaterialPrice(makeItem({ name: 'доска обрезная', price: 800 }), materials, index).status).toBe('current');
    expect(checkMaterialPrice(makeItem({ name: 'Доска  обрезная ' }), materials, index).status).toBe('outdated');
    expect(checkMaterialPrice(makeItem({ name: '' }), materials, index).status).toBe('missing');
  });
});

describe('applyCatalogMaterialPrice', () => {
  it('updates only the target price, total and catalog link, then recalculates estimate total', () => {
    const actual = { unit: 'sheet', quantity: 3, price: 650, total: 1950, note: 'Paid' };
    const target = makeItem({ actual });
    const neighbor = makeItem({
      id: 'item-2',
      name: 'Installation',
      quantity: 1,
      price: 500,
      total: 500,
      subgroup: EstimateSubgroup.WORKS,
      actual: { unit: 'job', quantity: 1, price: 450, total: 450 },
    });
    const estimate = makeEstimate([target, neighbor]);
    const material = makeMaterial('material-1', { price: 900 });

    const result = applyCatalogMaterialPrice(estimate, target.id, [material]);
    const updatedTarget = result.estimate.items[0];

    expect(result.changed).toBe(true);
    expect(updatedTarget).toEqual({
      ...target,
      price: 900,
      total: 1800,
      catalogMaterialId: material.id,
    });
    expect(updatedTarget.actual).toBe(actual);
    expect(result.estimate.items[1]).toBe(neighbor);
    expect(result.estimate.total).toBe(2300);
  });

  it.each([
    {
      label: 'missing',
      materials: [makeMaterial('material-1', { name: 'Plywood' })],
      expectedStatus: 'missing',
    },
    {
      label: 'ambiguous',
      materials: [makeMaterial('material-1'), makeMaterial('material-2')],
      expectedStatus: 'ambiguous',
    },
  ] as const)('keeps the original estimate reference when the material is $label', ({
    materials,
    expectedStatus,
  }) => {
    const estimate = makeEstimate([makeItem()]);

    const result = applyCatalogMaterialPrice(estimate, 'item-1', [...materials]);

    expect(result.changed).toBe(false);
    expect(result.check.status).toBe(expectedStatus);
    expect(result.estimate).toBe(estimate);
  });
});

describe('recalculateEstimateWorkPrices', () => {
  it('requires rechecking verified actuals only after a work rate really changes', () => {
    const work = makeItem({ subgroup: EstimateSubgroup.WORKS, catalogWorkId: 'w', price: 200, quantity: 1, total: 200 });
    const draft = { ...makeEstimate([work]), houseExecutionStatus: 'actual-verified' as const, houseActualVerifiedAt: '2026-12-13' };
    const entry = { id: 'w', name: work.name, category: EstimateCategory.WALLS, price: 200 };
    expect(recalculateEstimateWorkPrices(draft, [entry]).houseExecutionStatus).toBe('actual-verified');
    const updated = recalculateEstimateWorkPrices(draft, [{ ...entry, price: 230 }]);
    expect(updated.houseExecutionStatus).toBe('completed');
    expect(updated.houseActualVerifiedAt).toBeUndefined();
    expect(draft.houseExecutionStatus).toBe('actual-verified');
  });

  it('keeps material snapshots and refreshes only linked work prices', () => {
    const material = makeItem({ catalogMaterialId: 'material-1' });
    const work = makeItem({
      id: 'work-item',
      name: 'Installation',
      quantity: 3,
      price: 500,
      total: 1500,
      subgroup: EstimateSubgroup.WORKS,
      catalogWorkId: 'work-1',
    });
    const estimate = { ...makeEstimate([material, work]), needsPriceUpdate: true };

    const result = recalculateEstimateWorkPrices(estimate, [{
      id: 'work-1',
      name: 'Installation',
      price: 650,
      category: EstimateCategory.WALLS,
    }]);

    expect(result.items[0]).toBe(material);
    expect(result.items[1]).toEqual({ ...work, price: 650, total: 1950 });
    expect(result.total).toBe(3350);
    expect(result.needsPriceUpdate).toBe(false);
  });
});
