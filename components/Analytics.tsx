import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trend, Structure } from './analytics/OverviewCharts';
import { OverviewSummary } from './analytics/OverviewSummary';
import { Metrics, ReportTable, ExportButtons } from './analytics/ReportTable';
import { I } from './analytics/art';
import { formatRub } from './analytics/format';
import { groupByPeriod, type PeriodPreset } from './analytics/period';
import './analytics/analytics.css';
import { Estimate, type SectionId } from '../types';
import { estimateVersionKey, filterToLatestEstimateVersions } from '../services/estimateIntelligence';
import { buildSqmAnalytics, warmShellReference, type SqmFieldPatch } from '../services/sqmAnalytics';
import { SqmByPackageSection } from './analytics/SqmByPackageSection';
import { buildActualComparisons, calculateActualSummary, orderActualComparisonsForExport } from '../services/estimateActuals';
import { getSectionLabel } from '../services/estimateSections';
import { useOptionalEstimateSections } from '../contexts/EstimateSectionsContext';
import { IconDocument } from '@devigner-ui/icons';
import { DateRangePicker } from './ui/date-range-picker';
import { formatLocalDateRu as formatDateRu, localDayKey as dateKey, parseCalendarDate } from '../services/calendarDate';

import {
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    Legend,
    Line,
    LineChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { List, type RowComponentProps } from 'react-window';
import { downloadBlob } from '../services/download';

type AnalyticsItemComparison = {
    name: string;
    unit?: string;
    qty1?: number;
    price1?: number;
    total1?: number;
    qty2?: number;
    price2?: number;
    total2?: number;
    category?: string;
    diff?: number;
    diffPct?: number;
};

// Module-level so react-window keeps a stable row component between renders;
// an inline definition remounts every visible row on each analytics render.
const AnalyticsItemsRow = ({ ariaAttributes, index, style, items, significantThreshold }: RowComponentProps<{ items: AnalyticsItemComparison[]; significantThreshold: number }>) => {
    const it = items[index];
    const zebra = index % 2 === 0 ? 'bg-background/20' : '';
    return (
        <div {...ariaAttributes} style={style} className={`grid grid-cols-[minmax(220px,1fr)_90px_110px_110px_90px_110px_110px_110px_80px] gap-2 px-3 py-2 border-t border-border hover:bg-background/40 transition ${zebra}`}>
            <div className="text-text-primary truncate" title={`${it.name}${it.unit ? ` (${it.unit})` : ''}`}>{it.name}{it.unit ? ` (${it.unit})` : ''}</div>
            <div className="text-right text-text-primary tabular-nums">{it.qty1 ?? '—'}</div>
            <div className="text-right text-text-primary tabular-nums">{it.price1 ?? '—'}</div>
            <div className="text-right text-text-primary tabular-nums">{formatRub(it.total1 ?? 0)}</div>
            <div className="text-right text-text-primary tabular-nums">{it.qty2 ?? '—'}</div>
            <div className="text-right text-text-primary tabular-nums">{it.price2 ?? '—'}</div>
            <div className="text-right text-text-primary tabular-nums">{formatRub(it.total2 ?? 0)}</div>
            <div className={`text-right tabular-nums ${(it.diff ?? 0) >= 0 ? 'text-green-300' : 'text-red-300'}`}>{formatRub(it.diff ?? 0)}</div>
            <div className={`text-right tabular-nums ${Math.abs(it.diffPct || 0) >= significantThreshold ? 'text-amber-200 font-semibold' : 'text-text-primary'}`}>{it.diffPct ?? 0}%</div>
        </div>
    );
};
import * as XLSX from 'xlsx';

interface AnalyticsProps {
    estimates: Estimate[];
    isLoading?: boolean;
    /** Сохранение подтверждений блока «Стоимость м² по комплектациям» — только sqm-поля сметы. */
    onUpdateSqmFields: (id: string, patch: SqmFieldPatch) => void;
    /** Необязательный переход «Открыть смету» из панели «Требуют проверки». */
    onOpenEstimate?: (id: string) => void;
}

type AnalyticsMode = 'overview' | 'compare' | 'details' | 'actual';
type DetailFilterPreset = 'all' | 'growth' | 'decrease' | 'added' | 'removed' | 'price' | 'quantity' | 'significant' | 'same';

const STORAGE_KEY = 'kmobn:analytics:filters:v1';

// Современная палитра (без добавления новых theme primitives — это обычные CSS-цвета для графиков)
const CHART_COLORS = ['#7C3AED', '#06B6D4', '#22C55E', '#F59E0B', '#EF4444', '#3B82F6', '#A855F7', '#14B8A6'];
const CHART_TICK_STYLE = { fill: '#CBD5E1', fontSize: 11 };
const CHART_AXIS_STYLE = { stroke: '#64748B' };
const CHART_TOOLTIP_STYLE = {
    backgroundColor: '#1F2937',
    border: '1px solid #475569',
    borderRadius: 8,
    color: '#F8FAFC',
};
const CHART_TOOLTIP_LABEL_STYLE = { color: '#F8FAFC', fontWeight: 600 };
const CHART_TOOLTIP_ITEM_STYLE = { color: '#E2E8F0' };
const CHART_LEGEND_STYLE = { color: '#CBD5E1' };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const formatSignedRub = (value: number) => `${value > 0 ? '+' : ''}${formatRub(value)}`;
const formatSignedPercent = (value: number) => `${value > 0 ? '+' : ''}${value}%`;

const exportToCsv = (rows: Record<string, any>[], filename: string) => {
    const headers = rows.length ? Object.keys(rows[0]) : [];
    const escape = (v: any) => {
        const s = String(v ?? '');
        if (/["\n\r,;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
        return s;
    };
    const csv = [headers.join(';'), ...rows.map(r => headers.map(h => escape(r[h])).join(';'))].join('\n');
    // BOM для корректного открытия в Excel
    const blob = new Blob(["\uFEFF", csv], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, filename);
};

const exportToXlsx = (rows: Record<string, any>[], sheetName: string, filename: string) => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const data = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    downloadBlob(blob, filename);
};

const Sparkline: React.FC<{ values: number[]; className?: string }> = ({ values, className }) => {
    const w = 88;
    const h = 28;
    const safe = values.length ? values : [0];
    const min = Math.min(...safe);
    const max = Math.max(...safe);
    const range = max - min || 1;
    const points = safe
        .map((v, i) => {
            const x = (i / Math.max(1, safe.length - 1)) * (w - 2) + 1;
            const y = h - 1 - ((v - min) / range) * (h - 2);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');

    return (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={className}>
            <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
    );
};

const SkeletonBlock: React.FC<{ className?: string }> = ({ className }) => (
    <div className={`animate-pulse bg-surface border border-border rounded-xl ${className ?? ''}`} />
);

const EmptyState: React.FC<{ title: string; description: string }> = ({ title, description }) => (
    <div className="bg-surface border border-border rounded-xl p-10 text-center">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-background border border-border flex items-center justify-center mb-4">
            <IconDocument aria-hidden="true" className="size-7 text-text-secondary" />
        </div>
        <div className="text-xl font-semibold text-text-primary">{title}</div>
        <div className="text-sm text-text-secondary mt-2 max-w-xl mx-auto">{description}</div>
        <div className="text-sm text-text-secondary mt-4">Подсказка: создайте смету во вкладке «Сметы», затем вернитесь сюда.</div>
    </div>
);

type EstimateOption = {
    area: number;
    id: string;
    estimateNumber: string;
    client: string;
    date: string;
    total: number;
};

const EstimateDropdown: React.FC<{
    label: string;
    options: EstimateOption[];
    valueId: string;
    onChange: (id: string) => void;
}> = ({ label, options, valueId, onChange }) => {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const rootRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (!rootRef.current) return;
            if (e.target instanceof Node && rootRef.current.contains(e.target)) return;
            setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const selected = options.find(o => o.id === valueId) ?? null;
    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return options;
        return options.filter(o =>
            `${o.estimateNumber} ${o.client}`.toLowerCase().includes(q)
        );
    }, [options, query]);

    return (
        <div ref={rootRef} className="relative estimate-select" onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
            <div className="muted">{label}</div>
            <button type="button" className="box" aria-label={label} aria-expanded={open} onClick={() => setOpen(v => !v)}>
                <span className="truncate">
                    {selected ? [selected.estimateNumber, selected.client, selected.area > 0 && `${selected.area} м²`, formatDateRu(selected.date)].filter(Boolean).join(' · ') : 'Выберите смету'}
                </span>
                <I n="down" s={14}/>
            </button>
            {open && (
                <div className="estimate-menu absolute z-30 mt-2 w-full bg-surface border border-border rounded-xl shadow-2xl overflow-hidden">
                    <div className="p-2 border-b border-border bg-background/40">
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Поиск..."
                            className="w-full px-3 py-2 rounded-lg bg-background border border-border text-text-primary"
                        />
                    </div>
                    <div className="max-h-72 overflow-auto">
                        <button
                            className="w-full text-left px-3 py-2 hover:bg-background/50 transition text-sm text-text-secondary"
                            onClick={() => {
                                onChange('');
                                setOpen(false);
                                setQuery('');
                            }}
                        >
                            Очистить выбор
                        </button>
                        {filtered.map(o => (
                            <button
                                key={o.id}
                                className={`w-full text-left px-3 py-2 hover:bg-background/50 transition ${o.id === valueId ? 'bg-background/40' : ''}`}
                                onClick={() => {
                                    onChange(o.id);
                                    setOpen(false);
                                }}
                            >
                                <div className="text-sm font-semibold text-text-primary truncate">{o.estimateNumber}</div>
                                <div className="text-xs text-text-secondary truncate">
                                    {parseCalendarDate(o.date).toLocaleDateString('ru-RU')} • {formatRub(o.total)} • {o.client}
                                </div>
                            </button>
                        ))}
                        {filtered.length === 0 && (
                            <div className="px-3 py-4 text-sm text-text-secondary">Ничего не найдено</div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

const Analytics: React.FC<AnalyticsProps> = ({ estimates, isLoading, onUpdateSqmFields, onOpenEstimate }) => {
    const sectionsContext = useOptionalEstimateSections();
    // Графики растут с широкими экранами (matchMedia-паттерн, как useIsDesktopViewport в редакторе).
    const [isWideScreen, setIsWideScreen] = useState<boolean>(() =>
        typeof window === 'undefined' ? false : window.matchMedia('(min-width: 1536px)').matches,
    );
    useEffect(() => {
        const query = window.matchMedia('(min-width: 1536px)');
        const handleChange = (event: MediaQueryListEvent) => setIsWideScreen(event.matches);
        setIsWideScreen(query.matches);
        query.addEventListener('change', handleChange);
        return () => query.removeEventListener('change', handleChange);
    }, []);
    const chartHeight = isWideScreen ? 400 : 320;
    const compareChartHeight = isWideScreen ? 360 : 280;
    const sectionLabel = useCallback(
        (category: string) => getSectionLabel(category as SectionId, [], sectionsContext?.document),
        [sectionsContext?.document],
    );
    const [selectedEstimate1, setSelectedEstimate1] = useState<string>('');
    const [selectedEstimate2, setSelectedEstimate2] = useState<string>('');
    const [selectedCategory, setSelectedCategory] = useState<string>('');
    const [activeMode, setActiveMode] = useState<AnalyticsMode>('overview');
    const [listOpen, setListOpen] = useState(false);
    const [showAllActual, setShowAllActual] = useState(true);
    const [amountThreshold, setAmountThreshold] = useState('');
    const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('quarter');
    // «Произвольный период»: те же ISO-строки, что и в DateRangePicker ('' — не задано).
    const [customPeriodFrom, setCustomPeriodFrom] = useState('');
    const [customPeriodTo, setCustomPeriodTo] = useState('');
    const [detailPreset, setDetailPreset] = useState<DetailFilterPreset>('all');
    const [significantThreshold, setSignificantThreshold] = useState<number>(10);
    const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});

    const [categoryTableQuery, setCategoryTableQuery] = useState('');
    const [itemQuery, setItemQuery] = useState('');
    const [categorySort, setCategorySort] = useState<{ key: 'category' | 'v1' | 'v2' | 'diff' | 'diffPct'; dir: 'asc' | 'desc' }>({ key: 'diff', dir: 'desc' });
    const [itemSort, setItemSort] = useState<{ key: 'name' | 'total1' | 'total2' | 'diff' | 'diffPct'; dir: 'asc' | 'desc' }>({ key: 'diff', dir: 'desc' });

    // hydrate saved filters
    useEffect(() => {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw) as any;
            if (typeof saved.selectedEstimate1 === 'string') setSelectedEstimate1(saved.selectedEstimate1);
            if (typeof saved.selectedEstimate2 === 'string') setSelectedEstimate2(saved.selectedEstimate2);
            if (typeof saved.selectedCategory === 'string') setSelectedCategory(saved.selectedCategory);
            if (saved.activeMode === 'overview' || saved.activeMode === 'compare' || saved.activeMode === 'details' || saved.activeMode === 'actual') setActiveMode(saved.activeMode);
            // Пресеты month/quarter/year/all — как раньше; 'custom' читается только
            // вместе с сохранёнными датами. Старые записи без custom-полей остаются
            // на дефолте 'quarter' (хранилище kmobn:analytics:filters:v1 совместимо вперёд).
            if (typeof saved.customPeriodFrom === 'string') setCustomPeriodFrom(saved.customPeriodFrom);
            if (typeof saved.customPeriodTo === 'string') setCustomPeriodTo(saved.customPeriodTo);
            if (
                saved.periodPreset === 'month' ||
                saved.periodPreset === 'quarter' ||
                saved.periodPreset === 'year' ||
                saved.periodPreset === 'all'
            ) {
                setPeriodPreset(saved.periodPreset);
            } else if (
                saved.periodPreset === 'custom' &&
                (saved.customPeriodFrom !== '' || saved.customPeriodTo !== '')
            ) {
                setPeriodPreset('custom');
            }
            if (
                saved.detailPreset === 'all' ||
                saved.detailPreset === 'growth' ||
                saved.detailPreset === 'decrease' ||
                saved.detailPreset === 'added' ||
                saved.detailPreset === 'removed' ||
                saved.detailPreset === 'price' ||
                saved.detailPreset === 'quantity' ||
                saved.detailPreset === 'significant' ||
                saved.detailPreset === 'same'
            ) {
                setDetailPreset(saved.detailPreset);
            } else if (saved.showOnlySignificant === true) {
                setDetailPreset('significant');
            } else if (saved.showOnlyDifferent === true) {
                setDetailPreset('growth');
            } else if (saved.showOnlySame === true) {
                setDetailPreset('same');
            }
            if (typeof saved.significantThreshold === 'number') setSignificantThreshold(saved.significantThreshold);
        } catch {
            // ignore
        }
        // only on mount
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        try {
            const payload = {
                selectedEstimate1,
                selectedEstimate2,
                selectedCategory,
                activeMode,
                periodPreset,
                customPeriodFrom,
                customPeriodTo,
                detailPreset,
                significantThreshold,
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        } catch {
            // ignore
        }
    }, [activeMode, customPeriodFrom, customPeriodTo, detailPreset, periodPreset, selectedCategory, selectedEstimate1, selectedEstimate2, significantThreshold]);

    // Берем только актуальные версии смет
    const activeEstimates = useMemo(() => filterToLatestEstimateVersions(estimates), [estimates]);

    const options: EstimateOption[] = useMemo(() => {
        return activeEstimates
            .slice()
            .sort((a, b) => parseCalendarDate(b.date).getTime() - parseCalendarDate(a.date).getTime())
            .map(e => ({ id: e.id, estimateNumber: e.estimateNumber, client: e.client, date: e.date, total: e.total, area: e.area }));
    }, [activeEstimates]);

    const now = useMemo(() => new Date(), []);
    const { start, end, current: estimatesInPeriod, previous: previousEstimates } = useMemo(
        () => groupByPeriod(activeEstimates, periodPreset, customPeriodFrom, customPeriodTo, now),
        [activeEstimates, periodPreset, customPeriodFrom, customPeriodTo, now],
    );

    // Расчет стоимости по категориям (в выбранном периоде)
    const categoryCosts = useMemo(() => {
        const categoryMap: { [key: string]: number } = {};
        estimatesInPeriod.forEach(estimate => {
            estimate.items.forEach(item => {
                const category = item.category;
                categoryMap[category] = (categoryMap[category] || 0) + (item.total || 0);
            });
        });
        return Object.entries(categoryMap)
            .map(([category, cost]) => ({ name: category, value: Math.round(cost) }))
            .sort((a, b) => b.value - a.value);
    }, [estimatesInPeriod]);

    const totalEstimateValue = useMemo(() => {
        return estimatesInPeriod.reduce((s, e) => s + (e.total || 0), 0);
    }, [estimatesInPeriod]);

    const marginData = useMemo(() => {
        return estimatesInPeriod.map(e => {
            let worksTotal = 0;
            let materialsTotal = 0;
            e.items.forEach(it => {
                if (it.subgroup === 'Работы') worksTotal += it.total || 0;
                else if (it.subgroup === 'Материалы') materialsTotal += it.total || 0;
            });
            const base = worksTotal + materialsTotal;
            const margin = base > 0 ? Math.round((worksTotal / base) * 100) : 0;
            return { date: dateKey(e.date), margin, worksTotal, materialsTotal, estimateNumber: e.estimateNumber };
        }).filter(d => d.date).sort((a, b) => a.date.localeCompare(b.date));
    }, [estimatesInPeriod]);

    const averageMargin = useMemo(() => {
        if (!marginData.length) return 0;
        return Math.round(marginData.reduce((s, d) => s + d.margin, 0) / marginData.length);
    }, [marginData]);


    // Архив закрывает всю цепочку даже за пределами периода. Новый черновик цену не отменяет.
    const sqmRows = useMemo(() => {
        const active = new Set(activeEstimates.map(estimateVersionKey));
        const versions = estimates.filter(row => active.has(estimateVersionKey(row)));
        return groupByPeriod(versions, periodPreset, customPeriodFrom, customPeriodTo, now).current;
    }, [activeEstimates, estimates, periodPreset, customPeriodFrom, customPeriodTo, now]);
    const approvedHouses = useMemo(() => buildSqmAnalytics(sqmRows, { objectType: 'houses' }), [sqmRows]);
    const warmShell = useMemo(() => warmShellReference(approvedHouses), [approvedHouses]);
    const costPerSqmData = useMemo(() => (warmShell?.entries ?? [])
        .map(row => ({ date: dateKey(row.date), costPerSqm: row.clientPricePerSqm }))
        .sort((a, b) => a.date.localeCompare(b.date)), [warmShell]);

    const previousTotal = useMemo(() => previousEstimates.reduce((sum, estimate) => sum + estimate.total, 0), [previousEstimates]);

    // Сравнение выбранных смет (с учетом фильтра категории)
    const estimateComparison = useMemo(() => {
        const est1 = activeEstimates.find(e => e.id === selectedEstimate1);
        const est2 = activeEstimates.find(e => e.id === selectedEstimate2);
        const sumFor = (e: Estimate) => {
            if (!selectedCategory) return e.total || 0;
            return e.items.filter(it => it.category === selectedCategory).reduce((s, it) => s + (it.total || 0), 0);
        };
        const result: { name: string; total: number }[] = [];
        if (est1) result.push({ name: est1.estimateNumber, total: Math.round(sumFor(est1)) });
        if (est2) result.push({ name: est2.estimateNumber, total: Math.round(sumFor(est2)) });
        return result;
    }, [activeEstimates, selectedCategory, selectedEstimate1, selectedEstimate2]);

    // Подробное сравнение по категориям и позициям
    const detailedComparison = useMemo(() => {
        const est1 = activeEstimates.find(e => e.id === selectedEstimate1) || null;
        const est2 = activeEstimates.find(e => e.id === selectedEstimate2) || null;

        const getCategoryTotals = (est: Estimate | null) => {
            const map: Record<string, number> = {};
            if (!est) return map;
            est.items.forEach(it => {
                map[it.category] = (map[it.category] || 0) + (it.total || 0);
            });
            return map;
        };

        const totals1 = getCategoryTotals(est1);
        const totals2 = getCategoryTotals(est2);

        const allCategories = Array.from(new Set([
            ...Object.keys(totals1),
            ...Object.keys(totals2)
        ]));

        const categoriesComparison = allCategories.map(cat => {
            const v1 = Math.round(totals1[cat] || 0);
            const v2 = Math.round(totals2[cat] || 0);
            const diff = v2 - v1;
            const diffPct = v1 === 0 ? (v2 === 0 ? 0 : 100) : Math.round((diff / v1) * 100);
            return { category: cat, v1, v2, diff, diffPct };
        });

        // Items-level comparison (by name+unit key)
        const itemsMap: Record<string, { name: string; unit?: string; qty1?: number; price1?: number; total1?: number; qty2?: number; price2?: number; total2?: number; category?: string }> = {};
        const keyOf = (it: any) => `${it.name}___${it.unit || ''}`;
        if (est1) est1.items.forEach(it => {
            const k = keyOf(it);
            itemsMap[k] = itemsMap[k] || { name: it.name, unit: it.unit, category: it.category };
            itemsMap[k].qty1 = it.quantity;
            itemsMap[k].price1 = it.price;
            itemsMap[k].total1 = it.total;
        });
        if (est2) est2.items.forEach(it => {
            const k = keyOf(it);
            itemsMap[k] = itemsMap[k] || { name: it.name, unit: it.unit, category: it.category };
            itemsMap[k].qty2 = it.quantity;
            itemsMap[k].price2 = it.price;
            itemsMap[k].total2 = it.total;
        });

        const itemsComparison = Object.values(itemsMap).map(it => {
            const total1 = Math.round(it.total1 || 0);
            const total2 = Math.round(it.total2 || 0);
            const diff = total2 - total1;
            const diffPct = total1 === 0 ? (total2 === 0 ? 0 : 100) : Math.round((diff / total1) * 100);
            return {
                ...it,
                total1,
                total2,
                diff,
                diffPct,
            };
        });

        return { est1, est2, categoriesComparison, itemsComparison };
    }, [activeEstimates, selectedEstimate1, selectedEstimate2]);

    const actualComparison = useMemo(() => {
        const estimate = activeEstimates.find(e => e.id === selectedEstimate1) || null;
        if (!estimate) return null;

        const rows = buildActualComparisons(estimate)
            .filter(row => !selectedCategory || row.category === selectedCategory)
            .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
        const summary = calculateActualSummary({
            ...estimate,
            items: selectedCategory ? estimate.items.filter(item => item.category === selectedCategory) : estimate.items,
        });
        const categoryMap = new Map<string, { category: string; plan: number; forecast: number; diff: number }>();
        rows.forEach(row => {
            const current = categoryMap.get(row.category) ?? { category: row.category, plan: 0, forecast: 0, diff: 0 };
            current.plan += row.planTotal;
            current.forecast += row.forecastTotal;
            current.diff += row.diff;
            categoryMap.set(row.category, current);
        });
        const categories = Array.from(categoryMap.values())
            .map(row => ({
                ...row,
                plan: Math.round(row.plan),
                forecast: Math.round(row.forecast),
                diff: Math.round(row.diff),
                diffPct: row.plan === 0 ? (row.forecast === 0 ? 0 : 100) : Math.round((row.diff / row.plan) * 100),
            }))
            .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

        return {
            estimate,
            summary,
            rows,
            categories,

        };
    }, [activeEstimates, selectedCategory, selectedEstimate1]);

    // Тренды расходов по времени (по дате создания) — в выбранном периоде
    const expenseTrends = useMemo(() => {
        const trends: Record<string, number> = {};
        estimatesInPeriod.forEach(estimate => {
            const dk = dateKey(estimate.date);
            if (!dk) return;
            const add = selectedCategory
                ? estimate.items.filter(it => it.category === selectedCategory).reduce((s, it) => s + (it.total || 0), 0)
                : (estimate.total || 0);
            trends[dk] = (trends[dk] || 0) + add;
        });
        return Object.entries(trends)
            .map(([day, total]) => ({ day, total: Math.round(total) }))
            .sort((a, b) => a.day.localeCompare(b.day));
    }, [estimatesInPeriod, selectedCategory]);

    // Серии по категориям (для sparklines)
    const categorySeriesByDay = useMemo(() => {
        const byCat: Record<string, Record<string, number>> = {};
        estimatesInPeriod.forEach(e => {
            const dk = dateKey(e.date);
            if (!dk) return;
            e.items.forEach(it => {
                const cat = it.category;
                byCat[cat] = byCat[cat] || {};
                byCat[cat][dk] = (byCat[cat][dk] || 0) + (it.total || 0);
            });
        });
        return byCat;
    }, [estimatesInPeriod]);

    const trendDays = useMemo(() => expenseTrends.map(t => t.day), [expenseTrends]);

    const kpiSubtitlePeriod = useMemo(() => {
        if (periodPreset === 'all') return 'весь период';
        if (periodPreset === 'custom') {
            if (customPeriodFrom && customPeriodTo) return `${formatDateRu(customPeriodFrom)} – ${formatDateRu(customPeriodTo)}`;
            if (customPeriodFrom) return `с ${formatDateRu(customPeriodFrom)}`;
            if (customPeriodTo) return `по ${formatDateRu(customPeriodTo)}`;
            return 'произвольный период';
        }
        return periodPreset === 'month' ? 'последний месяц' : periodPreset === 'quarter' ? 'последний квартал' : 'последний год';
    }, [customPeriodFrom, customPeriodTo, periodPreset]);

    const stackedCategoryMeta = useMemo(() => {
        const limit = 6;
        const top = categoryCosts.slice(0, limit).map(c => c.name);
        const rest = categoryCosts.slice(limit).map(c => c.name);
        const stacked = [...top];
        if (rest.length) stacked.push('Прочее');
        if (!stacked.length) stacked.push('Итого');
        return { stacked, extras: rest };
    }, [categoryCosts]);

    // Согласованный маппинг цветов для категорий.
    // Используем порядок stackedCategoryMeta (то, что показывает "Сравнение по категориям"),
    // затем — общий список categoryCosts, и фолбэк к последнему цвету.
    const getCategoryColor = (name: string) => {
        const stacked = stackedCategoryMeta.stacked || [];
        const idxStack = stacked.indexOf(name);
        if (idxStack !== -1) return CHART_COLORS[idxStack % CHART_COLORS.length];

        const idxAll = categoryCosts.findIndex(c => c.name === name);
        if (idxAll !== -1) return CHART_COLORS[idxAll % CHART_COLORS.length];

        return CHART_COLORS[CHART_COLORS.length - 1];
    };

    const categoryTotalsByEstimate = useMemo(() => {
        const result: Record<string, Record<string, number>> = {};
        if (!detailedComparison) return result;
        [detailedComparison.est1, detailedComparison.est2].forEach(est => {
            if (!est) return;
            const totals: Record<string, number> = {};
            est.items.forEach(it => {
                totals[it.category] = (totals[it.category] || 0) + (it.total || 0);
            });
            result[est.id] = totals;
        });
        return result;
    }, [detailedComparison]);

    const stackedComparisonData = useMemo(() => {
        if (!detailedComparison) return [] as Array<Record<string, number | string>>;
        const entries = [detailedComparison.est1, detailedComparison.est2].filter(Boolean) as Estimate[];
        if (!entries.length) return [];
        return entries.map(est => {
            const totals = categoryTotalsByEstimate[est.id] || {};
            const row: Record<string, number | string> = { name: est.estimateNumber };
            stackedCategoryMeta.stacked.forEach(category => {
                if (category === 'Прочее') {
                    const sum = stackedCategoryMeta.extras.reduce((s, cat) => s + Math.round(totals[cat] || 0), 0);
                    row[category] = sum;
                } else if (category === 'Итого') {
                    row[category] = Math.round(est.total || 0);
                } else {
                    row[category] = Math.round(totals[category] || 0);
                }
            });
            return row;
        });
    }, [categoryTotalsByEstimate, detailedComparison, stackedCategoryMeta]);

    const hasStackedComparison = stackedComparisonData.length > 0 && stackedCategoryMeta.stacked.length > 0;

    // Подготовка: таблица категорий с сортировкой/поиском/спарклайнами
    const categoriesTable = useMemo(() => {
        if (!detailedComparison) return [] as Array<any>;
        let rows = detailedComparison.categoriesComparison.slice();

        if (selectedCategory) {
            rows = rows.filter(r => r.category === selectedCategory);
        }

        const q = categoryTableQuery.trim().toLowerCase();
        if (q) rows = rows.filter(r => r.category.toLowerCase().includes(q));

        const dir = categorySort.dir === 'asc' ? 1 : -1;
        rows.sort((a, b) => {
            const key = categorySort.key;
            const av = a[key];
            const bv = b[key];
            if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir;
            return (Number(av) - Number(bv)) * dir;
        });

        return rows.map((r) => {
            const seriesMap = categorySeriesByDay[r.category] || {};
            const values = trendDays.map(d => Math.round(seriesMap[d] || 0));
            return { ...r, spark: values };
        });
    }, [categorySeriesByDay, categorySort.dir, categorySort.key, categoryTableQuery, detailedComparison, selectedCategory, trendDays]);

    const comparisonAnalytics = useMemo(() => {
        if (!detailedComparison?.est1 || !detailedComparison?.est2) return null;

        const sourceCategories = selectedCategory
            ? detailedComparison.categoriesComparison.filter(c => c.category === selectedCategory)
            : detailedComparison.categoriesComparison;

        const total1 = selectedCategory
            ? sourceCategories.reduce((s, c) => s + (c.v1 || 0), 0)
            : Math.round(detailedComparison.est1.total || 0);
        const total2 = selectedCategory
            ? sourceCategories.reduce((s, c) => s + (c.v2 || 0), 0)
            : Math.round(detailedComparison.est2.total || 0);
        const diff = total2 - total1;
        const diffPct = total1 === 0 ? (total2 === 0 ? 0 : 100) : Math.round((diff / total1) * 100);

        const categoryDrivers = sourceCategories
            .filter(c => c.diff !== 0)
            .slice()
            .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
        const totalAbsCategoryDiff = categoryDrivers.reduce((s, c) => s + Math.abs(c.diff), 0) || 1;

        const topCategoryDrivers = categoryDrivers.slice(0, 6).map(c => ({
            ...c,
            share: Math.round((Math.abs(c.diff) / totalAbsCategoryDiff) * 100),
        }));

        const waterfallDrivers = categoryDrivers.slice(0, 5);
        const restDiff = categoryDrivers.slice(5).reduce((s, c) => s + c.diff, 0);
        const waterfallSteps = restDiff === 0 ? waterfallDrivers : [...waterfallDrivers, {
            category: 'Прочее',
            v1: 0,
            v2: 0,
            diff: restDiff,
            diffPct: 0,
        }];

        let running = total1;
        const waterfallData: Array<{ name: string; base: number; value: number; signed: number; kind: 'total' | 'up' | 'down' }> = [
            { name: 'Смета 1', base: 0, value: Math.max(0, total1), signed: total1, kind: 'total' },
        ];
        waterfallSteps.forEach(step => {
            const signed = step.diff || 0;
            if (signed >= 0) {
                waterfallData.push({ name: step.category, base: Math.max(0, running), value: signed, signed, kind: 'up' });
                running += signed;
            } else {
                running += signed;
                waterfallData.push({ name: step.category, base: Math.max(0, running), value: Math.abs(signed), signed, kind: 'down' });
            }
        });
        waterfallData.push({ name: 'Смета 2', base: 0, value: Math.max(0, total2), signed: total2, kind: 'total' });

        const itemRows = detailedComparison.itemsComparison.filter(it => !selectedCategory || (it.category || 'ОБЩАЯ') === selectedCategory);
        const itemStats = itemRows.reduce(
            (acc, it) => {
                const has1 = (it.total1 || 0) > 0;
                const has2 = (it.total2 || 0) > 0;
                if (!has1 && has2) acc.added += 1;
                if (has1 && !has2) acc.removed += 1;
                if ((it.diff || 0) !== 0) acc.changed += 1;
                else acc.same += 1;
                if (typeof it.price1 === 'number' && typeof it.price2 === 'number' && it.price1 !== it.price2) acc.priceChanged += 1;
                if (typeof it.qty1 === 'number' && typeof it.qty2 === 'number' && it.qty1 !== it.qty2) acc.qtyChanged += 1;
                return acc;
            },
            { added: 0, removed: 0, changed: 0, same: 0, priceChanged: 0, qtyChanged: 0 }
        );

        const topItemDrivers = itemRows
            .filter(it => (it.diff || 0) !== 0)
            .slice()
            .sort((a, b) => Math.abs(b.diff || 0) - Math.abs(a.diff || 0))
            .slice(0, 8);

        const divergingData = categoryDrivers.slice(0, 8).map(c => ({
            category: c.category,
            diff: c.diff,
            diffPct: c.diffPct,
        }));

        return {
            total1,
            total2,
            diff,
            diffPct,
            topCategoryDrivers,
            topItemDrivers,
            itemStats,
            waterfallData,
            divergingData,
            categoryScheme: sourceCategories.slice().sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)),
        };
    }, [detailedComparison, selectedCategory]);

    const detailFilterButtons: Array<{ key: DetailFilterPreset; label: string }> = [
        { key: 'all', label: 'Все' },
        { key: 'growth', label: 'Рост' },
        { key: 'decrease', label: 'Снижение' },
        { key: 'added', label: 'Новые' },
        { key: 'removed', label: 'Удалённые' },
        { key: 'price', label: 'Цена' },
        { key: 'quantity', label: 'Объём' },
        { key: 'significant', label: 'Значимые' },
        { key: 'same', label: 'Без изменений' },
    ];

    const matchesDetailPreset = useCallback((it: any, preset: DetailFilterPreset) => {
        const total1 = it.total1 || 0;
        const total2 = it.total2 || 0;
        const diff = it.diff || 0;
        if (preset === 'all') return true;
        if (preset === 'growth') return diff > 0;
        if (preset === 'decrease') return diff < 0;
        if (preset === 'added') return total1 === 0 && total2 > 0;
        if (preset === 'removed') return total1 > 0 && total2 === 0;
        if (preset === 'price') return typeof it.price1 === 'number' && typeof it.price2 === 'number' && it.price1 !== it.price2;
        if (preset === 'quantity') return typeof it.qty1 === 'number' && typeof it.qty2 === 'number' && it.qty1 !== it.qty2;
        if (preset === 'significant') return Math.abs(it.diffPct || 0) >= significantThreshold;
        if (preset === 'same') return diff === 0 && total1 > 0 && total2 > 0;
        return true;
    }, [significantThreshold]);

    const detailSummary = useMemo(() => {
        if (!detailedComparison?.est1 || !detailedComparison?.est2) return null;
        const baseRows = detailedComparison.itemsComparison.filter(it => !selectedCategory || (it.category || 'ОБЩАЯ') === selectedCategory);
        const q = itemQuery.trim().toLowerCase();
        const visibleRows = baseRows.filter(it => {
            if (Math.abs(it.diff || 0) < Number(amountThreshold)) return false;
            if (!matchesDetailPreset(it, detailPreset)) return false;
            if (q && !`${it.name} ${it.unit || ''} ${it.category || ''}`.toLowerCase().includes(q)) return false;
            return true;
        });
        const sum1 = visibleRows.reduce((s, it) => s + (it.total1 || 0), 0);
        const sum2 = visibleRows.reduce((s, it) => s + (it.total2 || 0), 0);
        const diff = sum2 - sum1;
        const totalAbsDiff = visibleRows.reduce((s, it) => s + Math.abs(it.diff || 0), 0);
        const added = visibleRows.filter(it => (it.total1 || 0) === 0 && (it.total2 || 0) > 0).length;
        const removed = visibleRows.filter(it => (it.total1 || 0) > 0 && (it.total2 || 0) === 0).length;
        const priceChanged = visibleRows.filter(it => typeof it.price1 === 'number' && typeof it.price2 === 'number' && it.price1 !== it.price2).length;
        const qtyChanged = visibleRows.filter(it => typeof it.qty1 === 'number' && typeof it.qty2 === 'number' && it.qty1 !== it.qty2).length;
        return {
            visibleRows, sum1, sum2,
            total: baseRows.length,
            visible: visibleRows.length,
            diff,
            totalAbsDiff,
            added,
            removed,
            priceChanged,
            qtyChanged,
        };
    }, [amountThreshold, detailPreset, detailedComparison, itemQuery, matchesDetailPreset, selectedCategory]);

    const allCategoryKeys = useMemo(() => {
        if (!detailedComparison) return [] as string[];
        return detailedComparison.categoriesComparison.map(c => c.category);
    }, [detailedComparison]);

    const expandAll = () => {
        const next: Record<string, boolean> = {};
        allCategoryKeys.forEach(k => (next[k] = true));
        setOpenCategories(next);
    };

    const collapseAll = () => setOpenCategories({});

    // Если кликнули сегмент pie — откроем соответствующую категорию
    useEffect(() => {
        if (!selectedCategory) return;
        setOpenCategories(prev => ({ ...prev, [selectedCategory]: true }));
    }, [selectedCategory]);

    // profitReports removed — not needed for personal workflow

    if (isLoading) {
        return (
            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <h1 className="text-2xl sm:text-3xl font-bold text-text-primary">Аналитика смет</h1>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <SkeletonBlock className="h-24" />
                    <SkeletonBlock className="h-24" />
                    <SkeletonBlock className="h-24" />
                    <SkeletonBlock className="h-24" />
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <SkeletonBlock className="h-[360px]" />
                    <SkeletonBlock className="h-[360px]" />
                </div>
                <SkeletonBlock className="h-[520px]" />
            </div>
        );
    }

    if (!activeEstimates.length) {
        return (
            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <h1 className="text-2xl sm:text-3xl font-bold text-text-primary">Аналитика смет</h1>
                </div>
                <EmptyState
                    title="Пока нет данных для аналитики"
                    description="Здесь появятся графики, сравнения и таблицы, когда будут сохранённые сметы."
                />
            </div>
        );
    }

    const periodButtons = [
        ['month', 'Месяц'], ['quarter', 'Квартал'], ['year', 'Год'], ['all', 'Всё'],
    ] as const;
    const modeButtons = [
        ['overview', 'Обзор', 'overview'], ['compare', 'Сравнение', 'compare'],
        ['actual', 'План-факт', 'plan'], ['details', 'Детализация', 'table'],
    ] as const;

    const itemsRowSort = (rows: any[]) => {
        const dir = itemSort.dir === 'asc' ? 1 : -1;
        const key = itemSort.key;
        return rows.slice().sort((a, b) => {
            const av = a[key];
            const bv = b[key];
            if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir;
            return (Number(av) - Number(bv)) * dir;
        });
    };

    const totalAbsDiffAllCats =
        detailedComparison
            ? (detailedComparison.categoriesComparison.reduce((s, c) => s + Math.abs(c.diff || 0), 0) || 1)
            : 1;

    const onExportCategories = (type: 'csv' | 'xlsx') => {
        const categories = activeMode === 'compare' ? comparisonAnalytics?.categoryScheme ?? [] : categoriesTable;
        const rows = categories.map(r => ({
            Категория: r.category,
            'Смета 1': r.v1,
            'Смета 2': r.v2,
            Разница: r.diff,
            'Изм. %': r.diffPct,
        }));
        const nameSuffix = selectedCategory ? `-${selectedCategory}` : '';
        const base = `categories-compare${nameSuffix}-${dateKey(new Date())}`;
        if (type === 'csv') exportToCsv(rows, `${base}.csv`);
        else exportToXlsx(rows, 'Categories', `${base}.xlsx`);
    };

    const openDetails = (category = '') => {
        setSelectedCategory(category);
        setItemQuery('');
        setAmountThreshold('');
        setDetailPreset('all');
        setActiveMode('details');
    };
    const filterCategory = (categories: string[]) => (
        <select aria-label="Раздел" value={selectedCategory} onChange={event => setSelectedCategory(event.target.value)}>
            <option value="">Все разделы</option>
            {Array.from(new Set([...categories, selectedCategory])).filter(Boolean).map(id =>
                <option key={id} value={id}>{sectionLabel(id)}</option>
            )}
        </select>
    );
    const { est1, est2 } = detailedComparison;
    const names = [est1, est2].map(e => e?.client && est1?.client !== est2?.client ? e.client : e?.estimateNumber ?? '');
    const factRows = actualComparison?.rows.filter(row => showAllActual || row.isActualOnly || Math.abs(row.diff) > 0.009) ?? [];
    const summary = actualComparison?.summary;
    const exportActual = (type: 'csv' | 'xlsx') => {
        if (!actualComparison) return;
        const rows = orderActualComparisonsForExport(actualComparison.estimate, factRows).map(row => ({
            Позиция: row.name, Категория: row.category, 'План кол-во': row.planQuantity,
            'План ед.': row.planUnit, 'Факт ед.': row.actualUnit, 'План цена': row.planPrice, 'План сумма': row.planTotal,
            'Факт кол-во': row.actualQuantity ?? '', 'Факт цена': row.actualPrice ?? '',
            'Факт сумма': row.actualTotal ?? '', Прогноз: row.forecastTotal,
            Отклонение: row.diff, '%': row.diffPct, Новая: row.isActualOnly ? 'да' : '',
        }));
        const base = `plan-fact-${actualComparison.estimate.estimateNumber}-${dateKey(new Date())}`;
        if (type === 'csv') exportToCsv(rows, `${base}.csv`);
        else exportToXlsx(rows, 'PlanFact', `${base}.xlsx`);
    };
    const exportDetails = (type: 'csv' | 'xlsx') => {
        if (!detailSummary) return;
        const rows = detailSummary.visibleRows.map(it => ({
            Категория: it.category, Позиция: it.name, Ед: it.unit || '',
            'Кол-во 1': it.qty1 ?? '', 'Цена 1': it.price1 ?? '', 'Итог 1': it.total1,
            'Кол-во 2': it.qty2 ?? '', 'Цена 2': it.price2 ?? '', 'Итог 2': it.total2,
            Разница: it.diff, 'Изм. %': it.diffPct,
        }));
        const base = `items-compare-${dateKey(new Date())}`;
        if (type === 'csv') exportToCsv(rows, `${base}.csv`);
        else exportToXlsx(rows, 'Items', `${base}.xlsx`);
    };
    const resetFilters = () => {
        setSelectedEstimate1('');
        setSelectedEstimate2('');
        setSelectedCategory('');
        setCustomPeriodFrom('');
        setCustomPeriodTo('');
        setPeriodPreset('quarter');
        setDetailPreset('all');
        setSignificantThreshold(10);
        setCategoryTableQuery('');
        setItemQuery('');
        setAmountThreshold('');
        setOpenCategories({});
        setShowAllActual(true);
    };
    const selectPeriod = (key: PeriodPreset) => {
        setPeriodPreset(key);
        setSelectedCategory('');
        setListOpen(false);
    };

    return (
        <div className="analytics-page">
            <div className="km-analytics">
                <div className="row intro">
                    <h1>Аналитика смет</h1>
                    {activeMode === 'overview' && <div className="dates">
                        <div className="ranges">
                            {periodButtons.map(([key, label]) => (
                                <button key={key} aria-pressed={periodPreset === key} onClick={() => selectPeriod(key)}>{label}</button>
                            ))}
                        </div>
                        {periodPreset === 'custom' && <small className="activeDate">{kpiSubtitlePeriod}</small>}
                        <DateRangePicker
                            className="km-date"
                            from={periodPreset === 'custom' ? customPeriodFrom : dateKey(start)}
                            to={periodPreset === 'custom' ? customPeriodTo : dateKey(end)}
                            onFromChange={value => { setCustomPeriodFrom(value); selectPeriod('custom'); }}
                            onToChange={value => setCustomPeriodTo(value)}
                            fromLabel="Произвольный период с"
                            toLabel="Произвольный период по"
                        />
                    </div>}
                </div>
                <nav aria-label="Режим аналитики">
                    {modeButtons.map(([key, label, icon]) => (
                        <button key={key} aria-pressed={activeMode === key} onClick={() => setActiveMode(key)}>
                            <I n={icon}/>{label}
                        </button>
                    ))}
                    {activeMode !== 'overview' && (selectedCategory || itemQuery || amountThreshold || categoryTableQuery || detailPreset !== 'all') && <button className="reset-link" onClick={resetFilters}>Сбросить фильтры</button>}
                </nav>
                {activeMode === 'overview' ? (
                    !estimatesInPeriod.length && !sqmRows.length ? (
                        <section className="empty panel">
                            <h2>В этом периоде нет актуальных версий смет</h2>
                            <button className="box" onClick={() => selectPeriod('all')}>Показать всё время</button>
                        </section>
                    ) : (
                        <div className="overview-grid">
                            <OverviewSummary rows={estimatesInPeriod} total={totalEstimateValue} previous={previousTotal}
                                warmShell={warmShell}
                                workShare={marginData.length ? averageMargin : null} onOpenEstimate={onOpenEstimate}
                                listOpen={listOpen} setListOpen={setListOpen}/>
                            {estimatesInPeriod.length > 0 ? <>
                                <Trend rows={estimatesInPeriod} prev={previousEstimates} start={start} end={end}
                                    category={selectedCategory} clear={() => setSelectedCategory('')} sectionLabel={sectionLabel}/>
                                <Structure rows={estimatesInPeriod} category={selectedCategory} setCategory={setSelectedCategory}
                                    open={() => setListOpen(true)} sectionLabel={sectionLabel}/>
                            </> : <section className="empty panel">
                                <h2>В этом периоде есть только предыдущие версии смет</h2>
                                <p>Они входят в расчёт цены за м² по статусу, но не в оборот по последним версиям.</p>
                                <button className="box" onClick={() => selectPeriod('all')}>Показать всё время</button>
                            </section>}
                            <SqmByPackageSection estimates={sqmRows} approvedHouses={approvedHouses} onUpdateSqmFields={onUpdateSqmFields}
                                onOpenEstimate={onOpenEstimate} periodLabel={kpiSubtitlePeriod}/>
                        </div>
                    )
                ) : (
                    <div className="analysis">
                        <div className="selectors">
                            <EstimateDropdown label={activeMode === 'actual' ? 'Смета' : 'Базовая смета'}
                                options={options} valueId={selectedEstimate1} onChange={setSelectedEstimate1}/>
                            {activeMode !== 'actual' && <>
                                <button className="box" aria-label="Поменять сметы местами" onClick={() => {
                                    setSelectedEstimate1(selectedEstimate2);
                                    setSelectedEstimate2(selectedEstimate1);
                                }}><I n="swap"/></button>
                                <EstimateDropdown label="Сравниваемая смета" options={options}
                                    valueId={selectedEstimate2} onChange={setSelectedEstimate2}/>
                            </>}
                            {selectedCategory && <button className="link" onClick={() => setSelectedCategory('')}>
                                {sectionLabel(selectedCategory)} <I n="close"/>
                            </button>}
                        </div>
                        {activeMode === 'actual' && (summary && actualComparison ? <>
                            <Metrics pairs={[
                                ['План', formatRub(summary.planTotal)],
                                [`Факт · ${summary.filledItems} из ${summary.totalItems}`, formatRub(summary.actualFilledTotal)],
                                ['Прогноз', formatRub(summary.forecastTotal)],
                                ['Отклонение', formatSignedRub(summary.diff)],
                            ]}/>
                            <section className="panel">
                                <div className="row wrap">
                                    <h2>Исполнение сметы</h2>
                                    <div className="controls wrap">
                                        {filterCategory(actualComparison.estimate.items.map(item => item.category))}
                                        <select aria-label="Показать позиции" value={showAllActual ? 'all' : 'diff'}
                                            onChange={e => setShowAllActual(e.target.value === 'all')}>
                                            <option value="diff">С отклонениями</option><option value="all">Все позиции</option>
                                        </select>
                                        <ExportButtons disabled={!factRows.length} save={exportActual}/>
                                    </div>
                                </div>
                                {summary.filledItems < summary.totalItems && <p>Если факт не заполнен, в прогноз входит плановая сумма.</p>}
                                <ReportTable columns={[
                                    ['Позиция'], ['Раздел'], ['Кол-во'], ['Цена', 'price'], ['План', 'rub'], ['Факт, кол-во'],
                                    ['Факт, цена', 'price'], ['Факт', 'rub'], ['Прогноз', 'rub'], ['Отклонение', 'diff'], ['Изм.', 'pct'],
                                ]} rows={factRows.map(r => ({ id: r.id, cells: [
                                    [r.name, r.planUnit, r.isActualOnly && 'новая по факту'].filter(Boolean).join(' · '),
                                    sectionLabel(r.category), r.planQuantity, r.planPrice, r.planTotal,
                                    r.actualQuantity != null && r.actualUnit !== r.planUnit ? `${r.actualQuantity} ${r.actualUnit}` : r.actualQuantity,
                                    r.actualPrice, r.actualTotal, r.forecastTotal, r.diff, r.diffPct,
                                ] }))}/>
                            </section>
                            <details><summary>План и прогноз по разделам · {formatSignedPercent(summary.diffPct)} к плану</summary>
                                <ReportTable columns={[[ 'Раздел' ], ['План','rub'], ['Прогноз','rub'], ['Разница','diff'], ['Изменение','pct']]}
                                    rows={actualComparison.categories.map(r => ({id:r.category,cells:[sectionLabel(r.category),r.plan,r.forecast,r.diff,r.diffPct]}))}
                                    onSelect={id => setSelectedCategory(id === selectedCategory ? '' : id)}/>
                            </details>
                        </> : <section className="panel empty">Выберите смету для план-факт аналитики</section>)}
                        {activeMode !== 'actual' && (!est1 || !est2) && <section className="panel empty">Выберите две сметы для сравнения</section>}
                        {activeMode === 'compare' && comparisonAnalytics && <>
                            <Metrics pairs={[
                                [names[0], formatRub(comparisonAnalytics.total1)], [names[1], formatRub(comparisonAnalytics.total2)],
                                ['Разница', formatSignedRub(comparisonAnalytics.diff)],
                                ['К первой смете', comparisonAnalytics.total1 ? formatSignedPercent(comparisonAnalytics.diffPct) : '—'],
                            ]}/>
                            <section className="panel">
                                <div className="row wrap">
                                    <h2>Вклад разделов в разницу</h2>
                                    <div className="controls wrap">
                                        <button className="box" onClick={() => openDetails()}>Все позиции <I n="next"/></button>
                                        <ExportButtons disabled={!comparisonAnalytics.categoryScheme.length} save={onExportCategories}/>
                                    </div>
                                </div>
                                <ReportTable columns={[['Раздел'], [names[0],'rub'], [names[1],'rub'], ['Разница','diff'], ['Изменение','pct']]}
                                    rows={comparisonAnalytics.categoryScheme.map(r => ({ id: r.category, cells: [
                                        sectionLabel(r.category), r.v1, r.v2, r.diff, r.v1 ? r.diffPct : r.v2 ? 'Новый' : null,
                                    ] }))} onSelect={openDetails}/>
                            </section>
                        </>}
                        {activeMode === 'details' && detailSummary && <>
                            <Metrics pairs={[
                                [names[0], formatRub(detailSummary.sum1)], [names[1], formatRub(detailSummary.sum2)],
                                ['Разница', formatSignedRub(detailSummary.diff)], ['Позиций', detailSummary.visible],
                            ]}/>
                            <section className="panel">
                                <div className="row wrap">
                                    <h2>Изменения по позициям</h2>
                                    <ExportButtons disabled={!detailSummary.visible} save={exportDetails}/>
                                </div>
                                <div className="controls wrap search">
                                    <input aria-label="Поиск позиции" placeholder="Поиск позиции" value={itemQuery} onChange={e => setItemQuery(e.target.value)}/>
                                    {filterCategory(allCategoryKeys)}
                                    <select aria-label="Тип изменений" value={detailPreset} onChange={e => setDetailPreset(e.target.value as DetailFilterPreset)}>
                                        {detailFilterButtons.map(f => <option key={f.key} value={f.key}>{f.key === 'all' ? 'Все изменения' : f.label}</option>)}
                                    </select>
                                    <label>Порог, ₽ <input type="number" min="0" placeholder="0" value={amountThreshold}
                                        onChange={e => setAmountThreshold(e.target.value)}/></label>
                                    {detailPreset === 'significant' && <label>Порог, % <input type="number" min="0" value={significantThreshold}
                                        onChange={e => setSignificantThreshold(clamp(Number(e.target.value), 0, 999))}/></label>}
                                </div>
                                <ReportTable columns={[
                                    ['Позиция'], ['Раздел'], ['Кол-во 1'], ['Цена 1','price'], ['Сумма 1','rub'],
                                    ['Кол-во 2'], ['Цена 2','price'], ['Сумма 2','rub'], ['Разница','diff'],
                                ]} rows={detailSummary.visibleRows.map(r => ({ id: `${r.name}___${r.unit || ''}`, cells: [
                                    [r.name,r.unit].filter(Boolean).join(' · '), sectionLabel(r.category || 'ОБЩАЯ'),
                                    r.qty1,r.price1,r.total1,r.qty2,r.price2,r.total2,r.diff,
                                ] }))}/>
                            </section>
                        </>}
                    </div>
                )}
            </div>
            {activeMode === 'compare' && comparisonAnalytics && detailedComparison.est1 && detailedComparison.est2 && (
                <details className="mt-4">
                    <summary className="cursor-pointer text-sm text-text-secondary">Графики и причины отклонений</summary>
                    <div className="space-y-6">
                        <div>
                                <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-3">
                                    {comparisonAnalytics.topCategoryDrivers.slice(0, 3).map(driver => (
                                        <button
                                            key={driver.category}
                                            type="button"
                                            onClick={() => setSelectedCategory(prev => (prev === driver.category ? '' : driver.category))}
                                            className="rounded-lg border border-border bg-background/30 p-3 text-left hover:border-primary transition"
                                        >
                                            <div className="flex items-center justify-between gap-3">
                                                <div className="min-w-0">
                                                    <div className="text-sm font-semibold text-text-primary truncate">{sectionLabel(driver.category)}</div>
                                                    <div className="text-xs text-text-secondary mt-1">доля отклонений: {driver.share}%</div>
                                                </div>
                                                <div className={`text-sm font-semibold tabular-nums ${driver.diff > 0 ? 'text-red-200' : 'text-emerald-200'}`}>
                                                    {formatSignedRub(driver.diff)}
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                    {comparisonAnalytics.topCategoryDrivers.length === 0 && (
                                        <div className="lg:col-span-3 rounded-lg border border-border bg-background/30 p-4 text-sm text-text-secondary">
                                            Существенных отличий по категориям не найдено.
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                                <div className="bg-surface border border-border rounded-xl p-5 shadow">
                                    <div className="flex items-start justify-between gap-3 mb-4">
                                        <div>
                                            <h2 className="text-lg font-semibold text-text-primary">Из чего сложилась разница</h2>
                                            <div className="text-xs text-text-secondary mt-1">Waterfall: первая смета, ключевые категории, итог второй сметы.</div>
                                        </div>
                                    </div>
                                    <ResponsiveContainer width="100%" height={chartHeight}>
                                        <BarChart data={comparisonAnalytics.waterfallData} margin={{ top: 8, right: 12, left: 0, bottom: 30 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                                            <XAxis dataKey="name" angle={-18} textAnchor="end" interval={0} height={64} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                            <YAxis tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                            <Tooltip
                                                content={({ active, payload, label }) => {
                                                    if (!active || !payload?.length) return null;
                                                    const row = payload[0]?.payload as any;
                                                    return (
                                                        <div className="rounded-lg border border-border bg-background px-3 py-2 shadow-xl">
                                                            <div className="text-sm font-semibold text-text-primary">{label}</div>
                                                            <div className={`text-sm tabular-nums ${row.kind === 'down' ? 'text-emerald-200' : row.kind === 'up' ? 'text-red-200' : 'text-text-primary'}`}>
                                                                {row.kind === 'total' ? formatRub(row.signed) : formatSignedRub(row.signed)}
                                                            </div>
                                                        </div>
                                                    );
                                                }}
                                            />
                                            <Bar dataKey="base" stackId="waterfall" fill="transparent" isAnimationActive={false} />
                                            <Bar dataKey="value" stackId="waterfall" radius={[8, 8, 0, 0]} isAnimationActive animationDuration={700}>
                                                {comparisonAnalytics.waterfallData.map((entry, index) => (
                                                    <Cell
                                                        key={`waterfall-${index}`}
                                                        fill={entry.kind === 'total' ? '#64748B' : entry.kind === 'up' ? '#EF4444' : '#10B981'}
                                                    />
                                                ))}
                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>

                                <div className="bg-surface border border-border rounded-xl p-5 shadow">
                                    <div className="flex items-start justify-between gap-3 mb-4">
                                        <div>
                                            <h2 className="text-lg font-semibold text-text-primary">Категории роста и снижения</h2>
                                            <div className="text-xs text-text-secondary mt-1">Расхождение вправо — рост стоимости, влево — снижение.</div>
                                        </div>
                                    </div>
                                    {comparisonAnalytics.divergingData.length > 0 ? (
                                        <ResponsiveContainer width="100%" height={chartHeight}>
                                            <BarChart data={comparisonAnalytics.divergingData} layout="vertical" margin={{ top: 8, right: 24, left: 18, bottom: 8 }}>
                                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                                                <XAxis type="number" tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                                <YAxis type="category" dataKey="category" width={130} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                                <Tooltip formatter={(value: any) => [formatSignedRub(Number(value || 0)), 'Разница']} contentStyle={CHART_TOOLTIP_STYLE} labelStyle={CHART_TOOLTIP_LABEL_STYLE} itemStyle={CHART_TOOLTIP_ITEM_STYLE} />
                                                <Bar dataKey="diff" radius={[0, 8, 8, 0]} isAnimationActive animationDuration={700}>
                                                    {comparisonAnalytics.divergingData.map((entry, index) => (
                                                        <Cell key={`diverging-${index}`} fill={entry.diff >= 0 ? '#EF4444' : '#10B981'} />
                                                    ))}
                                                </Bar>
                                            </BarChart>
                                        </ResponsiveContainer>
                                    ) : (
                                        <div className="h-[320px] flex items-center justify-center rounded-lg border border-border bg-background/30 text-sm text-text-secondary">
                                            Категории совпадают по стоимости.
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="bg-surface border border-border rounded-xl p-5 shadow">
                                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
                                    <div>
                                        <h2 className="text-lg font-semibold text-text-primary">Инженерная схема сметы</h2>
                                        <div className="text-xs text-text-secondary mt-1">Клик по блоку фильтрует сравнение по выбранной категории.</div>
                                    </div>
                                    {selectedCategory && (
                                        <button
                                            type="button"
                                            onClick={() => setSelectedCategory('')}
                                            className="px-3 py-2 rounded-lg border border-border bg-background hover:bg-background/70 transition text-sm"
                                        >
                                            Сбросить категорию
                                        </button>
                                    )}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                                    {comparisonAnalytics.categoryScheme.map(category => {
                                        const isSelected = selectedCategory === category.category;
                                        return (
                                            <button
                                                key={category.category}
                                                type="button"
                                                onClick={() => setSelectedCategory(prev => (prev === category.category ? '' : category.category))}
                                                className={`relative overflow-hidden rounded-lg border p-4 text-left bg-background/35 hover:border-primary transition ${
                                                    isSelected ? 'border-primary shadow-inner' : 'border-border'
                                                }`}
                                            >
                                                <div className="absolute inset-x-0 top-0 h-1" style={{ background: getCategoryColor(category.category) }} />
                                                <div className="text-sm font-semibold text-text-primary truncate">{sectionLabel(category.category)}</div>
                                                <div className="mt-3 flex items-end justify-between gap-3">
                                                    <div>
                                                        <div className="text-xs text-text-secondary">Смета 2</div>
                                                        <div className="text-lg font-bold tabular-nums text-text-primary">{formatRub(category.v2)}</div>
                                                    </div>
                                                    <div className={`text-sm font-semibold tabular-nums ${category.diff > 0 ? 'text-red-200' : category.diff < 0 ? 'text-emerald-200' : 'text-text-secondary'}`}>
                                                        {formatSignedRub(category.diff)}
                                                    </div>
                                                </div>
                                                <div className="mt-3 h-1.5 rounded-full bg-background border border-border overflow-hidden">
                                                    <div
                                                        className={category.diff >= 0 ? 'h-full bg-red-500' : 'h-full bg-emerald-500'}
                                                        style={{ width: `${clamp(Math.abs(category.diffPct), 4, 100)}%` }}
                                                    />
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="bg-surface border border-border rounded-xl p-5 shadow">
                                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
                                    <div>
                                        <h2 className="text-lg font-semibold text-text-primary">Позиции, которые двигают итог</h2>
                                        <div className="text-xs text-text-secondary mt-1">Топ изменений по абсолютному влиянию на сумму.</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setActiveMode('details')}
                                        className="px-4 py-2 rounded-lg border border-border bg-background hover:bg-background/70 transition text-sm"
                                    >
                                        Открыть детализацию
                                    </button>
                                </div>
                                {comparisonAnalytics.topItemDrivers.length > 0 ? (
                                    <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
                                        {comparisonAnalytics.topItemDrivers.map((item, index) => (
                                            <div key={`${item.name}-${item.unit}-${index}`} className="grid grid-cols-1 lg:grid-cols-[1fr_130px_130px_130px] gap-2 px-4 py-3 bg-background/25">
                                                <div className="min-w-0">
                                                    <div className="text-sm font-medium text-text-primary truncate">{item.name}</div>
                                                    <div className="text-xs text-text-secondary truncate">{item.category || 'ОБЩАЯ'}{item.unit ? ` • ${item.unit}` : ''}</div>
                                                </div>
                                                <div className="text-sm text-text-secondary lg:text-right tabular-nums">{formatRub(item.total1 || 0)}</div>
                                                <div className="text-sm text-text-secondary lg:text-right tabular-nums">{formatRub(item.total2 || 0)}</div>
                                                <div className={`text-sm font-semibold lg:text-right tabular-nums ${(item.diff || 0) > 0 ? 'text-red-200' : 'text-emerald-200'}`}>
                                                    {formatSignedRub(item.diff || 0)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="rounded-lg border border-border bg-background/30 p-4 text-sm text-text-secondary">
                                        По позициям нет отличий.
                                    </div>
                                )}
                            </div>
                    </div>
                </details>
            )}

            {activeMode === 'overview' && (marginData.length > 1 || costPerSqmData.length > 1) && (
                <details>
                    <summary className="cursor-pointer text-sm text-text-secondary">Дополнительные графики</summary>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
                {marginData.length > 1 && (
                    <div className="bg-surface border border-border rounded-xl p-6 shadow transition hover:shadow-xl">
                        <div className="flex items-center justify-between gap-3 mb-4">
                            <div>
                                <h2 className="text-xl font-semibold text-text-primary">Эффективность работ</h2>
                                <div className="text-xs text-text-secondary mt-1">Доля работ по сметам в выбранном периоде</div>
                            </div>
                        </div>
                        <ResponsiveContainer width="100%" height={chartHeight}>
                            <LineChart data={marginData}>
                                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                                <XAxis dataKey="date" tickFormatter={(v) => formatDateRu(String(v))} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                <YAxis domain={[0, 100]} unit="%" tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                <Tooltip
                                    labelFormatter={(v) => formatDateRu(String(v))}
                                    formatter={(value: any) => [`${value}%`, 'Доля работ']}
                                    contentStyle={CHART_TOOLTIP_STYLE}
                                    labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                                    itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                                />
                                <Line type="monotone" dataKey="margin" name="Доля работ %" stroke="#F59E0B" strokeWidth={3} dot={{ r: 3 }} isAnimationActive animationDuration={650} />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                )}

                {costPerSqmData.length > 1 && warmShell?.client && (
                    <div className="bg-surface border border-border rounded-xl p-6 shadow transition hover:shadow-xl">
                        <div className="flex items-center justify-between gap-3 mb-4">
                            <div>
                                <h2 className="text-xl font-semibold text-text-primary">Дома · тёплый контур без дополнений</h2>
                                <div className="text-xs text-text-secondary mt-1">Медиана по согласованным сметам: {formatRub(warmShell.client.median)}/м²</div>
                            </div>
                        </div>
                        <ResponsiveContainer width="100%" height={chartHeight}>
                            <LineChart data={costPerSqmData}>
                                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                                <XAxis dataKey="date" tickFormatter={(v) => formatDateRu(String(v))} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                <YAxis tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`} tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                <Tooltip
                                    labelFormatter={(v) => formatDateRu(String(v))}
                                    formatter={(value: any) => [formatRub(Number(value || 0)), 'За м²']}
                                    contentStyle={CHART_TOOLTIP_STYLE}
                                    labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                                    itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                                />
                                <Line type="monotone" dataKey="costPerSqm" name="₽/м²" stroke="#EF4444" strokeWidth={3} dot={{ r: 3 }} isAnimationActive animationDuration={650} />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                )}

                </div></details>
                )}

            {activeMode === 'details' && (est1 || est2) && (
                <details className="mt-4">
                <summary className="cursor-pointer text-sm text-text-secondary">Графики и таблицы по разделам</summary>
                <div className="bg-surface border border-border rounded-xl p-6 shadow lg:col-span-2 transition hover:shadow-xl">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
                        <div>
                            <h2 className="text-xl font-semibold text-text-primary">Сравнение смет</h2>
                            <div className="text-sm text-text-secondary">Выберите две сметы для детального сравнения по категориям и позициям.</div>
                        </div>
                        <div className="text-xs text-text-secondary">
                            {selectedCategory ? `Сравнение по категории: ${selectedCategory}` : 'Сравнение по итоговой сумме с разбивкой по блокам'}
                        </div>
                    </div>

                    {estimateComparison.length > 0 ? (
                        hasStackedComparison ? (
                            <ResponsiveContainer width="100%" height={chartHeight}>
                                <BarChart data={stackedComparisonData} margin={{ bottom: 10 }}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.25)" />
                                    <XAxis dataKey="name" tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                    <YAxis tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                    <Tooltip formatter={(value: any, name: string) => [formatRub(Number(value || 0)), name]} contentStyle={CHART_TOOLTIP_STYLE} labelStyle={CHART_TOOLTIP_LABEL_STYLE} itemStyle={CHART_TOOLTIP_ITEM_STYLE} />
                                    <Legend wrapperStyle={CHART_LEGEND_STYLE} />
                                    {stackedCategoryMeta.stacked.map((category) => (
                                        <Bar
                                            key={category}
                                            dataKey={category}
                                            stackId="stack"
                                            name={sectionLabel(category)}
                                            radius={[10, 10, 0, 0]}
                                            fill={getCategoryColor(category)}
                                            isAnimationActive
                                            animationDuration={750}
                                        />
                                    ))}
                                </BarChart>
                            </ResponsiveContainer>
                        ) : (
                            <ResponsiveContainer width="100%" height={compareChartHeight}>
                                <BarChart data={estimateComparison}>
                                    <defs>
                                        <linearGradient id="barFill" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="0%" stopColor="#7C3AED" stopOpacity={0.95} />
                                            <stop offset="100%" stopColor="#06B6D4" stopOpacity={0.65} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.25)" />
                                    <XAxis dataKey="name" tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                    <YAxis tick={CHART_TICK_STYLE} axisLine={CHART_AXIS_STYLE} tickLine={CHART_AXIS_STYLE} />
                                    <Tooltip formatter={(value: any) => [formatRub(Number(value || 0)), 'Стоимость']} contentStyle={CHART_TOOLTIP_STYLE} labelStyle={CHART_TOOLTIP_LABEL_STYLE} itemStyle={CHART_TOOLTIP_ITEM_STYLE} />
                                    <Legend wrapperStyle={CHART_LEGEND_STYLE} />
                                    <Bar dataKey="total" fill="url(#barFill)" name="Стоимость" isAnimationActive animationDuration={650} radius={[10, 10, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        )
                    ) : (
                        <div className="text-sm text-text-secondary">Выберите хотя бы одну смету для сравнения.</div>
                    )}

                    {detailedComparison && detailedComparison.est1 && detailedComparison.est2 ? (
                        <div className="mt-6 space-y-4">
                            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                                <div>
                                    <h3 className="text-lg font-semibold text-text-primary">Сравнение по категориям</h3>
                                    <div className="text-xs text-text-secondary mt-1">
                                        Сортировка по заголовкам, поиск по категориям, экспорт в CSV/Excel.
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2 items-center">
                                    <input
                                        value={categoryTableQuery}
                                        onChange={(e) => setCategoryTableQuery(e.target.value)}
                                        placeholder="Поиск категории..."
                                        className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-text-primary"
                                    />
                                    <button
                                        onClick={() => onExportCategories('csv')}
                                        className="px-3 py-2 rounded-lg bg-background border border-border hover:bg-background/70 transition text-sm"
                                    >
                                        CSV
                                    </button>
                                    <button
                                        onClick={() => onExportCategories('xlsx')}
                                        className="px-3 py-2 rounded-lg bg-background border border-border hover:bg-background/70 transition text-sm"
                                    >
                                        Excel
                                    </button>
                                </div>
                            </div>

                            <div className="overflow-x-auto rounded-xl border border-border">
                                <table className="min-w-full table-auto">
                                    <thead className="bg-background/40">
                                        <tr>
                                            <th className="px-3 py-2 text-left text-text-secondary text-xs uppercase">
                                                <button
                                                    onClick={() => setCategorySort(s => ({ key: 'category', dir: s.key === 'category' && s.dir === 'asc' ? 'desc' : 'asc' }))}
                                                    className="inline-flex items-center gap-2 hover:text-text-primary transition"
                                                >
                                                    Категория <span className="text-[10px]">{categorySort.key === 'category' ? (categorySort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                                                </button>
                                            </th>
                                            <th className="px-3 py-2 text-left text-text-secondary text-xs uppercase">Тренд</th>
                                            <th className="px-3 py-2 text-right text-text-secondary text-xs uppercase">
                                                <button
                                                    onClick={() => setCategorySort(s => ({ key: 'v1', dir: s.key === 'v1' && s.dir === 'asc' ? 'desc' : 'asc' }))}
                                                    className="inline-flex items-center gap-2 hover:text-text-primary transition"
                                                >
                                                    Смета 1 <span className="text-[10px]">{categorySort.key === 'v1' ? (categorySort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                                                </button>
                                            </th>
                                            <th className="px-3 py-2 text-right text-text-secondary text-xs uppercase">
                                                <button
                                                    onClick={() => setCategorySort(s => ({ key: 'v2', dir: s.key === 'v2' && s.dir === 'asc' ? 'desc' : 'asc' }))}
                                                    className="inline-flex items-center gap-2 hover:text-text-primary transition"
                                                >
                                                    Смета 2 <span className="text-[10px]">{categorySort.key === 'v2' ? (categorySort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                                                </button>
                                            </th>
                                            <th className="px-3 py-2 text-right text-text-secondary text-xs uppercase">
                                                <button
                                                    onClick={() => setCategorySort(s => ({ key: 'diff', dir: s.key === 'diff' && s.dir === 'asc' ? 'desc' : 'asc' }))}
                                                    className="inline-flex items-center gap-2 hover:text-text-primary transition"
                                                >
                                                    Разница <span className="text-[10px]">{categorySort.key === 'diff' ? (categorySort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                                                </button>
                                            </th>
                                            <th className="px-3 py-2 text-right text-text-secondary text-xs uppercase">
                                                <button
                                                    onClick={() => setCategorySort(s => ({ key: 'diffPct', dir: s.key === 'diffPct' && s.dir === 'asc' ? 'desc' : 'asc' }))}
                                                    className="inline-flex items-center gap-2 hover:text-text-primary transition"
                                                >
                                                    % изм. <span className="text-[10px]">{categorySort.key === 'diffPct' ? (categorySort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                                                </button>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {categoriesTable.map((c: any) => (
                                            <tr
                                                key={c.category}
                                                className="border-t border-border hover:bg-background/40 transition"
                                            >
                                                <td className="px-3 py-2 text-text-primary">
                                                        <button
                                                        onClick={() => setSelectedCategory(prev => (prev === c.category ? '' : c.category))}
                                                        className="inline-flex items-center gap-2 hover:underline"
                                                        title="Фильтровать по категории"
                                                    >
                                                        <span className="w-2 h-2 rounded-full" style={{ background: getCategoryColor(c.category) }} />
                                                        {sectionLabel(c.category)}
                                                    </button>
                                                </td>
                                                <td className="px-3 py-2">
                                                    <Sparkline values={c.spark} className="text-text-secondary" />
                                                </td>
                                                <td className="px-3 py-2 text-right text-text-primary tabular-nums">{formatRub(c.v1)}</td>
                                                <td className="px-3 py-2 text-right text-text-primary tabular-nums">{formatRub(c.v2)}</td>
                                                <td className={`px-3 py-2 text-right tabular-nums ${c.diff >= 0 ? 'text-green-300' : 'text-red-300'}`}>{formatRub(c.diff)}</td>
                                                <td className={`px-3 py-2 text-right tabular-nums ${c.diffPct > 0 ? 'text-green-200' : c.diffPct < 0 ? 'text-red-200' : 'text-text-primary'}`}>{c.diffPct}%</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <div className="bg-background/30 border border-border rounded-xl p-4 space-y-4">
                                <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                                    <div className="min-w-0">
                                        <div className="text-sm font-semibold text-text-primary">Фокус детализации</div>
                                        <div className="text-xs text-text-secondary mt-1">
                                            Выберите один аналитический срез: рост, снижение, новые позиции, изменения цены или объёма.
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <input
                                            value={itemQuery}
                                            onChange={(e) => setItemQuery(e.target.value)}
                                            placeholder="Поиск позиции..."
                                            className="px-3 py-2 rounded-lg bg-background border border-border text-sm text-text-primary"
                                        />
                                        <button onClick={expandAll} className="px-3 py-2 rounded-lg border border-border bg-background hover:bg-background/70 transition text-sm">Развернуть все</button>
                                        <button onClick={collapseAll} className="px-3 py-2 rounded-lg border border-border bg-background hover:bg-background/70 transition text-sm">Свернуть все</button>
                                    </div>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    {detailFilterButtons.map(filter => (
                                        <button
                                            key={filter.key}
                                            type="button"
                                            onClick={() => setDetailPreset(filter.key)}
                                            className={`px-3 py-2 rounded-lg border text-sm transition ${
                                                detailPreset === filter.key
                                                    ? 'bg-primary text-white border-primary'
                                                    : 'bg-background border-border text-text-primary hover:border-primary'
                                            }`}
                                        >
                                            {filter.label}
                                        </button>
                                    ))}
                                    <label className="flex items-center gap-2 text-text-primary text-sm ml-0 lg:ml-2">
                                        <span className="text-text-secondary">Порог</span>
                                        <input
                                            type="number"
                                            value={significantThreshold}
                                            onChange={(e) => setSignificantThreshold(clamp(Number(e.target.value || 0), 0, 999))}
                                            className="w-20 p-2 rounded-lg bg-background text-text-primary border border-border"
                                        />
                                        %
                                    </label>
                                </div>

                                {detailSummary && (
                                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                                        <div className="rounded-lg border border-border bg-background/40 p-3">
                                            <div className="text-xs text-text-secondary">Показано позиций</div>
                                            <div className="mt-1 text-lg font-bold text-text-primary tabular-nums">{detailSummary.visible} / {detailSummary.total}</div>
                                        </div>
                                        <div className="rounded-lg border border-border bg-background/40 p-3">
                                            <div className="text-xs text-text-secondary">Итог среза</div>
                                            <div className={`mt-1 text-lg font-bold tabular-nums ${detailSummary.diff > 0 ? 'text-red-200' : detailSummary.diff < 0 ? 'text-emerald-200' : 'text-text-primary'}`}>
                                                {formatSignedRub(detailSummary.diff)}
                                            </div>
                                        </div>
                                        <div className="rounded-lg border border-border bg-background/40 p-3">
                                            <div className="text-xs text-text-secondary">Абсолютное влияние</div>
                                            <div className="mt-1 text-lg font-bold text-text-primary tabular-nums">{formatRub(detailSummary.totalAbsDiff)}</div>
                                        </div>
                                        <div className="rounded-lg border border-border bg-background/40 p-3">
                                            <div className="text-xs text-text-secondary">Типы изменений</div>
                                            <div className="mt-1 text-xs text-text-secondary">
                                                +{detailSummary.added} новых · -{detailSummary.removed} удалённых · {detailSummary.priceChanged} цен · {detailSummary.qtyChanged} объёмов
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Аккордеоны категорий */}
                            <div className="space-y-4">
                                {(selectedCategory ? categoriesTable.map((c: any) => ({ category: c.category })) : detailedComparison.categoriesComparison)
                                    .map((catCmp: any) => {
                                        const category = catCmp.category;
                                        if (selectedCategory && category !== selectedCategory) return null;

                                        const allItems = detailedComparison.itemsComparison.filter(it => (it.category || 'ОБЩАЯ') === category);
                                        const filteredItems = itemsRowSort((detailSummary?.visibleRows ?? []).filter(it => (it.category || 'ОБЩАЯ') === category));

                                        const categorySum = filteredItems.reduce((s, it) => s + (it.diff || 0), 0);
                                        const share = Math.round((Math.abs(categorySum) / totalAbsDiffAllCats) * 100);
                                        const isOpen = !!openCategories[category];

                                        const seriesMap = categorySeriesByDay[category] || {};
                                        const sparkValues = trendDays.map(d => Math.round(seriesMap[d] || 0));

                                        const exportItems = (type: 'csv' | 'xlsx') => {
                                            const rows = filteredItems.map(it => ({
                                                Категория: category,
                                                Позиция: it.name,
                                                Ед: it.unit || '',
                                                'Кол-во 1': it.qty1 ?? '',
                                                'Цена 1': it.price1 ?? '',
                                                'Итог 1': it.total1 ?? 0,
                                                'Кол-во 2': it.qty2 ?? '',
                                                'Цена 2': it.price2 ?? '',
                                                'Итог 2': it.total2 ?? 0,
                                                Разница: it.diff ?? 0,
                                                'Изм. %': it.diffPct ?? 0,
                                            }));
                                            const base = `items-${category}-${dateKey(new Date())}`;
                                            if (type === 'csv') exportToCsv(rows, `${base}.csv`);
                                            else exportToXlsx(rows, 'Items', `${base}.xlsx`);
                                        };


                                        return (
                                            <div key={category} className="bg-background/30 border border-border rounded-xl overflow-hidden">
                                                <div className="px-4 py-3">
                                                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                                                        <button
                                                            onClick={() => setOpenCategories(prev => ({ ...prev, [category]: !prev[category] }))}
                                                            className="inline-flex items-center gap-3 text-text-primary font-semibold hover:opacity-90 transition"
                                                        >
                                                            <span className="w-2 h-2 rounded-full" style={{ background: getCategoryColor(category) }} />
                                                            <span className="text-left">{isOpen ? '▾' : '▸'} {sectionLabel(category)}</span>
                                                            <span className="text-xs text-text-secondary font-normal">Позиций: {allItems.length}</span>
                                                        </button>

                                                        <div className="flex items-center gap-3 flex-wrap">
                                                            <div className="flex items-center gap-2">
                                                                <div
                                                                    className="h-2 w-44 bg-background border border-border rounded-full overflow-hidden"
                                                                    title={`Доля изменений по категории: ${share}% от общей суммы отклонений (${formatRub(categorySum)})`}
                                                                    aria-label={`Доля изменений по категории: ${share}% от общей суммы отклонений (${formatRub(categorySum)})`}
                                                                >
                                                                    <div className="h-full bg-primary" style={{ width: `${clamp(share, 0, 100)}%` }} />
                                                                </div>
                                                                <div className="text-xs text-text-secondary">{clamp(share, 0, 100)}%</div>
                                                            </div>
                                                            <Sparkline values={sparkValues} className="text-text-secondary" />
                                                            <div className={`text-sm tabular-nums ${categorySum >= 0 ? 'text-green-200' : 'text-red-200'}`}>{formatRub(categorySum)}</div>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div
                                                    className={`grid transition-[grid-template-rows] duration-300 ${isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                                                >
                                                    <div className="overflow-hidden">
                                                        <div className="px-4 pb-4">
                                                            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                                                                <div className="text-sm text-text-secondary">Показано: {filteredItems.length} из {allItems.length}</div>
                                                                <div className="flex items-center gap-2">
                                                                    <button onClick={() => exportItems('csv')} className="px-3 py-2 rounded-lg border border-border bg-background hover:bg-background/70 transition text-sm">CSV</button>
                                                                    <button onClick={() => exportItems('xlsx')} className="px-3 py-2 rounded-lg border border-border bg-background hover:bg-background/70 transition text-sm">Excel</button>
                                                                </div>
                                                            </div>

                                                            <div className="overflow-x-auto rounded-xl border border-border">
                                                                <div className="min-w-[980px]">
                                                                    <div className="grid grid-cols-[minmax(220px,1fr)_90px_110px_110px_90px_110px_110px_110px_80px] gap-2 px-3 py-2 bg-background/40 text-xs uppercase text-text-secondary">
                                                                        <button onClick={() => setItemSort(s => ({ key: 'name', dir: s.key === 'name' && s.dir === 'asc' ? 'desc' : 'asc' }))} className="text-left hover:text-text-primary transition">Позиция {itemSort.key === 'name' ? (itemSort.dir === 'asc' ? '▲' : '▼') : ''}</button>
                                                                        <div className="text-right">Кол-во 1</div>
                                                                        <div className="text-right">Цена 1</div>
                                                                        <button onClick={() => setItemSort(s => ({ key: 'total1', dir: s.key === 'total1' && s.dir === 'asc' ? 'desc' : 'asc' }))} className="text-right hover:text-text-primary transition">Итог 1 {itemSort.key === 'total1' ? (itemSort.dir === 'asc' ? '▲' : '▼') : ''}</button>
                                                                        <div className="text-right">Кол-во 2</div>
                                                                        <div className="text-right">Цена 2</div>
                                                                        <button onClick={() => setItemSort(s => ({ key: 'total2', dir: s.key === 'total2' && s.dir === 'asc' ? 'desc' : 'asc' }))} className="text-right hover:text-text-primary transition">Итог 2 {itemSort.key === 'total2' ? (itemSort.dir === 'asc' ? '▲' : '▼') : ''}</button>
                                                                        <button onClick={() => setItemSort(s => ({ key: 'diff', dir: s.key === 'diff' && s.dir === 'asc' ? 'desc' : 'asc' }))} className="text-right hover:text-text-primary transition">Δ {itemSort.key === 'diff' ? (itemSort.dir === 'asc' ? '▲' : '▼') : ''}</button>
                                                                        <button onClick={() => setItemSort(s => ({ key: 'diffPct', dir: s.key === 'diffPct' && s.dir === 'asc' ? 'desc' : 'asc' }))} className="text-right hover:text-text-primary transition">%Δ {itemSort.key === 'diffPct' ? (itemSort.dir === 'asc' ? '▲' : '▼') : ''}</button>
                                                                    </div>

                                                                    {isOpen && (filteredItems.length > 45 ? (
                                                                        <List
                                                                            rowCount={filteredItems.length}
                                                                            rowHeight={44}
                                                                            rowComponent={AnalyticsItemsRow}
                                                                            rowProps={{ items: filteredItems, significantThreshold }}
                                                                            style={{ height: 'clamp(360px, 55vh, 900px)' }}
                                                                        />
                                                                    ) : (
                                                                        <div>
                                                                            {filteredItems.map((it, i) => (
                                                                                <div key={`${it.name}-${it.unit || ''}`} className={`grid grid-cols-[minmax(220px,1fr)_90px_110px_110px_90px_110px_110px_110px_80px] gap-2 px-3 py-2 border-t border-border hover:bg-background/40 transition ${i % 2 === 0 ? 'bg-background/20' : ''}`}>
                                                                                    <div className="text-text-primary truncate" title={`${it.name}${it.unit ? ` (${it.unit})` : ''}`}>{it.name}{it.unit ? ` (${it.unit})` : ''}</div>
                                                                                    <div className="text-right text-text-primary tabular-nums">{it.qty1 ?? '—'}</div>
                                                                                    <div className="text-right text-text-primary tabular-nums">{it.price1 ?? '—'}</div>
                                                                                    <div className="text-right text-text-primary tabular-nums">{formatRub(it.total1 ?? 0)}</div>
                                                                                    <div className="text-right text-text-primary tabular-nums">{it.qty2 ?? '—'}</div>
                                                                                    <div className="text-right text-text-primary tabular-nums">{it.price2 ?? '—'}</div>
                                                                                    <div className="text-right text-text-primary tabular-nums">{formatRub(it.total2 ?? 0)}</div>
                                                                                    <div className={`text-right tabular-nums ${it.diff >= 0 ? 'text-green-300' : 'text-red-300'}`}>{formatRub(it.diff ?? 0)}</div>
                                                                                    <div className={`text-right tabular-nums ${Math.abs(it.diffPct || 0) >= significantThreshold ? 'text-amber-200 font-semibold' : 'text-text-primary'}`}>{it.diffPct ?? 0}%</div>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                            </div>
                        </div>
                    ) : (
                        <div className="mt-6">
                            <EmptyState
                                title="Выберите две сметы для детального сравнения"
                                description="После выбора вы увидите таблицы по категориям и позициям, сортировку, поиск и экспорт."
                            />
                        </div>
                    )}
                </div>
                </details>
            )}
        </div>
    );
};

export default React.memo(Analytics);
