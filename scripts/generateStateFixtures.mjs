import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as Ledger from '../src/trading/core/account/tradeLedger.ts';
import * as State from '../src/trading/core/state/tradeState.ts';
import * as Config from '../src/trading/core/configuration/tradingConfig.ts';
import * as Views from '../src/trading/core/controllers/nativeViews.ts';
import * as Workflows from '../src/trading/core/controllers/workflows.ts';
import * as Targets from '../src/trading/core/controllers/targetPartials.ts';
import { createExecutionInputs, defaultTradingPolicy } from '../src/trading/core/controllers/executionInputs.ts';
const fixtures = [], base = Date.parse('2026-10-01T13:30:00Z');
const fill = (buy, quantity, price, offset = 0) => ({ symbol: 'AAPL', orderID: String(offset), timestamp: base + offset, quantity, price, isBuy: buy, positionEffectIsOpen: buy });
function add(name, kind, method, args) {
    const fixture = { name, kind, method, args };
    try { fixture.result = (kind === 'ledger' ? Ledger : kind === 'state' ? State : kind === 'workflow' ? Workflows : kind === 'views' ? Views : kind === 'targets' ? Targets : Config)[method](...args); } catch (e) { fixture.error = e.message; }
    fixtures.push(fixture); return fixture.result;
}
add('no executions', 'ledger', 'projectTradeLedger', [{}]);
add('open long and weighted adds', 'ledger', 'projectTradeLedger', [{ AAPL: [fill(true, 100, 10), fill(true, 50, 12, 60000), fill(false, 50, 13, 61000)] }]);
add('closed long and reopened short', 'ledger', 'projectTradeLedger', [{ AAPL: [fill(true, 100, 10), fill(false, 100, 12, 1000), fill(false, 40, 11, 2000), fill(true, 40, 10, 3000)] }]);
const reverse = add('one fill reverses a long into short', 'ledger', 'projectTradeLedger', [{ AAPL: [fill(true, 100, 10), fill(false, 150, 12, 1000)] }]);
assert.equal(reverse.realizedPnL, 200); assert.equal(reverse.tradesCount, 2);
assert.equal(reverse.trades.AAPL[0].isClosed, true); assert.equal(reverse.trades.AAPL[1].entries[0].quantity, 50);
add('one fill reverses a short into long', 'ledger', 'projectTradeLedger', [{ AAPL: [fill(false, 100, 10), fill(true, 150, 8, 1000)] }]);
add('sort and aggregate same minute entries', 'ledger', 'projectTradeLedger', [{ AAPL: [fill(false, 100, 12, 60000), fill(true, 50, 10, 2), fill(true, 50, 11, 1)] }]);
add('breakeven count retains five percent daily max threshold', 'ledger', 'projectTradeLedger', [{ AAPL: [fill(true, 100, 10), fill(false, 100, 12, 1)] }]);
const trade = Ledger.groupTradeExecutions('AAPL', [fill(true, 100, 10), fill(true, 10, 11, 60000), fill(false, 10, 12, 120000), fill(true, 10, 13, 180000)])[0];
add('added partial stack after a reload', 'ledger', 'addedPartialStack', [trade, 100]);
add('empty add stack', 'ledger', 'addedPartialStack', [undefined, 100]);
add('default long state', 'state', 'defaultBreakout', [true, base + 123]);
add('default short state', 'state', 'defaultBreakout', [false, base + 456]);
const entry = { isLong: true, useMarketOrder: true, entryPrice: 10, stopOutPrice: 9, multiplier: 0.5, basePlan: { planConfigs: { sizingCount: 5 }, coreTarget: 13, coreCount: 3, runnerCount: 0, runnerTriggerCondition: '' }, submitEntryResult: { totalQuantity: 100, isSingleOrder: false, profitTargets: [{ target: 11, quantity: 100 }], tradeBookID: 'GapGiveAndGoBookmapReversal' } };
add('accepted long state and timestamp', 'state', 'acceptedBreakout', [entry, base + 123]);
add('accepted short state and pullback', 'state', 'acceptedBreakout', [{ ...entry, isLong: false, stopOutPrice: 11 }, base + 456]);
function store(name, restored, actions = []) {
    const fixture = { name, kind: 'store', args: ['2026-10-01', 25000, base, restored], actions };
    const state = new State.TradeState(...fixture.args);
    try {
        for (const [method, ...args] of actions) state[method](...args);
        fixture.result = state.snapshot();
    } catch (e) { fixture.error = e.message; }
    fixtures.push(fixture); return fixture.result;
}
const saved = store('new state and accepted entry', null, [['acceptEntry', 'AAPL', entry, { average: 1 }, base + 123]]);
assert.equal(saved.stateBySymbol.AAPL.breakoutTradeStateForLong.initialQuantity, 100);
assert.equal(saved.stateBySymbol.AAPL.breakoutTradeStateForLong.plan.planConfigs.sizingCount, 5);
store('same day restores captured plan', saved);
store('different day resets state', { ...saved, date: '9/30/2026' });
store('ISO date is compatible', { ...saved, date: '2026-10-01' });
store('accepted add preserves active state', saved, [['acceptEntry', 'AAPL', { preserveExistingTrade: true }, {}, base + 1000]]);
store('core update changes active and captured plan', saved, [['updateCorePlan', 'AAPL', true, 14, 2]]);
store('bad core count rejected', saved, [['updateCorePlan', 'AAPL', true, 14, 8]]);
store('core target wrong direction rejected', saved, [['updateCorePlan', 'AAPL', true, 9, 2]]);
const dailyBasePlan = { ...entry.basePlan }; delete dailyBasePlan.planConfigs;
const structuralTargets = [{ partialCount: 5, rrr: 0, level: 12, atr: 0, text: 'first' }, { partialCount: 5, rrr: 0, level: 14, atr: 0, text: 'second' }];
const plan = { symbol: 'AAPL', corePlan: 'A specific momentum plan with support, risk, invalidation and follow-through rules.', analysis: { gap: { pdc: 10 } }, atr: { average: 1 }, vwapCorrection: { volumeSum: 0, tradingSum: 0 }, marketCapInMillions: 10000, long: { enabled: true, structuralTargets, gapAndGoPlan: { ...dailyBasePlan, recentPullback: 10 } }, short: { enabled: false, structuralTargets: [] } };
add('valid plan without an add-price threshold', 'config', 'validateTradingPlan', [plan]);
const legacyDaily = structuredClone(plan); legacyDaily.long.gapAndGoPlan.planConfigs = { sizingCount: 2 };
assert.equal(Config.createTradebookDefinitions(legacyDaily)[0].basePlan.planConfigs, undefined);
assert.equal(legacyDaily.long.gapAndGoPlan.planConfigs.sizingCount, 2);
const shortOnlyPlan = { ...plan, symbol: 'PCVX', long: { ...plan.long, enabled: false }, short: { enabled: true, structuralTargets, gapAndCrapPlan: { ...dailyBasePlan, earnings: true } } };
assert.equal(add('no legacy core note required', 'config', 'validateTradingPlan', [{ ...plan, corePlan: '' }]), '');
add('missing analysis', 'config', 'validateTradingPlan', [{ ...plan, analysis: {} }]);
add('missing atr', 'config', 'validateTradingPlan', [{ ...plan, atr: {} }]);
add('missing rationale', 'config', 'validateTradingPlan', [{ ...plan, long: { ...plan.long, gapAndGoPlan: { ...plan.long.gapAndGoPlan, recentPullback: 0 } } }]);
add('manual entry areas must have finite ordered bounds', 'config', 'validateTradingPlan', [{ ...plan, long: { ...plan.long, entryAreas: [{ low: 11, high: 10 }] } }]);
const noLegacyBounds = structuredClone(plan);
noLegacyBounds.long.entryAreas = [{ low: 9, high: 11 }];
assert.equal(Config.validateTradingPlan(noLegacyBounds), '');
assert.equal(Config.createTradebookDefinitions(noLegacyBounds).length, 1);
const withTargets = (rows) => ({ ...plan, long: { ...plan.long, structuralTargets: rows } });
assert.equal(add('empty final targets leave every partial discretionary', 'config', 'validateTradingPlan', [withTargets([])]), '');
assert.equal(add('one final target can reserve multiple partials', 'config', 'validateTradingPlan', [withTargets([structuralTargets[0]])]), '');
const threeTargets = [{ level: 11, partialCount: 1 }, { level: 12, partialCount: 2 }, { level: 13, partialCount: 1 }];
assert.equal(add('more than two final targets can reserve partials', 'config', 'validateTradingPlan', [withTargets(threeTargets)]), '');
assert.equal(add('overcommitted final targets', 'config', 'validateTradingPlan', [withTargets([...threeTargets, { level: 14, partialCount: 7 }])]), 'AAPL long structuralTargets reserve more than ten partials');
add('tradebook definitions', 'config', 'createTradebookDefinitions', [plan]);
const range = { ...dailyBasePlan, previousConsolidationArea: { low: 8, high: 12 } };
add('disabled directions do not construct range entries', 'config', 'createTradebookDefinitions', [{ ...plan, long: { enabled: false }, rangeBoundReversalPlan: range }]);
add('range reversal needs no support or resistance bounds', 'config', 'validateTradingPlan', [{ ...plan, rangeBoundReversalPlan: range }]);
assert.equal(Config.createTradebookDefinitions({ ...plan, long: { ...plan.long, enabled: false }, rangeBoundReversalPlan: range }).length, 0);
add('stock selections config', 'config', 'readTradingConfig', [{ plans: [plan], stockSelections: ['AAPL'], activeProfileName: 'schwab' }]);
const secondPlan = { ...shortOnlyPlan, symbol: 'TSLA' };
const twoStockConfig = { plans: [plan, secondPlan], stockSelections: ['AAPL', 'TSLA'], activeProfileName: 'schwab' };
assert.deepEqual(add('two selected stocks config', 'config', 'readTradingConfig', [twoStockConfig]).symbols, ['AAPL', 'TSLA']);
const fourStockSymbols = ['AAPL', 'TSLA', 'MSFT', 'AMD'];
const fourStockConfig = { ...twoStockConfig, plans: fourStockSymbols.map(symbol => ({ ...plan, symbol })), stockSelections: fourStockSymbols };
assert.deepEqual(add('four selected stocks config', 'config', 'readTradingConfig', [fourStockConfig]).symbols, fourStockSymbols);
add('fourth selected stock still requires a valid plan', 'config', 'readTradingConfig', [{ ...fourStockConfig, plans: fourStockConfig.plans.slice(0, 3) }]);
assert.equal(fixtures.at(-1).error, 'AMD missing trading plans');
add('watchlist attention limit', 'config', 'readTradingConfig', [{ ...fourStockConfig, stockSelections: [...fourStockSymbols, 'NVDA'] }]);
assert.equal(fixtures.at(-1).error, 'more than 4 stocks in watchlist: AAPL, TSLA, MSFT, AMD, NVDA');
add('second selected stock still requires a valid plan', 'config', 'readTradingConfig', [{ ...twoStockConfig, plans: [plan, { ...secondPlan, short: { ...secondPlan.short, structuralTargets: null } }] }]);
assert.equal(fixtures.at(-1).error, 'TSLA short structuralTargets must be a list');
add('missing selected plan', 'config', 'readTradingConfig', [{ plans: [plan], stockSelections: ['TSLA'] }]);
add('missing config', 'config', 'readTradingConfig', [null]);
function inputs(name, netQuantity, restored, options = {}) {
    const symbol = options.symbol ?? 'AAPL';
    const market = { symbol, date: '2026-10-01', candles: [{ datetime: base - 60000, volume: 1000 }, { datetime: base, volume: 2000 }], currentPrice: 11, vwap: 10.5, liquidityScale: .5, openPrice: 10, highOfDay: 12, lowOfDay: 9, premarketHigh: 11, premarketLow: 8 };
    const pair = (id, price, quantity = 10) => ({ symbol, source: 'OCO', parentOrderID: id, STOP: { orderID: id + 's', quantity, price: 9, isBuy: netQuantity < 0 }, LIMIT: { orderID: id + 'l', quantity, price, isBuy: netQuantity < 0 } });
    const account = { positions: { [symbol]: { netQuantity, averagePrice: 10 } }, entryOrders: {}, exitPairs: { [symbol]: [pair('one', 12), pair('two', 11), { symbol, source: 'OCO', parentOrderID: 'three', STOP: { orderID: 'three', quantity: 10, price: 9, isBuy: netQuantity < 0 } }] }, currentBalance: 25000 };
    const ledger = Ledger.projectTradeLedger({ [symbol]: [fill(netQuantity >= 0, 100, 10), fill(netQuantity < 0, 10, 11, 60000)].map(value => ({ ...value, symbol })) });
    const args = [symbol, plan, market, { bidPrice: 10.99, askPrice: 11.01 }, account, ledger, restored, options.watchlist ?? [symbol], options.markets ?? { [symbol]: market }, { customStopLong: 9.5, fixedQuantity: 0 }, base + 1000, 2, defaultTradingPolicy];
    Object.assign(account, options.account); args[12] = { ...defaultTradingPolicy, ...options.policy };
    if (options.plan) args[1] = options.plan;
    const result = createExecutionInputs(...args.slice(0, 6), new State.TradeState('2026-10-01', 25000, base, restored), ...args.slice(7));
    fixtures.push({ name, kind: 'inputs', args, result }); return result;
}
const longInputs = inputs('local execution inputs long with captured sizing and stop-only pair', 90, saved);
assert.equal(longInputs.entryContext.longState.partialsCount, 5);
assert.equal(longInputs.entryContext.availableBuyingPower, 97500 - 90 * 11);
assert.equal(longInputs.pairs[0].parentOrderID, 'two'); assert.equal(longInputs.pairs[0].originalPartial, 3);
assert.deepEqual(longInputs.entryContext.volumes, [2000]);
inputs('local execution inputs short ordered limits descending', -90, { ...saved, stateBySymbol: { AAPL: { ...saved.stateBySymbol.AAPL, breakoutTradeStateForShort: State.acceptedBreakout({ ...entry, isLong: false, stopOutPrice: 11 }, base) } } });
inputs('local execution inputs flat reload direction', 0, null);
inputs('single large exit disables split partials', 100, { ...saved, stateBySymbol: { AAPL: { ...saved.stateBySymbol.AAPL, breakoutTradeStateForLong: State.acceptedBreakout({ ...entry, submitEntryResult: { ...entry.submitEntryResult, isSingleOrder: true, totalQuantity: 10 } }, base) } } }, { account: { exitPairs: { AAPL: [{ STOP: { orderID: 'large', quantity: 100, price: 9 } }] } } });
for (const phase of ['idle', 'needs_tighten', 'done']) for (const quantity of [0, 50, 80, 100]) add(`discipline ${phase} ${quantity}`, 'workflow', 'stopDiscipline', [phase, quantity, 100, true, [{ STOP: { quantity: 30, price: 9.5 } }], 9, 11]);
const pending = { orderID: 'old', isBuy: true, price: 10, exitStopPrice: 9 };
add('pending stop widens inside five minutes', 'workflow', 'pendingStopRefresh', [[pending], 0, 1, '', 8, 12]);
add('pending old replacement suppressed', 'workflow', 'pendingStopRefresh', [[pending], 0, 1, 'old', 8, 12]);
add('pending stop does not tighten', 'workflow', 'pendingStopRefresh', [[pending], 0, 1, '', 9.5, 12]);
add('pending timer stops after five minutes', 'workflow', 'pendingStopRefresh', [[pending], 0, 300, '', 8, 12]);
add('pending filled entry not replaced', 'workflow', 'pendingStopRefresh', [[pending], 1, 1, '', 8, 12]);
const touchPosition = { positionKey: 'long:123:10.23:10', entryPrice: 10.23, entryVwap: 11, isLong: true };
add('first VWAP touch pending', 'workflow', 'firstVwapTouch', [{}, touchPosition, 10.5, 11]);
const touched = add('first VWAP touch alerts once', 'workflow', 'firstVwapTouch', [{}, touchPosition, 11, 11]);
assert.equal(touched.notify, true);
add('first VWAP touch does not repeat', 'workflow', 'firstVwapTouch', [touched.state, touchPosition, 12, 11]);
add('new VWAP position resets reminder', 'workflow', 'firstVwapTouch', [touched.state, { ...touchPosition, positionKey: 'new' }, 12, 11]);
add('short first dip to VWAP', 'workflow', 'firstVwapTouch', [{}, { positionKey: 'short', entryPrice: 12, entryVwap: 11, isLong: false }, 10, 11]);
add('entered near VWAP no reminder', 'workflow', 'firstVwapTouch', [{}, { ...touchPosition, entryPrice: 11 }, 12, 11]);
add('flat VWAP reminder preserves state', 'workflow', 'firstVwapTouch', [touched.state, null, 12, 11]);
add('partial completion requires removed pair', 'workflow', 'completedPartials', [100, 40, 8, 10]);
add('no initial quantity partial fallback', 'workflow', 'completedPartials', [0, 40, 8, 10]);
for (const input of fixtures.filter(f => f.kind === 'inputs')) {
    const args = structuredClone(input.args), view = { type: 'account_ready', symbol: args[0], timestamp: args[10], plan: args[1], market: args[2], account: args[4], ledger: args[5], state: args[6], policy: { ...args[12], coreTargetEnabled: true }, history: { dailyBars: [{ high: 12, low: 8, close: 10 }] } };
    view.plan.keyLevels = { otherLevels: [{ price: 10.5, label: 'key' }, { price: 10.5, label: 'duplicate' }, { price: -1 }], zones: [{ low: 11, high: 9, label: 'zone', color: 'red' }, { low: 9, high: 11 }, { low: 0, high: 1 }] };
    view.plan.analysis.waitForBidRetest = 'yes'; view.plan.analysis.waitForOfferRetest = 'warning';
    view.account.executions = { AAPL: [{ price: 11, quantity: 30, isBuy: false, positionEffectIsOpen: false, timestamp: args[10] }] };
    const projected = add('local views: ' + input.name, 'views', 'nativeViews', [view]);
    assert.equal(projected[1].levels.filter(level => level.price === 10.5).length, 1); assert.equal(projected[1].zones.filter(zone => zone.low === 9 && zone.high === 11).length, 1);
    add('live VWAP: ' + input.name, 'views', 'nativeViews', [{ type: 'market_update', symbol: args[0], timestamp: args[10], market: { vwap: 11, latestPriceTime: args[10] - 1, closedVwap: { datetime: args[10] - 60000, value: 10.05 } } }]);
}
add('empty held-symbol display clears old buttons and levels', 'views', 'nativeViews', [{ type: 'account_ready', symbol: 'MSFT', timestamp: base, account: { positions: { MSFT: { netQuantity: -100, averagePrice: 20 } } } }]);
const twoStockState = store('two stocks retain independent long and short entry state', saved, [
    ['acceptEntry', 'TSLA', { ...entry, isLong: false, stopOutPrice: 11, submitEntryResult: { ...entry.submitEntryResult, totalQuantity: 50 } }, secondPlan.atr, base + 456],
]);
assert.equal(twoStockState.stateBySymbol.AAPL.breakoutTradeStateForLong.initialQuantity, 100);
assert.equal(twoStockState.stateBySymbol.TSLA.breakoutTradeStateForShort.initialQuantity, 50);
const twoStockPositions = { AAPL: { netQuantity: 90, averagePrice: 10 }, TSLA: { netQuantity: -40, averagePrice: 10 } };
const twoStockMarkets = { AAPL: { currentPrice: 11 }, TSLA: { currentPrice: 12 } };
for (const symbol of ['AAPL', 'TSLA']) {
    const result = inputs('two-stock execution inputs for ' + symbol, twoStockPositions[symbol].netQuantity, twoStockState, {
        symbol, plan: symbol === 'AAPL' ? plan : secondPlan, watchlist: ['AAPL', 'TSLA'], markets: twoStockMarkets, account: { positions: twoStockPositions },
    });
    assert.equal(result.entryContext.watchlistBlockReason, '');
    assert.equal(result.entryContext.availableBuyingPower, 97500 - 90 * 11 - 40 * 12);
    assert.equal(result.entryContext.activeTrade.initialQuantity, symbol === 'AAPL' ? 100 : 50);
    assert.ok(result.pairs.every(pair => pair.symbol === symbol));
}
for (const symbol of fourStockSymbols) {
    assert.equal(inputs('four-stock execution inputs for ' + symbol, 90, saved, { symbol, watchlist: fourStockSymbols }).entryContext.watchlistBlockReason, '');
}
assert.equal(inputs('five stocks block execution inputs', 90, saved, { watchlist: [...fourStockSymbols, 'NVDA'] }).entryContext.watchlistBlockReason,
    'more than 4 stocks in watchlist: AAPL, TSLA, MSFT, AMD, NVDA');
