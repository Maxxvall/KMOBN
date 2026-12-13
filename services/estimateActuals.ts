import { Estimate, EstimateItem, EstimateSubgroup, safeNumber, SectionId } from '../types';
import { getEstimateCategories } from './estimateSections';

export type ActualFilter = 'all' | 'different' | 'missing' | 'actualOnly';

export interface ActualItemComparison {
  id: string;
  name: string;
  category: SectionId;
  subgroup: EstimateSubgroup;
  planUnit: string;
  actualUnit: string;
  planQuantity: number;
  actualQuantity: number | null;
  planPrice: number;
  actualPrice: number | null;
  planTotal: number;
  actualTotal: number | null;
  forecastTotal: number;
  diff: number;
  diffPct: number;
  hasActual: boolean;
  isActualComplete: boolean;
  isActualOnly: boolean;
}

export interface ActualSummary {
  planTotal: number;
  actualFilledTotal: number;
  forecastTotal: number;
  diff: number;
  diffPct: number;
  filledItems: number;
  totalItems: number;
  actualOnlyItems: number;
}

/** Shared money rounding: two decimals, half-up. Single source for the
  * estimate/house domains (previously four byte-identical copies). */
export const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export const calculatePlanItemTotal = (item: EstimateItem): number => {
  if (item.isActualOnly) return 0;
  return roundMoney(safeNumber(item.quantity, 0) * safeNumber(item.price, 0));
};

export const hasActualInput = (item: EstimateItem): boolean => {
  const actual = item.actual;
  if (!actual) return false;
  return actual.quantity !== undefined && actual.quantity !== null
    || actual.price !== undefined && actual.price !== null
    || Boolean(actual.unit && actual.unit !== item.unit)
    || Boolean(actual.note?.trim());
};

export const isActualComplete = (item: EstimateItem): boolean => {
  const actual = item.actual;
  if (!actual) return false;
  const quantity = safeNumber(actual.quantity, NaN);
  const price = safeNumber(actual.price, NaN);
  return Number.isFinite(quantity) && quantity > 0 && Number.isFinite(price) && price >= 0;
};

export const calculateActualItemTotal = (item: EstimateItem): number | null => {
  if (!isActualComplete(item)) return null;
  return roundMoney(safeNumber(item.actual?.quantity, 0) * safeNumber(item.actual?.price, 0));
};

// A saved verification flag may predate additional work. A partial fact is not a total.
export const calculateVerifiedActualTotal = (estimate: Estimate): number | null => {
  if (estimate.houseExecutionStatus !== 'actual-verified' || !estimate.items?.length) return null;
  let sum = 0;
  for (const item of estimate.items) {
    if (item.actual?.source !== 'verified') return null;
    const amount = calculateActualItemTotal(item);
    if (amount == null || !Number.isFinite(amount)) return null;
    sum += amount;
  }
  return Number.isFinite(sum) ? roundMoney(sum) : null;
};

// Keep amounts for rechecking, but do not certify a different scope with the previous approval.
export const invalidateChangedActuals = (before: Estimate, next: Estimate): Estimate => {
  if (before.houseExecutionStatus !== 'actual-verified' || next.houseExecutionStatus !== 'actual-verified') return next;
  if (before.area === next.area && before.items.length === next.items.length) {
    if (before.items === next.items) return next;
    const byId = new Map(before.items.map(item => [item.id, item]));
    const unchanged = next.items.every(item => {
      const old = byId.get(item.id);
      return old && old.name === item.name && old.category === item.category && old.subgroup === item.subgroup
        && old.unit === item.unit && old.quantity === item.quantity && old.price === item.price && old.total === item.total
        && old.isActualOnly === item.isActualOnly && old.actual === item.actual;
    });
    if (unchanged) return next;
  }
  return { ...next, houseExecutionStatus: 'completed', houseActualVerifiedAt: undefined };
};

export const buildActualItemComparison = (item: EstimateItem): ActualItemComparison => {
  const planTotal = calculatePlanItemTotal(item);
  const actualTotal = calculateActualItemTotal(item);
  const hasActual = hasActualInput(item);
  const complete = isActualComplete(item);
  const forecastTotal = complete ? actualTotal ?? 0 : planTotal;
  const diff = roundMoney(forecastTotal - planTotal);
  const diffPct = planTotal === 0 ? (forecastTotal === 0 ? 0 : 100) : Math.round((diff / planTotal) * 100);

  return {
    id: item.id,
    name: item.name,
    category: item.category,
    subgroup: item.subgroup || EstimateSubgroup.WORKS,
    planUnit: item.unit,
    actualUnit: item.actual?.unit || item.unit,
    planQuantity: safeNumber(item.quantity, 0),
    actualQuantity: complete ? safeNumber(item.actual?.quantity, 0) : item.actual?.quantity == null ? null : safeNumber(item.actual.quantity, 0),
    planPrice: safeNumber(item.price, 0),
    actualPrice: complete ? safeNumber(item.actual?.price, 0) : item.actual?.price == null ? null : safeNumber(item.actual.price, 0),
    planTotal,
    actualTotal,
    forecastTotal,
    diff,
    diffPct,
    hasActual,
    isActualComplete: complete,
    isActualOnly: Boolean(item.isActualOnly),
  };
};

export const buildActualComparisons = (estimate: Estimate): ActualItemComparison[] =>
  estimate.items.map(buildActualItemComparison);

export const orderActualComparisonsForExport = (estimate: Estimate, rows: readonly ActualItemComparison[]): ActualItemComparison[] => {
  const categories = getEstimateCategories(estimate.items, estimate.selectedSections, estimate.sectionSnapshot);
  const rank = new Map(categories.map((category, index) => [category, index]));
  return [...rows].sort((left, right) => (rank.get(left.category) ?? categories.length) - (rank.get(right.category) ?? categories.length));
};

export const calculateActualSummary = (estimate: Estimate): ActualSummary => {
  const rows = buildActualComparisons(estimate);
  const planTotal = roundMoney(rows.reduce((sum, row) => sum + row.planTotal, 0));
  const actualFilledTotal = roundMoney(rows.reduce((sum, row) => sum + (row.actualTotal ?? 0), 0));
  const forecastTotal = roundMoney(rows.reduce((sum, row) => sum + row.forecastTotal, 0));
  const diff = roundMoney(forecastTotal - planTotal);
  const diffPct = planTotal === 0 ? (forecastTotal === 0 ? 0 : 100) : Math.round((diff / planTotal) * 100);

  return {
    planTotal,
    actualFilledTotal,
    forecastTotal,
    diff,
    diffPct,
    filledItems: rows.filter(row => row.isActualComplete).length,
    totalItems: rows.length,
    actualOnlyItems: rows.filter(row => row.isActualOnly).length,
  };
};

export const copyPlanToActual = (item: EstimateItem): EstimateItem => ({
  ...item,
    actual: {
    ...item.actual,
    unit: item.unit,
    quantity: safeNumber(item.quantity, 0),
    price: safeNumber(item.price, 0),
    total: calculatePlanItemTotal(item),
    updatedAt: new Date().toISOString(),
    source: 'copied-plan',
  },
});

export const shouldShowActualRow = (item: EstimateItem, filter: ActualFilter): boolean => {
  if (filter === 'all') return true;
  const row = buildActualItemComparison(item);
  if (filter === 'actualOnly') return row.isActualOnly;
  if (filter === 'missing') return !row.isActualComplete;
  return row.isActualOnly || Math.abs(row.diff) > 0.009 || row.planUnit !== row.actualUnit;
};
