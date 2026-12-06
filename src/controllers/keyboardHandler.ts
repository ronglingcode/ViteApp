import * as SelectedStop from './selectedStop';
import * as Models from '../models/models';
import * as TradingState from '../models/tradingState';
import * as Helper from '../utils/helper';
import * as Chart from '../ui/chart';
import * as Handler from './handler';
import * as EntryHandler from './entryHandler';
import * as Broker from '../api/broker';
import * as Firestore from '../firestore';
import * as TradingPlans from '../models/tradingPlans/tradingPlans';
import * as TargetExits from './targetExits';

export const handleKeyPressed = (
    code: string,
    shiftKey: boolean,
    symbolOverride?: string,
    priceOverride?: number,
    source?: string,
) => {
    let uiState = Models.getUIState();
    let symbol = symbolOverride || uiState.activeSymbol;

    if (!symbol) {
        console.log("no active symbol, skip");
        return;
    }
    let sourcePrice = getValidSourcePrice(symbol, priceOverride);
    //console.log(keyboardEvent);
    let secondsSinceMarketOpen = Helper.getSecondsSinceMarketOpen(Helper.getCurrentMarketTime());
    console.log(code);
    let codeIsUsed = true;
    let symbolState = TradingState.getSymbolState(symbol);
    let netQuantity = Models.getPositionNetQuantity(symbol);

    if (code === "KeyB" || code === "KeyS") {
        let isLong = code === 'KeyB';
        handleEntry(symbol, isLong, secondsSinceMarketOpen, shiftKey);
    } else if (code === 'Space') {
        Chart.clearPriceLines(symbol);
    } else if (code === "KeyC") {
        SelectedStop.selection.clear();
        // shift + c or just c: cancel breakout entry orders
        Handler.cancelKeyPressed(symbol);
        Firestore.logInfo("cancel new entries for " + symbol);
    } else if (code === "KeyF") {
        Handler.flattenPostionKeyPressed(symbol);
    } else if (["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"].includes(code)) {
        if (sourcePrice !== undefined) {
            Handler.numberKeyPressedAtPrice(symbol, code, sourcePrice, false);
        } else {
            Handler.numberKeyPressed(symbol, code, false);
        }
    } else if (["Numpad1", "Numpad2", "Numpad3", "Numpad4", "Numpad5", "Numpad6", "Numpad7", "Numpad8", "Numpad9", "Numpad0"].includes(code)) {
        Handler.numberPadPressed(symbol, code);
    } else if (code == 'KeyM') {
        Handler.numberPadPressed(symbol, "Numpad1");
    } else if (code === 'KeyT' || code === 'KeyG' || code === 'KeyH') {
        if (sourcePrice !== undefined) {
            Handler.adjustBatchExitsAtPrice(symbol, code, shiftKey, sourcePrice);
        } else {
            Handler.adjustBatchExits(symbol, code, shiftKey);
        }
    }
    else if (code === 'KeyW') {
        Handler.swapPositionKeyPressed(symbol);
    } else if (code === 'KeyA') {
        Handler.reloadPartialPressed(symbol, shiftKey, sourcePrice);
    } else if (code === 'KeyR') {
        Handler.setRiskLevel(symbol);
    } else if (code === 'KeyE') {
        // https://sunrisetrading.atlassian.net/browse/TPS-394
        Firestore.logError(`disabled move stop to breakeven`);
        //let isLong = netQuantity > 0;
        //Handler.moveToInitialEntry(symbol, isLong);
    } else if (code === 'KeyZ') {
        Handler.setCustomStopLoss(symbol, sourcePrice);
    } else if (code === 'KeyU') {
        if (!shiftKey) Handler.overrideTargetExits(symbol);
        else {
            const sides = [true, false].filter(isLong => TargetExits.targetLocked(symbol, isLong));
            let side = netQuantity !== 0 && sides.includes(netQuantity > 0) ? netQuantity > 0 : sides.length === 1 ? sides[0] : undefined;
            if (side === undefined && sides.length === 2) {
                const choice = window.prompt(`Which ${symbol} override is this reason for? Enter long or short.`)?.trim().toLowerCase();
                if (choice === 'long' || choice === 'short') side = choice === 'long';
            }
            if (side !== undefined && sides.includes(side)) {
                const reason = window.prompt(`Target Override reason for ${symbol} ${side ? 'long' : 'short'}`);
                if (reason?.trim()) Handler.overrideTargetExits(symbol, reason, side);
            }
        }
    }
    else {
        codeIsUsed = false;
    }

    if (codeIsUsed) {
        let hasShiftKey = shiftKey ? 'with shift key' : 'without shift key';
        let sourceText = source ? ` from ${source}` : "";
        let priceText = sourcePrice !== undefined ? ` at ${sourcePrice}` : "";
        Firestore.logInfo(`${symbol} ${code} pressed ${hasShiftKey}${sourceText}${priceText}`);
    }
};

const getValidSourcePrice = (symbol: string, price: number | undefined): number | undefined => {
    if (price === undefined || !Number.isFinite(price) || price <= 0) {
        return undefined;
    }
    return Helper.roundPrice(symbol, price);
};

const handleEntry = (symbol: string, isLong: boolean, secondsSinceMarketOpen: number, shiftKey: boolean) => {
    if (secondsSinceMarketOpen <= 0) {
        Firestore.logError("market not open yet");
        return;
    }
    let p = TradingPlans.getTradingPlansForSingleDirection(symbol, isLong);
    EntryHandler.entryAfterOpen(symbol, isLong, shiftKey, secondsSinceMarketOpen, p);
};
