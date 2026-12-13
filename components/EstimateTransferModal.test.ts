import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Estimate, EstimateCategory, EstimateStatus } from '../types';
import { toClientPdfEstimate } from '../services/clientEstimate';
import EstimateTransferModal from './EstimateTransferModal';
import PdfStyleModal from './PdfStyleModal';

vi.mock('./ui/file-upload', () => ({ FileDropzone: () => null }));
vi.mock('react-focus-lock', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));

const estimate: Estimate = {
    id: 'test', status: EstimateStatus.APPROVED, date: '2026-06-01', estimateNumber: 'Т-1',
    buildingType: 'Дом', client: 'Тест', area: 90, version: 1, total: 2_200,
    items: [
        { name: 'Материалы', category: EstimateCategory.WALLS, quantity: 1, price: 2_000, total: 2_000, unit: 'шт',
            id: 'mat', note: 'Примечание бригаде', actual: { quantity: 1, price: 1200 } },
        { name: 'Наценка компании', category: EstimateCategory.GENERAL, quantity: 1, price: 200, total: 200,
            unit: 'шт', id: 'house-finance-123-0' },
    ],
};

const share = (doc: Estimate) => renderToStaticMarkup(createElement(EstimateTransferModal,
    { mode: 'share', estimate: doc, onClose: () => {} }));

describe('предпросмотр перед передачей', () => {
    it('starts in client mode, with a visible warning for financial rows in JSON and PDF', () => {
        const json = share(estimate);
        expect(json).toContain('Клиенту');
        expect(json).toContain('Коллеге');
        const pdf = renderToStaticMarkup(createElement(PdfStyleModal, { estimate: toClientPdfEstimate(estimate),
            onClose: () => {}, onSelectStyle: () => {} }));
        for (const html of [json, pdf]) {
            expect(html).toContain('Клиент увидит отдельные строки');
            expect(html).toContain('Наценка компании');
            expect(html).not.toMatch(/Примечание бригаде|1200|1\u00a0200/);
        }
    });

    it('does not offer client copy or download for a mismatched total', () => {
        const invalid = share({ ...estimate, total: 3_000 });
        expect(invalid).toContain('Итог не совпадает');
        expect(invalid).not.toMatch(/Скопировать смету|Скачать файл/);
    });
});
