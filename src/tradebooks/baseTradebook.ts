import { DEFAULT_ENTRY_PARTIALS } from '../trading/core/algorithms/entrySizing';
import * as Firestore from '../firestore';
import * as Models from '../models/models';
import * as Helper from '../utils/helper';
import * as TradingState from '../models/tradingState';
import * as EntryHandler from '../controllers/entryHandler';
import type * as TradingPlansModels from '../models/tradingPlans/tradingPlansModels';

// 1) Define a common interface
export abstract class Tradebook {
    // Using a dummy HTMLElement that won't be rendered
    protected htmlButtons: HTMLElement[] = [];
    protected htmlStats: HTMLElement = Object.create(HTMLElement.prototype);
    protected htmlContainer: HTMLElement | null = null;
    protected buttonLinked = false;
    protected enabled: boolean = false;
    public sizingCount: number = DEFAULT_ENTRY_PARTIALS;
    public enableByDefault: boolean = false;
    constructor(
        public readonly symbol: string,
        public readonly tradebookID: string,
        public readonly isLong: boolean,
        public readonly name: string,
        public readonly buttonLabel: string,
    ) {
    }

    /** kick off whatever entry orders this strategy needs */
    abstract triggerEntry(useMarketOrder: boolean, dryRun: boolean, parameters: Models.TradebookEntryParameters): number;
    getID(): string {
        return this.tradebookID;
    }
    abstract refreshLiveStats(): void;
    abstract getEntryMethods(): string[];

    getCommonLiveStats(): string {
        return `size: ${this.sizingCount}, `;
    }

    setCoreInvalidationLevel(level: number): void {
        let breakoutTradeState = TradingState.getBreakoutTradeState(this.symbol, this.isLong);
        breakoutTradeState.coreInvalidationLevel = level;
        TradingState.update();
    }

    startEntry(useMarketOrder: boolean, dryRun: boolean, parameters: Models.TradebookEntryParameters): number {
        Firestore.logInfo(`Starting entry for ${this.symbol} (${this.getID()})`);
        Helper.speak("is it a high quality setup?");
        return this.triggerEntry(useMarketOrder, dryRun, parameters);
    }

    linkButton(buttons: HTMLElement[], stats: HTMLElement, container: HTMLElement) {
        this.htmlButtons = buttons;
        this.htmlContainer = container;
        this.htmlStats = stats;
        this.buttonLinked = true;
    }

    getButtonForLabel(label: string): HTMLElement | null {
        for (let button of this.htmlButtons) {
            if (button.textContent === label) {
                return button;
            }
        }
        return null;
    }

    enable() {
        this.enabled = true;
        if (this.htmlContainer) {
            this.htmlContainer.style.display = 'block';
        }
    }
    disable() {
        this.enabled = false;
        if (this.htmlContainer) {
            this.htmlContainer.style.display = 'none';
        }
    }

    isEnabled(): boolean {
        return this.enabled;
    }


    includeFirstNewHighEntry(): boolean {
        return false;
    }

    getEligibleEntryParameters(): Models.TradebookEntryParameters {
        return Models.getDefaultEntryParameters();
    }

    getDisallowedReasonToAdjustSingleLimitOrder(symbol: string, keyIndex: number, order: Models.OrderModel, pair: Models.ExitPair, newPrice: number, logTags: Models.LogTags): Models.CheckRulesResult {
        Firestore.logInfo(`base tradebook check rules`, logTags);
        let result: Models.CheckRulesResult = {
            allowed: true,
            reason: "base tradebook",
        };
        return result;
    }

    getDisallowedReasonToAdjustSingleStopOrder(symbol: string, keyIndex: number, order: Models.OrderModel, pair: Models.ExitPair, newPrice: number, logTags: Models.LogTags): Models.CheckRulesResult {
        Firestore.logInfo(`base tradebook check rules`, logTags);
        let result: Models.CheckRulesResult = {
            allowed: true,
            reason: "base tradebook",
        };
        return result;
    }

    getDisallowedReasonToMarketOutSingleOrder(symbol: string, keyIndex: number, logTags: Models.LogTags): Models.CheckRulesResult {
        Firestore.logInfo(`base tradebook check rules`, logTags);
        let result: Models.CheckRulesResult = {
            allowed: true,
            reason: "base tradebook",
        };
        return result;
    }
    getDisallowedReasonToFlatten(symbol: string, logTags: Models.LogTags, exitPrice: number): Models.CheckRulesResult {
        Firestore.logInfo(`base tradebook check rules`, logTags);
        let result: Models.CheckRulesResult = {
            allowed: true,
            reason: "base tradebook",
        };
        return result;
    }
    getDisallowedReasonToAdjustAllExitPairs(symbol: string, logTags: Models.LogTags, newPrice: number): Models.CheckRulesResult {
        Firestore.logInfo(`base tradebook check rules`, logTags);
        let result: Models.CheckRulesResult = {
            allowed: true,
            reason: "base tradebook",
        };
        return result;
    }
    getAllowedReasonForEntryPrice(entryPrice: number): Models.CheckRulesResult {
        return {
            allowed: true,
            reason: "base tradebook has no entry price boundary",
        };
    }
    getAllowedReasonToAddPartial(symbol: string, entryPrice: number, logTags: Models.LogTags): Models.CheckRulesResult {
        Firestore.logInfo(`base tradebook add rules`, logTags);
        let result: Models.CheckRulesResult = {
            allowed: false,
            reason: "base tradebook default disallow adds",
        };
        return result;
    }
    hasPositionForTradebook(): boolean {
        let symbol = this.symbol;
        let isLong = this.isLong;
        let netQuantity = Models.getPositionNetQuantity(symbol);
        if (netQuantity === 0) {
            return false;
        }
        if ((netQuantity > 0 && !isLong) || (netQuantity < 0 && isLong)) {
            return false;
        }

        let breakoutTradeState = TradingState.getBreakoutTradeState(symbol, isLong);
        if (!breakoutTradeState) {
            return false;
        }
        return breakoutTradeState.submitEntryResult.tradeBookID === this.getID();
    }

    submitEntryOrdersBase(
        dryRun: boolean, useMarketOrder: boolean, entryPrice: number, stopOutPrice: number, riskLevel: number,
        allowedSize: number, basePlan: TradingPlansModels.BasePlan, logTags: Models.LogTags,
        entryParameters?: Models.TradebookEntryParameters,
        partialsCount: number = this.sizingCount): void {
        if (dryRun) {
            Helper.speak(`${this.symbol} dry run, not submitting orders`);
            return;
        }

        (basePlan.planConfigs ??= {}).sizingCount = partialsCount;
        if (entryParameters?.entryMethod) {
            basePlan.entryMethod = entryParameters.entryMethod;
        }
        Firestore.logInfo(`sizing count: ${partialsCount}`, logTags);

        if (useMarketOrder) {
            EntryHandler.marketEntryWithoutRules(
                this.symbol, this.isLong, stopOutPrice, riskLevel, logTags, allowedSize, basePlan, this.getID(),
                entryParameters);
        } else {
            EntryHandler.breakoutEntryWithoutRules(
                this.symbol, this.isLong, entryPrice, stopOutPrice, riskLevel, logTags, allowedSize, basePlan, this.getID(), "",
                entryParameters);
        }
    }

    onNewTimeSalesData(newPrice: number): void {
        // do nothing
    }
    onNewCandleClose(): void {
        // do nothing
    }
}
