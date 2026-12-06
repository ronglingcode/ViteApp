import * as SelectedStop from '../controllers/selectedStop';
import { executionScript, executionBubbleScript, aggregateExecutionBubbles } from '../trading/core/account/executionExports.ts';
import { groupTradeExecutions } from '../trading/core/account/tradeLedger.ts';
import { toCoreFill, toBrowserFill } from '../trading/adapters/browserAccount.ts';
import * as schwabApi from './schwab/api';
import * as config from '../config/config'
import * as Models from '../models/models';
import * as Firestore from '../firestore';
import * as Chart from '../ui/chart';
import * as RiskManager from '../algorithms/riskManager';
import * as Helper from '../utils/helper';

declare let window: Models.MyWindow;

export const getBrokerApi = () => {
    return schwabApi;
}
export const refreshAccessToken = async () => {
    let brokerName = config.getProfileSettings().brokerName;
    console.log(`brokerName ${brokerName}`);
    if (brokerName == 'Schwab') {
        let accessToken = await schwabApi.refreshAccessToken();
        window.HybridApp.Secrets.schwab.accessToken = accessToken;
    }
    return true;
};
/**
 * submit an entry order with a bracket order to the broker
 */
export const test1 = () => {
    let symbol = 'AAPL';
    let entryPrice = 0;
    let stopPrice = 0;
    let limitPrice = 0;
    schwabApi.entryWithBracket(symbol, 1, true, Models.OrderType.MARKET, entryPrice, limitPrice, stopPrice, {});
}
/**
 * instant out the pair and keep checking its status
 */
export const test2 = () => {

}

let lastAccountSyncTime: Date = new Date();

const emitBookmapActionLog = (symbol: string, message: string) => {
    window.dispatchEvent(new CustomEvent('tradingscripts:bookmap-action-log', {
        detail: { symbol, message },
    }));
};

const formatOrderPrice = (orderType: Models.OrderType, price: number) => {
    return orderType == Models.OrderType.MARKET || price <= 0 ? 'MKT' : `$${price}`;
};

const logUnsupportedBroker = (brokerName: string, action: string, logTags: Models.LogTags = {}) => {
    Firestore.logError(`${action} not supported for broker ${brokerName}`, logTags);
};

const createExecutionKey = (execution: Models.OrderExecution) => {
    return [
        execution.symbol,
        execution.time?.getTime?.() ?? 0,
        execution.price,
        execution.quantity,
        execution.isBuy,
        execution.positionEffectIsOpen,
    ].join('|');
};

const snapshotOrderExecutionKeys = () => {
    let cache = window.HybridApp.AccountCache;
    if (!cache) {
        return undefined;
    }
    let keys = new Map<string, Set<string>>();
    cache.orderExecutions.forEach((executions, symbol) => {
        keys.set(symbol, new Set(executions.map(createExecutionKey)));
    });
    return keys;
};

const emitNewOrderFills = (previousKeys: Map<string, Set<string>> | undefined) => {
    if (!previousKeys || !window.HybridApp.AccountCache) {
        return;
    }
    window.HybridApp.AccountCache.orderExecutions.forEach((executions, symbol) => {
        let previousSymbolKeys = previousKeys.get(symbol) ?? new Set<string>();
        executions.forEach(execution => {
            if (!previousSymbolKeys.has(createExecutionKey(execution))) {
                emitBookmapActionLog(symbol, `Filled ${execution.quantity} @ $${execution.price}`);
            }
        });
    });
};

export const UpdateAccountUIWithDelay = (source: string) => {
    let now = new Date();
    if (now > lastAccountSyncTime) {
        lastAccountSyncTime = new Date(now.getTime() + 900);
        console.log(`sync account with delay`);
        setTimeout(() => {
            Chart.updateAccountUIStatus(`update account ui with delay ${source}`);
        }, 500);
        setTimeout(() => {
            Chart.updateAccountUIStatus(`update account ui with delay ${source}`);
        }, 1000);
    } else {
        console.log(`sync account saved`);
    }
}
export const onOrderEvent = () => {
    // Helper.playOrderSubmissionSound();
    UpdateAccountUIWithDelay('onOrderEvent');
}

