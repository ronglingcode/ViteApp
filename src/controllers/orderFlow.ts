import * as Calculator from '../utils/calculator';
import * as EntryAreaRules from './entryAreaRules';
import * as SelectedStop from './selectedStop';
import { fixedSharesFromMethod, FIXED_SHARE_PARTIALS, DEFAULT_ENTRY_PARTIALS } from '../trading/core/algorithms/entrySizing';
import { buyingPowerTargets } from '../trading/core/controllers/workflows';
import * as RiskManager from '../algorithms/riskManager';
import * as TakeProfit from '../algorithms/takeProfit';
import * as Models from '../models/models';
import * as TradingState from '../models/tradingState';
import type * as TradingPlansModels from '../models/tradingPlans/tradingPlansModels';
import * as Broker from '../api/broker';
import * as Config from '../config/config';
import * as Firestore from '../firestore';
import * as Helper from '../utils/helper';
import * as EntryHandler from './entryHandler';
import * as AdjustExitsHandler from './adjustExitsHandler';
import * as CoreTargetExitRules from './coreTargetExitRules';
import * as TradingPlans from '../models/tradingPlans/tradingPlans';
import * as TargetExits from './targetExits';
declare let window: Models.MyWindow;

export const submitAddPartial = async (
    symbol: string, entryPrice: number, stopOutPrice: number, isLong: boolean, quantity: number,
    orderType: Models.OrderType, logTags: Models.LogTags,
) => {
    entryPrice = EntryAreaRules.requireEntryPrice(symbol, isLong, entryPrice, orderType === Models.OrderType.MARKET);
    // use 5R for target because sometimes reload at very close to stop price
    let targetPrice = getTargetPriceForReload(symbol, isLong, entryPrice, stopOutPrice);
    Broker.submitEntryOrderWithBracket(
        symbol, quantity, isLong, orderType,
        entryPrice, targetPrice, stopOutPrice, logTags,
    )
};

const getPartialsCountFromPlan = (plan: TradingPlansModels.BasePlan) => {
    const count = plan.planConfigs?.sizingCount;
    const actual = count && count > 0 ? count : DEFAULT_ENTRY_PARTIALS;
    (plan.planConfigs ??= {}).sizingCount = actual;
    return actual;
}

/**
 * Downgraded entries (lower effective risk multiple) use proportionally fewer
 * exit pairs. Keep the plan in sync so downstream exit rules use the actual count.
 */
const getPartialsCountForEntry = (plan: TradingPlansModels.BasePlan, multiplier: number, logTags: Models.LogTags) => {
    let requestedCount = getPartialsCountFromPlan(plan);
    let count = Math.min(requestedCount, TakeProfit.getPartialsCountForRiskMultiplier(multiplier));
    if (count < requestedCount) {
        Firestore.logError(`entry downgraded to ${multiplier}R, `
            + `exit pairs reduced from ${requestedCount} to ${count}`, logTags);
        (plan.planConfigs ??= {}).sizingCount = count;
    }
    return count;
};

export const submitBreakoutOrders = (
    symbol: string, entryPrice: number, stopOut: number, riskLevel: number, isLong: boolean, multiplier: number,
    plan: TradingPlansModels.BasePlan, tradebookID: string,
    logTags: Models.LogTags,
    orderIdToReplace: string,
    entryParameters?: Models.TradebookEntryParameters
) => {
    Firestore.logInfo("Submitting breakout orders!!! submitBreakoutOrders()", logTags);
    let partialsCount = getPartialsCountFromPlan(plan);
    let orderType = Models.OrderType.STOP;
    let currentPrice = Models.getCurrentPrice(symbol);
    if ((isLong && currentPrice > entryPrice) || (!isLong && currentPrice < entryPrice)) {
        orderType = Models.OrderType.LIMIT;
    }
    const method = entryParameters?.entryMethod;
    const requestedShares = fixedSharesFromMethod(method);
    let fixedQuantity = requestedShares ?? (method ? 0 : Models.getFixedQuantityFromInput(symbol));
    if (requestedShares !== undefined) {
        partialsCount = FIXED_SHARE_PARTIALS;
        (plan.planConfigs ??= {}).sizingCount = partialsCount;
    }
    if (fixedQuantity > 0) {
        Firestore.logInfo(`fix quantity ${fixedQuantity}`, logTags);
        let submitEntryResult = submitEntryOrdersWithFixedQuantity(
            symbol, orderType, isLong,
            entryPrice, stopOut,
            fixedQuantity, tradebookID, logTags, orderIdToReplace,
            entryParameters?.bookmapOrderbook,
            partialsCount, requestedShares !== undefined
        );
        (plan.planConfigs ??= {}).sizingCount = submitEntryResult.profitTargets.length;
        return submitEntryResult;
    } else {
        //Firestore.logInfo(`fixed risk ${multiplier}`, logTags);
        partialsCount = getPartialsCountForEntry(plan, multiplier, logTags);
        let submitEntryResult = submitEntryOrdersWithFixedRisk(
            symbol, orderType, isLong, entryPrice, stopOut, riskLevel, "default quality",
            multiplier, tradebookID, logTags, orderIdToReplace,
            entryParameters?.bookmapOrderbook,
            partialsCount
        );
        Firestore.logDebug(`entry with quantity ${submitEntryResult.totalQuantity}`, logTags);
        (plan.planConfigs ??= {}).sizingCount = submitEntryResult.profitTargets.length;
        return submitEntryResult;
    }
};

