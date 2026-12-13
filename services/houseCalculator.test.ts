import { describe, expect, it } from 'vitest';
import {
    calculateHouseEstimate,
    calculateHouseVariants,
    chooseHouseReference,
    HouseCalculatorInput,
    parseHouseDescription,
    ROOF_AREA_PITCH_FACTOR,
    selectEligibleHouseHistory,
    selectHouseHistoryForAi,
    selectLatestVersions,
} from './houseCalculator';
import {
    Estimate,
    EstimateCategory,
    EstimateItem,
    EstimateStatus,
    EstimateSubgroup,
} from '../types';

const NOW = new Date('2026-07-12T12:00:00.000Z');

const item = (overrides: Partial<EstimateItem> = {}): EstimateItem => ({
    id: 'item-1',
    name: 'Пиломатериал каркаса',
    unit: 'шт',
    quantity: 1,
    price: 100,
    total: 100,
    category: EstimateCategory.WALLS,
    subgroup: EstimateSubgroup.MATERIALS,
    ...overrides,
});

const estimate = (overrides: Partial<Estimate> = {}): Estimate => ({
    id: 'estimate-1',
    labelIds: ['system:typical-projects'],
    estimateNumber: 'КМ-1',
    client: 'Иванов',
    date: '2026-06-01',
    updated_at: '2026-06-01T12:00:00.000Z',
    status: EstimateStatus.APPROVED,
    version: 1,
    items: [item()],
    total: 100,
    buildingType: 'Каркасный жилой дом',
    area: 79,
    ...overrides,
});

const input = (overrides: Partial<HouseCalculatorInput> = {}): HouseCalculatorInput => ({
    estimates: [estimate()],
    area: 79,
    floors: 1,
    glazingArea: 0,
    doors: 4,
    roofShape: 'gable',
    package: 'warm-shell',
    rates: {
        overheadPercent: 0,
        marginPercent: 0,
        reservePercent: 0,
        taxPercent: 0,
        discountPercent: 0,
    },
    now: NOW,
    ...overrides,
});