/* #region Submit Orders */
const submitEntryOrderWithBracketCore = (
    symbol: string, quantity: number, isLong: boolean, orderType: Models.OrderType,
    entryPrice: number, limitPrice: number, stopPrice: number, logTags: Models.LogTags) => {
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.entryWithBracket(
            symbol, quantity, isLong, orderType, entryPrice, limitPrice, stopPrice, logTags
        );
    } else {
        logUnsupportedBroker(brokerName, 'submitEntryOrderWithBracket', logTags);
    }
};
export const submitEntryOrderWithBracket = (
    symbol: string, quantity: number, isLong: boolean, orderType: Models.OrderType,
    entryPrice: number, limitPrice: number, stopPrice: number, logTags: Models.LogTags) => {
    if (!SelectedStop.authorize(symbol, isLong, entryPrice, stopPrice, logTags)) return;
    emitBookmapActionLog(symbol, `Submit ${isLong ? 'long' : 'short'} ${quantity} ${formatOrderPrice(orderType, entryPrice)}`);
    submitEntryOrderWithBracketCore(
        symbol, quantity, isLong, orderType, entryPrice, limitPrice, stopPrice, logTags
    );
    onOrderEvent();
};
export const submitEntryOrderWithMultipleBrackets = (
    symbol: string, quantity: number, isLong: boolean, orderType: Models.OrderType,
    entryPrice: number, profitTargets: Models.ProfitTarget[], stopPrice: number, logTags: Models.LogTags,
    orderIdToReplace: string, targetCapture?: import('../trading/core/controllers/targetCommitment').TargetCapture) => {
    if (!SelectedStop.authorize(symbol, isLong, entryPrice, stopPrice, logTags)) return;
    emitBookmapActionLog(symbol, `Submit ${isLong ? 'long' : 'short'} ${quantity} ${formatOrderPrice(orderType, entryPrice)}`);
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.entryWithMultipleBrackets(
            symbol, quantity, isLong, orderType, entryPrice, profitTargets, stopPrice, logTags,
            orderIdToReplace, targetCapture
        );
    } else {
        logUnsupportedBroker(brokerName, 'submitEntryOrderWithMultipleBrackets', logTags);
    }
    onOrderEvent();
}
export const submitExitOrderWithBroker = (
    symbol: string, quantity: number, positionIsLong: boolean,
    targetPrice: number, stopLossPrice: number, logTags: Models.LogTags) => {
    emitBookmapActionLog(symbol, `Submit exit ${quantity} T $${targetPrice} S $${stopLossPrice}`);
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.exitWithBracket(
            symbol, quantity, positionIsLong, targetPrice, stopLossPrice, logTags
        );
    } else {
        logUnsupportedBroker(brokerName, 'submitExitOrderWithBroker', logTags);
    }
    onOrderEvent();
};

export const submitSingleOrder = async (symbol: string, orderType: Models.OrderType, quantity: number, price: number,
    isLong: boolean, positionEffectIsOpen: boolean, logTags: Models.LogTags, emitActionLog = true, safetyClose = false) => {
    if (emitActionLog) {
        emitBookmapActionLog(symbol, `Submit ${isLong ? 'buy' : 'sell'} ${quantity} ${formatOrderPrice(orderType, price)}`);
    }
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.submitSingleOrder(
            symbol, orderType, quantity, price, isLong, positionEffectIsOpen, logTags, safetyClose,
        );
    } else {
        logUnsupportedBroker(brokerName, 'submitSingleOrder', logTags);
    }
    onOrderEvent();
}
export const submitPremarketOrder = async (symbol: string, quantity: number, price: number,
    isLong: boolean, positionEffectIsOpen: boolean, logTags: Models.LogTags) => {
    emitBookmapActionLog(symbol, `Submit premarket ${isLong ? 'buy' : 'sell'} ${quantity} $${price}`);
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.submitPremarketOrder(
            symbol, quantity, price, isLong, positionEffectIsOpen, logTags,
        );
    } else {
        Firestore.logError(`premarket trading not supported for other brokers`, logTags);
    }
    onOrderEvent();
}
/* #endregion */
/* #region Cancel Orders */
export const cancelExitOrders = async (symbol: string) => {
    let cache = window.HybridApp.AccountCache;
    let exits = Models.getExitOrderIds(symbol, cache);
    cancelOrders(exits);
};

