import { EstimateCategory, EstimateSubgroup, normalizeRussianLower, type EstimateItem } from '../types';
import type { RoofShape } from './houseCalculator';
import { roundMoney } from './estimateActuals';

export type HouseFoundationGeometry =
    | { type: 'slab'; thickness: number }
    | { type: 'strip'; width: number; depth: number; internalLength: number }
    | { type: 'piles'; count: number };

export interface HouseGeometryInput {
    length: number;
    width: number;
    floors: number;
    floorHeight: number;
    partitionLength: number;
    openingsArea: number;
    roofShape: RoofShape;
    roofPitchDegrees: number;
    roofOverhang: number;
    foundation: HouseFoundationGeometry;
}

export interface HouseGeometryResult {
    footprintArea: number;
    totalFloorArea: number;
    externalPerimeter: number;
    grossExternalWallArea: number;
    netExternalWallArea: number;
    partitionArea: number;
    roofProjectionArea: number;
    roofArea: number | null;
    roofGeometrySupported: boolean;
    foundationLength: number | null;
    foundationConcreteVolume: number | null;
    foundationPileCount: number | null;
    warnings: string[];
}

export interface HouseGeometryQuantity {
    quantity: number;
    basis: string;
}

const round = roundMoney;
const finitePositive = (value: number): boolean => Number.isFinite(value) && value > 0;

export function calculateHouseGeometry(input: HouseGeometryInput): HouseGeometryResult {
    if (!finitePositive(input.length) || !finitePositive(input.width) || !Number.isInteger(input.floors) || input.floors < 1 || input.floors > 2) {
        throw new Error('Для геометрического расчёта задайте положительные длину и ширину, этажность — 1 или 2.');
    }
    if (!finitePositive(input.floorHeight) || input.partitionLength < 0 || input.openingsArea < 0 || input.roofOverhang < 0) {
        throw new Error('Высота должна быть больше нуля; перегородки, проёмы и свесы не могут быть отрицательными.');
    }
    if (!Number.isFinite(input.roofPitchDegrees) || input.roofPitchDegrees < 0 || input.roofPitchDegrees >= 75) {
        throw new Error('Уклон кровли должен быть от 0 до 75 градусов.');
    }

    const footprintArea = input.length * input.width;
    const totalFloorArea = footprintArea * input.floors;
    const externalPerimeter = 2 * (input.length + input.width);
    const grossExternalWallArea = externalPerimeter * input.floorHeight * input.floors;
    const warnings: string[] = [];
    const netExternalWallArea = Math.max(0, grossExternalWallArea - input.openingsArea);
    if (input.openingsArea > grossExternalWallArea) warnings.push('Площадь проёмов превышает площадь наружных стен; чистая площадь стен принята равной нулю.');
    const partitionArea = input.partitionLength * input.floorHeight * input.floors;
    const roofProjectionArea = (input.length + input.roofOverhang * 2) * (input.width + input.roofOverhang * 2);
    const roofGeometrySupported = input.roofShape === 'single-slope' || input.roofShape === 'gable' || input.roofShape === 'flat';
    const roofArea = roofGeometrySupported
        ? input.roofShape === 'flat'
            ? roofProjectionArea
            : roofProjectionArea / Math.cos(input.roofPitchDegrees * Math.PI / 180)
        : null;
    if (!roofGeometrySupported) warnings.push('Для выбранной формы крыши точная геометрическая формула пока не настроена; кровля будет оценена по аналогу.');

    let foundationLength: number | null = null;
    let foundationConcreteVolume: number | null = null;
    let foundationPileCount: number | null = null;
    if (input.foundation.type === 'slab') {
        if (!finitePositive(input.foundation.thickness)) throw new Error('Толщина фундаментной плиты должна быть больше нуля.');
        foundationConcreteVolume = footprintArea * input.foundation.thickness;
    } else if (input.foundation.type === 'strip') {
        if (!finitePositive(input.foundation.width) || !finitePositive(input.foundation.depth) || input.foundation.internalLength < 0) {
            throw new Error('Для ленты задайте положительные ширину и глубину; внутренняя длина не может быть отрицательной.');
        }
        foundationLength = externalPerimeter + input.foundation.internalLength;
        foundationConcreteVolume = foundationLength * input.foundation.width * input.foundation.depth;
    } else {
        if (!Number.isSafeInteger(input.foundation.count) || input.foundation.count < 1) throw new Error('Укажите количество свай по проекту: нужно целое число больше нуля.');
        foundationPileCount = input.foundation.count;
    }

    return {
        footprintArea: round(footprintArea),
        totalFloorArea: round(totalFloorArea),
        externalPerimeter: round(externalPerimeter),
        grossExternalWallArea: round(grossExternalWallArea),
        netExternalWallArea: round(netExternalWallArea),
        partitionArea: round(partitionArea),
        roofProjectionArea: round(roofProjectionArea),
        roofArea: roofArea === null ? null : round(roofArea),
        roofGeometrySupported,
        foundationLength: foundationLength === null ? null : round(foundationLength),
        foundationConcreteVolume: foundationConcreteVolume === null ? null : round(foundationConcreteVolume),
        foundationPileCount,
        warnings,
    };
}

const normalizedUnit = (unit: string): string => normalizeRussianLower(unit).replace(/\s+/g, '');
const isSquareUnit = (unit: string): boolean => ['м²', 'м2', 'кв.м', 'кв.м.'].includes(normalizedUnit(unit));
const isCubicUnit = (unit: string): boolean => ['м³', 'м3', 'куб.м', 'куб.м.'].includes(normalizedUnit(unit));
const isLinearUnit = (unit: string): boolean => ['м', 'м.п', 'м.п.', 'п.м', 'п.м.', 'пог.м', 'пог.м.'].includes(normalizedUnit(unit));
const isPieceUnit = (unit: string): boolean => ['шт', 'шт.', 'штука', 'штук'].includes(normalizedUnit(unit));

