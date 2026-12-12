import type { EntryArea } from '../../../models/tradingPlans/tradingPlansModels';

export function entryAreasValidationError(value: unknown): string {
    if (!Array.isArray(value)) return 'must be an array';
    for (const [index, area] of value.entries()) {
        if (!area || typeof area !== 'object' || Array.isArray(area)) return `[${index}] must be an object`;
        if (!('low' in area) && !('high' in area)) return `[${index}] needs at least one bound`;
        for (const key of ['low', 'high'] as const) {
            if (key in area && (typeof area[key] !== 'number' || !Number.isFinite(area[key]))) return `[${index}] ${key} must be a finite number`;
        }
        if (area.low !== undefined && area.high !== undefined && area.low > area.high) return `[${index}] low must be <= high`;
    }
    return '';
}

function contains(area: EntryArea, price: number): boolean {
    return (area.low === undefined || price >= area.low) && (area.high === undefined || price <= area.high);
}

export function checkEntryAreas(value: unknown, price: number, isLong: boolean): void {
    const areas = value === undefined ? [] : value;
    const side = isLong ? 'long' : 'short';
    const error = entryAreasValidationError(areas);
    if (error) throw new Error(`invalid ${side} entryAreas: ${error}`);
    if (!Number.isFinite(price) || price <= 0 || !(areas as EntryArea[]).some(area => contains(area, price))) {
        throw new Error(`${side} entry price ${price} outside configured entryAreas ${JSON.stringify(areas)}`);
    }
}

export function entryAreaOrderPrice(areas: unknown, entry: number, buffered: number, isLong: boolean): number {
    checkEntryAreas(areas, entry, isLong);
    return (areas as EntryArea[]).filter(area => contains(area, entry))
        .reduce((result, area) => {
            const candidate = Math.max(area.low ?? -Infinity, Math.min(area.high ?? Infinity, buffered));
            return isLong ? Math.max(result, candidate) : Math.min(result, candidate);
        }, entry);
}

/** Preserve omitted bounds on the wire; Bookmap shades to the corresponding chart edge. */
export function entryAreaZones(plan: { long?: { enabled?: boolean; entryAreas?: unknown }; short?: { enabled?: boolean; entryAreas?: unknown } }) {
    const zones: (EntryArea & { label: string; color: string })[] = [];
    for (const side of ['long', 'short'] as const) {
        const direction = plan[side];
        if (!direction?.enabled || entryAreasValidationError(direction.entryAreas)) continue;
        const seen = new Set<string>();
        for (const area of direction.entryAreas as EntryArea[]) {
            const key = `${area.low}:${area.high}`;
            if ((area.high ?? Infinity) <= 0 || seen.has(key)) continue;
            seen.add(key);
            zones.push({ ...area, label: side === 'long' ? 'Long entry area' : 'Short entry area', color: side === 'long' ? 'green' : 'red' });
        }
    }
    return zones;
}