describe('houseCalculator history selection', () => {
    it('exposes the single roof-area pitch factor accepted by the wizard (1.15)', () => {
        // Спека: единый pitch-фактор площади кровли с единицы пятна застройки.
        expect(ROOF_AREA_PITCH_FACTOR).toBe(1.15);
    });
    it('requires the typical ID for every source path and accepts old labelled drafts', () => {
        const ordinary = estimate({ id: 'ordinary', estimateNumber: 'ordinary', labelIds: [] });
        const typical = estimate({ id: 'typical', estimateNumber: 'typical', status: EstimateStatus.DRAFT, date: '2020-01-01', updated_at: null, labelIds: ['system:typical-projects'] });
        expect(selectEligibleHouseHistory([ordinary, typical], NOW)).toEqual([typical]);
        expect(selectHouseHistoryForAi([ordinary, typical])).toEqual([typical]);
        expect(() => calculateHouseEstimate(input({ estimates: [ordinary] }))).toThrow('Типовые проекты');
    });

    it('refuses to calculate from a banya when typical estimates are not frame houses', () => {
        const banya = estimate({ id: 'banya', estimateNumber: 'banya', buildingType: 'Баня из бруса' });
        expect(() => calculateHouseEstimate(input({ estimates: [banya] }))).toThrow('Типовые проекты');
    });

    it('calculates all variants from a typical house with timber battens and imitation timber cladding', () => {
        const house = estimate({
            buildingType: 'Одноэтажный дачный дом',
            items: [
                item({ name: 'Брусок 50х50' }),
                item({ id: 'cladding', name: 'Обшивка стен из имитации бруса' }),
                item({ id: 'base', name: 'Обвязка из бруса' }),
            ],
        });

        const variants = calculateHouseVariants(input({ estimates: [house] }));

        expect(variants).toHaveLength(3);
        for (const { result } of variants) {
            expect(result.sourceEstimate).toBe(house);
            expect(result.base).toBeGreaterThan(0);
        }
    });

    it.each([
        ['Дом из клеёного бруса', 'Монтаж кровли'],
        ['Дом 6×8 из бруса', 'Монтаж кровли'],
        ['Дом (клеёный брус)', 'Монтаж кровли'],
        ['Дом', 'Возведение стен из бруса'],
        ['Брусовой дом', 'Имитация бруса'],
    ])('rejects a timber house and explains the type mismatch (%s, %s)', (buildingType, name) => {
        const house = estimate({ buildingType, items: [item({ name })] });
        expect(() => calculateHouseVariants(input({ estimates: [house] }))).toThrow(/каркасн/);
    });

    it('explains missing area or priced items when the current version is already labelled', () => {
        expect(() => calculateHouseVariants(input({ estimates: [estimate({ area: 0 })] }))).toThrow(/площад/);
        expect(() => calculateHouseVariants(input({ estimates: [estimate({ items: [] })] }))).toThrow(/цен/);
    });

    it('never uses stale labelled versions or ordinary scope supplements and fallback sources', () => {
        const stale = estimate({ id: 'stale', version: 1 });
        const latest = estimate({ id: 'latest', version: 2, labelIds: [] });
        expect(selectHouseHistoryForAi([stale, latest])).toEqual([]);
        expect(selectEligibleHouseHistory([stale, latest])).toEqual([]);
        expect(chooseHouseReference([latest], 79)).toBeUndefined();
        const ordinary = estimate({ id: 'ordinary', estimateNumber: 'other', labelIds: [], items: [item({ id: 'private-engineering', category: EstimateCategory.ELECTRICAL, name: 'Электрика под ключ' })] });
        const result = calculateHouseEstimate(input({ estimates: [stale, ordinary], package: 'turnkey-engineering' }));
        expect(result.items.some(value => value.name === 'Электрика под ключ')).toBe(false);
        expect(() => calculateHouseEstimate(input({ estimates: [{ ...ordinary, buildingType: 'Неизвестный объект' }] }))).toThrow('Типовые проекты');
        const fallback = { ...ordinary, labelIds: ['system:typical-projects'], status: EstimateStatus.DRAFT, buildingType: 'Неизвестный объект' };
        // Fallback-пул фильтруется isFrameHouse: «Неизвестный объект» без «дом/коттедж» не референс.
        expect(() => calculateHouseEstimate(input({ estimates: [fallback] }))).toThrow('Типовые проекты');
    });
    it('keeps only the latest estimate version', () => {
        const v1 = estimate({ id: 'v1', version: 1, updated_at: '2026-05-01T00:00:00Z' });
        const v2 = estimate({ id: 'v2', version: 2, updated_at: '2026-06-01T00:00:00Z' });

        expect(selectLatestVersions([v2, v1])).toEqual([v2]);
    });

    it('includes all approved estimates regardless of year', () => {
        const current = estimate({ id: 'current', estimateNumber: 'КМ-2026', date: '2026-01-01', updated_at: null });
        const previous = estimate({ id: 'previous', estimateNumber: 'КМ-2025', date: '2025-12-31', updated_at: null });

        expect(selectEligibleHouseHistory([previous, current], NOW).map(value => value.id)).toEqual(['previous', 'current']);
    });

    it('uses only the latest typical estimate when versions share one number', () => {
        const approvedV1 = estimate({ id: 'approved-v1', estimateNumber: 'KM-shared', version: 1 });
        const approvedV2 = estimate({ id: 'approved-v2', estimateNumber: 'KM-shared', version: 2 });

        expect(selectEligibleHouseHistory([approvedV1, approvedV2], NOW)).toEqual([approvedV2]);
    });

    it('includes labelled drafts regardless of age', () => {
        const recent = estimate({ id: 'recent', estimateNumber: 'Ч-1', status: EstimateStatus.DRAFT, date: '2026-04-14', updated_at: null });
        const old = estimate({ id: 'old', estimateNumber: 'Ч-2', status: EstimateStatus.DRAFT, date: '2026-04-13', updated_at: null });

        expect(selectEligibleHouseHistory([old, recent], NOW).map(value => value.id)).toEqual(['old', 'recent']);
    });

    it('excludes archived estimates', () => {
        const byFlag = estimate({ id: 'flag', estimateNumber: 'А-1', isArchived: true });

        expect(selectEligibleHouseHistory([byFlag], NOW)).toEqual([]);
    });

    it('excludes archived estimates from AI history as well', () => {
        const current = estimate({ id: 'current', estimateNumber: 'А-1' });
        const archived = estimate({ id: 'archived', estimateNumber: 'А-2', isArchived: true });

        expect(selectHouseHistoryForAi([archived, current]).map(value => value.id)).toEqual(['current']);
    });

    it('counts generic frame house estimates and fresh frame drafts separately', () => {
        const approvedGeneric = estimate({
            id: 'approved-generic',
            estimateNumber: 'KM-generic',
            buildingType: 'Дом',
            items: [item({ name: 'Монтаж силового каркаса стен' })],
        });
        const approvedReference = estimate({ id: 'approved-reference', estimateNumber: 'KM-reference' });
        const freshDraft = estimate({
            id: 'fresh-draft',
            estimateNumber: 'KM-draft',
            status: EstimateStatus.DRAFT,
            items: [item({ name: 'Монтаж ростверка из пакета досок' }), item({ name: 'Монтаж лаг пола' })],
        });

        const selected = selectEligibleHouseHistory([approvedGeneric, approvedReference, freshDraft], NOW);

        expect(selected.filter(value => value.status === EstimateStatus.APPROVED)).toHaveLength(2);
        expect(selected.filter(value => value.status === EstimateStatus.DRAFT)).toHaveLength(1);
    });

    it('accepts a generic house without frame keywords because the company builds only frame houses', () => {
        const genericHouse = estimate({
            id: 'generic-house',
            estimateNumber: 'KM-house',
            buildingType: 'Дом',
            items: [item({ name: 'Комплект материалов стен' })],
        });

        expect(selectEligibleHouseHistory([genericHouse], NOW)).toHaveLength(1);
    });

    it('extracts area and turnkey package from client wishes', () => {
        expect(parseHouseDescription('Нужен дом под ключ 100 кв.м')).toEqual({ area: 100, package: 'turnkey' });
        expect(parseHouseDescription('Дом 120 м² под ключ со всей инженерией')).toEqual({ area: 120, package: 'turnkey-engineering' });
        expect(parseHouseDescription('Премиум 140 м²')).toEqual({ area: 140, package: 'turnkey-engineering' });
        expect(parseHouseDescription('Оптимальный дом')).toEqual({ package: 'rough-finish' });
        expect(parseHouseDescription('Тёплый контур')).toEqual({ package: 'warm-shell' });
    });

    it('calculates economy, optimal, and premium variants in one pass', () => {
        const variants = calculateHouseVariants(input());

        expect(variants.map(variant => variant.tier)).toEqual(['economy', 'optimal', 'premium']);
        expect(variants.map(variant => variant.result.base).every(value => value > 0)).toBe(true);
    });

    it('adds confirmed finishing and engineering positions from other house estimates to the relevant variants', () => {
        const base = estimate({
            id: 'base',
            estimateNumber: 'КМ-БАЗА',
            client: 'Наталья_Дубровка',
            buildingType: 'Одноэтажный дачный дом',
            items: [item({ id: 'frame', total: 1_000 })],
        });
        const fullScope = estimate({
            id: 'full-scope',
            estimateNumber: 'КМ-ПОД-КЛЮЧ',
            area: 79,
            items: [
                item({ id: 'rough', name: 'Монтаж ГКЛ', total: 200 }),
                item({ id: 'finish', name: 'Укладка ламината', total: 300 }),
                item({ id: 'engineering', name: 'Электрика под ключ', total: 400, category: EstimateCategory.ELECTRICAL }),
            ],
        });

        const variants = calculateHouseVariants(input({ estimates: [base, fullScope] }));

        expect(variants.map(variant => variant.result.base)).toEqual([135_000, 135_200, 135_900]);
        expect(variants[2].result.warnings.join(' ')).toContain('КМ-ПОД-КЛЮЧ');
    });
});

