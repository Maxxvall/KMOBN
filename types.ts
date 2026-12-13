export enum EstimateCategory {
    FOUNDATION = 'ФУНДАМЕНТ',
    GRILLAGE = 'РОСТВЕРК, ЛАГИ, ПОЛЫ',
    WALLS = 'СТЕНЫ',
    ROOF = 'КРОВЛЯ/ПОТОЛОК',
    WINDOWS = 'ОКНА/ДВЕРИ',
    WATER_SUPPLY = 'ВОДОСНАБЖЕНИЕ/САНТЕХНИКА',
    SEWERAGE = 'КАНАЛИЗАЦИЯ',
    ELECTRICAL = 'ЭЛЕКТРИКА',
    LOGISTICS = 'ЛОГИСТИКА',
    GENERAL = 'ОБЩАЯ',
    DEMOLITION = 'ДЕМОНТАЖ',
}

export type CustomSectionId = `custom:${string}`;
export type SectionId = EstimateCategory | CustomSectionId;

export interface EstimateSectionSnapshot {
    id: SectionId;
    label: string;
    order: number;
}

export interface UserEstimateSectionDefinition {
    id: CustomSectionId;
    label: string;
    archived: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface EstimateSectionsConflict {
    local: Pick<EstimateSectionsDocument, 'definitions' | 'order' | 'labels' | 'serverRevision'>;
    remote: Pick<EstimateSectionsDocument, 'definitions' | 'order' | 'labels' | 'serverRevision'>;
    detectedAt: string;
}

export interface EstimateSectionsDocument {
    id: string;
    schemaVersion: 1;
    definitions: UserEstimateSectionDefinition[];
    labels?: EstimateLabelDefinition[];
    order: SectionId[];
    serverRevision: number;
    baseDocument?: Pick<EstimateSectionsDocument, 'definitions' | 'order' | 'labels' | 'serverRevision'>;
    operationId?: string;
    syncConflict?: EstimateSectionsConflict;
}

export interface EstimateLabelDefinition {
    id: string;
    name: string;
    deleted?: boolean;
}

export interface EstimateItem {
    id: string;
    name: string;
    unit: string;
    quantity: number;
    price: number;
    total: number;
    category: SectionId;
    // Подгруппа внутри раздела: работы или материалы
    subgroup?: EstimateSubgroup;
    note?: string;
    actual?: EstimateItemActual;
    isActualOnly?: boolean;
    catalogWorkId?: string;
    catalogMaterialId?: string;
}

export type ToolQuantityMode = 'crew' | 'person';

export interface WorkToolRequirement {
    name: string;
    key?: string;
    quantity: number;
    quantityMode: ToolQuantityMode;
    note?: string;
}

export interface CrewToolRequirement extends WorkToolRequirement {
    toolKey: string;
    source: 'work' | 'manual' | 'ai';
    catalogWorkId?: string;
    estimateItemId?: string;
}

export interface CrewToolPlan {
    crewSize: number;
    requirements: CrewToolRequirement[];
    quantityOverrides?: Record<string, number>;
}

export interface EstimateItemActual {
    unit?: string;
    quantity?: number | null;
    price?: number | null;
    total?: number;
    note?: string;
    updatedAt?: string;
    source?: 'manual' | 'copied-plan' | 'verified';
}

/**
 * Комплектация дома (уровень готовности). Инлайн-юнион — как в
 * HouseCalculationSnapshot.input.package — чтобы не плодить цикл импортов
 * между types.ts и services/houseCalculator.ts (там структурно тот же HousePackage).
 */
export type HousePackageId = 'box' | 'warm-shell' | 'rough-finish' | 'turnkey' | 'turnkey-engineering';

/** База площади для аналитики за м²: как указано (без дополнений) или подтверждённая «с дополнениями». */
export type EstimateSqmAreaBase = 'house' | 'house-with-additions';

export interface HouseCalculationSnapshot {
    schemaVersion: 1;
    id: string;
    createdAt: string;
    calculationRulesVersion: 1 | 2 | 3;
    scopeRulesVersion: 1 | 2;
    input: {
        area: number;
        floors: number;
        glazingArea: number;
        doors: number;
        roofShape: 'single-slope' | 'gable' | 'hip' | 'flat' | 'mansard';
        package: HousePackageId;
        additions: string[];
        geometry?: Record<string, unknown>;
        rates: {
            overheadPercent: number;
            marginPercent: number;
            reservePercent: number;
            taxPercent: number;
            discountPercent: number;
        };
    };
    result: {
        low: number;
        base: number;
        high: number;
        confidence: 'low' | 'medium' | 'high';
        sourceEstimateId: string;
        sourceEstimateNumber: string;
        sourceEstimateVersion?: number;
        sourceEstimateDate?: string;
        items: EstimateItem[];
        warnings: string[];
        scope: Array<{
            id: string;
            label: string;
            status: 'included' | 'partial' | 'needs-clarification' | 'not-included';
            required: boolean;
            total: number;
            itemCount: number;
            details: string[];
        }>;
    };
}

export interface Estimate {
    id: string;
    parentId?: string;
    estimateNumber: string;
    client: string;
    date: string;
    status: EstimateStatus;
    version: number;
    items: EstimateItem[];
    total: number;
    isArchived?: boolean;
    buildingType: string;
    area: number;
    region?: string;
    explanation?: string;
    needsPriceUpdate?: boolean;
    selectedSections?: SectionId[];
    sectionSnapshot?: EstimateSectionSnapshot[];
    labelIds?: string[];
    labelSnapshots?: EstimateLabelDefinition[];
    sortOrder?: number;
    created_at?: string | null;
    updated_at?: string | null;
    crewToolPlan?: CrewToolPlan;
    houseProjectId?: string;
    houseCalculationSnapshots?: HouseCalculationSnapshot[];
    houseExecutionStatus?: 'in-progress' | 'completed' | 'actual-verified';
    houseActualVerifiedAt?: string;
    houseActualBasis?: 'client-price' | 'cost';
    /** Комплектация, подтверждённая пользователем в аналитике (побеждает автораспознавание). */
    sqmPackage?: HousePackageId;
    /** Подтверждённая база площади: «дом» или «дом с дополнениями». */
    sqmAreaBase?: EstimateSqmAreaBase;
    /** Момент последнего подтверждения комплектации/базы площади (ISO). */
    sqmConfirmedAt?: string;
}

export enum EstimateStatus {
    DRAFT = 'Черновик',
    SENT = 'Отправлена',
    APPROVED = 'Согласована',
}

export const ESTIMATE_EXPLANATION_MAX_LENGTH = 1200;

export enum View {
    HISTORY = 0,
    EDITOR = 1,
    PRICES = 2,
    WORKS = 3,
    BUNDLES = 4,
    HOUSE_CALCULATOR = 6,
    ANALYTICS = 7,
    CUTTING = 9,
    WIKI = 10,
    SECTIONS = 11,
}

export type SubscriptionTier = 'free' | 'basic' | 'premium';

export type SubscriptionStatus = 'active' | 'expired' | 'cancelled';

export interface UserSubscription {
    id: string;
    user_id: string;
    subscription_tier: SubscriptionTier;
    status: SubscriptionStatus;
    started_at: string;
    expires_at: string | null;
    last_payment_id?: string | null;
    last_payment_amount?: number | null;
    last_payment_currency?: string | null;
    last_payment_date?: string | null;
    estimates_created?: number | null;
    estimates_deleted_this_month?: number | null;
    materials_created?: number | null;
    works_created?: number | null;
    bundles_created?: number | null;
    ai_requests_today?: number | null;
    last_ai_request_date?: string | null;
    limits_reset_date?: string | null;
    created_at?: string | null;
    updated_at?: string | null;
}

export interface ProjectTemplate {
    id: string;
    name: string;
    baseArea: number;
    items?: EstimateItem[]; // Элементы сметы из шаблона
    sortOrder?: number;
    created_at?: string | null;
    updated_at?: string | null;
}

export enum EstimateSubgroup {
    WORKS = 'Работы',
    MATERIALS = 'Материалы',
    DELIVERY = 'Доставка',
}

export type MaterialSearchSource =
    | 'JUKOV_LES'
    | 'PETROVICH'
    | 'LEMANO_PRO'
    | 'VSEINSTRUMENTI'
    | 'GRANDLINE';

export type BoardMoisture = 'dry-planed' | 'natural-moisture';

export interface BoardSpec {
    moisture: BoardMoisture;
    widthMm: number;
    thicknessMm: number;
    lengthMm: number;
    pairGroupId?: string;
}

export interface Material {
    id: string;
    name: string;
    price: number;
    lastUpdated: string;
    category: SectionId;
    isManualPrice?: boolean;
    link?: string;
    boardSpec?: BoardSpec;
    sortOrder?: number;
    created_at?: string | null;
    updated_at?: string | null;
}

export interface Work {
    id: string;
    name: string;
    price: number;
    category: SectionId;
    sortOrder?: number;
    created_at?: string | null;
    updated_at?: string | null;
    toolRequirements?: WorkToolRequirement[];
}

export interface WorkBundle {
    id: string;
    name: string;
    mainWorkId?: string; // ID основной работы, если есть
    items: EstimateItem[]; // Работы и материалы в комплекте
    category: SectionId; // Категория блока, куда добавлять
    sortOrder?: number;
    created_at?: string | null;
    updated_at?: string | null;
}

export interface WikiCategory {
    id: string;
    name: string;
    icon: string;
    description: string;
}

export interface WikiSubcategory {
    id: string;
    categoryId: string;
    name: string;
    icon: string;
    description: string;
}

export interface WikiArticle {
    id: string;
    categoryId: string;
    subcategoryId: string;
    title: string;
    content: string;
    tags: string[];
}

export interface GenerationParams {
    area: number;
    projectTemplateId: string;
    region: string;
}

/**
 * Правило сравнения русского текста: locale-lowercase + ё→е.
 * Без trim и без схлопывания пробелов — вызывающие добавляют свои правила.
 * «Ёлка» и «елка» матчатся одинаково во всём приложении.
 */
export const normalizeRussianLower = (value: string): string => value.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');

export const normalizeKey = (s: unknown): string => normalizeRussianLower(String(s || '')).trim().replace(/\s+/g, ' ');

export const safeNumber = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
};