export const submitMarketEntryOrders = (
    symbol: string, estimatedEntryPrice: number, stopOutPrice: number, riskLevel: number, isLong: boolean, multiplier: number,
    plan: TradingPlansModels.BasePlan,
    tradebookID: string, logTags: Models.LogTags,
    entryParameters?: Models.TradebookEntryParameters) => {
    Firestore.logInfo("Submitting market orders!!! submitMarketEntryOrders()", logTags);
    let partialsCount = getPartialsCountFromPlan(plan);
    let orderIdToReplace = '';
    const method = entryParameters?.entryMethod;
    const requestedShares = fixedSharesFromMethod(method);
    let fixedQuantity = requestedShares ?? (method ? 0 : Models.getFixedQuantityFromInput(symbol));
    if (requestedShares !== undefined) {
        partialsCount = FIXED_SHARE_PARTIALS;
        (plan.planConfigs ??= {}).sizingCount = partialsCount;
    }
    if (fixedQuantity > 0) {
        let submitEntryResult = submitEntryOrdersWithFixedQuantity(
            symbol, Models.OrderType.MARKET, isLong, estimatedEntryPrice, stopOutPrice,
            fixedQuantity, tradebookID, logTags, orderIdToReplace,
            entryParameters?.bookmapOrderbook,
            partialsCount, requestedShares !== undefined
        );
        (plan.planConfigs ??= {}).sizingCount = submitEntryResult.profitTargets.length;
        return submitEntryResult;
    } else {
        partialsCount = getPartialsCountForEntry(plan, multiplier, logTags);
        let submitEntryResult = submitEntryOrdersWithFixedRisk(
            symbol, Models.OrderType.MARKET, isLong, estimatedEntryPrice,
            stopOutPrice, riskLevel,
            "A", multiplier, tradebookID, logTags, orderIdToReplace,
            entryParameters?.bookmapOrderbook,
            partialsCount
        );
        (plan.planConfigs ??= {}).sizingCount = submitEntryResult.profitTargets.length;
        return submitEntryResult;
    }
}

export const submitEntryOrdersWithFixedRisk = (
    symbol: string, orderType: Models.OrderType, isLong: boolean,
    entryPrice: number, stopOutPrice: number, riskLevel: number, setupQuality: string, multiplier: number,
    tradebookID: string, logTags: Models.LogTags,
    orderIdToReplace: string,
    bookmapOrderbook?: Models.BookmapOrderbookSnapshot,
    partialsCount: number = TakeProfit.BatchCount
) => {
    entryPrice = EntryAreaRules.requireEntryPrice(symbol, isLong, entryPrice, orderType === Models.OrderType.MARKET);
    let isEquity = Config.getProfileSettingsForSymbol(symbol).isEquity;
    let afterSplippage = addSlippage(symbol, isLong, entryPrice, stopOutPrice, isEquity);
    entryPrice = afterSplippage.entryPrice;
    stopOutPrice = afterSplippage.stopOutPrice;

    let totalShares = RiskManager.calculateTotalShares(symbol, entryPrice, riskLevel, setupQuality, multiplier);
    let profitTargets = TakeProfit.getEntryProfitTargets(
        symbol, totalShares, entryPrice, riskLevel, isLong, bookmapOrderbook, logTags, partialsCount);
    let submitResult = submitEntryOrders(symbol, isLong, orderType, entryPrice, stopOutPrice, profitTargets, tradebookID, logTags, orderIdToReplace);
    return submitResult;
};

