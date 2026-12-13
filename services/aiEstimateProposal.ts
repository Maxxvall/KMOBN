import { Estimate, EstimateItem, EstimateSubgroup, SectionId, normalizeKey } from '../types';
import { deriveAIProjectScope, filterItemsToAIProjectScope } from './aiProjectSpec';
import { normalizeMeasurementUnit } from './aiMeasurements';
import { roundMoney } from './estimateActuals';
import { calculateEstimateTotal } from './estimatePricing';
import { isHouseFinancialItem } from './houseCalculator';
import type { AIEstimateResult, CatalogMismatchItem } from './openRouterService';
import { createOperationId } from './operationId';
import { detectSqmObjectType } from './sqmAnalytics';

type ProposalInput = Pick<Estimate, 'area' | 'buildingType' | 'selectedSections'> & { scopeDescription?: string };

export interface AIProposal {
  source: Estimate;
  area: number;
  buildingType: string;
  selectedSections?: SectionId[];
  additions: EstimateItem[];
  missing: CatalogMismatchItem[];
  newTotal: number;
  skipped: number;
  unpriced: number;
  partial: boolean;
}

export const aiRequestIssue = (source: Estimate, params: ProposalInput): string | undefined => {
  if (source.isArchived) return 'Смета в архиве. Откройте активный черновик.';
  if (!params.buildingType.trim()) return 'Укажите тип строения.';
  if (!Number.isFinite(params.area) || params.area <= 0) return 'Укажите площадь больше нуля.';
  if (source.items.length && source.area !== params.area) {
    return 'В смете уже есть позиции для другой площади. Для сравнения создайте отдельный черновик.';
  }
  const existing = detectSqmObjectType(source.buildingType);
  const requested = detectSqmObjectType(params.buildingType);
  if (source.items.length && existing !== 'other' && requested !== 'other' && existing !== requested) {
    return 'В смете уже есть позиции для другого типа объекта. Создайте отдельный черновик.';
  }
  if (params.selectedSections?.length === 0) return 'Выберите хотя бы один раздел.';
  return deriveAIProjectScope(params.scopeDescription, params.selectedSections).needsClarification[0];
};

const itemKey = (row: Pick<EstimateItem, 'category' | 'subgroup' | 'name' | 'unit'>) => JSON.stringify([
  row.category, row.subgroup || EstimateSubgroup.WORKS, normalizeKey(row.name), normalizeMeasurementUnit(row.unit),
]);

export const eligibleAIRows = (rows: EstimateItem[], params: ProposalInput): EstimateItem[] => {
  const scope = deriveAIProjectScope(params.scopeDescription, params.selectedSections);
  return filterItemsToAIProjectScope(rows, scope).items.filter(row =>
    !row.isActualOnly && !isHouseFinancialItem(row) && row.name?.trim() && row.unit?.trim() && row.category
    && Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.price) && row.price >= 0
    && Number.isFinite(roundMoney(row.quantity * row.price)));
};

export const prepareAIProposal = (
  source: Estimate, params: ProposalInput, template: EstimateItem[], result: Pick<AIEstimateResult, 'status' | 'items' | 'notInDbItems'>,
): { proposal?: AIProposal; message?: string } => {
  const issue = aiRequestIssue(source, params);
  if (issue) return { message: issue };
  if (result.status === 'needs_clarification') return { message: 'Уточните противоречивые условия задания.' };
  if (result.status !== 'success' && result.status !== 'partial') return { message: 'Нет ответа ИИ. Смета не изменена.' };
  const modelRows = eligibleAIRows(result.items, params);
  if (!modelRows.length) return { message: 'ИИ не предложил подходящих позиций. Смета не изменена.' };

  const seen = new Set(source.items.filter(row => !row.isActualOnly).map(itemKey));
  const additions: EstimateItem[] = [];
  for (const row of [...eligibleAIRows(template, params), ...modelRows]) {
    const key = itemKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    const { name, category, unit, subgroup, quantity, price, note, catalogWorkId, catalogMaterialId } = row;
    additions.push({ id: createOperationId(), name, category, unit, subgroup, quantity, price,
      total: roundMoney(quantity * price), note, catalogWorkId, catalogMaterialId });
  }
  if (!additions.length) return { message: 'Все предложенные позиции уже есть в смете.' };

  const newTotal = calculateEstimateTotal([...source.items, ...additions]);
  if (!Number.isFinite(newTotal)) return { message: 'Проверьте объёмы и цены. Смета не изменена.' };
  const unpriced = additions.filter(row => row.price === 0).length;
  const missingKeys = new Set(result.notInDbItems?.map(itemKey));
  const missing = additions.filter(row => row.price === 0 && missingKeys.has(itemKey(row)))
    .map(row => ({ ...row, subgroup: row.subgroup || EstimateSubgroup.WORKS }));
  return { proposal: {
    source, additions, missing, newTotal, unpriced, area: params.area,
    buildingType: source.items.length ? source.buildingType : params.buildingType,
    selectedSections: params.selectedSections
      ? [...new Set([...(source.selectedSections ?? []), ...params.selectedSections])] : source.selectedSections,
    skipped: template.length + result.items.length - additions.length,
    partial: result.status === 'partial' || unpriced > 0 || modelRows.length !== result.items.length,
  } };
};

// The editor keeps immutable drafts. A new reference also catches metadata-only edits and replay.
export const applyAIProposal = (current: Estimate, proposal: AIProposal): Estimate | null => {
  if (current !== proposal.source || current.isArchived) return null;
  return {
    ...current, area: proposal.area, buildingType: proposal.buildingType, selectedSections: proposal.selectedSections,
    items: [...current.items, ...proposal.additions], total: proposal.newTotal,
    ...(current.houseExecutionStatus === 'actual-verified'
      ? { houseExecutionStatus: 'completed', houseActualVerifiedAt: undefined } : {}),
  };
};
