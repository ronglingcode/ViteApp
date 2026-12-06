import { creditOriginalFills, targetPartialPriceAllowed, type OriginalExitFill, type TargetPartial, type TargetPriceChange, type TargetRow } from './targetPartials.ts';

export interface TargetCapture {
    rows: TargetRow[];
    slots: TargetPartial[];
    isLong: boolean;
    initialStop: number;
    orderId?: string;
    replacements?: Record<string, string>;
    origins?: Record<string, number>;
    originsComplete?: boolean;
}
export interface OverrideRecord { timestamp: number; reason?: string }
type Rule = { target: number; threshold: number; mixed?: boolean } | { unresolved: true };
export interface TargetPolicy { active: boolean; rules: Map<string, Rule>; origins?: Record<string, number> }
type RawOrder = Record<string, any>;
type ExitPair = { LIMIT?: { orderID: string; price?: number; quantity: number }; STOP?: { orderID: string; price?: number; quantity: number } };
const orderId = (order: RawOrder | undefined) => String(order?.orderId ?? order?.orderID ?? '');
const children = (order: RawOrder | undefined): RawOrder[] => order?.childOrderStrategies ?? [];
const terminal = new Set(['FILLED', 'CANCELED', 'CANCELLED', 'EXPIRED', 'REPLACED', 'REJECTED']);

function visit(order: RawOrder, callback: (order: RawOrder) => void) {
    callback(order);
    for (const child of children(order)) visit(child, callback);
}

function fills(order: RawOrder): OriginalExitFill[] {
    return (order.orderActivityCollection ?? []).flatMap((activity: RawOrder, activityIndex: number) => {
        if (activity.activityType !== 'EXECUTION' || activity.executionType !== 'FILL') return [];
        return (activity.executionLegs ?? []).map((leg: RawOrder, legIndex: number) => ({
            executionId: `${orderId(order)}:${activityIndex + 1}:${legIndex + 1}`, lot: 'original', price: Number(leg.price), quantity: Number(leg.quantity),
        }));
    });
}

export function projectTargetCommitment(capture: TargetCapture | undefined, history: readonly RawOrder[], pairs: readonly ExitPair[]): TargetPolicy {
    const rules = new Map<string, Rule>();
    if (!capture?.rows.length) return { active: false, rules };
    const orders = new Map<string, RawOrder>();
    for (const order of history) visit(order, item => {
        const id = orderId(item), existing = orders.get(id);
        if (id && (!existing || (item.orderActivityCollection?.length ?? 0) > (existing.orderActivityCollection?.length ?? 0))) orders.set(id, item);
    });
    const root = orders.get(capture.orderId ?? ''), original = new Map<string, number>(Object.entries(capture.origins ?? {})), adds = new Set<string>();
    for (const candidate of history) if (capture.orderId && orderId(candidate) !== capture.orderId && candidate.orderStrategyType === 'TRIGGER') {
        for (const child of children(candidate)) visit(child, item => { if (orderId(item)) adds.add(orderId(item)); });
    }
    const matched = new Set<number>();
    for (const child of children(root)) {
        const known = original.get(orderId(child));
        if (known !== undefined) { matched.add(known); continue; }
        const limit = children(child).find(order => order.orderType === 'LIMIT');
        const quantity = Number(limit?.quantity ?? limit?.orderLegCollection?.[0]?.quantity);
        const index = capture.slots.findIndex((slot, i) => !matched.has(i) && slot.target === Number(limit?.price) && slot.quantity === quantity);
        if (index === -1) continue;
        matched.add(index);
        visit(child, item => { if (orderId(item)) original.set(orderId(item), index); });
    }
    const complete = matched.size === capture.slots.length || capture.originsComplete;
    const origins = complete ? Object.fromEntries(original) : undefined;
    for (const [previous, next] of Object.entries(capture.replacements ?? {})) {
        const slot = original.get(previous);
        if (slot !== undefined) original.set(next, slot);
        else if (adds.has(previous)) adds.add(next);
    }
    const opening = root ? fills(root) : [];
    const quantity = opening.reduce((sum, fill) => sum + fill.quantity, 0);
    const entry = opening.reduce((sum, fill) => sum + fill.price * fill.quantity, 0) / quantity;
    const exits = [...original.keys()].flatMap(id => {
        const order = orders.get(id);
        return order && !children(order).length ? fills(order) : [];
    });
    const finished = root && terminal.has(root.status);
    if (finished && quantity > 0 && exits.reduce((sum, fill) => sum + fill.quantity, 0) >= quantity) return { active: false, rules };
    const credit = Number.isFinite(entry) ? creditOriginalFills(capture.rows, capture.slots, entry, capture.isLong, exits) : [];
    const ready = finished && Number.isFinite(entry) && complete;
    if (ready && credit.every(row => row.remaining === 0)) return { active: false, rules };
    const remaining = credit.map(row => row.remaining), unassigned: string[] = [];
    for (const pair of pairs) {
        const leg = pair.LIMIT ?? pair.STOP;
        if (!leg) continue;
        const stopId = pair.STOP?.orderID ?? '';
        const index = original.get(leg.orderID) ?? original.get(stopId);
        if (index === undefined && (adds.has(leg.orderID) || adds.has(stopId))) continue;
        if (!ready || index === undefined) { rules.set(leg.orderID, { unresolved: true }); continue; }
        const row = capture.slots[index]?.rowIndex;
        if (row === undefined || remaining[row] === 0) { unassigned.push(leg.orderID); continue; }
        rules.set(leg.orderID, { target: capture.rows[row].level, threshold: credit[row].threshold, mixed: remaining[row] < leg.quantity });
        remaining[row] = Math.max(0, remaining[row] - leg.quantity);
    }
    if (remaining.some(value => value > 0)) for (const id of unassigned) rules.set(id, { unresolved: true });
    return { active: true, rules, origins };
}

export function allowsTargetChange(policy: TargetPolicy, pair: ExitPair, isLong: boolean, proposedPrice: number, action: TargetPriceChange['action']): boolean {
    const rule = policy.rules.get((pair.LIMIT ?? pair.STOP)?.orderID ?? '');
    if (!policy.active || !rule) return true;
    if ('unresolved' in rule) return false;
    const currentPrice = (action === 'moveStop' ? pair.STOP : pair.LIMIT)?.price;
    if (currentPrice === undefined) return false;
    if (action === 'moveStop' && pair.LIMIT?.price && (isLong ? proposedPrice >= pair.LIMIT.price : proposedPrice <= pair.LIMIT.price)) return false;
    return targetPartialPriceAllowed({ originalTarget: rule.target, currentPrice, proposedPrice, threshold: rule.threshold, isLong, action });
}
