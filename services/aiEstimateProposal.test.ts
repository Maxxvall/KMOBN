import { describe, expect, it } from 'vitest';
import { Estimate, EstimateCategory as C, EstimateItem, EstimateStatus, EstimateSubgroup as S } from '../types';
import { applyAIProposal, prepareAIProposal } from './aiEstimateProposal';

const row = (changes: Partial<EstimateItem> = {}): EstimateItem => ({
  id: 'one', name: 'Каркас', category: C.WALLS, subgroup: S.WORKS, unit: 'м²',
  quantity: 100, price: 1000, total: 100_000, ...changes,
});

const estimate = (items: EstimateItem[] = [row()]): Estimate => ({
  id: 'test', estimateNumber: '1', version: 1, date: '2026-12-13', client: '', area: 100, buildingType: 'Дом',
  status: EstimateStatus.DRAFT, selectedSections: [C.WALLS], items, total: items.reduce((n, i) => n + i.total, 0),
});
const params = { area: 100, buildingType: 'Каркасный дом', selectedSections: [C.WALLS, C.ROOF] };
const roof = row({ id: 'roof', name: 'Кровля', category: C.ROOF });
const generated = { status: 'success' as const, items: [roof] };

describe('AI estimate proposal', () => {
  it.each(['needs_clarification', 'unavailable', 'cancelled'] as const)('never applies a template on %s', status => {
    const source = estimate();
    expect(prepareAIProposal(source, params, [roof], { status, items: [] }).proposal).toBeUndefined();
    expect(source).toEqual(estimate());
  });

  it('keeps the draft on empty answers, contradictory instructions, incompatible area or archive', () => {
    const source = estimate();
    expect(prepareAIProposal(source, params, [roof], { ...generated, items: [] }).proposal).toBeUndefined();
    expect(prepareAIProposal(source, params, [roof], { ...generated, items: [row({ price: -1 })] }).proposal).toBeUndefined();
    expect(prepareAIProposal(source, { ...params, selectedSections: [] }, [], generated).proposal).toBeUndefined();
    expect(prepareAIProposal(source, { ...params, scopeDescription: 'без кровли' }, [], generated).proposal).toBeUndefined();
    expect(prepareAIProposal(source, { ...params, area: 150 }, [], generated).proposal).toBeUndefined();
    expect(prepareAIProposal(source, { ...params, buildingType: 'Баня' }, [], generated).proposal).toBeUndefined();
    expect(prepareAIProposal({ ...source, isArchived: true }, params, [], generated).proposal).toBeUndefined();
    expect(source).toEqual(estimate());
  });

  it('previews additions without mutation, preserves existing rows on apply and prevents replay', () => {
    const source = estimate();
    const conflicting = row({ id: 'duplicate', name: '  кАрКаС', price: 1, total: 100 });
    const { proposal } = prepareAIProposal(source, params, [conflicting], {
      ...generated, items: [conflicting, row({ category: C.ROOF }), row({ unit: 'м' }), row({ subgroup: S.MATERIALS })],
    });
    expect(source).toEqual(estimate());
    expect(proposal?.additions).toHaveLength(3);
    const updated = applyAIProposal(source, proposal!);
    expect(updated?.items[0]).toEqual(source.items[0]);
    expect(updated?.buildingType).toBe('Дом');
    expect(updated?.total).toBe(400_000);
    expect(new Set(updated?.items.map(item => item.id)).size).toBe(4);
    expect(applyAIProposal(updated!, proposal!)).toBeNull();
    expect(applyAIProposal({ ...source, area: 99 }, proposal!)).toBeNull();
    expect(prepareAIProposal(updated!, params, [], { ...generated, items: [conflicting] }).proposal).toBeUndefined();
  });

  it('filters excluded template rows, costs, actuals and bad numbers; previews partial prices', () => {
    const source = estimate([]);
    const bad = [row({ name: 'Сваи', category: C.FOUNDATION }), row({ name: 'Только факт', isActualOnly: true }),
      row({ id: 'house-finance-123-1', name: 'Наценка компании' }), row({ quantity: Number.NaN })];
    const { proposal } = prepareAIProposal(source, { ...params, area: 80 }, bad, {
      status: 'partial', items: [{ ...roof, price: 0, total: 9999, actual: { quantity: 20, price: 4000 } }],
    });
    expect(proposal?.additions).toHaveLength(1);
    expect(proposal?.additions[0]).not.toHaveProperty('actual');
    expect(proposal?.unpriced).toBe(1);
    expect(proposal?.partial).toBe(true);
    expect(source).toEqual(estimate([]));
    const next = applyAIProposal(source, proposal!);
    expect(next).toMatchObject({ total: 0, area: 80, buildingType: 'Каркасный дом' });
    expect(next?.selectedSections).toContain(C.ROOF);
  });

  it('compares equivalent measurement units and keeps only applied missing catalogue entries', () => {
    const missing = [row({ unit: 'м2', price: 0 }), { ...roof, price: 0 }];
    const { proposal } = prepareAIProposal(estimate(), params, [], {
      status: 'partial', items: missing, notInDbItems: missing.map(item => ({ ...item, subgroup: S.WORKS })),
    });
    expect(proposal?.additions).toHaveLength(1);
    expect(proposal?.missing.map(item => item.name)).toEqual(['Кровля']);
    expect(proposal?.unpriced).toBe(1);
  });

  it('retains original totals and actuals but flags added work for verification', () => {
    const source = { ...estimate([row({ actual: { quantity: 95 }, total: 95_000 })]),
      houseExecutionStatus: 'actual-verified' as const, houseActualVerifiedAt: '2026-12-13' };
    const { proposal } = prepareAIProposal(source, params, [], {
      ...generated, items: [{ ...roof, quantity: 3, price: 0.34, total: 1000 }],
    });
    expect(proposal?.newTotal).toBe(95_001.02);
    const updated = applyAIProposal(source, proposal!);
    expect(updated?.total).toBe(proposal?.newTotal);
    expect(updated?.houseExecutionStatus).toBe('completed');
    expect(updated?.houseActualVerifiedAt).toBeUndefined();
    expect(updated?.items[0].actual).toEqual({ quantity: 95 });
    expect(source.houseActualVerifiedAt).toBe('2026-12-13');
  });
});