export const cancelAllEntryOrders = async (symbol: string) => {
    let orders = Models.getEntryOrders(symbol);
    let orderIds: string[] = [];
    orders.forEach(order => {
        orderIds.push(order.orderID);
    });
    cancelOrders(orderIds);
};
export const cancelBreakoutEntryOrders = async (symbol: string) => {
    let orderIds = Models.getBreakoutEntryOrderIds(symbol, window.HybridApp.AccountCache);
    cancelOrders(orderIds);
};
export const cancelOneSideEntryOrders = async (symbol: string, isLong: boolean) => {
    let entries = Models.getEntryOrders(symbol);
    let orderIds: string[] = [];
    for (let i = 0; i < entries.length; i++) {
        if (entries[i].isBuy == isLong) {
            orderIds.push(entries[i].orderID);
        }
    }
    cancelOrders(orderIds);
}
export const cancelOrders = async (orderIds: string[]) => {
    let brokerName = config.getProfileSettings().brokerName;
    if (!orderIds || orderIds.length == 0) {
        return;
    }
    if (brokerName == 'Schwab') {
        schwabApi.cancelOrders(orderIds);
    } else {
        logUnsupportedBroker(brokerName, 'cancelOrders');
    }
    onOrderEvent();
};
/* #endregion */
/* #region Replace Orders */
export const replaceWithMarketOrder = async (order: Models.OrderModel, logTags: Models.LogTags) => {
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.replaceSingleOrderWithMarketOrder(order, logTags);
    } else {
        Firestore.logError(`replaceWithMarketOrder not implemented`);
    }
    onOrderEvent();
};
export const replaceSimpleOrderWithNewPrice = async (order: Models.OrderModel, newPrice: number, logTags: Models.LogTags) => {
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.replaceSingleOrderWithNewPrice(order, newPrice, logTags);
    } else {
        logUnsupportedBroker(brokerName, 'replaceSimpleOrderWithNewPrice', logTags);
    }
    onOrderEvent();
};
export const replaceExitPairWithNewPrice = async (
    pair: Models.ExitPair, newPrice: number,
    isStopLeg: boolean, positionIsLong: boolean, logTags: Models.LogTags) => {
    emitBookmapActionLog(pair.symbol, `Adjust ${isStopLeg ? 'stop' : 'target'} @ $${newPrice}`);
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        //schwabApi.cancelAndReplaceExitPairWithNewPrice(pair, newPrice, isStopLeg, positionIsLong, logTags);
        schwabApi.replaceExitPairDirectlyWithNewPrice(pair, newPrice, isStopLeg, positionIsLong, logTags);
    } else {
        logUnsupportedBroker(brokerName, 'replaceExitPairWithNewPrice', logTags);
    }
    onOrderEvent();
}
/**
 * @returns the number of quantity in either leg of exit pairs
 */
export const instantOutOneExitPair = (
    symbol: string, positionIsLong: boolean,
    pair: Models.ExitPair, logTags: Models.LogTags, emitActionLog = true, safetyClose = false) => {
    let quantity = 0;
    if (pair.LIMIT) {
        quantity = pair.LIMIT.quantity;
    } else if (pair.STOP) {
        quantity = pair.STOP.quantity;
    } else {
        Firestore.logError(`missing both legs in exit pair`, logTags);
        return 0;
    }
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == 'Schwab') {
        schwabApi.replaceExitPairWithOneMarketOrderLeg(symbol, positionIsLong, pair, logTags, safetyClose);
        //schwabApi.cancelAndReplaceWithMarketOrder(symbol, positionIsLong, pair, logTags);
    } else {
        logUnsupportedBroker(brokerName, 'instantOutOneExitPair', logTags);
    }
    if (emitActionLog) {
        emitBookmapActionLog(symbol, `Submit market out ${quantity}`);
    }
    return quantity;
};
/* #endregion */

