import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ESTIMATE_EXPLANATION_MAX_LENGTH, Estimate, EstimateCategory, EstimateItem, EstimateStatus, EstimateSubgroup, Material, Work } from '../types';
import {
    calculateHouseVariants,
    HouseCalculatorInput,
    HouseCalculatorResult,
    HOUSE_ADDITION_OPTIONS,
    HOUSE_FINANCE_NOTE,
    HOUSE_TIER_CONFIG,
    HouseAdditionType,
    HouseTier,
    HouseVariantResult,
    HousePackage,
    RoofShape,
    parseHouseDescription,
    selectHouseHistoryForAi,
} from '../services/houseCalculator';
import type { HouseGeometryInput } from '../services/houseGeometry';
import { Slider } from './ui/slider';
import { HOUSE_SCOPE_STATUS_LABELS } from '../services/houseScope';
import { explainHouseCalculation } from '../services/openRouterService';
import { buildCrewToolPlan } from '../services/toolPlanning';
import { createHouseCalculationSnapshot } from '../services/houseCalculationSnapshot';
import { buildHouseAccuracyReport } from '../services/houseCalibration';

interface HouseCalculatorProps {
    estimates: Estimate[];
    materials: Material[];
    works: Work[];
    historyLoaded: boolean;
    onRefreshEstimates: () => Promise<Estimate[]>;
    onCreateEstimate: (estimate: Estimate) => void;
}

const roofOptions: { value: RoofShape; label: string }[] = [
    { value: 'single-slope', label: 'Односкатная' },
    { value: 'gable', label: 'Двускатная' },
    { value: 'hip', label: 'Вальмовая' },
    { value: 'flat', label: 'Плоская' },
    { value: 'mansard', label: 'Мансардная' },
];

const packageOptions: { value: HousePackage; label: string; description: string }[] = [
    { value: 'box', label: 'Коробка', description: 'Фундамент, каркас и крыша' },
    { value: 'warm-shell', label: 'Тёплый контур', description: 'Закрытый утеплённый дом' },
    { value: 'rough-finish', label: 'Черновая отделка', description: 'Подготовка под чистовые работы' },
    { value: 'turnkey', label: 'Под ключ', description: 'Дом с чистовой отделкой' },
    { value: 'turnkey-engineering', label: 'Под ключ + инженерия', description: 'Сети, отопление и электрика' },
];

const money = (value: number) => `${(Object.is(Math.round(value), -0) ? 0 : Math.round(value)).toLocaleString('ru-RU')} ₽`;
const internalExplanation = (estimate: Estimate) => estimate.explanation
    ?.trim()
    .slice(0, ESTIMATE_EXPLANATION_MAX_LENGTH) || 'не указано';
