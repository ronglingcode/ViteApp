import { entryAreasValidationError } from './entryAreas.ts';
import type { TradingPlans, BasePlan } from '../../../models/tradingPlans/tradingPlansModels';

export const maxTradableStocksCount = 4;

export interface TradebookDefinition { tradebookID: string; isLong: boolean; enabled: boolean; basePlan: BasePlan; entryAreas: TradingPlans['long']['entryAreas'] }
function dailySetupPlan(base: BasePlan): BasePlan {
    const plan = { ...base };
    delete plan.planConfigs;
    return plan;
}
export function createTradebookDefinitions(plan: TradingPlans): TradebookDefinition[] {
    const definitions: TradebookDefinition[] = [];
    const add = (id: string, isLong: boolean, basePlan: BasePlan | undefined) => {
        if ((isLong ? plan.long : plan.short).enabled !== false && basePlan && Object.keys(basePlan).length > 0) definitions.push({ tradebookID: id, isLong, enabled: true, basePlan: dailySetupPlan(basePlan), entryAreas: ((isLong ? plan.long : plan.short).entryAreas ?? []).map(area => ({ ...area })) });
    };
    if (plan.long.enabled !== false) {
        add('GapGiveAndGoBookmapReversal', true, plan.long.gapAndGoPlan);
        add('GapDownAndGoUpBookmapReversal', true, plan.long.gapDownAndGoUpPlan);
    }
    if (plan.short.enabled !== false) {
        add('GapAndCrapOfferStepDownReappear', false, plan.short.gapAndCrapPlan);
        add('GapDownAndGoDownOfferStepDownReappear', false, plan.short.gapDownAndGoDownPlan);
    }
    if (plan.rangeBoundReversalPlan) {
        add('RangeBoundBidReversal', true, plan.rangeBoundReversalPlan);
        add('RangeBoundOfferReversal', false, plan.rangeBoundReversalPlan);
    }
    return definitions;
}
const reasons = {
    gapAndGoPlan: ['higherTimeframeSupportReversal', 'recentPullback', 'nearAboveConsolidationRange', 'nearBelowConsolidationRangeTop', 'nearPreviousKeyEventLevel', 'previousInsideDay', 'allTimeHigh'],
    gapAndCrapPlan: ['heavySupplyZoneDays', 'recentRallyWithoutPullback', 'extendedGapUpInAtr', 'earnings', 'topEdgeOfCurrentRange', 'nearBelowPreviousEventKeyLevel'],
    gapDownAndGoDownPlan: ['higherTimeframeResistanceReversal', 'nearBelowConsolidationRange', 'nearBelowConsolidationRangeTop', 'buyersTrappedBelowThisLevel', 'previousInsideDay'],
    gapDownAndGoUpPlan: ['nearAboveSupport', 'nearAboveKeyEventLevel'],
} as const;
export function validateTradingPlan(plan: TradingPlans): string {
    const symbol = plan.symbol, raw = plan as any;
    if (typeof plan.corePlan !== 'string' || plan.corePlan.trim().length <= 50) return `${symbol} core plan must contain more than 50 characters`;
    if (!plan.analysis?.gap?.pdc) return `${symbol} missing gap pdc`;
    if (!Number.isFinite(plan.atr?.average) || !(plan.atr?.average > 0)) return `${symbol} missing atr`;
    for (const side of ['long', 'short']) {
        const direction = raw[side]; if (!direction) return `${symbol} missing ${side} plan`;
        const entryError = entryAreasValidationError(direction.entryAreas ?? []);
        if (entryError) return `${symbol} ${side} entryAreas ${entryError}`;
        if (direction.enabled === false) continue;
        // Live references are valid before history loads; negative values select the automatic gap-based threshold.
        const target = direction.firstTargetToAdd;
        const price = Number(target);
        if (!['vwap', 'premarketHigh', 'premarketLow'].includes(target) && (!Number.isFinite(price) || price === 0)) return `${symbol} missing first target to add`;
        if (!Array.isArray(direction.finalTargets) || direction.finalTargets.length < 2) return `${symbol} need at least 2 final targets`;
        for (const [index, target] of direction.finalTargets.entries()) {
            if (!target.partialCount) return `${symbol} missing partial count for final target[${index}]`;
            if (!target.text) return `${symbol} missing text for final target[${index}]`;
            if (!target.rrr && !target.level && !target.atr) return `${symbol} missing atr,rrr,level for final target[${index}]`;
        }
        let hasTradebook = !!plan.rangeBoundReversalPlan;
        for (const [name, fields] of Object.entries(reasons)) if (direction[name]) {
            const base = direction[name];
            if (!fields.some(field => !!base[field])) return `${symbol} missing one reason set for ${name}`;
            hasTradebook = true;
        }
        if (!hasTradebook) return `${symbol} missing best tradebook`;
    }
    return '';
}
export function readTradingConfig(raw: Record<string, any> | null, maxStocks = maxTradableStocksCount) {
    if (!raw || !Array.isArray(raw.plans) || !Array.isArray(raw.stockSelections)) throw new Error('Trading configuration missing plans/stockSelections');
    const plans = raw.plans as TradingPlans[], symbols = raw.stockSelections as string[];
    if (symbols.some(symbol => typeof symbol !== 'string' || !symbol)) throw new Error('Trading configuration contains an invalid stock selection');
    if (symbols.length > maxStocks) throw new Error(`more than ${maxStocks} stocks in watchlist: ${symbols.join(', ')}`);
    for (const symbol of symbols) {
        const plan = plans.find(plan => plan.symbol === symbol); if (!plan) throw new Error(`${symbol} missing trading plans`);
        const error = validateTradingPlan(plan); if (error) throw new Error(error);
    }
    return { plans, symbols, profile: String(raw.activeProfileName || 'momentumSimple'), tradingSettings: raw.tradingSettings ?? { useSingleOrderForEntry: false, snapMode: true } };
}