export const syncAccount = async (source: string) => {
    console.log(`sync account from ${source}`);
    let previousExecutionKeys = snapshotOrderExecutionKeys();
    let brokerName = config.getProfileSettings().brokerName;
    //console.log(brokerName);
    if (brokerName == 'Schwab') {
        let result = await schwabApi.getAccountInfo();
        if (!result) {
            Firestore.logError('cannot sync schwab account');
        }
    } else {
        logUnsupportedBroker(brokerName, 'syncAccount');
    }
    let account = rebuildBrokerAccount();
    emitNewOrderFills(previousExecutionKeys);
    return account;
};

export const rebuildBrokerAccount = () => {
    if (!window.HybridApp.AccountCache)
        return;
    let tradesCount = 0;
    let nonBreakevenTradesCount = 0;
    let realizedPnL = 0;
    //console.log('rebuild account')
    //console.log(window.HybridApp.AccountCache.orderExecutions)
    window.HybridApp.AccountCache.orderExecutions.forEach((executions, symbol) => {
        let trades = getTradeExecutions(symbol, executions);
        tradesCount += trades.length;
        trades.forEach(trade => {
            realizedPnL += trade.realizedPnL;
            if (!RiskManager.isBreakeven(trade.realizedPnL)) {
                nonBreakevenTradesCount++;
            }
        });
        window.HybridApp.AccountCache?.trades.set(symbol, trades);
    });
    window.HybridApp.AccountCache.tradesCount = tradesCount;
    window.HybridApp.AccountCache.nonBreakevenTradesCount = nonBreakevenTradesCount;
    window.HybridApp.AccountCache.realizedPnL = realizedPnL;
    return window.HybridApp.AccountCache;
};


/*
Sample output:
AddChartBubble(GetSymbol() == "NVD" and time == 60, 903.33, "+85", GlobalColor("BubbleGreen"), 0);
*/
export const generateExecutionScript = (showDetails: boolean) => {
    console.log(executionScript(Models.getAllOrderExecutions(undefined).map(toCoreFill), showDetails));
};

export const generateExecutionScriptForOrderExecutions = (oes: Models.OrderExecution[]) =>
    executionBubbleScript(oes.map(toCoreFill));

const positionEffectIsOpen = (isBuy: boolean, currentNetQuantity: number) => {
    if (currentNetQuantity == 0)
        return true;
    else if (currentNetQuantity > 0)
        return isBuy;
    else
        return !isBuy;
}

export const getTradeExecutions = (symbol: string, executions: Models.OrderExecution[]): Models.TradeExecution[] =>
    groupTradeExecutions(symbol, executions.map(toCoreFill)).map(trade => ({
        ...trade, entries: trade.entries.map(toBrowserFill), exits: trade.exits.map(toBrowserFill),
    }));

const aggregateEntriesExecutions = (executions: Models.OrderExecution[]) => {
    let entriesMap = new Map<number, Models.OrderExecution[]>();
    let results: Models.OrderExecution[] = [];
    executions.forEach(execution => {
        let mapKey = execution.tradingViewTime; // execution.tradingViewTime;
        let mapValue = entriesMap.get(mapKey);
        if (!mapValue) {
            entriesMap.set(mapKey, [execution]);
        } else {
            mapValue.push(execution);
            entriesMap.set(mapKey, mapValue);
        }
    });

    entriesMap.forEach((value, key) => {
        results.push(aggregateExecutions(value));
    });
    results.sort((a, b) => (a.time > b.time ? 1 : -1));
    return results;
};
export const aggregateExecutionsPerMinutePerSidePerPrice = (executions: Models.OrderExecution[]) =>
    aggregateExecutionBubbles(executions.map(toCoreFill), true).map(toBrowserFill);
export const aggregateExecutionsPerMinutePerSide = (executions: Models.OrderExecution[]) =>
    aggregateExecutionBubbles(executions.map(toCoreFill), false).map(toBrowserFill);