const inputClass = 'min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-text-primary outline-none transition focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30';
const buttonFocus = 'outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const Stepper: React.FC<{ label: string; value: number; min?: number; max?: number; onChange: (value: number) => void }> = ({
    label, value, min = 0, max = 30, onChange,
}) => (
    <div>
        <span className="mb-2 block text-sm font-medium text-text-secondary">{label}</span>
        <div className="grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-lg border border-border bg-background">
            <button type="button" aria-label={`Уменьшить: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className={`min-h-[44px] text-xl text-text-primary hover:bg-white/5 disabled:opacity-30 ${buttonFocus}`}>−</button>
            <output className="flex min-h-[44px] items-center justify-center border-x border-border font-semibold">{value}</output>
            <button type="button" aria-label={`Увеличить: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className={`min-h-[44px] text-xl text-text-primary hover:bg-white/5 disabled:opacity-30 ${buttonFocus}`}>+</button>
        </div>
    </div>
);

const Choice: React.FC<{ active: boolean; label: string; onClick: () => void }> = ({ active, label, onClick }) => (
    <button type="button" onClick={onClick} className={`min-h-[44px] rounded-lg border px-3 py-2 text-sm font-medium transition ${buttonFocus} ${active ? 'border-primary bg-primary text-white' : 'border-border bg-background text-text-primary hover:border-gray-500'}`}>
        {label}
    </button>
);

const HouseCalculator: React.FC<HouseCalculatorProps> = ({ estimates, materials, works, historyLoaded, onRefreshEstimates, onCreateEstimate }) => {
    // Materials remain part of the shared screen contract; prices in this MVP come from history.
    void materials;

    const [area, setArea] = useState(79);
    const [floors, setFloors] = useState(1);
    const [calculationMode, setCalculationMode] = useState<'area' | 'geometry'>('area');
    const [houseLength, setHouseLength] = useState(10);
    const [houseWidth, setHouseWidth] = useState(8);
    const [floorHeight, setFloorHeight] = useState(2.8);
    const [partitionLength, setPartitionLength] = useState(20);
    const [wallOpeningsArea, setWallOpeningsArea] = useState(10);
    const [roofPitchDegrees, setRoofPitchDegrees] = useState(30);
    const [roofOverhang, setRoofOverhang] = useState(0.5);
    const [foundationType, setFoundationType] = useState<'slab' | 'strip' | 'piles'>('slab');
    const [slabThickness, setSlabThickness] = useState(0.25);
    const [stripWidth, setStripWidth] = useState(0.4);
    const [stripDepth, setStripDepth] = useState(0.8);
    const [stripInternalLength, setStripInternalLength] = useState(0);
    const [pileCount, setPileCount] = useState('');
    const [crewSize, setCrewSize] = useState(4);
    const [glazingArea, setGlazingArea] = useState(10);
    const [interiorDoors, setInteriorDoors] = useState(3);
    const [roofShape, setRoofShape] = useState<RoofShape>('gable');
    const [selectedPackage, setSelectedPackage] = useState<HousePackage>('warm-shell');
    const [additions, setAdditions] = useState<HouseAdditionType[]>([]);
    const [rates, setRates] = useState({ overheadPercent: 0, marginPercent: 0, reservePercent: 0, taxPercent: 0, discountPercent: 0 });
    const [result, setResult] = useState<HouseCalculatorResult | null>(null);
    const [error, setError] = useState('');
    const [isCalculating, setIsCalculating] = useState(true);
    const [clientDescription, setClientDescription] = useState('');
    const [aiExplanation, setAiExplanation] = useState('');
    const [aiError, setAiError] = useState('');
    const [isAiLoading, setIsAiLoading] = useState(false);
    const [variants, setVariants] = useState<HouseVariantResult[]>([]);
    const [selectedTier, setSelectedTier] = useState<HouseTier>('optimal');
    const [proposalExport, setProposalExport] = useState<'pdf' | 'word' | null>(null);
    const [proposalError, setProposalError] = useState('');
    const houseToolPlanning = useMemo(() => result ? buildCrewToolPlan({
        estimateItems: result.items,
        works,
        crewSize,
    }) : null, [crewSize, result, works]);
    const accuracyReport = useMemo(() => buildHouseAccuracyReport(estimates), [estimates]);

    const geometryInput = useMemo<HouseGeometryInput | undefined>(() => {
        if (calculationMode !== 'geometry') return undefined;
        const foundation: HouseGeometryInput['foundation'] = foundationType === 'slab'
            ? { type: 'slab', thickness: slabThickness }
            : foundationType === 'strip'
                ? { type: 'strip', width: stripWidth, depth: stripDepth, internalLength: stripInternalLength }
                : { type: 'piles', count: Number(pileCount) };
        return {
            length: houseLength,
            width: houseWidth,
            floors,
            floorHeight,
            partitionLength,
            openingsArea: wallOpeningsArea,
            roofShape,
            roofPitchDegrees,
            roofOverhang,
            foundation,
        };
    }, [calculationMode, floorHeight, floors, foundationType, houseLength, houseWidth, partitionLength, pileCount, roofOverhang, roofPitchDegrees, roofShape, slabThickness, stripDepth, stripInternalLength, stripWidth, wallOpeningsArea]);

    const effectiveArea = calculationMode === 'geometry'
        ? Math.round(houseLength * houseWidth * floors * 100) / 100
        : area;

    const calculationInput = useMemo<HouseCalculatorInput>(() => ({
        estimates,
        area: effectiveArea,
        floors,
        glazingArea,
        doors: interiorDoors,
        roofShape,
        package: selectedPackage,
        additions,
        geometry: geometryInput,
        rates,
    }), [estimates, effectiveArea, floors, glazingArea, interiorDoors, roofShape, selectedPackage, additions, geometryInput, rates]);

    const applyVariants = useCallback((input: HouseCalculatorInput, tier: HouseTier = selectedTier) => {
        const nextVariants = calculateHouseVariants(input);
        const selected = nextVariants.find(variant => variant.tier === tier) || nextVariants[1];
        setVariants(nextVariants);
        setSelectedTier(selected.tier);
        setSelectedPackage(selected.package);
        setResult(selected.result);
        return { variants: nextVariants, selected };
    }, [selectedTier]);

    // The deferred input keeps sliders fully responsive: React re-runs the
    // ~80ms variant calculation in a concurrent render and drops stale runs
    // instead of blocking every tick of the slider.
    const deferredCalculationInput = useDeferredValue(calculationInput);

    useEffect(() => {
        if (!historyLoaded) return;
        setError('');
        setAiExplanation('');
        setAiError('');
        try {
            applyVariants(deferredCalculationInput);
        } catch (reason) {
            setVariants([]);
            setResult(null);
            setError(reason instanceof Error ? reason.message : 'Не удалось выполнить расчёт.');
        } finally {
            // Deferred recalculations resolve quickly; the explicit button run
            // manages its own indicator through runRequestedCalculation.
            setIsCalculating(false);
        }
    }, [applyVariants, deferredCalculationInput, historyLoaded]);

    const runRequestedCalculation = async () => {
        setIsCalculating(true);
        setError('');
        setAiError('');
        setAiExplanation('');
        try {
            const parsed = parseHouseDescription(clientDescription);
            const requestedTier: HouseTier = parsed.package === 'turnkey' || parsed.package === 'turnkey-engineering'
                ? 'premium' : parsed.package === 'box' || parsed.package === 'warm-shell' ? 'economy' : parsed.package === 'rough-finish' ? 'optimal' : selectedTier;
            const requestedArea = calculationMode === 'area' && parsed.area ? parsed.area : calculationInput.area;
            const effectiveInput = { ...calculationInput, area: requestedArea };
            let estimatesUsed = effectiveInput.estimates;
            let calculation: ReturnType<typeof applyVariants>;
            try {
                calculation = applyVariants(effectiveInput, requestedTier);
            } catch {
                const refreshedEstimates = await onRefreshEstimates();
                estimatesUsed = refreshedEstimates;
                calculation = applyVariants({ ...effectiveInput, estimates: refreshedEstimates }, requestedTier);
            }
            if (calculationMode === 'area' && parsed.area) setArea(parsed.area);

            if (clientDescription.trim()) {
                setIsAiLoading(true);
                const reviewed = calculation.selected.result;
                const historicalSummary = selectHouseHistoryForAi(estimatesUsed)
                    .map(estimate => `Статус: ${estimate.status}; площадь: ${estimate.area} м²; итог: ${money(estimate.total)}; внутреннее пояснение: ${internalExplanation(estimate)}.`)
                    .join('\n');
                const deterministicSummary = [
                    `Каркасный дом: ${requestedArea} м², ${floors} эт.`,
                    `Выбранный вариант: ${calculation.selected.label}.`,
                    `Предварительная стоимость: ${money(reviewed.base)}; диапазон: ${money(reviewed.low)}—${money(reviewed.high)}.`,
                    `Основание: ${reviewed.evidence.eligibleEstimateCount} типовых проектов; ${reviewed.evidence.sourceReason}`,
                ].join('\n');
                try {
                    setAiExplanation(await explainHouseCalculation({ deterministicSummary, historicalSummary, clientDescription }));
                } catch (reason) {
                    setAiExplanation('');
                    setAiError(reason instanceof Error ? reason.message : 'Расчёт готов, но AI-пояснение временно недоступно.');
                }
            }
        } catch (reason) {
            setVariants([]);
            setResult(null);
            setError(reason instanceof Error ? reason.message : 'Не удалось выполнить расчёт.');
        } finally {
            setIsAiLoading(false);
            setIsCalculating(false);
        }
    };

    const setRate = (key: keyof typeof rates, value: number) => {
        setRates(current => ({ ...current, [key]: Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0)) }));
    };

    const toggleAddition = (addition: HouseAdditionType) => {
        setAdditions(current => current.includes(addition)
            ? current.filter(value => value !== addition)
            : [...current, addition]);
    };

    const explainWithAi = async () => {
        if (!result) return;
        setIsAiLoading(true);
        setAiError('');
        try {
            const refreshedEstimates = await onRefreshEstimates();
            const reviewedVariants = calculateHouseVariants({ ...calculationInput, estimates: refreshedEstimates });
            const reviewedVariant = reviewedVariants.find(variant => variant.tier === selectedTier) || reviewedVariants[1];
            const reviewedResult = reviewedVariant.result;
            setVariants(reviewedVariants);
            setSelectedPackage(reviewedVariant.package);
            setResult(reviewedResult);
            const historicalSummary = selectHouseHistoryForAi(refreshedEstimates)
                .map(estimate => {
                    const categories = [...new Set(estimate.items.map(item => item.category))].join(', ');
                    return `Статус: ${estimate.status}; площадь: ${estimate.area} м²; итог: ${money(estimate.total)}; разделы: ${categories || 'не указаны'}; внутреннее пояснение: ${internalExplanation(estimate)}.`;
                })
                .join('\n') || 'Подходящих смет не найдено.';
            const summary = [
                `Дом: каркасный, ${calculationInput.area} м², ${floors} эт.`,
                `Остекление: ${glazingArea} м²; входная дверь: 1; межкомнатные двери: ${interiorDoors}.`,
                `Крыша: ${roofOptions.find(option => option.value === roofShape)?.label || roofShape}.`,
                `Комплектация: ${packageOptions.find(option => option.value === reviewedVariant.package)?.label || reviewedVariant.package}.`,
                `Итог расчёта: ${money(reviewedResult.base)}; диапазон: ${money(reviewedResult.low)}—${money(reviewedResult.high)}.`,
                `Источник: ${reviewedResult.evidence.eligibleEstimateCount} типовых проектов; ${reviewedResult.evidence.sourceReason}`,
                `Предупреждения: ${reviewedResult.warnings.join('; ') || 'нет'}.`,
            ].join('\n');
            setAiExplanation(await explainHouseCalculation({ deterministicSummary: summary, historicalSummary, clientDescription }));
        } catch (reason) {
            setAiExplanation('');
            setAiError(reason instanceof Error ? reason.message : 'Не удалось получить пояснение от Free AI.');
        } finally {
            setIsAiLoading(false);
        }
    };

    const selectVariant = (variant: HouseVariantResult) => {
        setSelectedTier(variant.tier);
        setSelectedPackage(variant.package);
        setResult(variant.result);
        setAiExplanation('');
        setProposalError('');
    };

    const proposalInput = () => ({
        area: calculationInput.area,
        floors,
        doors: interiorDoors + 1,
        roof: roofOptions.find(option => option.value === roofShape)?.label || roofShape,
        additions: additions.map(value => HOUSE_ADDITION_OPTIONS.find(option => option.value === value)?.label || value),
        calculationBasis: calculationMode === 'geometry' ? 'По геометрии' : 'Предварительно по площади',
        clientDescription: clientDescription.trim(),
        selectedTier,
        variants,
    });

    const exportProposalPdf = async () => {
        if (!variants.length) return;
        setProposalExport('pdf');
        setProposalError('');
        try {
            const { downloadHouseProposalPdf } = await import('../services/houseProposalPdf');
            await downloadHouseProposalPdf(proposalInput());
        } catch (reason) {
            setProposalError(reason instanceof Error ? reason.message : 'Не удалось сформировать PDF-файл.');
        } finally {
            setProposalExport(null);
        }
    };

    const exportProposalWord = async () => {
        if (!variants.length) return;
        setProposalExport('word');
        setProposalError('');
        try {
            const { downloadHouseProposalDocx } = await import('../services/houseProposalDocx');
            await downloadHouseProposalDocx(proposalInput());
        } catch (reason) {
            setProposalError(reason instanceof Error ? reason.message : 'Не удалось сформировать Word-документ.');
        } finally {
            setProposalExport(null);
        }
    };

    const createDraft = () => {
        if (!result) return;
        const timestamp = Date.now();
        const createdAt = new Date(timestamp).toISOString();
        const houseProjectId = `house-project-${timestamp}`;
        const financialRows: Array<[string, number]> = [
            ['Накладные расходы', result.financials.overhead],
            ['Наценка компании', result.financials.margin],
            ['Резерв на отклонения', result.financials.reserve],
        ];
        const financialItems: EstimateItem[] = financialRows
            .filter(([, value]) => value > 0)
            .map(([name, value], index) => ({
                id: `house-finance-${timestamp}-${index}`,
                name,
                unit: 'комплект',
                quantity: 1,
                price: value,
                total: value,
                category: EstimateCategory.GENERAL,
                subgroup: EstimateSubgroup.WORKS,
                note: HOUSE_FINANCE_NOTE,
            }));
        const preDiscountItems = [...result.items, ...financialItems];
        const preDiscountTotal = preDiscountItems.reduce((sum, item) => sum + item.total, 0);
        const discountFactor = preDiscountTotal > 0
            ? Math.max(0, (preDiscountTotal - result.financials.discount) / preDiscountTotal)
            : 1;
        const discountedItems = preDiscountItems.map(item => ({
            ...item,
            price: Math.round(item.price * discountFactor * 100) / 100,
            total: Math.round(item.total * discountFactor * 100) / 100,
            note: result.financials.discount > 0
                ? `${item.note ? `${item.note}. ` : ''}Скидка распределена по строкам предварительного расчёта`
                : item.note,
        }));
        const taxItem: EstimateItem[] = result.financials.tax > 0 ? [{
            id: `house-finance-${timestamp}-tax`,
            name: 'Налог',
            unit: 'комплект',
            quantity: 1,
            price: result.financials.tax,
            total: result.financials.tax,
            category: EstimateCategory.GENERAL,
            subgroup: EstimateSubgroup.WORKS,
            note: HOUSE_FINANCE_NOTE,
        }] : [];
        onCreateEstimate({
            id: `house-${timestamp}`,
            estimateNumber: `ДОМ-${timestamp}`,
            client: '',
            date: new Date().toISOString().slice(0, 10),
            status: EstimateStatus.DRAFT,
            version: 1,
            items: [...discountedItems, ...taxItem],
            total: result.base,
            buildingType: 'Каркасный дом',
            area: calculationInput.area,
            explanation: clientDescription.trim().slice(0, ESTIMATE_EXPLANATION_MAX_LENGTH),
            crewToolPlan: houseToolPlanning?.plan,
            houseProjectId,
            houseCalculationSnapshots: [createHouseCalculationSnapshot(
                { ...calculationInput, package: selectedPackage },
                result,
                createdAt,
                `house-calculation-${timestamp}`,
                [...discountedItems, ...taxItem],
            )],
            houseExecutionStatus: 'in-progress',
            needsPriceUpdate: false,
            sortOrder: timestamp,
        });
    };

    const confidence = result?.confidence === 'high' ? 'Высокая' : result?.confidence === 'medium' ? 'Средняя' : 'Низкая';
    const incompleteScope = result?.scope?.some(item => item.required && item.status !== 'included') ?? false;
    const requestedPiles = geometryInput?.foundation.type === 'piles' ? geometryInput.foundation.count : null;
    const invalidPileCount = requestedPiles !== null && (!Number.isSafeInteger(requestedPiles) || requestedPiles < 1);
    const pendingPileChange = result && (result.geometry?.foundationPileCount ?? null) !== requestedPiles;

    return (
        <section className="mx-auto w-full max-w-[1500px] px-3 py-4 sm:px-5 lg:px-8 lg:py-7">
            <header className="mb-6 border-b border-border pb-5">
                <p className="mb-1 text-xs font-bold uppercase tracking-[0.18em] text-primary">Каркасное домостроение</p>
                <h1 className="text-2xl font-bold tracking-tight text-text-primary sm:text-3xl">Калькулятор стоимости дома</h1>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-text-secondary">Предварительная оценка по сметам с меткой «Типовые проекты» — независимо от статуса и давности.</p>
            </header>

            <div className="grid items-start gap-7 xl:grid-cols-[minmax(0,1.45fr)_minmax(360px,0.75fr)]">
                <div className="min-w-0 space-y-8">
                    <fieldset>
                        <legend className="mb-4 text-lg font-bold">1. Размер и конструкция</legend>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            <div className="sm:col-span-2 lg:col-span-3">
                                <span className="mb-2 block text-sm font-medium text-text-secondary">Основание объёмов</span>
                                <div className="grid grid-cols-2 gap-2">
                                    <Choice active={calculationMode === 'area'} label="Быстро по площади" onClick={() => setCalculationMode('area')} />
                                    <Choice active={calculationMode === 'geometry'} label="Точно по геометрии" onClick={() => setCalculationMode('geometry')} />
                                </div>
                            </div>
                            {calculationMode === 'area' ? <div className="sm:col-span-2 lg:col-span-3">
                                <div className="mb-2 flex items-end justify-between gap-4">
                                    <span className="text-sm font-medium text-text-secondary">Общая площадь по смете</span>
                                    <div className="flex items-center gap-2"><input id="house-area-number" aria-label="Площадь числом" type="number" min={20} max={500} value={area} onChange={e => setArea(Math.min(500, Math.max(20, Number(e.target.value) || 20)))} className={`${inputClass} w-24 text-right font-semibold`} /><span className="text-sm text-text-secondary">м²</span></div>
                                </div>
                                <Slider min={20} max={500} step={1} value={area} onChange={setArea} ariaLabel="Общая площадь по смете" formatValue={value => `${value} м²`} />
                                <div className="flex justify-between text-xs text-text-secondary"><span>20 м²</span><span>500 м²</span></div>
                            </div> : <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-3 lg:grid-cols-4">
                                <label className="text-sm text-text-secondary">Длина дома<span className="relative mt-2 block"><input type="number" min={1} step={0.1} value={houseLength} onChange={event => setHouseLength(Math.max(1, Number(event.target.value) || 1))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label>
                                <label className="text-sm text-text-secondary">Ширина дома<span className="relative mt-2 block"><input type="number" min={1} step={0.1} value={houseWidth} onChange={event => setHouseWidth(Math.max(1, Number(event.target.value) || 1))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label>
                                <label className="text-sm text-text-secondary">Высота этажа<span className="relative mt-2 block"><input type="number" min={2} step={0.1} value={floorHeight} onChange={event => setFloorHeight(Math.max(2, Number(event.target.value) || 2))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label>
                                <div className="rounded-lg border border-border bg-background p-3"><span className="block text-xs text-text-secondary">Расчётная площадь</span><strong className="mt-1 block text-lg text-text-primary">{effectiveArea.toLocaleString('ru-RU')} м²</strong></div>
                                <label className="text-sm text-text-secondary">Длина перегородок<span className="relative mt-2 block"><input type="number" min={0} step={0.1} value={partitionLength} onChange={event => setPartitionLength(Math.max(0, Number(event.target.value) || 0))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label>
                                <label className="text-sm text-text-secondary">Проёмы в стенах<span className="relative mt-2 block"><input type="number" min={0} step={0.1} value={wallOpeningsArea} onChange={event => setWallOpeningsArea(Math.max(0, Number(event.target.value) || 0))} className={`${inputClass} pr-10`} /><span className="pointer-events-none absolute right-3 top-3">м²</span></span></label>
                                <label className="text-sm text-text-secondary">Уклон крыши<span className="relative mt-2 block"><input type="number" min={0} max={74} step={1} value={roofPitchDegrees} onChange={event => setRoofPitchDegrees(Math.min(74, Math.max(0, Number(event.target.value) || 0)))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">°</span></span></label>
                                <label className="text-sm text-text-secondary">Свес крыши<span className="relative mt-2 block"><input type="number" min={0} step={0.1} value={roofOverhang} onChange={event => setRoofOverhang(Math.max(0, Number(event.target.value) || 0))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label>
                                <div className="sm:col-span-2 lg:col-span-4">
                                    <span className="mb-2 block text-sm font-medium text-text-secondary">Тип фундамента</span>
                                    <div className="grid grid-cols-3 gap-2"><Choice active={foundationType === 'slab'} label="Плита" onClick={() => setFoundationType('slab')} /><Choice active={foundationType === 'strip'} label="Лента" onClick={() => setFoundationType('strip')} /><Choice active={foundationType === 'piles'} label="Сваи" onClick={() => setFoundationType('piles')} /></div>
                                </div>
                                {foundationType === 'slab' && <label className="text-sm text-text-secondary">Толщина плиты<span className="relative mt-2 block"><input type="number" min={0.1} step={0.05} value={slabThickness} onChange={event => setSlabThickness(Math.max(0.1, Number(event.target.value) || 0.1))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label>}
                                {foundationType === 'strip' && <><label className="text-sm text-text-secondary">Ширина ленты<span className="relative mt-2 block"><input type="number" min={0.1} step={0.05} value={stripWidth} onChange={event => setStripWidth(Math.max(0.1, Number(event.target.value) || 0.1))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label><label className="text-sm text-text-secondary">Глубина ленты<span className="relative mt-2 block"><input type="number" min={0.1} step={0.1} value={stripDepth} onChange={event => setStripDepth(Math.max(0.1, Number(event.target.value) || 0.1))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label><label className="text-sm text-text-secondary">Внутренняя лента<span className="relative mt-2 block"><input type="number" min={0} step={0.1} value={stripInternalLength} onChange={event => setStripInternalLength(Math.max(0, Number(event.target.value) || 0))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">м</span></span></label></>}
                                {foundationType === 'piles' && <label className="text-sm text-text-secondary">Количество свай по проекту
                                    <span className="relative mt-2 block">
                                        <input type="number" min={1} step={1} required value={pileCount} aria-invalid={invalidPileCount}
                                            onChange={event => setPileCount(event.target.value)} className={`${inputClass} pr-10`} />
                                        <span className="pointer-events-none absolute right-3 top-3">шт</span>
                                    </span>
                                </label>}
                            </div>}
                            <div>
                                <span className="mb-2 block text-sm font-medium text-text-secondary">Этажность</span>
                                <div className="grid grid-cols-2 gap-2">{[1, 2].map(value => <Choice key={value} active={floors === value} label={`${value} этаж${value === 1 ? '' : 'а'}`} onClick={() => setFloors(value)} />)}</div>
                            </div>
                            <label className="text-sm text-text-secondary">Площадь остекления<span className="relative mt-2 block"><input type="number" min={0} max={300} step={0.1} value={glazingArea} onChange={event => setGlazingArea(Math.max(0, Number(event.target.value) || 0))} className={`${inputClass} pr-10`} /><span className="pointer-events-none absolute right-3 top-3">м²</span></span><span className="mt-1 block text-xs">Остекление — 14 000 ₽/м², монтаж — 2 000 ₽/м²</span></label>
                            <Stepper label="Бригада" value={crewSize} min={1} max={30} onChange={setCrewSize} />
                            <Stepper label="Межкомнатные двери (21 000 ₽/шт)" value={interiorDoors} min={0} onChange={setInteriorDoors} />
                            <div className="sm:col-span-2">
                                <span className="mb-2 block text-sm font-medium text-text-secondary">Форма крыши</span>
                                <div className="grid grid-cols-2 gap-2 md:grid-cols-3">{roofOptions.map(option => <Choice key={option.value} active={roofShape === option.value} label={option.label} onClick={() => setRoofShape(option.value)} />)}</div>
                            </div>
                            <div className="sm:col-span-2 lg:col-span-3">
                                <span className="mb-2 block text-sm font-medium text-text-secondary">Дополнительные сооружения</span>
                                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{HOUSE_ADDITION_OPTIONS.map(option => <Choice key={option.value} active={additions.includes(option.value)} label={option.label} onClick={() => toggleAddition(option.value)} />)}</div>
                                <span className="mt-2 block text-xs leading-5 text-text-secondary">В стоимость попадут только выбранные дополнения, если для них найдены позиции в подтверждённых сметах.</span>
                            </div>
                        </div>
                    </fieldset>

                    <fieldset>
                        <legend className="mb-1 text-lg font-bold">2. Варианты комплектации</legend>
                        <p className="mb-4 text-sm text-text-secondary">Один расчёт сразу подготовит три уровня готовности.</p>
                        <div className="grid gap-2 sm:grid-cols-3">{HOUSE_TIER_CONFIG.map(option => (
                            <button key={option.tier} type="button" onClick={() => {
                                const calculated = variants.find(variant => variant.tier === option.tier);
                                if (calculated) selectVariant(calculated);
                                else {
                                    setSelectedTier(option.tier);
                                    setSelectedPackage(option.package);
                                }
                            }} className={`min-h-[76px] rounded-lg border p-3 text-left transition ${buttonFocus} ${selectedTier === option.tier ? 'border-primary bg-primary/10' : 'border-border bg-background hover:border-gray-500'}`}>
                                <span className="block font-semibold text-text-primary">{option.label}</span><span className="mt-0.5 block text-xs leading-5 text-text-secondary">{option.description}</span>
                            </button>
                        ))}</div>
                    </fieldset>

                    <fieldset>
                        <legend className="mb-2 text-lg font-bold">3. Пожелания клиента</legend>
                        <label className="block text-sm text-text-secondary" htmlFor="house-client-description">Опишите дом и пожелания — AI сверит их с вашими сметами и подготовит итоговый вывод.</label>
                        <textarea id="house-client-description" value={clientDescription} onChange={event => setClientDescription(event.target.value)} maxLength={ESTIMATE_EXPLANATION_MAX_LENGTH} rows={4} placeholder="Например: нужен тёплый дом для круглогодичного проживания, важны большие окна и терраса." className={`${inputClass} mt-2 resize-y py-3`} />
                    </fieldset>

                    <details className="border-y border-border py-1">
                        <summary className={`flex min-h-[52px] cursor-pointer items-center font-semibold text-text-primary ${buttonFocus}`}>Финансовые настройки</summary>
                        <div className="grid gap-4 pb-5 pt-2 sm:grid-cols-2 lg:grid-cols-5">
                            {([
                                ['overheadPercent', 'Накладные'], ['marginPercent', 'Наценка'], ['reservePercent', 'Резерв'], ['taxPercent', 'Налог'], ['discountPercent', 'Скидка'],
                            ] as const).map(([key, label]) => <label key={key} className="text-sm text-text-secondary">{label}<span className="relative mt-2 block"><input type="number" min={0} max={100} value={rates[key]} onChange={e => setRate(key, Number(e.target.value))} className={`${inputClass} pr-8`} /><span className="pointer-events-none absolute right-3 top-3">%</span></span></label>)}
                        </div>
                        <p className="pb-4 text-xs leading-5 text-text-secondary">По умолчанию дополнительные ставки равны нулю: эталонная смета уже содержит клиентские цены. Заполняйте их только когда требуется начислить расходы поверх исторической стоимости.</p>
                    </details>

                    <button type="button" onClick={() => void runRequestedCalculation()} disabled={isCalculating || invalidPileCount} className={`min-h-[52px] w-full rounded-lg bg-primary px-5 font-bold text-white shadow-lg shadow-red-950/20 transition hover:bg-primary-hover disabled:opacity-60 ${buttonFocus}`}>
                        {isCalculating ? 'Рассчитываем…' : 'Рассчитать стоимость'}
                    </button>
                </div>

                <aside className="min-w-0 xl:sticky xl:top-6">
                    <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
                        <div className="border-b border-border p-5 sm:p-6">
                            <p className="text-xs font-bold uppercase tracking-wider text-text-secondary">{incompleteScope ? 'Стоимость учтённого состава' : 'Предварительная стоимость'}</p>
                            {isCalculating || pendingPileChange ? <div aria-label="Расчёт выполняется" className="mt-4 space-y-3 animate-pulse"><div className="h-9 w-3/4 rounded bg-border" /><div className="h-5 w-full rounded bg-border/70" /></div> : error ? <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-950/30 p-4 text-sm leading-6 text-red-200"><strong className="block text-red-100">Расчёт пока недоступен</strong>{error}</div> : result ? <>
                                <p className="mt-3 text-3xl font-bold tracking-tight text-white sm:text-4xl">{money(result.base)}</p>
                                {result.foundationNotice && <p role="status" className="mt-2 text-sm text-amber-200">{result.foundationNotice}</p>}
                                {requestedPiles !== null && <p className="mt-2 text-xs text-text-secondary">Для свай учитываем только поштучные расценки на сваи и монтаж. Оголовки и дополнительные работы проверьте отдельно.</p>}
                                <p className="mt-2 text-sm text-text-secondary">Диапазон: <span className="font-semibold text-text-primary">{money(result.low)} — {money(result.high)}</span></p>
                                <div className="mt-4 flex flex-wrap gap-2 text-xs"><span className={`rounded-full px-2.5 py-1 font-semibold ${result.confidence === 'high' ? 'bg-emerald-500/15 text-emerald-300' : result.confidence === 'medium' ? 'bg-amber-500/15 text-amber-300' : 'bg-red-500/15 text-red-300'}`}>Уверенность: {confidence}</span><span className="rounded-full bg-background px-2.5 py-1 text-text-secondary">Согласовано: {result.evidence.approvedCount} · Черновики: {result.evidence.draftCount}</span></div>
                            </> : <p className="mt-4 text-sm leading-6 text-text-secondary">Заполните параметры и нажмите «Рассчитать стоимость».</p>}
                        </div>

                        {result && !isCalculating && !pendingPileChange && !error && <div className="divide-y divide-border">
                            {variants.length > 0 && <div className="p-5 sm:p-6">
                                <div className="mb-4">
                                    <h2 className="font-bold">Три варианта дома</h2>
                                    <p className="mt-1 text-sm leading-6 text-text-secondary">Выберите вариант для сметы и коммерческого предложения.</p>
                                </div>
                                <div className="grid gap-3">
                                    {variants.map(variant => {
                                        const active = variant.tier === selectedTier;
                                        return <button key={variant.tier} type="button" onClick={() => selectVariant(variant)} aria-pressed={active} className={`min-h-[92px] rounded-lg border p-4 text-left transition ${buttonFocus} ${active ? 'border-primary bg-primary/10' : 'border-border bg-background hover:border-gray-500'}`}>
                                            <span className="flex items-start justify-between gap-3">
                                                <span><span className="block font-bold text-text-primary">{variant.label}</span><span className="mt-1 block text-xs leading-5 text-text-secondary">{variant.description}</span></span>
                                                <span className="whitespace-nowrap text-base font-bold text-text-primary">{money(variant.result.base)}</span>
                                            </span>
                                            <span className="mt-2 block text-xs text-text-secondary">{money(variant.result.low)} — {money(variant.result.high)}</span>
                                        </button>;
                                    })}
                                </div>
                                <button type="button" onClick={() => void exportProposalPdf()} disabled={proposalExport !== null} className={`mt-4 min-h-[46px] w-full rounded-lg bg-white px-4 font-bold text-gray-950 transition hover:bg-gray-200 disabled:cursor-wait disabled:opacity-60 ${buttonFocus}`}>{proposalExport === 'pdf' ? 'Формируем PDF…' : 'Скачать коммерческое предложение PDF'}</button>
                                <button type="button" onClick={() => void exportProposalWord()} disabled={proposalExport !== null} className={`mt-2 min-h-[44px] w-full rounded-lg border border-border px-4 text-sm font-semibold text-text-secondary transition hover:border-gray-500 hover:text-text-primary disabled:cursor-wait disabled:opacity-60 ${buttonFocus}`}>{proposalExport === 'word' ? 'Формируем Word…' : 'Скачать Word-версию'}</button>
                                {proposalError && <p role="alert" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{proposalError}</p>}
                            </div>}
                            {result.scope && <details className="p-5 sm:p-6" open>
                                <summary className={`min-h-[44px] cursor-pointer font-bold ${buttonFocus}`}>Полнота комплектации</summary>
                                <p className="mb-3 text-xs leading-5 text-text-secondary">Сумма учитывает только позиции с определённым объёмом и ценой. Раскройте строки с замечаниями перед отправкой предложения.</p>
                                <div className="space-y-2">{result.scope.filter(item => item.required).map(item => {
                                    const tone = item.status === 'included'
                                        ? 'border-emerald-500/30 bg-emerald-950/15 text-emerald-200'
                                        : item.status === 'partial'
                                            ? 'border-amber-500/30 bg-amber-950/15 text-amber-200'
                                            : 'border-red-500/30 bg-red-950/15 text-red-200';
                                    return <div key={item.id} className={`rounded-lg border p-3 ${tone}`}>
                                        <div className="flex items-start justify-between gap-3 text-sm"><span className="font-semibold">{item.label}</span><span className="whitespace-nowrap text-xs font-bold">{HOUSE_SCOPE_STATUS_LABELS[item.status]}</span></div>
                                        {item.total > 0 && <p className="mt-1 text-xs opacity-80">Учтено: {money(item.total)} · позиций: {item.itemCount}</p>}
                                        {item.details.map(detail => <p key={detail} className="mt-1 text-xs leading-5 opacity-90">{detail}</p>)}
                                    </div>;
                                })}</div>
                            </details>}
                            {result.geometry && <details className="p-5 sm:p-6">
                                <summary className={`min-h-[44px] cursor-pointer font-bold ${buttonFocus}`}>Основание объёмов по геометрии</summary>
                                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2 text-sm">
                                    <div><dt className="text-text-secondary">Пятно дома</dt><dd className="font-semibold text-text-primary">{result.geometry.footprintArea.toLocaleString('ru-RU')} м²</dd></div>
                                    <div><dt className="text-text-secondary">Периметр</dt><dd className="font-semibold text-text-primary">{result.geometry.externalPerimeter.toLocaleString('ru-RU')} м</dd></div>
                                    <div><dt className="text-text-secondary">Наружные стены</dt><dd className="font-semibold text-text-primary">{result.geometry.netExternalWallArea.toLocaleString('ru-RU')} м²</dd></div>
                                    <div><dt className="text-text-secondary">Перегородки</dt><dd className="font-semibold text-text-primary">{result.geometry.partitionArea.toLocaleString('ru-RU')} м²</dd></div>
                                    <div><dt className="text-text-secondary">Кровля</dt><dd className="font-semibold text-text-primary">{result.geometry.roofArea === null ? 'По аналогу' : `${result.geometry.roofArea.toLocaleString('ru-RU')} м²`}</dd></div>
                                    <div><dt className="text-text-secondary">Бетон фундамента</dt><dd className="font-semibold text-text-primary">{result.geometry.foundationConcreteVolume === null ? 'Не применяется' : `${result.geometry.foundationConcreteVolume.toLocaleString('ru-RU')} м³`}</dd></div>
                                </dl>
                                <p className="mt-3 text-xs leading-5 text-text-secondary">Строки с однозначной единицей измерения рассчитаны по этим объёмам. Остальные позиции сохраняют оценку по подтверждённому аналогу.</p>
                            </details>}
                            <div className="p-5 sm:p-6">
                                <h2 className="mb-3 font-bold">За что идёт оплата</h2>
                                <dl className="space-y-2 text-sm">{([
                                    ['Материалы', result.financials.materials], ['Работы', result.financials.works], ['Логистика', result.financials.logistics], ['Техника', result.financials.equipment], ['Накладные расходы', result.financials.overhead], ['Наценка', result.financials.margin], ['Резерв', result.financials.reserve], ['Налог', result.financials.tax], ['Скидка', -result.financials.discount],
                                ] as const).map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="text-text-secondary">{label}</dt><dd className={`whitespace-nowrap font-medium ${value < 0 ? 'text-emerald-300' : 'text-text-primary'}`}>{money(value)}</dd></div>)}</dl>
                            </div>
                            <details className="p-5 sm:p-6" open>
                                <summary className={`min-h-[44px] cursor-pointer font-bold ${buttonFocus}`}>Разделы строительства</summary>
                                <div className="space-y-2 pt-2">{result.sections.length ? result.sections.map(section => <div key={section.category} className="flex items-start justify-between gap-4 text-sm"><span className="min-w-0 text-text-secondary">{section.category}</span><span className="whitespace-nowrap font-semibold">{money(section.total)}</span></div>) : <p className="text-sm text-text-secondary">В эталонной смете нет подходящих позиций.</p>}</div>
                            </details>
                            <details className="p-5 sm:p-6">
                                <summary className={`min-h-[44px] cursor-pointer font-bold ${buttonFocus}`}>Инструмент для бригады{houseToolPlanning?.aggregated.length ? ` · ${houseToolPlanning.aggregated.length}` : ''}</summary>
                                <p className="mt-1 text-xs text-text-secondary">Внутреннее · не попадёт в коммерческое предложение</p>
                                {houseToolPlanning && houseToolPlanning.aggregated.length > 0 ? (
                                    <div className="mt-3 space-y-2">
                                        {houseToolPlanning.aggregated.map(tool => (
                                            <div key={tool.toolKey} className="flex items-start justify-between gap-4 text-sm">
                                                <span className="min-w-0 text-text-secondary">{tool.name}</span>
                                                <span className="whitespace-nowrap font-semibold text-text-primary">{tool.quantity} шт.</span>
                                            </div>
                                        ))}
                                        <p className="pt-2 text-xs leading-5 text-text-secondary">Набор найден для {houseToolPlanning.coverage.coveredWorkItems} из {houseToolPlanning.coverage.totalWorkItems} работ.</p>
                                    </div>
                                ) : <p className="mt-3 text-sm leading-6 text-text-secondary">Для работ этого расчёта инструмент пока не настроен в справочнике.</p>}
                            </details>
                            <div className="p-5 sm:p-6">
                                <h2 className="font-bold">Основание расчёта</h2>
                                <p className="mt-2 text-sm leading-6 text-text-secondary">{result.evidence.sourceReason}</p>
                                <p className="mt-2 text-xs text-text-secondary">Согласованных: {result.evidence.approvedCount} · Отправленных: {result.evidence.sentCount} · Черновиков: {result.evidence.draftCount}</p>
                                {result.warnings.length > 0 && <div className="mt-4 space-y-2">{result.warnings.map((warning, index) => <p key={`${warning}-${index}`} role="status" className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{warning}</p>)}</div>}
                            </div>
                            <details className="p-5 sm:p-6">
                                <summary className={`min-h-[44px] cursor-pointer font-bold ${buttonFocus}`}>Точность прошлых расчётов · {accuracyReport.eligibleProjectCount}</summary>
                                {accuracyReport.eligibleProjectCount === 0 ? <p className="pt-2 text-sm leading-6 text-text-secondary">Пока нет завершённых объектов с подтверждённой клиентской стоимостью и сохранённым исходным прогнозом. Такие объекты появятся здесь после подтверждения факта в редакторе сметы.</p> : <div className="space-y-3 pt-2">
                                    {accuracyReport.overall && <div className="rounded-lg border border-border bg-background p-3">
                                        <p className="text-sm font-semibold text-text-primary">Все работы, включая добавленные: {accuracyReport.overall.medianDifferencePercent > 0 ? '+' : ''}{accuracyReport.overall.medianDifferencePercent}%</p>
                                        <p className="text-sm text-text-primary">Только исходные позиции: {accuracyReport.overall.originalScopeDifferencePercent > 0 ? '+' : ''}{accuracyReport.overall.originalScopeDifferencePercent}%</p>
                                        <p className="mt-1 text-xs text-text-secondary">Медиана по {accuracyReport.overall.sampleCount} независимым объектам.</p>
                                        {accuracyReport.overall.lowDifferencePercent !== null && accuracyReport.overall.highDifferencePercent !== null && <p className="mt-1 text-xs text-text-secondary">Наблюдаемый диапазон 10–90%: {accuracyReport.overall.lowDifferencePercent > 0 ? '+' : ''}{accuracyReport.overall.lowDifferencePercent}% … {accuracyReport.overall.highDifferencePercent > 0 ? '+' : ''}{accuracyReport.overall.highDifferencePercent}%.</p>}
                                    </div>}
                                    <div className="space-y-2">{accuracyReport.sections.map(section => <div key={section.category} className="flex items-start justify-between gap-3 text-sm">
                                        <span className="min-w-0 text-text-secondary">{section.category}<span className="block text-xs">Объектов: {section.sampleCount}</span></span>
                                        <span className="text-right font-semibold text-text-primary">{section.medianDifferencePercent > 0 ? '+' : ''}{section.medianDifferencePercent}%{section.recommendationPercent === null ? <span className="block text-xs font-normal text-text-secondary">Нужно минимум 10</span> : <span className="block text-xs font-normal text-amber-300">Можно рассмотреть поправку {section.recommendationPercent > 0 ? '+' : ''}{section.recommendationPercent}%</span>}</span>
                                    </div>)}</div>
                                </div>}
                            </details>
                            <div className="p-5 sm:p-6">
                                <h2 className="font-bold">AI-перепроверка</h2>
                                <p className="mt-2 text-sm leading-6 text-text-secondary">AI повторно сопоставляет параметры и пожелания с вашими актуальными сметами и формирует финальный вывод.</p>
                                <button type="button" onClick={() => void explainWithAi()} disabled={isAiLoading} className={`mt-4 min-h-[44px] w-full rounded-lg border border-primary px-4 font-bold text-primary transition hover:bg-primary hover:text-white disabled:cursor-wait disabled:opacity-60 ${buttonFocus}`}>{isAiLoading ? 'AI перепроверяет…' : 'Перепроверить расчёт с AI'}</button>
                                {aiError && <p role="alert" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs leading-5 text-amber-200">{aiError}</p>}
                                {aiExplanation && <p className="mt-3 whitespace-pre-line rounded-lg border border-border bg-background p-3 text-sm leading-6 text-text-primary">{aiExplanation}</p>}
                            </div>
                            <div className="p-5 sm:p-6"><button type="button" onClick={createDraft} disabled={!result.items.length} className={`min-h-[48px] w-full rounded-lg bg-primary px-4 font-bold text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40 ${buttonFocus}`}>Создать черновик сметы</button><p className="mt-2 text-center text-xs text-text-secondary">Все позиции откроются для проверки и редактирования.</p></div>
                        </div>}
                    </div>
                </aside>
            </div>
        </section>
    );
};

export default HouseCalculator;