export const submitEntryOrdersWithFixedQuantity = (
    symbol: string, orderType: Models.OrderType, isLong: boolean,
    entryPrice: number, stopOutPrice: number, quantity: number,
    tradebookID: string, logTags: Models.LogTags,
    orderIdToReplace: string,
    bookmapOrderbook?: Models.BookmapOrderbookSnapshot,
    partialsCount: number = TakeProfit.BatchCount,
    exactQuantity = false
) => {
    entryPrice = EntryAreaRules.requireEntryPrice(symbol, isLong, entryPrice, orderType === Models.OrderType.MARKET);
    let isEquity = Config.getProfileSettingsForSymbol(symbol).isEquity;
    let afterSplippage = addSlippage(symbol, isLong, entryPrice, stopOutPrice, isEquity);
    entryPrice = afterSplippage.entryPrice;
    stopOutPrice = afterSplippage.stopOutPrice;

    let totalShares = quantity;

    let profitTargets = TakeProfit.getEntryProfitTargets(
        symbol, totalShares, entryPrice, stopOutPrice, isLong, bookmapOrderbook, logTags, partialsCount);
    let submitResult = submitEntryOrders(symbol, isLong, orderType, entryPrice, stopOutPrice, profitTargets, tradebookID, logTags, orderIdToReplace, exactQuantity);
    return submitResult;
};

const addSlippage = (symbol: string, isLong: boolean, entryPrice: number, stopOutPrice: number, isEquity: boolean) => {
    const originalEntry = entryPrice;
    if (isEquity) {
        // add 1 cent for slippage
        if (isLong) {
            entryPrice = RiskManager.addCents(entryPrice, 1);
        } else {
            entryPrice = RiskManager.minusCents(entryPrice, 1);
        }
    }
    entryPrice = EntryAreaRules.bufferedEntryPrice(symbol, isLong, originalEntry, entryPrice);
    return {
        "entryPrice": entryPrice,
        "stopOutPrice": stopOutPrice,
    }
}

export const submitEntryOrders = (symbol: string, isLong: boolean,
    orderType: Models.OrderType, entryPrice: number, stopOutPrice: number, profitTargets: Models.ProfitTarget[],
    tradebookID: string,
    logTags: Models.LogTags,
    orderIdToReplace: string, exactQuantity = false) => {

    EntryAreaRules.requireEntryPrice(symbol, isLong, entryPrice, orderType === Models.OrderType.MARKET);
    const allocation = exactQuantity
        ? { targets: profitTargets, totalQuantity: profitTargets.reduce((sum, target) => sum + target.quantity, 0), insufficient: false }
        : buyingPowerTargets(profitTargets, entryPrice, RiskManager.getAvailableBuyingPower());
    profitTargets = allocation.targets;
    const totalQuantity = allocation.totalQuantity;
    const targetCapture = TargetExits.sizeTargetEntry(symbol, isLong, entryPrice, stopOutPrice, totalQuantity, profitTargets);
    if (targetCapture) profitTargets = targetCapture.slots.map(({ target, quantity }) => ({ target, quantity }));
    if (allocation.insufficient) Firestore.logError('Estimated buying power insufficient after half sizing; broker will decide', logTags);
    Broker.submitEntryOrderWithMultipleBrackets(
        symbol, totalQuantity, isLong, orderType, entryPrice, profitTargets, stopOutPrice, logTags,
        orderIdToReplace, targetCapture
    );
    let result: Models.SubmitEntryResult = {
        totalQuantity: totalQuantity,
        profitTargets: profitTargets,
        isSingleOrder: false,
        tradeBookID: tradebookID,
    };
    return result;
}

export const marketOut = async (symbol: string, quantity: number, logTags: Models.LogTags) => {
    let netQuantity = Models.getPositionNetQuantity(symbol);
    let isLong = netQuantity > 0;
    return Broker.submitSingleOrder(symbol, Models.OrderType.MARKET, quantity, 0, !isLong, false, logTags);
}