add('risk clips protective coverage at current remaining position', 'views', 'positionRisk', [30, 10, [{ STOP: { price: 9, quantity: 100 } }], 8, 12]);
add('risk includes unprotected position day extreme', 'views', 'positionRisk', [-100, 10, [{ STOP: { price: 11, quantity: 30 } }], 8, 12]);
for (const available of [2000, 1000, 600, 500, 0]) add('buying power allocation ' + available, 'workflow', 'buyingPowerTargets', [[{ target: 11, quantity: 40 }, { target: 12, quantity: 60 }], 10, available]);
const closedView = { type: 'market_ready', symbol: 'AAPL', timestamp: base + 90000, market: { vwaps: [{ datetime: base - 60000, value: 10 }, { datetime: base, value: 11 }, { datetime: base + 60000, value: 12 }] } };
const seeded = add('VWAP seeds only closed history points', 'views', 'nativeViews', [closedView]).filter(message => message.type === 'vwap_update');
assert.deepEqual(seeded.map(message => message.vwap), [10, 11]); assert.deepEqual(seeded.map(message => message.effectiveTimeMs), [base, base + 60000]);
assert.deepEqual(add('VWAP partial minute has no closed point', 'views', 'nativeViews', [{ type: 'market_update', symbol: 'AAPL', timestamp: base, market: { vwap: 12 } }]), []);
add('selected short plan loads without an add threshold', 'config', 'readTradingConfig', [{ plans: [shortOnlyPlan], stockSelections: ['PCVX'], activeProfileName: 'schwab' }]);
const targetPlan = { keyLevels: { otherLevels: [{ price: 45, label: 'support' }] },
    long: { enabled: true, structuralTargets: [{ level: 50, text: 'daily high' }, { level: 45, text: '' }] },
    short: { enabled: true, structuralTargets: [{ level: 45, text: 'daily low' }, { level: 45, text: 'daily low' }, { level: 0, atr: 1 }, { level: -1 }] } };
