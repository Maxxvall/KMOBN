import { EstimateSubgroup, type Estimate, type EstimateItem } from '../types';
import { roundMoney } from './estimateActuals';
import { calculateEstimateTotal } from './estimatePricing';

export type TransferAudience = 'client' | 'colleague';
type Destination = TransferAudience | 'pdf';

// Старые и импортированные документы могут содержать неизвестные вложенные поля.
// Выбираем только перечисленные простые значения, никогда не копируем исходную запись целиком.
function pickFields<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
    const result = {} as Pick<T, K>;
    for (const key of keys) {
        const value = source[key];
        if (value === undefined) continue;
        if (value !== null && typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)) {
            throw new Error('Проверьте данные сметы: поле содержит недопустимое значение.');
        }
        result[key] = value;
    }
    return result;
}

const exportItem = (item: EstimateItem, destination: Destination): EstimateItem => {
    const result: EstimateItem = pickFields(item, ['id', 'name', 'unit', 'quantity', 'price', 'total', 'category', 'subgroup']);
    // Идентификатор нужен только генератору премиального PDF для ссылки, не клиентскому JSON.
    if (destination === 'pdf' || destination === 'colleague') {
        Object.assign(result, pickFields(item, ['catalogMaterialId']));
    }
    if (destination === 'colleague') {
        Object.assign(result, pickFields(item, ['note', 'isActualOnly', 'catalogWorkId']));
        if (item.actual) {
            result.actual = pickFields(item.actual, ['unit', 'quantity', 'price', 'total', 'note', 'updatedAt', 'source']);
        }
    }
    return result;
};

function projectEstimate(source: Estimate, destination: Destination): Estimate {
    const items = source.items
        .filter(item => destination === 'colleague' || !item.isActualOnly)
        .map(item => exportItem(item, destination));
    if (destination !== 'colleague') {
        if (!items.length) throw new Error('Для клиента нужны плановые позиции сметы.');
        const subgroups = Object.values(EstimateSubgroup);
        if (items.some(row => row.subgroup && !subgroups.includes(row.subgroup))) {
            throw new Error('У позиции неизвестная подгруппа. Уточните её в редакторе перед отправкой клиенту.');
        }
        if (items.some(row => typeof row.name !== 'string' || !row.name.trim() || typeof row.unit !== 'string'
            || !Number.isFinite(row.price) || !Number.isFinite(row.quantity) || !Number.isFinite(row.total))) {
            throw new Error('Проверьте названия, количество и стоимость плановых позиций.');
        }
        if (!Number.isFinite(source.total) || roundMoney(calculateEstimateTotal(items)) !== roundMoney(source.total)) {
            throw new Error('Итог не совпадает с суммой плановых строк. Проверьте смету перед отправкой клиенту.');
        }
    }
    const estimate: Estimate = {
        ...pickFields(source, ['id', 'estimateNumber', 'client', 'date', 'status', 'version', 'buildingType', 'area', 'region', 'total']),
        items,
    };
    const visible = new Set(items.map(item => item.category));
    if (source.selectedSections) {
        if (!source.selectedSections.every(id => typeof id === 'string')) throw new Error('Проверьте разделы сметы.');
        const actualSections = new Set(source.items.filter(row => row.isActualOnly).map(row => row.category));
        estimate.selectedSections = source.selectedSections.filter(id => visible.has(id) || !actualSections.has(id));
        estimate.selectedSections.forEach(id => visible.add(id));
    }
    if (source.sectionSnapshot) {
        estimate.sectionSnapshot = source.sectionSnapshot
            .filter(section => visible.has(section.id))
            .map(section => pickFields(section, ['id', 'label', 'order']));
    }
    return estimate;
}

export const toClientEstimate = (source: Estimate): Estimate => projectEstimate(source, 'client');
export const toClientPdfEstimate = (source: Estimate): Estimate => projectEstimate(source, 'pdf');
export const toColleagueEstimate = (source: Estimate): Estimate => projectEstimate(source, 'colleague');