describe('houseCalculator reference and packages', () => {
    it('prefers the explicit approved Наталья_Дубровка 79 м² reference', () => {
        const closer = estimate({ id: 'closer', estimateNumber: 'КМ-2', area: 80 });
        const natalia = estimate({
            id: 'natalia',
            estimateNumber: 'КМ-3',
            client: 'Наталья_Дубровка',
            buildingType: 'Одноэтажный дачный дом',
            area: 79,
        });

        expect(chooseHouseReference([closer, natalia], 80)?.id).toBe('natalia');
        expect(calculateHouseEstimate(input({ estimates: [closer, natalia] })).evidence.referenceMatched).toBe(true);
    });

    it('prioritizes matching explanation keywords before area within the same status', () => {
        const closer = estimate({ id: 'closer', estimateNumber: 'КМ-БЛИЖЕ', area: 80 });
        const matching = estimate({
            id: 'matching',
            estimateNumber: 'КМ-ПРЕМИУМ',
            area: 120,
            explanation: 'Дом под ключ, премиум',
        });

        expect(chooseHouseReference([closer, matching], 80, 'turnkey-engineering')?.id).toBe('matching');
    });

    it('does not let a matching draft outrank an approved estimate', () => {
        const approved = estimate({ id: 'approved', estimateNumber: 'КМ-СОГЛАСОВАНА', area: 120 });
        const draft = estimate({
            id: 'draft',
            estimateNumber: 'КМ-ЧЕРНОВИК',
            status: EstimateStatus.DRAFT,
            area: 80,
            explanation: 'Тёплый контур',
        });

        expect(chooseHouseReference([draft, approved], 80, 'warm-shell')?.id).toBe('approved');
    });

    it('preserves source totals when target and source areas are equal', () => {
        const source = estimate({
            items: [item({ id: 'a', total: 100 }), item({ id: 'b', quantity: 2, price: 75, total: 150 })],
            total: 250,
        });

        const result = calculateHouseEstimate(input({ estimates: [source], area: 79, package: 'box' }));

        expect(result.items.reduce((total, value) => total + value.total, 0)).toBe(250);
    });

    it('excludes glazing and doors from box, but adds market-priced doors to warm shell', () => {
        const source = estimate({
            items: [
                item({ id: 'wall' }),
                item({ id: 'window', name: 'Окна ПВХ', category: EstimateCategory.WINDOWS }),
                item({ id: 'door', name: 'Входная дверь', category: EstimateCategory.WINDOWS }),
            ],
        });

        const box = calculateHouseEstimate(input({ estimates: [source], package: 'box' }));
        const warm = calculateHouseEstimate(input({ estimates: [source], package: 'warm-shell' }));

        expect(box.items.map(value => value.name)).toEqual(['Пиломатериал каркаса']);
        expect(warm.items.map(value => value.name)).toEqual(['Пиломатериал каркаса', 'Входная дверь', 'Межкомнатные двери', 'Установка межкомнатных дверей']);
    });

    it('prices glazing by area at market material and installation rates', () => {
        const result = calculateHouseEstimate(input({
            estimates: [estimate({ items: [item({ total: 100 })] })],
            glazingArea: 12.5,
            doors: 0,
        }));

        expect(result.items.filter(value => value.id.startsWith('house-glazing'))).toMatchObject([
            { name: 'Остекление', unit: 'м²', quantity: 12.5, price: 14_000, total: 175_000 },
            { name: 'Монтаж остекления', unit: 'м²', quantity: 12.5, price: 2_000, total: 25_000 },
        ]);
        expect(result.base).toBe(250_100);
    });

    it('prices one entrance door and each interior door at fixed market rates', () => {
        const source = estimate({
            items: [
                item({ id: 'frame', total: 100 }),
                item({ id: 'interior', name: 'Межкомнатная дверь с монтажом', quantity: 4, price: 35_000, total: 140_000, category: EstimateCategory.WINDOWS }),
                item({ id: 'exterior', name: 'Входная дверь с монтажом', quantity: 1, price: 45_000, total: 45_000, category: EstimateCategory.WINDOWS }),
            ],
        });

        const result = calculateHouseEstimate(input({
            estimates: [source],
            doors: 5,
        }));

        expect(result.items.filter(value => value.category === EstimateCategory.WINDOWS)).toMatchObject([
            { name: 'Входная дверь', quantity: 1, price: 50_000, total: 50_000 },
            { name: 'Межкомнатные двери', quantity: 5, price: 15_000, total: 75_000 },
            { name: 'Установка межкомнатных дверей', quantity: 5, price: 6_000, total: 30_000 },
        ]);
    });

    it('does not include water supply or sewerage in warm shell when the row name is generic', () => {
        const source = estimate({
            items: [
                item({ id: 'frame', total: 100 }),
                item({ id: 'water', name: 'Монтаж', total: 200, category: EstimateCategory.WATER_SUPPLY }),
                item({ id: 'sewerage', name: 'Материалы', total: 300, category: EstimateCategory.SEWERAGE }),
            ],
        });

        const warm = calculateHouseEstimate(input({ estimates: [source], package: 'warm-shell', doors: 0 }));
        const premium = calculateHouseEstimate(input({ estimates: [source], package: 'turnkey-engineering', doors: 0 }));

        expect(warm.items.map(value => value.id)).not.toEqual(expect.arrayContaining([
            expect.stringContaining('water'),
            expect.stringContaining('sewerage'),
        ]));
        expect(premium.items.map(value => value.name)).toEqual(expect.arrayContaining(['Монтаж', 'Материалы']));
    });

    it('excludes additions inherited from a reference estimate until the user selects them explicitly', () => {
        const source = estimate({
            items: [
                item({ id: 'frame', total: 100 }),
                item({ id: 'terrace', name: 'Терраса', total: 300 }),
                item({ id: 'porch', name: 'Крыльцо', total: 200 }),
            ],
        });

        const result = calculateHouseEstimate(input({ estimates: [source], package: 'warm-shell', doors: 0 }));

        expect(result.items.map(value => value.name)).toEqual(['Пиломатериал каркаса', 'Входная дверь']);
        expect(result.base).toBe(50_100);
    });

    it('includes an addition only after explicit selection and can take it from another confirmed estimate', () => {
        const base = estimate({ id: 'base', estimateNumber: 'BASE', items: [item({ id: 'frame', total: 100 })] });
        const withTerrace = estimate({
            id: 'terrace-source',
            estimateNumber: 'TERRACE',
            items: [item({ id: 'terrace', name: 'Терраса', total: 300 })],
        });

        const result = calculateHouseEstimate(input({
            estimates: [base, withTerrace],
            package: 'warm-shell',
            doors: 0,
            additions: ['terrace'],
        }));

        expect(result.items.map(value => value.name)).toContain('Терраса');
        expect(result.base).toBe(50_400);
    });

    it('removes actual-only rows and actual metadata from a new planned calculation', () => {
        const source = estimate({
            items: [
                item({ id: 'frame', actual: { quantity: 2, price: 120 } }),
                item({ id: 'actual-only', name: 'Фактическая закупка', isActualOnly: true, actual: { quantity: 1, price: 500 } }),
            ],
        });

        const result = calculateHouseEstimate(input({ estimates: [source], package: 'box' }));

        expect(result.items).toHaveLength(1);
        expect(result.items[0]).not.toHaveProperty('actual');
        expect(result.items[0]).not.toHaveProperty('isActualOnly');
    });
});