export const adjustSimpleOrdersWithNewPrice = async (orders: Models.OrderModel[], newPrice: number, logTags: Models.LogTags) => {
    orders.forEach(order => {
        Broker.replaceSimpleOrderWithNewPrice(order, newPrice, logTags);
    });
};
export const adjustExitPairsWithNewPrice = async (symbol: string,
    pairs: Models.ExitPair[], newPrice: number,
    isStopLeg: boolean, positionIsLong: boolean, logTags: Models.LogTags
) => {
    if (isStopLeg) {
        let { newUpdatedPrice } = AdjustExitsHandler.prepareAdjustStopExits(symbol, newPrice, '');
        newPrice = newUpdatedPrice;
    }
    let coreTargetResult = CoreTargetExitRules.checkPriceAdjustment(
        symbol, pairs, newPrice, isStopLeg);
    if (!coreTargetResult.allowed) {
        Firestore.logError(`core target blocked exit adjustment: ${coreTargetResult.reason}`, logTags);
        Helper.speak(`core target blocked ${symbol} exit`);
        return false;
    }
    pairs.forEach(pair => {
        Broker.replaceExitPairWithNewPrice(pair, newPrice, isStopLeg, positionIsLong, logTags);
    })
    return true;
}

export const adjustHalfExitOrdersWithNewPrice = async (symbol: string, newPrice: number,
    pairs: Models.ExitPair[], logTags: Models.LogTags) => {
    let useStopLeg = isStopLeg(symbol, newPrice);
    let positionIsLong = Models.getPositionNetQuantity(symbol) > 0;
    adjustExitPairsWithNewPrice(symbol, pairs, newPrice, useStopLeg, positionIsLong, logTags);

};
export const moveAllStopExitsToNewPrice = async (symbol: string, newPrice: number, logTags: Models.LogTags) => {
    let exitPairs = Models.getExitPairs(symbol);
    let netQuantity = Models.getPositionNetQuantity(symbol);
    let positionIsLong = netQuantity > 0;
    adjustExitPairsWithNewPrice(symbol, exitPairs, newPrice, true, positionIsLong, logTags);
};

export const raiseAllTargetsBelow = async (symbol: string, isLong: boolean, newPrice: number, logTags: Models.LogTags) => {
    let exitPairs = Models.getExitPairs(symbol);
    let allowedPairs: Models.ExitPair[] = [];
    exitPairs.forEach(pair => {
        if (pair.LIMIT && pair.LIMIT.price) {
            let oldPrice = pair.LIMIT.price;
            if ((isLong && newPrice > oldPrice) ||
                (!isLong && newPrice < oldPrice)) {
                allowedPairs.push(pair);
            }
        }
    });

    let netQuantity = Models.getPositionNetQuantity(symbol);
    let positionIsLong = netQuantity > 0;

    adjustExitPairsWithNewPrice(symbol, allowedPairs, newPrice, false, positionIsLong, logTags);
};

export const getHalfExitOrdersPairs = (symbol: string) => {
    let widget = Models.getChartWidget(symbol);
    if (!widget)
        return [];
    let pairs = widget.exitOrderPairs;
    let halfOfPairs = [];
    for (let i = 0; i < pairs.length / 2; i++) {
        halfOfPairs.push(pairs[i]);
    }
    return halfOfPairs;
};
export const isStopLeg = (symbol: string, newPrice: number) => {
    let currentPrice = Models.getCurrentPrice(symbol);
    let netQuantity = Models.getPositionNetQuantity(symbol);
    if (netQuantity == 0) {
        Firestore.logError(`isStopLeg: netQuantity should not be 0`);
        // could be timing issue, try to guess the position by looking at exit pairs
        let exitPairs = Models.getExitPairs(symbol);
        if (exitPairs.length > 0) {
            let firstPair = exitPairs[0];
            if (firstPair.STOP) {
                netQuantity = guessNetQuantityFromExitOrder(firstPair.STOP.isBuy);
            } else if (firstPair.LIMIT) {
                netQuantity = guessNetQuantityFromExitOrder(firstPair.LIMIT.isBuy);
            }
        }
    }
    return (netQuantity > 0 && newPrice < currentPrice) ||
        (netQuantity < 0 && newPrice > currentPrice);
}
export const guessNetQuantityFromExitOrder = (exitIsBuy: boolean) => {
    if (exitIsBuy) {
        return -1;
    } else {
        return 1;
    }
}
export const chooseOrderLeg = (symbol: string, pairs: Models.ExitPair[], newPrice: number) => {
    let chooseStopLeg = isStopLeg(symbol, newPrice);
    let orders: Models.OrderModel[] = [];
    pairs.forEach(pair => {
        if (chooseStopLeg) {
            if (pair.STOP)
                orders.push(pair['STOP']);
        }
        else {
            if (pair.LIMIT)
                orders.push(pair['LIMIT']);
        }
    });
    return orders;
};

