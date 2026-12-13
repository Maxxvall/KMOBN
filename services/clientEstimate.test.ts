import { describe, expect, it } from 'vitest';
import { Estimate, EstimateCategory, EstimateStatus, EstimateSubgroup } from '../types';
import { toClientEstimate, toClientPdfEstimate } from './clientEstimate';

describe('toClientEstimate', () => {
    it('removes internal crew and house-calculation data from client exports', () => {
        const estimate: Estimate = {
            id: 'estimate', estimateNumber: 'SM-1', client: 'Клиент', date: '2026-07-14', status: EstimateStatus.APPROVED,
            version: 1, items: [{ id: 'item', name: 'Работа', unit: 'шт', quantity: 1, price: 1, total: 1, category: EstimateCategory.GENERAL }],
            total: 1, buildingType: 'Дом', area: 10,
            selectedSections: [EstimateCategory.ROOF],
            sectionSnapshot: [{ id: EstimateCategory.ROOF, label: 'Кровля', order: 0 }, { id: EstimateCategory.GENERAL, label: 'Общая', order: 1 }],
            crewToolPlan: { crewSize: 4, requirements: [{ name: 'Молоток', toolKey: 'молоток', quantity: 4, quantityMode: 'crew', source: 'manual' }] },
            houseProjectId: 'project-1',
            houseCalculationSnapshots: [],
            houseExecutionStatus: 'actual-verified',
            houseActualVerifiedAt: '2026-07-14T00:00:00.000Z',
            houseActualBasis: 'cost',
        };

        const client = toClientEstimate(estimate);
        expect(client).not.toHaveProperty('crewToolPlan');
        expect(client).not.toHaveProperty('houseProjectId');
        expect(client).not.toHaveProperty('houseCalculationSnapshots');
        expect(client).not.toHaveProperty('houseExecutionStatus');
        expect(client).not.toHaveProperty('houseActualVerifiedAt');
        expect(client).not.toHaveProperty('houseActualBasis');
        expect(client.sectionSnapshot).toEqual(estimate.sectionSnapshot);
        expect(client.selectedSections).toEqual(estimate.selectedSections);
        expect(client.sectionSnapshot).not.toBe(estimate.sectionSnapshot);
    });

    const sale = {
        id: 'sale', name: 'Доска', unit: 'шт', quantity: 1, price: 2_000, total: 2_000,
        category: EstimateCategory.WALLS,
    };
    const estimate = {
        id: 'est', estimateNumber: '1', client: 'Тест', date: '2026-07-14', status: EstimateStatus.APPROVED,
        version: 1, total: 2_000, buildingType: 'Дом', area: 10, futureField: 'private',
        sectionSnapshot: [{ id: sale.category, order: 0, label: 'Стены', extra: 'private' }],
        items: [
            { ...sale, actual: { price: 1_200, quantity: 1 }, note: 'private', catalogMaterialId: 'lookup', next: 'private' },
            { ...sale, id: 'extra', name: 'private', price: 0, quantity: 0, total: 0, isActualOnly: true, actual: { price: 800 } },
        ],
    };

    it('keeps only planned fields and reserves material link lookup for the PDF renderer', () => {
        const before = JSON.stringify(estimate);
        const estimateForClient = toClientEstimate(estimate);
        expect(estimateForClient.items).toEqual([sale]);
        expect(JSON.stringify(estimateForClient)).not.toMatch(/private|1200|800|lookup/);
        const pdf = toClientPdfEstimate(estimate);
        expect(pdf.items).toEqual([{ ...sale, catalogMaterialId: 'lookup' }]);
        expect(JSON.stringify(pdf)).not.toMatch(/private|1200|800/);
        expect(JSON.stringify(estimate)).toEqual(before);
    });

    it('does not silently change the bill when an old actual-only item has a planned amount', () => {
        const inconsistent = { ...estimate, total: 2_800, items: [sale, { ...sale, isActualOnly: true, total: 800 }] };
        expect(() => toClientEstimate(inconsistent)).toThrow(/итог/i);
        expect(() => toClientPdfEstimate(inconsistent)).toThrow(/итог/i);
    });

    it('refuses a nested private object in place of a public text field', () => {
        const invalid = { ...estimate, client: { internal: 'private' } } as unknown as Estimate;
        expect(() => toClientEstimate(invalid)).toThrow();
    });

    it('refuses malformed imported prices without treating missing values as zero', () => {
        const invalid = { ...estimate, items: [{ ...sale, price: null }] } as unknown as Estimate;
        expect(() => toClientEstimate(invalid)).toThrow(/позиц/i);
        expect(() => toClientPdfEstimate(invalid)).toThrow(/позиц/i);
    });

    it('drops the section name used only by actual expenses, but keeps empty planned and mixed sections', () => {
        const internal = 'custom:00000000-0000-4000-8000-000000000001' as const;
        const source = {
            ...estimate,
            items: [...estimate.items, { ...estimate.items[1], id: 'other', category: internal }],
            selectedSections: [internal, EstimateCategory.ROOF, EstimateCategory.WALLS],
            sectionSnapshot: [
                { id: internal, label: 'Внутренняя закупка', order: 1 },
                { id: EstimateCategory.ROOF, label: 'Кровля', order: 2 },
                { id: EstimateCategory.WALLS, label: 'Стены', order: 3 },
            ],
        };
        for (const output of [toClientEstimate(source), toClientPdfEstimate(source)]) {
            expect(output.selectedSections).toEqual([EstimateCategory.ROOF, EstimateCategory.WALLS]);
            expect(output.sectionSnapshot).toEqual(source.sectionSnapshot.slice(1));
            expect(JSON.stringify(output)).not.toContain('Внутренняя закупка');
        }
    });

    it('prevents a legacy unknown subgroup from dropping a planned position from the PDF', () => {
        const source = { ...estimate, items: [{ ...sale, subgroup: 'Материал' as EstimateSubgroup }] };
        expect(() => toClientPdfEstimate(source)).toThrow(/подгрупп/i);
        expect(toClientPdfEstimate({ ...estimate, items: [{ ...sale, subgroup: EstimateSubgroup.MATERIALS }] }).total).toBe(2_000);
    });
});