describe('house geometry in a priced estimate', () => {
    const geometry = (count: number): NonNullable<HouseCalculatorInput['geometry']> => ({
        length: 10, width: 8, floors: 1, floorHeight: 2.8, partitionLength: 20, openingsArea: 10,
        roofShape: 'gable', roofPitchDegrees: 30, roofOverhang: 0.5, foundation: { type: 'piles', count },
    });
    const foundation = (name: string, unit: string, price: number, subgroup = EstimateSubgroup.MATERIALS) =>
        item({ id: name, name, unit, price, quantity: 10, total: price * 10, subgroup, category: EstimateCategory.FOUNDATION });
    const slab = [
        foundation('Бетон для плиты', 'м³', 6000),
        foundation('Заливка фундаментной плиты', 'м³', 1500, EstimateSubgroup.WORKS),
    ];
    const piles = [
        foundation('Сваи винтовые', 'шт.', 3000),
        foundation('Монтаж свай', 'шт', 500, EstimateSubgroup.WORKS),
    ];
    const calculate = (estimates: Estimate[], count: number) =>
        calculateHouseEstimate(input({ estimates, area: 80, package: 'box', geometry: geometry(count) }));

    it('keeps only priced per-pile rows and applies the entered count to supply and installation', () => {
        const source = estimate({ area: 80, items: [...slab, ...piles] });
        const before = JSON.stringify(source);
        for (const count of [20, 50]) {
            const result = calculate([source], count);
            expect(result.items.map(row => [row.name, row.quantity])).toEqual(piles.map(row => [row.name, count]));
            expect(result.base).toBe(3500 * count);
            expect(result.scope?.find(row => row.id === 'foundation')?.status).toBe('included');
        }
        expect(JSON.stringify(source)).toBe(before);
    });

    it('skips incompatible supplements and never counts an unpriced or unrelated pile line as a rate', () => {
        const primary = estimate({ area: 80, items: slab });
        const wrong = estimate({ id: 'wrong', estimateNumber: 'wrong', area: 81, items: [
            ...slab, foundation('Свая', 'шт', 0), foundation('Сварка', 'шт', 1500),
            foundation('Свайное поле', 'комплект', 60000), foundation('Оголовок сваи', 'шт', 600),
            { ...piles[1], isActualOnly: true }, { ...piles[0], name: 'Сваи террасы' },
        ] });
        const partial = calculate([primary, wrong], 20);
        expect(partial.items).toHaveLength(0);
        expect(partial.scope?.find(row => row.id === 'foundation')?.status).toBe('needs-clarification');
        expect(partial.warnings.join(' ')).toMatch(/сва[йи].*расцен|расцен.*сва[йи]/i);
        const valid = estimate({ id: 'valid', estimateNumber: 'valid', area: 95, items: piles });
        expect(calculate([primary, wrong, valid], 20).base).toBe(70_000);
    });

    it('marks partial rates and does not infer a pile count from floor area', () => {
        const source = estimate({ items: [item(), piles[0]] });
        const result = calculate([source], 20);
        expect(result.scope?.find(row => row.id === 'foundation')).toMatchObject({ status: 'partial', total: 60_000 });
        expect(result.warnings.join(' ')).toMatch(/монтаж свай/i);
        const areaOnly = calculateHouseEstimate(input({ estimates: [source, estimate({ id: 'other', estimateNumber: '2', area: 180, items: slab })], area: 100, floors: 2 }));
        expect(areaOnly.items.some(row => row.category === EstimateCategory.FOUNDATION)).toBe(false);
        expect(areaOnly.warnings.join(' ')).toMatch(/количество свай/i);
        for (const count of [0, 1.5, Number.NaN]) expect(() => calculate([source], count)).toThrow(/количество свай/i);
    });

    it('does not multiply an ambiguous split of pile types or mistake bundled work for a unit rate', () => {
        const source = estimate({ area: 80, items: [
            ...piles, foundation('Свая винтовая другого размера', 'шт', 4500),
        ] });
        const result = calculate([source], 20);
        expect(result.scope?.find(row => row.id === 'foundation')).toMatchObject({ status: 'partial', total: 10_000 });
        expect(result.foundationNotice).toMatch(/расцен.*сваи/i);
        const bundle = estimate({ items: [foundation('Свая с монтажом', 'шт', 3500), piles[1]] });
        expect(calculate([bundle], 20).scope?.find(row => row.id === 'foundation')?.status).not.toBe('included');
    });

    it('excludes concrete assigned to the foundation by its note without removing unrelated concrete', () => {
        const concrete = item({ id: 'concrete', name: 'Бетон М300', note: 'Для фундамента',
            category: EstimateCategory.GENERAL, unit: 'м³', quantity: 10, price: 6000, total: 60000 });
        const withPiles = calculate([estimate({ area: 80, items: [...piles, concrete] })], 20);
        expect(withPiles.base).toBe(70_000);
        const withoutPiles = calculate([estimate({ area: 80, items: [concrete] })], 20);
        expect(withoutPiles.base).toBe(0);
        expect(withoutPiles.foundationNotice).toMatch(/расцен.*сваи/i);
        const steps = { ...concrete, note: 'Для лестницы, не для фундамента' };
        expect(calculate([estimate({ area: 80, items: [...piles, steps] })], 20).base).toBe(130_000);
    });

    it.each(['Наконечник сваи', 'Удлинитель сваи', 'Заглушка сваи'])('does not treat %s as a pile', name => {
        const result = calculate([estimate({ items: [foundation(name, 'шт', 600), piles[1]] })], 20);
        expect(result.scope?.find(row => row.id === 'foundation')).toMatchObject({ status: 'partial', total: 10_000 });
        expect(result.foundationNotice).toMatch(/расцен.*сваи/i);
    });

    it('requires a rate for installation of the pile itself', () => {
        const cap = foundation('Монтаж заглушки сваи', 'шт', 200, EstimateSubgroup.WORKS);
        const result = calculate([estimate({ items: [piles[0], cap] })], 20);
        expect(result.scope?.find(row => row.id === 'foundation')).toMatchObject({ status: 'partial', total: 60_000 });
        expect(result.foundationNotice).toMatch(/монтаж свай/i);
    });

    it.each(['Свая+монтаж', 'Свая винтовая с доставкой и монтажом', 'Свая с установкой'])('does not charge installation twice for %s', name => {
        const result = calculate([estimate({ items: [foundation(name, 'шт', 3500), piles[1]] })], 20);
        expect(result.scope?.find(row => row.id === 'foundation')).toMatchObject({ status: 'partial', total: 10_000 });
        expect(result.foundationNotice).toMatch(/расцен.*сваи/i);
    });

    it('respects installation bundled in a note without excluding a supply-only rate', () => {
        const bundled = { ...piles[0], note: 'С монтажом', price: 3500, total: 35_000 };
        expect(calculate([estimate({ items: [bundled, piles[1]] })], 20).foundationNotice).toMatch(/расцен.*сваи/i);
        const supply = { ...piles[0], name: 'Винтовые сваи Ø108', note: 'Без монтажа' };
        const install = { ...piles[1], name: 'Установка винтовых свай' };
        expect(calculate([estimate({ items: [supply, install] })], 20).base).toBe(70_000);
    });

    it('keeps a concrete slab distinct from piles and from other cubic materials', () => {
        const source = estimate({ area: 80, items: [...slab, ...piles, foundation('Песок', 'м³', 700)] });
        const result = calculateHouseEstimate(input({
            estimates: [source], area: 80, package: 'box',
            geometry: { ...geometry(20), foundation: { type: 'slab', thickness: 0.25 } },
        }));
        expect(result.items.map(row => [row.name, row.quantity])).toEqual([
            ['Бетон для плиты', 20], ['Заливка фундаментной плиты', 20], ['Песок', 10],
        ]);
    });

    it('separates floor, ceiling, roof slopes and walls in combined catalogue sections', () => {
        const surface = (name: string, category: EstimateCategory) =>
            item({ id: name, name, unit: 'м²', quantity: 80, price: 1000, total: 80_000, category });
        const rows = [
            surface('Утепление пола', EstimateCategory.GRILLAGE),
            surface('Утепление потолка', EstimateCategory.ROOF),
            surface('Монтаж кровли', EstimateCategory.ROOF),
            surface('Утепление фасада', EstimateCategory.WALLS),
        ];
        const result = calculateHouseEstimate(input({ estimates: [estimate({ area: 80, items: rows })], area: 80, geometry: geometry(20) }));
        expect(result.items.slice(0, 4).map(row => row.quantity)).toEqual([80, 80, 114.32, 90.8]);
        expect(result.scope?.find(row => row.id === 'roof')).toMatchObject({ itemCount: 1, total: 114_320 });
        expect(result.scope?.find(row => row.id === 'insulation')).toMatchObject({ itemCount: 3, total: 250_800 });
    });
});

