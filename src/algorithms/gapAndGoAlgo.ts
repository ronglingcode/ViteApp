import * as TradingPlansModels from '../models/tradingPlans/tradingPlansModels';
import * as Firestore from '../firestore';
import * as Models from '../models/models';

export const hasAtLeastOneReasonSet = (plan: TradingPlansModels.GapAndGoPlan, symbol: string): boolean => {
    const hasOne =
        !!plan.higherTimeframeSupportReversal ||
        !!plan.recentPullback ||
        !!plan.nearAboveConsolidationRange ||
        !!plan.nearBelowConsolidationRangeTop ||
        !!plan.nearPreviousKeyEventLevel ||
        !!plan.previousInsideDay ||
        !!plan.allTimeHigh;
    if (!hasOne) {
        Firestore.logError(`${symbol} missing one reason set for gap and go plan`);
        return false;
    }
    return true;
};

export const getAllowedReasonToAddPartial = (symbol: string, entryPrice: number): Models.CheckRulesResult => {
    let symbolData = Models.getSymbolData(symbol);
    let premarketHigh = symbolData.premktHigh;
    if (entryPrice >= premarketHigh) {
        return {
            allowed: true,
            reason: "price is above premarket high, allow add",
        };
    }
    return {
        allowed: false,
        reason: "wait for premarket high",
    };
}
