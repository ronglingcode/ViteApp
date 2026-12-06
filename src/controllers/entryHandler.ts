import * as EntryAreaRules from './entryAreaRules';
import * as Models from '../models/models';
import * as Helper from '../utils/helper';
import * as Firestore from '../firestore';
import * as OrderFlow from './orderFlow';
import * as TradingState from '../models/tradingState';
import * as TradingPlansModels from '../models/tradingPlans/tradingPlansModels';

import * as Broker from '../api/broker';
import * as Calculator from '../utils/calculator';
import * as SelectedStop from './selectedStop';
import * as TargetExits from './targetExits';


export const getLogTagsForEntryAction = (symbol: string, isLong: boolean, entryType: string) => {
    let action = isLong ? "buy" : "sell";
    let logTags = Models.generateLogTags(symbol, `${symbol}-${entryType}_${action}`);
    return logTags;
};


const getOrderType = (symbol: string, isLong: boolean, shiftKey: boolean, entryPrice: number) => {
    if (shiftKey) {
        return Models.OrderType.MARKET;
    }
    let currentPrice = Models.getCurrentPrice(symbol);
    if ((isLong && entryPrice > currentPrice) ||
        (!isLong && entryPrice < currentPrice)) {
        return Models.OrderType.STOP;
    } else {
        return Models.OrderType.LIMIT;
    }
}

export const entryAfterOpen = (symbol: string, isLong: boolean, shiftKey: boolean,
    secondsSinceMarketOpen: number,
    plan: TradingPlansModels.SingleDirectionPlans) => {
    Firestore.logInfo(`entryAfterOpen for ${symbol}`);
    let tradebooks = Models.getEnabledTradebooksForSingleDirection(symbol, isLong);

    if (tradebooks.length == 1) {
        tradebooks[0].startEntry(shiftKey, false, Models.getDefaultEntryParameters());
    } else {
        Firestore.logError(`multiple tradebooks for ${symbol}, ${tradebooks.length} tradebooks`);
        Firestore.logError(`use button instead`);
        Helper.speak(`use button instead`);
    }
};

export const createEntryLogMessage = (orderType: string, isLong: boolean,
    entryPrice: number, stopOutPrice: number, riskLevel: number,
    allowedSizeMutiplier: number) => {
    let action = isLong ? "buy" : "sell";
    let logMessage = `${action} ${orderType} ${entryPrice},`;
    if ((isLong && riskLevel < stopOutPrice) || (!isLong && riskLevel > stopOutPrice)) {
        logMessage += ` stop: ${stopOutPrice}, risk: ${riskLevel}`;
    } else {
        logMessage += ` stop&risk: ${stopOutPrice},`;
    }
    logMessage += `size: ${allowedSizeMutiplier}`;
    return logMessage;
}

export const breakoutEntryWithoutRules = (symbol: string, isLong: boolean,
    entryPrice: number, stopOutPrice: number, riskLevel: number, logTags: Models.LogTags,
    allowedSizeMutiplier: number, plan: TradingPlansModels.BasePlan,
    tradebookID: string,
    orderIdToReplace: string,
    entryParameters?: Models.TradebookEntryParameters
) => {
    if (TargetExits.targetLocked(symbol, isLong)) { Firestore.logError('Target Override blocks this direction today', logTags); return; }
    entryPrice = Calculator.updateStopPriceFromCurrentQuote(symbol, entryPrice, isLong);
    if (EntryAreaRules.allowedEntryPrice(symbol, isLong, entryPrice, false, logTags) === undefined) return;
    const selected = SelectedStop.prepare(symbol, isLong, entryPrice, logTags);
    if (!selected) return;
    stopOutPrice = riskLevel = selected.price;
    let logMessage = createEntryLogMessage('stop', isLong, entryPrice, stopOutPrice, riskLevel, allowedSizeMutiplier);
    Firestore.logInfo(logMessage, logTags);

    // move stop if having opposite position
    let exitPairs = Models.getExitPairs(symbol);
    if (exitPairs.length > 0 && exitPairs[0].LIMIT?.isBuy == isLong) {
        exitPairs.forEach(pte => {
            Broker.replaceExitPairWithNewPrice(pte, entryPrice, true, !isLong, logTags);
        })
    }

    let oldEntries = Models.getEntryOrdersInSameDirection(symbol, isLong);
    let submitEntryResult = OrderFlow.submitBreakoutOrders(
        symbol, entryPrice, stopOutPrice, riskLevel, isLong, allowedSizeMutiplier,
        plan, tradebookID, logTags, orderIdToReplace, entryParameters);
    if (oldEntries.length > 0) {
        Broker.cancelOrders(oldEntries);
    }
    TradingState.onPlaceBreakoutTrade(symbol, isLong, entryPrice, stopOutPrice, riskLevel, submitEntryResult, allowedSizeMutiplier, plan);
};

