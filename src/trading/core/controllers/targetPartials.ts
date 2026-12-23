export const ORIGINAL_PARTIALS = 10;
const PROFIT_PROGRESS = 0.85;
const CENT_TOLERANCE = 1e-8;

export interface TargetRow { level: number; partialCount: number }
export interface TargetPartial { quantity: number; target: number; stop: number; rowIndex?: number }
export interface OriginalExitFill { executionId: string; price: number; quantity: number; lot: 'original' | 'add' | 'unknown' }

export function structuralTargetsValidationError(value: unknown): string {
    if (!Array.isArray(value)) return 'structuralTargets must be a list';
    let count = 0;
    for (const [index, row] of value.entries()) {
        if (!row || !Number.isInteger(row.partialCount) || row.partialCount < 1) return `structuralTargets[${index}] needs a positive integer partialCount`;
        if (!Number.isFinite(row.level) || row.level <= 0) return `structuralTargets[${index}] needs a positive level`;
        count += row.partialCount;
        if (count > ORIGINAL_PARTIALS) return 'structuralTargets reserve more than ten partials';
    }
    return '';
}

function favorableTick(price: number, isLong: boolean): number {
    return (isLong ? Math.ceil(price * 100 - CENT_TOLERANCE) : Math.floor(price * 100 + CENT_TOLERANCE)) / 100;
}

export function completionPrice(entry: number, target: number, isLong: boolean): number {
    return favorableTick(entry + PROFIT_PROGRESS * (target - entry), isLong);
}

/** Allocate only the original lot. Later lots keep the existing momentum sizing and stop. */
export function allocateTargetPartials(rows: readonly TargetRow[], quantity: number, entry: number, stop: number,
    isLong: boolean, momentumTargets: readonly number[]): TargetPartial[] {
    const error = structuralTargetsValidationError(rows);
    if (error) throw new Error(error);
    if (!Number.isSafeInteger(quantity) || quantity < ORIGINAL_PARTIALS) throw new Error('Entry needs enough shares for ten partials');
    if (![entry, stop].every(price => Number.isFinite(price) && price > 0) || (isLong ? stop >= entry : stop <= entry)) {
        throw new Error('Invalid original entry or protective stop');
    }
    const base = Math.floor(quantity / ORIGINAL_PARTIALS), remainder = quantity % ORIGINAL_PARTIALS;
    const partials: TargetPartial[] = [];
    for (const [rowIndex, row] of rows.entries()) {
        if (isLong ? row.level <= entry : row.level >= entry) throw new Error(`Target ${rowIndex + 1} is on the wrong side of entry`);
        for (let slot = 0; slot < row.partialCount; slot++) {
            partials.push({ quantity: base, target: favorableTick(row.level, isLong), stop, rowIndex });
        }
    }
    const reservedCount = partials.length;
    for (let slot = reservedCount; slot < ORIGINAL_PARTIALS; slot++) {
        const target = momentumTargets[slot - reservedCount];
        if (!Number.isFinite(target) || target <= 0 || (isLong ? target <= entry : target >= entry)) throw new Error('Missing profitable momentum target');
        partials.push({ quantity: base, target, stop });
    }
    // Give indivisible extra shares to momentum slots first.
    for (let slot = 0; slot < remainder; slot++) partials[(reservedCount + slot) % ORIGINAL_PARTIALS].quantity++;
    return partials;
}

/** Rebuild credit from confirmed fills. A later refresh can safely replay the same executions. */
export function creditOriginalFills(rows: readonly TargetRow[], partials: readonly TargetPartial[], entry: number,
    isLong: boolean, fills: readonly OriginalExitFill[]) {
    const credits = rows.map((row, rowIndex) => ({ rowIndex, threshold: completionPrice(entry, row.level, isLong),
        required: partials.reduce((sum, partial) => sum + (partial.rowIndex === rowIndex ? partial.quantity : 0), 0), credited: 0 }));
    const hardestFirst = [...credits].sort((a, b) => (isLong ? b.threshold - a.threshold : a.threshold - b.threshold) || a.rowIndex - b.rowIndex);
    const seen = new Set<string>();
    for (const fill of fills) {
        if (fill.lot !== 'original' || !fill.executionId || seen.has(fill.executionId) || !Number.isFinite(fill.price)
            || fill.price <= 0 || !Number.isSafeInteger(fill.quantity) || fill.quantity <= 0) continue;
        seen.add(fill.executionId);
        let remaining = fill.quantity;
        for (const row of hardestFirst) {
            if (isLong ? fill.price < row.threshold : fill.price > row.threshold) continue;
            const applied = Math.min(remaining, row.required - row.credited);
            row.credited += applied;
            remaining -= applied;
            if (remaining === 0) break;
        }
    }
    return credits.map(row => ({ ...row, remaining: row.required - row.credited }));
}

export interface TargetPriceChange {
    originalTarget: number; currentPrice: number; proposedPrice: number;
    threshold: number; isLong: boolean; action: 'moveTarget' | 'moveStop' | 'takeProfit';
}

/** Use the price after tick normalization and quote clamping. */
export function targetPartialPriceAllowed(input: TargetPriceChange): boolean {
    const { originalTarget, currentPrice, proposedPrice, threshold, isLong, action } = input;
    if (!Number.isFinite(proposedPrice) || proposedPrice <= 0) return false;
    const direction = isLong ? 1 : -1;
    if (action === 'takeProfit') return direction * (proposedPrice - threshold) >= 0;
    if (action === 'moveTarget') return direction * (proposedPrice - currentPrice) >= 0;
    return direction * (proposedPrice - originalTarget) > 0 && direction * (proposedPrice - currentPrice) > 0;
}

/** Work with stable pair IDs from one broker snapshot. Momentum candidates carry no reserved price rule. */
export function selectTargetBatch(candidates: readonly { pairId: string; reservedChange?: TargetPriceChange }[], half: boolean) {
    const eligible: string[] = [], blocked: string[] = [];
    for (const pair of candidates) {
        (pair.reservedChange && !targetPartialPriceAllowed(pair.reservedChange) ? blocked : eligible).push(pair.pairId);
    }
    return { selected: half ? eligible.slice(0, Math.ceil(eligible.length / 2)) : eligible, blocked };
}
