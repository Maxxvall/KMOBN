import { describe, expect, it } from 'vitest';
import type { Estimate } from '../types';
import { EstimateCategory, EstimateStatus } from '../types';

import {
  createEstimateTransfer,
  mergeImportedEstimate,
  parseEstimateTransfer,
  prepareEstimatesForExport,
  prepareSharedEstimateImport,
  stripImportedServiceFields,
} from './dataTransfer';

const createEstimate = (id: string): Estimate => ({
  id,
  estimateNumber: `SM-2026-001-${id}`,
  client: 'Client',
  date: '2026-02-26',
  status: EstimateStatus.DRAFT,
  version: 1,
  items: [],
  total: 0,
  buildingType: 'Каркасный дом',
  area: 100,
});

describe('prepareEstimatesForExport', () => {
  it('omits the internal explanation from backup data without mutating the estimate', () => {
    const estimate = { ...createEstimate('internal'), explanation: 'дом под ключ' };

    const [exported] = prepareEstimatesForExport([estimate]);

    expect(exported).not.toHaveProperty('explanation');
    expect(estimate.explanation).toBe('дом под ключ');
  });

  it('preserves an existing internal explanation when importing a sanitized backup', () => {
    const existing = { ...createEstimate('internal'), explanation: 'дом под ключ' };
    const [sanitized] = prepareEstimatesForExport([existing]);

    expect(mergeImportedEstimate(sanitized, existing).explanation).toBe('дом под ключ');
    expect(mergeImportedEstimate({ ...sanitized, explanation: '' }, existing).explanation).toBe('');
  });

  it('keeps internal house snapshots in account backup data', () => {
    const estimate = { ...createEstimate('house'), houseProjectId: 'project-1', houseCalculationSnapshots: [] };

    const [exported] = prepareEstimatesForExport([estimate]);

    expect(exported.houseProjectId).toBe('project-1');
    expect(exported.houseCalculationSnapshots).toEqual([]);
  });
});

describe('stripImportedServiceFields', () => {
  it('removes foreign sync service fields and resets the server revision', () => {
    const imported = {
      ...createEstimate('foreign'),
      serverRevision: 42,
      baseDocument: { definitions: [], order: [], serverRevision: 42 },
      operationId: 'op-foreign',
      syncConflict: { detectedAt: '2026-01-01T00:00:00.000Z' },
    };

    const cleaned = stripImportedServiceFields(imported);

    expect(cleaned.serverRevision).toBe(0);
    expect(cleaned).not.toHaveProperty('baseDocument');
    expect(cleaned).not.toHaveProperty('operationId');
    expect(cleaned).not.toHaveProperty('syncConflict');
    expect(cleaned.estimateNumber).toBe(imported.estimateNumber);
  });

  it('returns a copy without mutating the source record', () => {
    const imported = {
      ...createEstimate('foreign'),
      serverRevision: 7,
      operationId: 'op-keep',
    };

    const cleaned = stripImportedServiceFields(imported);

    expect(cleaned).not.toBe(imported);
    expect(imported.serverRevision).toBe(7);
    expect(imported.operationId).toBe('op-keep');
    expect(cleaned.serverRevision).toBe(0);
    expect(cleaned).not.toHaveProperty('operationId');
  });

  it('strips service fields from a shared-estimate import result', () => {
    const source = {
      ...createEstimate('shared-src'),
      serverRevision: 11,
      operationId: 'op-shared',
      syncConflict: { detectedAt: '2026-02-01T00:00:00.000Z' },
    };

    const result = prepareSharedEstimateImport(source, [], new Date('2026-08-16T10:00:00.000Z'), 'imported-id');

    expect(result.estimate.serverRevision).toBe(0);
    expect(result.estimate).not.toHaveProperty('operationId');
    expect(result.estimate).not.toHaveProperty('syncConflict');
    expect(result.estimate).not.toHaveProperty('baseDocument');
    expect(result.estimate.id).toBe('imported-id');
  });
});