const targetKeys = add('planned targets visible while flat and merge shared levels', 'views', 'nativeViews', [{ symbol: 'U', timestamp: base, plan: targetPlan }]).find(message => message.type === 'key_levels_config');
assert.deepEqual(targetKeys.levels, [{ price: 45, label: 'support / Long target / Short target: daily low' }, { price: 50, label: 'Long target: daily high' }]);
const disabledKeys = add('disabled direction targets removed', 'views', 'nativeViews', [{ symbol: 'U', timestamp: base, plan: { short: { enabled: false, structuralTargets: [{ level: 45 }] } } }]).find(message => message.type === 'key_levels_config');
assert.deepEqual(disabledKeys.levels, []);
const midpointPlan = {
    keyLevels: { otherLevels: [{ price: 175.73, label: 'daily level' }] },
    long: { enabled: true, gapAndGoPlan: { midpointCheck: 175.73 }, gapDownAndGoUpPlan: { midpointCheck: 0 } },
    short: { enabled: true, gapDownAndGoDownPlan: { midpointCheck: 175.73 }, gapAndCrapPlan: { midpointCheck: 175.73 },
        levelMomentumPlan: { midpointCheck: 174 }, ignored: { midpointCheck: 999 }, vwapBounceFailPlan: { midpointCheck: -1 } },
};
const midpointKeys = add('midpoint checks merge directions and preserve separate setup levels', 'views', 'nativeViews', [{ symbol: 'NVDA', timestamp: base, plan: midpointPlan }]).find(message => message.type === 'key_levels_config');
assert.deepEqual(midpointKeys.levels, [
    { price: 175.73, label: 'daily level / Long midpoint check / Short midpoint check' },
    { price: 174, label: 'Short midpoint check' },
]);
assert.deepEqual(Views.plannedTargetLevels(midpointPlan), []); // Midpoint checks must never become exit targets.
const clearedMidpoints = add('disabled and unfilled midpoint checks clear stale levels', 'views', 'nativeViews', [{ symbol: 'NVDA', timestamp: base, plan: {
    long: { enabled: false, gapAndGoPlan: { midpointCheck: 175.73 } },
    short: { enabled: true, gapAndCrapPlan: {}, gapDownAndGoDownPlan: { midpointCheck: 0 } },
} }]).find(message => message.type === 'key_levels_config');
assert.deepEqual(clearedMidpoints.levels, []);
const momentumTargets = Array(10).fill(105);
const allMomentum = add('empty target list builds ten momentum partials', 'targets', 'allocateTargetPartials', [[], 103, 100, 98, true, momentumTargets]);
assert.equal(allMomentum.length, 10);
assert.equal(allMomentum.filter(partial => partial.rowIndex !== undefined).length, 0);
assert.equal(allMomentum.reduce((quantity, partial) => quantity + partial.quantity, 0), 103);
const fullCommitment = [{ level: 110, partialCount: 10 }];
assert.equal(add('one target can reserve all ten', 'targets', 'allocateTargetPartials', [fullCommitment, 103, 100, 98, true, []]).filter(partial => partial.target === 110).length, 10);
const longRows = [{ level: 110, partialCount: 1 }, { level: 120, partialCount: 2 }, { level: 110, partialCount: 1 }];
const longPartials = add('three target rows including a duplicate level', 'targets', 'allocateTargetPartials', [longRows, 103, 100, 98, true, momentumTargets]);
assert.deepEqual(longPartials.map(partial => partial.rowIndex), [0, 1, 1, 2, undefined, undefined, undefined, undefined, undefined, undefined]);
assert.deepEqual(longPartials.map(partial => partial.quantity), [10, 10, 10, 10, 11, 11, 11, 10, 10, 10]);
const early = { lot: 'original', executionId: 'original-partial', price: 119, quantity: 6 };
const credits = add('fill credit ignores adds and duplicates and favors the farther row', 'targets', 'creditOriginalFills', [longRows, longPartials, 100, true, [
    { lot: 'add', executionId: 'add-profit', price: 122, quantity: 20 }, early, early,
    { lot: 'original', executionId: 'below-threshold', price: 108.49, quantity: 10 },
    { lot: 'original', executionId: 'at-threshold', price: 108.5, quantity: 12 },
]]);
assert.deepEqual(credits.map(row => row.credited), [10, 6, 2]);
const shortRows = [{ level: 90, partialCount: 1 }];
const shortPartials = add('one short target leaves nine momentum partials', 'targets', 'allocateTargetPartials', [shortRows, 100, 100, 102, false, Array(9).fill(95)]);
assert.deepEqual(shortPartials[0], { quantity: 10, target: 90, stop: 102, rowIndex: 0 });
assert.equal(add('short floor excludes a fill one cent too high', 'targets', 'creditOriginalFills', [shortRows, shortPartials, 100, false, [
    { lot: 'original', executionId: 'high', price: 91.51, quantity: 10 },
    { lot: 'original', executionId: 'eligible', price: 91.50, quantity: 4 },
]])[0].remaining, 6);
for (const [action, proposedPrice, allowed] of [['takeProfit', 108.5, true], ['moveTarget', 108.5, false], ['moveStop', 108.5, false], ['moveStop', 110, false], ['moveStop', 110.01, true]]) {
    assert.equal(add(`${action} at ${proposedPrice}`, 'targets', 'targetPartialPriceAllowed', [{ action, isLong: true, originalTarget: 110,
        currentPrice: action === 'moveTarget' ? 110 : 98, proposedPrice, threshold: 108.5 }]), allowed);
}
const pairs = Array.from({ length: 20 }, (_, index) => ({ pairId: `pair-${index + 1}`,
    ...([2, 9].includes(index) && { reservedChange: { action: 'moveStop', isLong: true, originalTarget: 110,
        currentPrice: 98, proposedPrice: 106, threshold: 108.5 } }),
}));
const fullBatch = add('T adjusts all eligible original and later partials', 'targets', 'selectTargetBatch', [pairs, false]);
assert.equal(fullBatch.selected.length, 18);
assert.deepEqual(fullBatch.blocked, ['pair-3', 'pair-10']);
const halfBatch = add('G halves the eligible pairs after filtering', 'targets', 'selectTargetBatch', [pairs, true]);
assert.deepEqual(halfBatch.selected, fullBatch.selected.slice(0, 9));
// Bookmap's native sizing menu and risk display intentionally differ from the browser.
const nativeRisk = {
    'local views: local execution inputs long with captured sizing and stop-only pair': [9, '0.09R'],
    'local views: local execution inputs short ordered limits descending': [12, '0.12R'],
    'local views: single large exit disables split partials': [10, '0.1R'],
    'empty held-symbol display clears old buttons and levels': [null, 'n/a'],
};
const nativeFixtures = structuredClone(fixtures);
for (const fixture of nativeFixtures) {
    // Bookmap retired its watchlist attention limit and keeps its own risk buttons.
    if (fixture.name === 'watchlist attention limit') {
        fixture.name = 'fifth selected stock still requires a valid plan';
        fixture.error = 'NVDA missing trading plans';
    }
    if (fixture.name === 'five stocks block execution inputs') {
        fixture.name = 'five stocks allow execution inputs';
        fixture.result.entryContext.watchlistBlockReason = '';
    }
    if (fixture.kind !== 'views' || fixture.method !== 'nativeViews') continue;
    for (const message of fixture.result) {
        if (message.type === 'trade_button_config') for (const book of message.tradebooks) {
            book.entryMethods = ['0.1 R', '0.2 R', ...book.entryMethods.filter(method => method.endsWith(' sh'))];
        }
        if (message.type === 'account_state' && nativeRisk[fixture.name]) {
            [message.position.riskPercent, message.position.riskText] = nativeRisk[fixture.name];
        }
    }
}
for (const [path, data] of [['../src/trading/state-fixtures.json', fixtures], ['../../bookmap-plugin/src/test/resources/state-fixtures.json', nativeFixtures]]) {
    const url = new URL(path, import.meta.url), text = JSON.stringify(data, null, 2) + '\n';
    if (process.argv.includes('--check')) { if (readFileSync(url, 'utf8') !== text) throw new Error(`Fixture drift: ${url}`); } else writeFileSync(url, text);
}
console.log(`Verified ${fixtures.length} account/state/config scenarios through production TS core.`);