export const aggregateExecutions = (executions: Models.OrderExecution[]) => {
    let totalAmount = 0;
    let totalQuantity = 0;
    for (let i = 0; i < executions.length; i++) {
        let element = executions[i];
        totalQuantity += element.quantity;
        totalAmount += (element.quantity * element.price);
    }
    let newPrice = totalAmount / totalQuantity;
    let newExecution = {
        ...executions[0]
    };
    newExecution.price = newPrice;
    newExecution.roundedPrice = Helper.roundPrice(newExecution.symbol, newPrice);
    newExecution.quantity = totalQuantity;
    return newExecution;
};
const getRealizedPnL = (trade: Models.TradeExecution) => {
    let totalQuantity = 0;
    let totalAmount = 0;
    trade.entries.forEach(entry => {
        totalQuantity += entry.quantity;
        totalAmount += (entry.quantity * entry.price);
    });
    let pnl = 0;
    let averagePrice = totalAmount / totalQuantity;
    trade.exits.forEach(exit => {
        let gain = exit.price - averagePrice;
        if (exit.isBuy) {
            gain = averagePrice - exit.price;
        }
        pnl += (gain * exit.quantity);
    });
    return pnl;
}

const isTradeClosed = (trade: Models.TradeExecution) => {
    let entryQuantity = 0;
    let exitQuantity = 0;
    trade.entries.forEach(entry => {
        entryQuantity += entry.quantity;
    });
    trade.exits.forEach(exit => {
        exitQuantity += exit.quantity;
    });
    return entryQuantity == exitQuantity;
}
export const marketOutExitPairsButOne = async (symbol: string, netQuantity: number, logTags: Models.LogTags) => {
    let exitPairs = Models.getExitPairs(symbol);
    if (exitPairs.length < 2) {
        Firestore.logError(`need at 2 partials, having ${exitPairs.length}`, logTags);
        return;
    }
    let exitIsBuyOrder = netQuantity > 0 ? false : true;
    let pairs = [];
    for (let i = 0; i < exitPairs.length - 1; i++) {
        pairs.push(exitPairs[i]);
    }
    let toCancel: string[] = [];
    let quantity = 0;
    pairs.forEach(pte => {
        if (pte.LIMIT) {
            toCancel.push(pte.LIMIT.orderID);
            quantity += pte.LIMIT.quantity;
        } else if (pte.STOP) {
            toCancel.push(pte.STOP.orderID);
            quantity += pte.STOP.quantity;
        }
    });
    cancelOrders(toCancel);
    setTimeout(() => {
        submitSingleOrder(symbol, Models.OrderType.MARKET, quantity, 0, exitIsBuyOrder, false, logTags);
    }, 750);
    return true;
}
export const flattenPosition = async (symbol: string, netQuantity: number, logTags: Models.LogTags, safetyClose = false) => {
    let remainingQuantity = Math.abs(netQuantity);
    let originalQuantity = remainingQuantity;
    // market out exit orders
    let exitPairs = Models.getExitPairs(symbol);
    let exitIsBuyOrder = netQuantity > 0 ? false : true;
    let brokerName = config.getProfileSettings().brokerName;
    if (brokerName == "Schwab") {
        exitPairs.forEach(pte => {
            let q = instantOutOneExitPair(symbol, netQuantity > 0, pte, logTags, false, safetyClose);
            remainingQuantity -= q;
        });
        // market out leftover shares
        if (remainingQuantity > 0) {
            console.log(`remaining q: ${remainingQuantity}`);
            submitSingleOrder(symbol, Models.OrderType.MARKET, remainingQuantity, 0, exitIsBuyOrder, false, logTags, false, safetyClose);
        }
    } else {
        let toCancel: string[] = [];
        exitPairs.forEach(pte => {
            if (pte.LIMIT) {
                toCancel.push(pte.LIMIT.orderID);
            } else if (pte.STOP) {
                toCancel.push(pte.STOP.orderID);
            }
        });
        cancelOrders(toCancel);
        setTimeout(() => {
            submitSingleOrder(symbol, Models.OrderType.MARKET, remainingQuantity, 0, exitIsBuyOrder, false, logTags, false);
        }, 750);
    }
    emitBookmapActionLog(symbol, `Flatten qty ${originalQuantity} (${exitPairs.length} pairs)`);
    return true;
};