describe('estimate transfer', () => {
  const item = { id: 'line', name: 'Каркас', category: EstimateCategory.WALLS, unit: 'шт',
    quantity: 1, price: 2_000, total: 2_000, note: 'Внутренняя закупка', catalogWorkId: 'library',
    actual: { quantity: 1, price: 1_200, note: 'Оптовая цена', future: 'private' } };
  const sourceWithCosts = { ...createEstimate('one'), total: 2_000, baseDocument: { data: 'private' },
    items: [item, { ...item, id: 'actual', name: 'Доплата', quantity: 0, price: 0, total: 0,
      isActualOnly: true, actual: { quantity: 1, price: 800 } }] };

  it('defaults to client JSON and never serializes private data from nested entries', () => {
    const text = createEstimateTransfer(sourceWithCosts);
    expect(text).not.toMatch(/private|Внутренняя закупка|Оптовая цена|Доплата|1200|library|"actual"/);
    expect(parseEstimateTransfer(text)).toMatchObject({ total: 2_000, items: [{ name: 'Каркас', price: 2_000 }] });
  });

  it('shares checks and notes with a colleague only on request, without sync data or other documents', () => {
    const text = createEstimateTransfer(sourceWithCosts, 'colleague');
    expect(text).not.toContain('private');
    const work = parseEstimateTransfer(text);
    expect(work.items[0]).toMatchObject({ note: 'Внутренняя закупка', actual: { price: 1_200, note: 'Оптовая цена' } });
    expect(work.items[1]).toMatchObject({ isActualOnly: true, actual: { price: 800 } });
    expect(createEstimateTransfer(sourceWithCosts)).not.toContain('Внутренняя закупка');
    expect(prepareEstimatesForExport([sourceWithCosts])[0].items).toEqual(sourceWithCosts.items);
  });

  it('exports and reads exactly one sanitized estimate', () => {
    const futureSection = 'БУДУЩИЙ РАЗДЕЛ' as EstimateCategory;
    const source: Estimate = {
      ...createEstimate('shared'),
      explanation: 'internal note',
      labelIds: ['system:typical-projects'],
      labelSnapshots: [{ id: 'system:typical-projects', name: 'Типовые проекты' }],
      selectedSections: [EstimateCategory.SEWERAGE],
      items: [
        { id: 'water', name: 'Коллектор', unit: 'шт', quantity: 1, price: 10, total: 10, category: EstimateCategory.WATER_SUPPLY },
        { id: 'general', name: 'Общая работа', unit: 'шт', quantity: 1, price: 20, total: 20, category: EstimateCategory.GENERAL },
        { id: 'future', name: 'Будущая работа', unit: 'шт', quantity: 1, price: 30, total: 30, category: futureSection },
      ],
      total: 60,
      houseProjectId: 'internal-house-project',
      houseCalculationSnapshots: [],
      houseExecutionStatus: 'actual-verified',
      houseActualVerifiedAt: '2026-08-15T00:00:00.000Z',
      houseActualBasis: 'cost',
    };

    const received = parseEstimateTransfer(createEstimateTransfer(source));

    expect(received).toMatchObject({ id: 'shared', estimateNumber: source.estimateNumber });
    expect(received.selectedSections).toEqual([EstimateCategory.SEWERAGE]);
    expect(received.items.map(item => item.category)).toEqual([
      EstimateCategory.WATER_SUPPLY,
      EstimateCategory.GENERAL,
      futureSection,
    ]);
    expect(received).not.toHaveProperty('explanation');
    expect(received).not.toHaveProperty('labelIds');
    expect(received).not.toHaveProperty('labelSnapshots');
    expect(received).not.toHaveProperty('houseProjectId');
    expect(received).not.toHaveProperty('houseCalculationSnapshots');
    expect(received).not.toHaveProperty('houseExecutionStatus');
  });

  it('creates an independent estimate with new ids when importing a shared estimate', () => {
    const source: Estimate = {
      ...createEstimate('source'),
      items: [{ id: 'original-item', name: 'Work', unit: 'pcs', quantity: 1, price: 10, total: 10, category: EstimateCategory.GENERAL }],
    };

    const result = prepareSharedEstimateImport(source, [], new Date('2026-08-16T10:00:00.000Z'), 'imported-id');

    expect(result.numberChanged).toBe(false);
    expect(result.estimate).toMatchObject({
      id: 'imported-id',
      estimateNumber: source.estimateNumber,
      version: 1,
      parentId: undefined,
      isArchived: false,
    });
    expect(result.estimate.items[0].id).toBe('imported-id-item-1');
  });

  it('assigns a new estimate number instead of replacing an existing estimate', () => {
    const source = createEstimate('source');

    const result = prepareSharedEstimateImport(
      source,
      [source.estimateNumber],
      new Date('2026-08-16T10:00:00.000Z'),
      'imported-id',
    );

    expect(result.numberChanged).toBe(true);
    expect(result.estimate.estimateNumber).not.toBe(source.estimateNumber);
  });

  it('rejects a full backup in the single-estimate flow', () => {
    expect(() => parseEstimateTransfer(JSON.stringify({ estimates: [createEstimate('backup')] }))).toThrow('не файл обмена');
  });
});

describe('label copy lifecycle', () => {
  it('clears private assignments and definitions on a separate shared import', () => {
    const source = { ...createEstimate('labels'), labelIds: ['system:typical-projects'], labelSnapshots: [{ id: 'system:typical-projects', name: 'Типовые проекты' }] };
    const result = prepareSharedEstimateImport(source, []).estimate;
    expect(result.labelIds).toEqual([]);
    expect(result.labelSnapshots).toBeUndefined();
    expect(source.labelIds).toEqual(['system:typical-projects']);
  });
});
