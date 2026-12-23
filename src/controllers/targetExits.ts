import * as Models from '../models/models';
import * as TradingState from '../models/tradingState';
import * as TradingPlans from '../models/tradingPlans/tradingPlans';
import { marketTime } from '../trading/core/marketdata/marketClock.ts';
import { projectTargetCommitment, allowsTargetChange, type TargetCapture } from '../trading/core/controllers/targetCommitment.ts';
import { allocateTargetPartials, structuralTargetsValidationError, type TargetPriceChange } from '../trading/core/controllers/targetPartials.ts';

let history: Record<string, any>[] = [];
export function observeTargetOrders(orders: Record<string, any>[], account: Models.BrokerAccount) {
    history = orders;
    let changed = false;
    for (const [symbol, position] of account.positions) {
        if (!position.netQuantity) continue;
        const isLong = position.netQuantity > 0, capture = activeCapture(symbol, isLong);
        if (!capture || targetLocked(symbol, isLong)) continue;
        const { origins } = projectTargetCommitment(capture, history, account.exitPairs.get(symbol) ?? []);
        if (!origins || JSON.stringify(origins) === JSON.stringify(capture.origins)) continue;
        capture.origins = origins; capture.originsComplete = true;
        const state = TradingState.getBreakoutTradeState(symbol, isLong);
        state.targetCommitment = capture; changed = true;
    }
    if (changed) void TradingState.update();
}

export function targetRows(symbol: string, isLong: boolean) {
    const config = TradingPlans.getTradingPlansWithoutDefault(symbol);
    const direction = isLong ? config?.long : config?.short;
    if (direction && direction.enabled !== false) {
        const error = structuralTargetsValidationError(direction.structuralTargets);
        if (error) throw new Error(`${symbol} ${isLong ? 'long' : 'short'} ${error}`);
    }
    return direction?.structuralTargets ?? [];
}

const lockField = (isLong: boolean) => isLong ? 'targetOverrideLong' : 'targetOverrideShort';
const setKey = (symbol: string, isLong: boolean) => `target-override:${marketTime(Date.now()).date}:${symbol}:${isLong}`;
function browserLock(key: string, write = false): boolean {
    try {
        if (typeof window === 'undefined') return false;
        if (write) window.localStorage.setItem(key, '1');
        return window.localStorage.getItem(key) === '1';
    } catch { return false; }
}
export function targetLocked(symbol: string, isLong: boolean): boolean {
    const saved = TradingState.getSymbolState(symbol)[lockField(isLong)];
    const day = marketTime(Date.now()).date;
    return (saved && marketTime(saved.timestamp).date === day) || browserLock(setKey(symbol, isLong));
}

export function overrideTargets(symbol: string, isLong: boolean, reason?: string) {
    const state = TradingState.getSymbolState(symbol), field = lockField(isLong);
    const previous = state[field];
    state[field] = { timestamp: previous && marketTime(previous.timestamp).date === marketTime(Date.now()).date ? previous.timestamp : Date.now(),
        ...(reason?.trim() ? { reason: reason.trim() } : previous?.reason ? { reason: previous.reason } : {}) };
    browserLock(setKey(symbol, isLong), true);
    void TradingState.update();
}

export function requireTargetEntry(symbol: string, isLong: boolean) {
    if (targetLocked(symbol, isLong)) throw new Error(`Target Override blocks new ${isLong ? 'long' : 'short'} exposure in ${symbol} today`);
}

export function sizeTargetEntry(symbol: string, isLong: boolean, entry: number, stop: number, quantity: number,
    momentum: Models.ProfitTarget[]): TargetCapture | undefined {
    requireTargetEntry(symbol, isLong);
    const net = Models.getPositionNetQuantity(symbol);
    if (net && (net > 0) === isLong) return;
    const rows = targetRows(symbol, isLong);
    if (!rows.length) return;
    const prices = momentum.map(partial => partial.target).filter(price => isLong ? price > entry : price > 0 && price < entry);
    const fallback = Math.round((entry + (isLong ? 1 : -1) * 3 * Math.abs(entry - stop)) * 100) / 100;
    while (prices.length < 10) prices.push(fallback);
    return { rows: structuredClone(rows), slots: allocateTargetPartials(rows, quantity, entry, stop, isLong, prices), isLong, initialStop: stop };
}

// Keep the capture on the symbol as soon as the request starts. The browser's entry
// handler also updates the directional state after launching that request.
export function startTargetEntry(symbol: string, capture: TargetCapture) {
    const state = TradingState.getSymbolState(symbol);
    state[capture.isLong ? 'targetCaptureLong' : 'targetCaptureShort'] = capture;
    void TradingState.update();
}

export function clearTargetEntry(symbol: string, isLong: boolean) {
    const state = TradingState.getSymbolState(symbol);
    const side = isLong ? 'targetCaptureLong' : 'targetCaptureShort';
    delete state[side];
    delete TradingState.getBreakoutTradeState(symbol, isLong).targetCommitment;
    void TradingState.update();
}

export function targetReceipt(symbol: string, capture: TargetCapture | undefined, previous: string, receipt: string) {
    if (!receipt) return;
    if (capture) {
        capture.orderId = receipt;
        TradingState.getBreakoutTradeState(symbol, capture.isLong).targetCommitment = capture;
        startTargetEntry(symbol, capture);
        return;
    }
    if (!previous || previous === receipt) return;
    const active = activeCapture(symbol, Models.getPositionNetQuantity(symbol) > 0);
    if (active) { (active.replacements ??= {})[previous] = receipt; void TradingState.update(); }
}

function activeCapture(symbol: string, isLong: boolean) {
    const state = TradingState.getSymbolState(symbol);
    return state[isLong ? 'targetCaptureLong' : 'targetCaptureShort'] ?? TradingState.getBreakoutTradeState(symbol, isLong).targetCommitment;
}

export function targetPolicy(symbol: string, pairs = Models.getExitPairs(symbol)) {
    const net = Models.getPositionNetQuantity(symbol), isLong = net > 0;
    const capture = net && !targetLocked(symbol, isLong) ? activeCapture(symbol, isLong) : undefined;
    return projectTargetCommitment(capture, history, pairs);
}

export function pairTargetChangeAllowed(symbol: string, pair: Models.ExitPair, price: number, action: TargetPriceChange['action']) {
    return allowsTargetChange(targetPolicy(symbol), pair, Models.getPositionNetQuantity(symbol) > 0, price, action);
}

export function targetMarketPrice(symbol: string, pair: Models.ExitPair, bid: number, ask: number) {
    const policy = targetPolicy(symbol), isLong = Models.getPositionNetQuantity(symbol) > 0;
    const rule = policy.rules.get((pair.LIMIT ?? pair.STOP)?.orderID ?? '');
    if (!policy.active || !rule) return undefined;
    if ('unresolved' in rule || !allowsTargetChange(policy, pair, isLong, isLong ? bid : ask, 'takeProfit')) return null;
    return rule.threshold;
}