export const marketEntryWithoutRules = (symbol: string, isLong: boolean,
    stopOutPrice: number, riskLevel: number, logTags: Models.LogTags,
    allowedSizeMutiplier: number,
    plan: TradingPlansModels.BasePlan,
    tradebookID: string,
    entryParameters?: Models.TradebookEntryParameters
) => {
    if (TargetExits.targetLocked(symbol, isLong)) { Firestore.logError('Target Override blocks this direction today', logTags); return; }
    let viteAppEstimatedEntryPrice = Models.getCurrentPrice(symbol);
    let bookmapEstimatedEntryPrice = entryParameters?.bookmapEstimatedEntryPrice;
    let estimatedEntryPrice = Calculator.selectMarketEntryEstimate(
        viteAppEstimatedEntryPrice, bookmapEstimatedEntryPrice, isLong) ?? viteAppEstimatedEntryPrice;
    const checkedPrice = EntryAreaRules.allowedEntryPrice(symbol, isLong, estimatedEntryPrice, true, logTags);
    if (checkedPrice === undefined) return;
    estimatedEntryPrice = checkedPrice;
    const selected = SelectedStop.prepare(symbol, isLong, estimatedEntryPrice, logTags);
    if (!selected) return;
    stopOutPrice = riskLevel = selected.price;
    let bookmapEstimateText = bookmapEstimatedEntryPrice === undefined
        ? "unavailable"
        : Helper.roundPrice(symbol, bookmapEstimatedEntryPrice);
    Firestore.logInfo(
        `${symbol} market entry estimates: Bookmap ${bookmapEstimateText}, `
        + `ViteApp ${Helper.roundPrice(symbol, viteAppEstimatedEntryPrice)}, `
        + `using ${isLong ? "max" : "min"} ${Helper.roundPrice(symbol, estimatedEntryPrice)}`,
        logTags);
    let logMessage = createEntryLogMessage('market', isLong, estimatedEntryPrice, stopOutPrice, riskLevel, allowedSizeMutiplier);

    Firestore.logInfo(logMessage, logTags);

    // flatten if having opposite position
    let exitPairs = Models.getExitPairs(symbol);
    if (exitPairs.length > 0 && exitPairs[0].LIMIT?.isBuy == isLong) {
        exitPairs.forEach(pte => {
            Broker.instantOutOneExitPair(symbol, !isLong, pte, logTags);
        })
    }

    let oldEntries = Models.getEntryOrdersInSameDirection(symbol, isLong);
    let submitEntryResult = OrderFlow.submitMarketEntryOrders(
        symbol, estimatedEntryPrice, stopOutPrice, riskLevel, isLong, allowedSizeMutiplier,
        plan, tradebookID, logTags, entryParameters
    );
    if (oldEntries.length > 0) {
        Broker.cancelOrders(oldEntries);
    }
    TradingState.onPlaceMarketTrade(symbol, isLong, estimatedEntryPrice, stopOutPrice, riskLevel, submitEntryResult, allowedSizeMutiplier, plan);
};