export interface EstimateSectionDefinition {
    id: EstimateCategory;
    label: string;
    description: string;
    icon: string;
    order: number;
    subgroups: readonly EstimateSubgroup[];
    aliases: readonly string[];
    catalogGlobal?: boolean;
}

const STANDARD_SECTION_SUBGROUPS = [EstimateSubgroup.WORKS, EstimateSubgroup.MATERIALS] as const;

// Persisted IDs stay stable. Display order is independent of AI alias priority.
export const ESTIMATE_SECTION_DEFINITIONS: readonly EstimateSectionDefinition[] = [
    { id: EstimateCategory.FOUNDATION, label: 'Фундамент', description: 'Фундамент и основание', icon: '🧱', order: 10, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['фундамент', 'сваи', 'свай', 'плита', 'лента'] },
    { id: EstimateCategory.GRILLAGE, label: 'Ростверк, лаги, полы', description: 'Ростверк, лаги, полы', icon: '🪵', order: 20, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['ростверк', 'лаги', 'полы', 'обвязка'] },
    { id: EstimateCategory.WALLS, label: 'Стены', description: 'Стены и утепление', icon: '🏗️', order: 30, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['стены', 'стена', 'каркас', 'перегород'] },
    { id: EstimateCategory.ROOF, label: 'Кровля/Потолок', description: 'Кровля и потолок', icon: '🏠', order: 40, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['водосточ', 'водосток', 'кровля', 'крыша', 'потолок', 'стропил'] },
    { id: EstimateCategory.WINDOWS, label: 'Окна/Двери', description: 'Окна и двери', icon: '🪟', order: 60, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['окна', 'двери', 'окно', 'дверь'] },
    { id: EstimateCategory.ELECTRICAL, label: 'Электрика', description: 'Электрика', icon: '⚡', order: 70, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['электрика', 'кабель', 'щит', 'розет', 'выключ'] },
    { id: EstimateCategory.LOGISTICS, label: 'Логистика', description: 'Логистика и доставка', icon: '🚚', order: 100, subgroups: [EstimateSubgroup.WORKS, EstimateSubgroup.DELIVERY], aliases: ['логистика', 'доставка', 'транспорт', 'перевоз'] },
    { id: EstimateCategory.GENERAL, label: 'Общая', description: 'Общие работы', icon: '📋', order: 110, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['общая', 'общее', 'прочее'], catalogGlobal: true },
    { id: EstimateCategory.DEMOLITION, label: 'Демонтаж', description: 'Демонтаж', icon: '🔨', order: 50, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['демонтаж', 'разбор', 'снос'] },
    { id: EstimateCategory.SEWERAGE, label: 'Канализация', description: 'Канализация и отведение стоков', icon: '🚰', order: 90, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['канализац', 'сточные воды', 'сточных вод', 'водоотвед', 'септик', 'кнс', 'фанов'] },
    { id: EstimateCategory.WATER_SUPPLY, label: 'Водоснабжение/Сантехника', description: 'Водоснабжение и сантехника', icon: '💧', order: 80, subgroups: STANDARD_SECTION_SUBGROUPS, aliases: ['водоснаб', 'водопровод', 'хвс', 'гвс', 'сантех', 'смесител', 'унитаз'] },
];