// Каталог объединяет кровлю с потолком, ростверк с полами. Сначала определяем
// поверхность по названию, не по разделу и не по примечанию прошлого расчёта.
export const isHorizontalSurface = (name: string): boolean =>
    /(?:^|[^а-я])(?:пол(?:а|у|ы|ов|ах|ом)?|потол(?:ок|к[а-я]*)|перекрыти[а-я]*)(?![а-я])/.test(normalizeRussianLower(name));

export function foundationRowType(item: EstimateItem): HouseFoundationGeometry['type'] | 'generic' | null {
    const name = normalizeRussianLower(item.name);
    if (/(?:^|[^а-я])сва(?:я|ю|и|й(?:н[а-я]*)?|ями?|ях)(?![а-я])/.test(name)) return 'piles';
    const concrete = /бетон|заливк/.test(name);
    // У старых смет назначение бетона из «Общей» бывает только в примечании.
    // Упоминание фундамента в произвольном комментарии само по себе не основание.
    const forFoundation = concrete && /^(?:для\s+|на\s+)?фундамент(?:а|ную плиту)?(?![а-я])/.test(normalizeRussianLower(item.note || '').trim());
    const foundation = item.category === EstimateCategory.FOUNDATION || name.includes('фундамент') || forFoundation;
    if (!foundation && !concrete) return null;
    if (/(?:^|[^а-я])плит(?:а|у|ы|е|ой|н[а-я]*)?(?![а-я])/.test(name)) return 'slab';
    if (/(?:^|[^а-я])лент(?:а|у|ы|е|ой|очн[а-я]*)?(?![а-я])/.test(name)) return 'strip';
    return foundation ? 'generic' : null;
}

// Не делим цену за комплект на количество свай и не принимаем аксессуары
// или ставки из факта за цену самой сваи либо её установки.
export function isPricedPileRow(item: EstimateItem): boolean {
    if (foundationRowType(item) !== 'piles' || item.isActualOnly || !isPieceUnit(item.unit)) return false;
    if (![item.price, item.quantity, item.total].every(finitePositive)) return false;
    const name = normalizeRussianLower(item.name).trim();
    const installation = /^(?:монтаж|установка|закручивание|завинчивание|вкручивание|погружение|забивка)\s+/;
    const product = name.replace(installation, '').replace(/^(?:(?:винтов|забивн|буронабивн|железобетонн|стальн|оцинкованн)[а-я]*\s+|жб\s+)+/, '');
    if (item.subgroup === EstimateSubgroup.WORKS) {
        return installation.test(name) && /^сва(?:й|и)(?![а-я])/.test(product);
    }
    if (item.subgroup !== EstimateSubgroup.MATERIALS || installation.test(name) || !/^сва(?:я|и)(?![а-я])/.test(product)) return false;
    const description = (name + ' ' + normalizeRussianLower(item.note || ''))
        .replace(/(?:^|[^а-я])без\s+(?:монтажа|установки)(?![а-я])/g, ' ');
    return !/монтаж|установк|закручив|завинчив|вкручив|погружени|забивк/.test(description);
}

export function resolveHouseGeometryQuantity(item: EstimateItem, geometry: HouseGeometryResult): HouseGeometryQuantity | null {
    const text = normalizeRussianLower(item.name);
    const foundation = foundationRowType(item);
    if (isCubicUnit(item.unit) && foundation && /бетон|заливк/.test(text) && geometry.foundationConcreteVolume !== null) {
        return { quantity: geometry.foundationConcreteVolume, basis: 'объём бетона фундамента' };
    }
    if (isSquareUnit(item.unit) && item.category === EstimateCategory.FOUNDATION) {
        return { quantity: geometry.footprintArea, basis: 'площадь пятна фундамента' };
    }
    if (isLinearUnit(item.unit) && (item.category === EstimateCategory.FOUNDATION || text.includes('фундамент')) && geometry.foundationLength !== null) {
        return { quantity: geometry.foundationLength, basis: 'длина фундаментной ленты' };
    }
    if (geometry.foundationPileCount !== null && isPricedPileRow(item)) {
        return { quantity: geometry.foundationPileCount, basis: 'количество свай' };
    }
    if (isSquareUnit(item.unit) && isHorizontalSurface(item.name)) {
        return { quantity: geometry.totalFloorArea, basis: 'суммарная площадь этажей' };
    }
    if (isSquareUnit(item.unit) && (item.category === EstimateCategory.ROOF || text.includes('кровл') || text.includes('крыш') || text.includes('стропил')) && geometry.roofArea !== null) {
        return { quantity: geometry.roofArea, basis: 'площадь кровли с учётом уклона и свесов' };
    }
    if (isSquareUnit(item.unit) && (text.includes('перегород') || text.includes('внутренн') && text.includes('стен'))) {
        return { quantity: geometry.partitionArea, basis: 'площадь внутренних перегородок' };
    }
    if (isSquareUnit(item.unit) && (text.includes('стен') || text.includes('фасад') || text.includes('утепл'))) {
        return { quantity: geometry.netExternalWallArea, basis: 'чистая площадь наружных стен' };
    }
    if (isLinearUnit(item.unit) && (text.includes('стен') || text.includes('обвяз') || text.includes('периметр'))) {
        return { quantity: geometry.externalPerimeter, basis: 'наружный периметр дома' };
    }
    return null;
}
