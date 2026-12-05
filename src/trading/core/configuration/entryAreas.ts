import type { EntryArea } from '../../../models/tradingPlans/tradingPlansModels';

export function entryAreasValidationError(value: unknown): string {
    if (!Array.isArray(value)) return 'must be an array';
    for (const [index, area] of value.entries()) {
        if (!area || typeof area !== 'object') return `[${index}] must be an object`;
        for (const key of ['low', 'high'] as const) {
            if (typeof area[key] !== 'number' || !Number.isFinite(area[key])) return `[${index}] ${key} must be a finite number`;
        }
        if (area.low > area.high) return `[${index}] low must be <= high`;
    }
    return '';
}

export function checkEntryAreas(value: unknown, price: number, isLong: boolean): void {
    const areas = value === undefined ? [] : value;
    const side = isLong ? 'long' : 'short';
    const error = entryAreasValidationError(areas);
    if (error) throw new Error(`invalid ${side} entryAreas: ${error}`);
    if (!Number.isFinite(price) || price <= 0 || !(areas as EntryArea[]).some(area => price >= area.low && price <= area.high)) {
        throw new Error(`${side} entry price ${price} outside configured entryAreas ${JSON.stringify(areas)}`);
    }
}

export function entryAreaOrderPrice(areas: unknown, entry: number, buffered: number, isLong: boolean): number {
    checkEntryAreas(areas, entry, isLong);
    return (areas as EntryArea[]).filter(area => entry >= area.low && entry <= area.high)
        .reduce((result, area) => {
            const candidate = Math.max(area.low, Math.min(area.high, buffered));
            return isLong ? Math.max(result, candidate) : Math.min(result, candidate);
        }, entry);
}

/** Match the native chart projection; keep direction colors distinct for overlapping areas. */
export function entryAreaZones(plan: { long?: { enabled?: boolean; entryAreas?: unknown }; short?: { enabled?: boolean; entryAreas?: unknown } }) {
    const zones: { low: number; high: number; label: string; color: string }[] = [];
    for (const side of ['long', 'short'] as const) {
        const direction = plan[side];
        if (!direction?.enabled || entryAreasValidationError(direction.entryAreas)) continue;
        const seen = new Set<string>();
        for (const area of direction.entryAreas as EntryArea[]) {
            const key = `${area.low}:${area.high}`;
            if (area.high <= 0 || seen.has(key)) continue;
            seen.add(key);
            zones.push({ ...area, label: side === 'long' ? 'Long entry area' : 'Short entry area', color: side === 'long' ? 'green' : 'red' });
        }
    }
    return zones;
}