export const ESTIMATE_CATEGORIES: EstimateCategory[] = ESTIMATE_SECTION_DEFINITIONS
    .filter(section => !section.catalogGlobal)
    .sort((left, right) => left.order - right.order)
    .map(section => section.id);

export interface DuplicateGroup<T extends { id: string; name: string; price: number }> {
    normalizedKey: string;
    displayName: string;
    items: T[];
}

export function findDuplicates<T extends { id: string; name: string; price: number }>(
    items: T[]
): DuplicateGroup<T>[] {
    const map = new Map<string, T[]>();
    for (const item of items) {
        const key = normalizeKey(item.name);
        const group = map.get(key);
        if (group) {
            group.push(item);
        } else {
            map.set(key, [item]);
        }
    }
    const result: DuplicateGroup<T>[] = [];
    for (const [key, group] of map) {
        if (group.length > 1) {
            result.push({ normalizedKey: key, displayName: group[0].name, items: group });
        }
    }
    return result;
}

export interface SmartWizardParams {
    buildingType: string;
    area: number;
    floors: number;
    foundation: string;
    roof: string;
    insulation: string;
    windowsDoors: string;
    region: string;
    finishLevel: string;
}

export interface AutoAddedSummary {
    category: SectionId;
    count: number;
    description: string;
}

export interface SmartWizardWarning {
    type: 'missing_data' | 'unusual_params' | 'low_confidence';
    message: string;
}

export interface SmartWizardResult {
    items: EstimateItem[];
    autoAddedCount: number;
    needsReviewCount: number;
    autoSummary: AutoAddedSummary[];
    warnings: SmartWizardWarning[];
}