export const getTargetPriceForReload = (symbol: string, isLong: boolean,
    entryPrice: number, stopOutPrice: number) => {
    let exitPairs = Models.getExitOrdersPairs(symbol);
    if (exitPairs.length > 0) {
        let targetPrices: number[] = [];
        exitPairs.forEach(pair => {
            if (pair.LIMIT && pair.LIMIT.price) {
                targetPrices.push(pair.LIMIT.price);
            }
        });
        if (isLong) {
            return Math.min(...targetPrices);
        } else {
            return Math.max(...targetPrices);
        }
    } else {
        let risk = Math.abs(entryPrice - stopOutPrice);
        let exitPrice = isLong ? entryPrice + risk : entryPrice - risk;
        return Helper.roundPrice(symbol, exitPrice);
    }
}

export const replaceEntryWithNewStopByCancelAndResubmit = (symbol: string, isLong: boolean,
    entryPrice: number, newStopLoss: number,
    initialSizeMultiplier: number, plan: TradingPlansModels.BasePlan,
    tradebookID: string, logTags: Models.LogTags) => {
    const checked = EntryAreaRules.allowedEntryPrice(symbol, isLong, Calculator.updateStopPriceFromCurrentQuote(symbol, entryPrice, isLong), false, logTags);
    if (checked === undefined) return;
    entryPrice = checked;
    if (!SelectedStop.prepare(symbol, isLong, entryPrice, logTags)) return;
    Firestore.logDebug('update entry orders by cancel and resubmit', logTags);
    Broker.cancelBreakoutEntryOrders(symbol);
    EntryHandler.breakoutEntryWithoutRules(
        symbol, isLong, entryPrice, newStopLoss, newStopLoss, logTags, initialSizeMultiplier, plan, tradebookID, "");
}


export const replaceEntryWithNewStopByReplacement = (symbol: string, isLong: boolean,
    entryPrice: number, newStopLoss: number,
    initialSizeMultiplier: number, plan: TradingPlansModels.BasePlan,
    tradebookID: string, logTags: Models.LogTags) => {
    Firestore.logDebug('update entry orders by replacement', logTags);
    let entryOrders = Models.getEntryOrders(symbol);
    if (entryOrders.length != 1) {
        Firestore.logError(`replaceEntryWithNewStopByReplacement: expected 1 entry order, got ${entryOrders.length}`, logTags);
        return;
    }
    let entryOrder = entryOrders[0];
    EntryHandler.breakoutEntryWithoutRules(
        symbol, isLong, entryPrice, newStopLoss, newStopLoss, logTags, initialSizeMultiplier, plan, tradebookID, entryOrder.orderID);
}

export const submitExitPairs = (symbol: string, profitTargets: Models.ProfitTarget[], stopLoss: number,
    logTags: Models.LogTags) => {
    let netQuantity = Models.getPositionNetQuantity(symbol);
    let positionIsLong = true;
    if (netQuantity > 0) {
        positionIsLong = true;
    } else if (netQuantity < 0) {
        positionIsLong = false;
    } else {
        return;
    }
    let remainingQuantity = Math.abs(netQuantity);
    let i = profitTargets.length - 1;

    while (i >= 0 && remainingQuantity > 0) {
        let pt = profitTargets[i];
        Broker.submitExitOrderWithBroker(
            symbol, pt.quantity, positionIsLong, pt.target, stopLoss, logTags
        )
        remainingQuantity -= pt.quantity;
        i--;
    }
}
export const mytest = () => {
    let symbol = 'VKTX';
    let profitToTargets: Models.ProfitTarget[] = [
        {
            quantity: 1,
            target: 90,
        }
    ];
    let logTags: Models.LogTags = {
        symbol: symbol,
        logSessionName: 'mytest',
    };
    submitExitPairs(symbol, profitToTargets, 400, logTags);
}
