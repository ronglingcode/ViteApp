import { checkEntryAreas, entryAreaOrderPrice } from '../trading/core/configuration/entryAreas';
import { getTradingPlans } from '../models/tradingPlans/tradingPlans';
import * as Models from '../models/models';
import * as Firestore from '../firestore';

const direction = (symbol: string, isLong: boolean) => {
    const plan = getTradingPlans(symbol);
    return plan?.symbol === symbol ? (isLong ? plan.long : plan.short) : undefined;
};

export function requireEntryPrice(symbol: string, isLong: boolean, price: number, market = false): number {
    const side = direction(symbol, isLong);
    if (side?.enabled === false) throw new Error(`${isLong ? 'long' : 'short'} entries disabled`);
    if (market) {
        const data = Models.getSymbolData(symbol);
        const quote = isLong ? data.askPrice : data.bidPrice;
        if (Number.isFinite(quote) && quote > 0) price = isLong ? Math.max(price, quote) : Math.min(price, quote);
    }
    checkEntryAreas(side?.entryAreas, price, isLong);
    return price;
}

export function allowedEntryPrice(symbol: string, isLong: boolean, price: number, market: boolean, tags: Models.LogTags): number | undefined {
    try { return requireEntryPrice(symbol, isLong, price, market); }
    catch (error) { Firestore.logError(String(error), tags); return undefined; }
}

export function bufferedEntryPrice(symbol: string, isLong: boolean, entry: number, buffered: number): number {
    requireEntryPrice(symbol, isLong, entry);
    return entryAreaOrderPrice(direction(symbol, isLong)?.entryAreas, entry, buffered, isLong);
}