describe('houseCalculator financials and failures', () => {
    it('does not apply generated fees again when a prior house draft is selected as the reference', () => {
        const frame = item({ name: 'Каркас', price: 100_000, total: 100_000 });
        const fees = ['Накладные расходы', 'Наценка компании', 'Резерв на отклонения', 'Налог'].map((name, index) => item({
            id: 'house-finance-1728219988-' + index, name, unit: 'комплект',
            price: 37_300, total: 37_300, category: EstimateCategory.GENERAL,
            subgroup: EstimateSubgroup.WORKS, note: 'Финансовая строка предварительного расчёта дома',
        }));
        for (const previousCharges of [[fees[1]], fees]) {
            const reference = estimate({ items: [frame, ...previousCharges] });
            const result = calculateHouseEstimate(input({
                estimates: [reference], doors: 3, glazingArea: 10, rates: { ...input().rates, marginPercent: 10 },
            }));
            expect(result.base).toBe(410_300);
            expect(result.financials.margin).toBe(37_300);
            expect(result.items).toHaveLength(6);
            expect(reference.items).toEqual([frame, ...previousCharges]);
        }
    });

    it('keeps a repurposed fee id as an ordinary line when the estimator replaced its contents', () => {
        const frame = item({ name: 'Каркас', price: 100_000, total: 100_000 });
        const carpenter = item({
            id: 'house-finance-1728219988-0', name: 'Работы плотника', unit: 'час', quantity: 10,
            price: 1500, total: 15_000, category: EstimateCategory.GENERAL, subgroup: EstimateSubgroup.WORKS,
        });
        for (const note of ['', 'Финансовая строка предварительного расчёта дома']) {
            const result = calculateHouseEstimate(input({
                estimates: [estimate({ items: [frame, { ...carpenter, note }] })],
                doors: 3, glazingArea: 10, rates: { ...input().rates, marginPercent: 10 },
            }));
            expect(result.base).toBe(426_800);
            expect(result.items.find(row => row.name === carpenter.name)?.total).toBe(15_000);
        }
    });

    it('keeps manually entered rows and skips generated fees after copying rows to a new id', () => {
        const manual = item({ id: 'manual', name: 'Накладные расходы', price: 1200, total: 1200 });
        const copied = item({ id: 'copy', name: 'Наценка компании', category: EstimateCategory.GENERAL,
            subgroup: EstimateSubgroup.WORKS, note: 'Финансовая строка предварительного расчёта дома. Скидка распределена по строкам предварительного расчёта' });
        const result = calculateHouseEstimate(input({ estimates: [estimate({ items: [manual, copied] })], package: 'box' }));
        expect(result.base).toBe(1200);
        expect(result.items.map(row => row.name)).toEqual([manual.name]);
        expect(() => calculateHouseEstimate(input({ estimates: [estimate({ items: [copied] })] }))).toThrow();
    });

    it('separates direct costs and applies overhead, margin, reserve, discount, and tax', () => {
        const source = estimate({
            items: [
                item({ id: 'material', total: 100 }),
                item({ id: 'work', name: 'Монтаж каркаса', quantity: 1, price: 50, total: 50, subgroup: EstimateSubgroup.WORKS }),
                item({ id: 'delivery', name: 'Доставка', quantity: 1, price: 20, total: 20, category: EstimateCategory.LOGISTICS, subgroup: EstimateSubgroup.DELIVERY }),
                item({ id: 'equipment', name: 'Аренда крана', quantity: 1, price: 30, total: 30 }),
            ],
        });

        const result = calculateHouseEstimate(input({
            estimates: [source],
            package: 'box',
            rates: { overheadPercent: 10, marginPercent: 10, reservePercent: 5, discountPercent: 10, taxPercent: 20 },
        }));

        expect(result.financials).toEqual({
            materials: 100,
            works: 50,
            logistics: 20,
            equipment: 30,
            overhead: 20,
            margin: 22,
            reserve: 11,
            discount: 25.3,
            tax: 45.54,
            final: 273.24,
        });
        expect(result.base).toBe(273.24);
    });

    it.each([
        { area: 0 },
        { floors: 0 },
        { glazingArea: -1 },
        { doors: -1 },
    ])('rejects invalid dimensions: %o', invalid => {
        expect(() => calculateHouseEstimate(input(invalid))).toThrow();
    });

    it.each([
        { area: NaN },
        { floors: NaN },
        { glazingArea: NaN },
        { doors: NaN },
    ])('rejects non-finite dimensions instead of computing NaN costs: %o', invalid => {
        expect(() => calculateHouseEstimate(input(invalid))).toThrow();
    });

    it.each([
        { area: Infinity },
        { floors: Infinity },
        { glazingArea: Infinity },
        { doors: Infinity },
    ])('rejects infinite dimensions instead of computing unbounded costs: %o', invalid => {
        expect(() => calculateHouseEstimate(input(invalid))).toThrow();
    });

    it('throws when no eligible source estimate exists', () => {
        expect(() => calculateHouseEstimate(input({ estimates: [] }))).toThrow(/Типовые проекты/);
    });

    it('warns when requested finish and engineering are absent from the source', () => {
        const result = calculateHouseEstimate(input({ package: 'turnkey-engineering' }));

        expect(result.warnings.some(value => value.includes('черновой отделки'))).toBe(true);
        expect(result.warnings.some(value => value.includes('инженерных систем'))).toBe(true);
    });

    it('preserves a manually adjusted approved line total at the reference dimensions', () => {
        const source = estimate({
            total: 250,
            items: [item({ quantity: 2, price: 100, total: 250 })],
        });

        const result = calculateHouseEstimate(input({ estimates: [source], area: 79 }));

        expect(result.items[0].total).toBe(250);
        expect(result.items[0].price).toBe(125);
    });

    it('accepts a generic house when the estimate itself confirms a frame construction', () => {
        const genericHouse = estimate({
            buildingType: 'Дом',
            items: [
                item({ name: 'Монтаж ростверка из пакета досок' }),
                item({ name: 'Монтаж силового каркаса стен' }),
            ],
        });

        expect(selectEligibleHouseHistory([genericHouse], NOW)).toHaveLength(1);
    });
});
