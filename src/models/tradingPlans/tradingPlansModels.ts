export interface TradingSettings {
    useSingleOrderForEntry: boolean,
    /**
     * snap to the high/low of the closed candle for moving stops
     */
    snapMode: boolean,
}

export const RETEST_WAIT_MODES = ["no", "yes", "warning"] as const;
export type RetestWaitMode = (typeof RETEST_WAIT_MODES)[number];

export const isRetestWaitMode = (value: unknown): value is RetestWaitMode =>
    RETEST_WAIT_MODES.some(mode => mode === value);

export interface Analysis {
    gap: Gap,
    waitForBidRetest: RetestWaitMode,
    waitForOfferRetest: RetestWaitMode,
}
export interface Gap {
    pdc: number,
}
export type BookmapPatternToMonitor = "falseBreakout" | "reclaim2ndBid" | "bidBreakdown";

export interface TradingPlans {
    /** An empty list disables Bookmap pattern monitors. */
    bookmapPatternsToMonitor: BookmapPatternToMonitor[],
    symbol: string,
    analysis: Analysis,
    vwapCorrection: VwapCorrection,
    atr: AverageTrueRange,
    marketCapInMillions: number,
    fixedQuantity?: number,
    /** An empty list hides fixed-share entry buttons. */
    fixedShares?: number[],
    keyLevels: keyLevels,
    rangeBoundReversalPlan?: RangeBoundReversalPlan,
    long: SingleDirectionPlans,
    short: SingleDirectionPlans,
    corePlan?: string,
};
export interface AverageTrueRange {
    average: number,
}
export interface VwapCorrection {
    volumeSum: number,
    tradingSum: number,
    open: number,
}


/** Inclusive manual interval. Omit either bound for an open end; at least one is required. */
export type EntryArea =
    | { low: number; high?: number }
    | { low?: number; high: number };

export interface SingleDirectionPlans {
    enabled: boolean,
    /**
     * Allowed entry prices for this direction in both trading bots. Any one area may match.
     * Required; initialize to []. Empty lists block all entries in this direction.
     * Configured areas replace setup support/resistance entry boundaries.
     * At least one bound is required; provided bounds must be finite and low <= high. No midpoint is calculated.
     */
    entryAreas: EntryArea[],
    /** Zero or more explicit price targets. The sum of partialCount may not exceed ten. */
    structuralTargets: SingleExitTarget[],
    /* used strategies begin */
    gapAndCrapPlan?: GapAndCrapPlan,
    gapAndGoPlan?: GapAndGoPlan,
    gapDownAndGoDownPlan?: GapDownAndGoDownPlan,
    gapDownAndGoUpPlan?: GapDownAndGoUpPlan,
    /* used strategies end */

};
export interface KeyLevel {
    price: number,
    label: string,
}
export interface KeyZone {
    high: number,
    low: number,
    label: string,
    color: string,
}
export interface keyLevels {
    otherLevels?: KeyLevel[];
    zones: KeyZone[];
};

export interface BasePlan {
    /** Halfway to the nearest target edge. Below is late for shorts; above is late for longs. */
    midpointCheck: number,
    /** Runtime-only partial count, populated when an entry is submitted. */
    planConfigs?: PlanConfigs,
    timeframe?: number,
    entryMethod?: string,
    /** Legacy fields accepted from existing plans and captures until the execution policy is replaced. */
    coreTarget?: number,
    coreCount?: number,
    runnerCount?: number,
    runnerTriggerCondition?: string,
};
export interface LongMomentumPlan extends BasePlan {
}
export interface ShortMomentumPlan extends BasePlan {

}
export interface RangeBoundReversalPlan extends BasePlan {
    previousConsolidationArea: LevelArea,
}
export interface PlanConfigs {
    sizingCount?: number,
}
export interface GapAndGoPlan extends LongMomentumPlan {
    /**
     * Evidence that the gap may start a higher-timeframe reversal from major support.
     * Example: "30-35 held several times on the zoomed-out daily chart".
     */
    higherTimeframeSupportReversal?: string,
    /** the high from recent pullback */
    recentPullback?: number,
    /** number of days of the condition and its edge price */
    nearAboveConsolidationRange?: string,
    /** number of days of the condition and its edge price */
    nearBelowConsolidationRangeTop?: string,
    /** the description of the previous key event */
    nearPreviousKeyEventLevel?: string,
    /** breakout price of inside bar  */
    previousInsideDay?: number,
    /** price of all time high */
    allTimeHigh?: number,
}
export interface GapAndCrapPlan extends ShortMomentumPlan {
    /** the number of days in a row that form this heavy supply zone */
    heavySupplyZoneDays?: number,
    /** the length of such recent rally */
    recentRallyWithoutPullback?: string,
    /** the extended gap up in ATR */
    extendedGapUpInAtr?: number,
    earnings?: string,
    /** the price of the top edge of current range */
    topEdgeOfCurrentRange?: number,
    /** description of the previous event */
    nearBelowPreviousEventKeyLevel?: string,
}
export interface GapDownAndGoDownPlan extends ShortMomentumPlan {
    nearBelowConsolidationRange?: LevelArea,
    nearBelowConsolidationRangeTop?: number,
    buyersTrappedBelowThisLevel?: number,
    /**
     * Evidence that the gap may start a higher-timeframe reversal from major resistance.
     * Example: "the weekly supply zone rejected several prior rallies".
     */
    higherTimeframeResistanceReversal?: string,
    /** the low of last 2 days */
    previousInsideDay?: number,
}
export interface GapDownAndGoUpPlan extends LongMomentumPlan {
    nearAboveSupport?: LevelArea,
    nearAboveKeyEventLevel?: number,
}
export interface ExitTargets {
    initialTargets: ExitTargetsSet,
}
export interface SingleExitTarget {
    partialCount: number,
    rrr: number,
    atr: number,
    level: number,
    text: string,
    label?: string,
}
export interface ExitTargetsSet {
    priceLevels: number[],
    rrr: number[],
    dailyRanges: number[],
}
export interface PriceArea {
    priceLevel: number,
    upperRoom: number,
    lowerRoom: number,
}
export interface LevelArea {
    high: number,
    low: number,
    label?: string,
}
