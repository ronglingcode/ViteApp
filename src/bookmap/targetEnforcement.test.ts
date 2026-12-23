import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import * as Commitment from '../trading/core/controllers/targetCommitment.ts';
import * as Partials from '../trading/core/controllers/targetPartials.ts';
import { validateTradingPlan } from '../trading/core/configuration/tradingConfig.ts';
import type { TradingPlans } from '../models/tradingPlans/tradingPlansModels.ts';
import * as Clock from '../trading/core/marketdata/marketClock.ts';
import { createBracketedEquityEntry } from '../api/schwab/entryOrderFactory.ts';

function load(path: string, mocks: Record<string, any>) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8'), result: Record<string, any> = {};
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    new Function('require', 'exports', compiled.outputText)((id: string) => mocks[id] ?? {}, result);
    return result;
}

test('enabled directions reject the old target key', () => {
    const direction = { enabled: true, finalTargets: [{ level: 110, partialCount: 2 }] };
    const plan = { symbol: 'AMD', analysis: { gap: { pdc: 100 } }, atr: { average: 2 },
        long: direction, short: { enabled: false }, rangeBoundReversalPlan: {} };
    assert.equal(validateTradingPlan(plan as unknown as TradingPlans), 'AMD long structuralTargets must be a list');
    assert.equal(validateTradingPlan({ ...plan, long: { enabled: false }, short: direction } as unknown as TradingPlans),
        'AMD short structuralTargets must be a list');
    const target = load('../controllers/targetExits.ts', {
        '../models/tradingPlans/tradingPlans': { getTradingPlansWithoutDefault: () => plan },
        '../trading/core/controllers/targetPartials.ts': Partials,
    });
    assert.throws(() => target.targetRows('AMD', true), /AMD long structuralTargets must be a list/);
});

test('browser entry, broker fill policy, T/G and Override use one original lot and recorded requests', async () => {
    const rows = [{ level: 110, partialCount: 1 }, { level: 120, partialCount: 1 }];
    const requests: any[] = [], pairs: any[] = [];
    let symbolState: Record<string, any> = {}, saved: Record<string, any> = {}, net = 0;
    const breakout: Record<string, any> = {};
    const model = { getPositionNetQuantity: () => net, getExitPairs: () => pairs,
        getEntryOrders: () => [{ orderID: 'long-entry', isBuy: true }, { orderID: 'short-entry', isBuy: false }],
        getSymbolData: () => ({ bidPrice: 106.99, askPrice: 107.01 }), generateLogTags: () => ({}) };
    const store = { getSymbolState: () => symbolState, getBreakoutTradeState: () => breakout, update: () => { saved = structuredClone(symbolState); } };
    const target = load('../controllers/targetExits.ts', {
        '../models/models': model, '../models/tradingState': store,
        '../models/tradingPlans/tradingPlans': { getTradingPlansWithoutDefault: () => ({ long: { structuralTargets: rows }, short: { structuralTargets: [] } }) },
        '../trading/core/marketdata/marketClock.ts': Clock,
        '../trading/core/controllers/targetCommitment.ts': Commitment, '../trading/core/controllers/targetPartials.ts': Partials,
    });
    const handlers = load('../controllers/handler.ts', {
        '../models/models': model, '../models/tradingState': store, './targetExits': target,
        '../firestore': { logInfo: () => {}, logError: () => {} },
        '../trading/core/controllers/targetCommitment': Commitment,
        './orderFlow': { isStopLeg: () => true }, './adjustExitsHandler': { prepareAdjustStopExits: (_: string, price: number) => ({ newUpdatedPrice: price }) },
        '../api/broker': { replaceExitPairWithNewPrice: (pair: any, price: number) => requests.push({ id: pair.STOP.orderID, price }),
            cancelOrders: (ids: string[]) => requests.push({ cancel: ids }) },
    });
    const capture = target.sizeTargetEntry('AMD', true, 100, 98, 100, [{ target: 105, quantity: 100 }]);
    const opening: any = createBracketedEquityEntry('AMD', true, 'MARKET', 100, 100, capture.slots, 98);
    assert.equal(opening.childOrderStrategies.length, 10);
    assert.equal(Number(opening.childOrderStrategies[0].childOrderStrategies[1].price), 110);
    target.startTargetEntry('AMD', capture);
    target.targetReceipt('AMD', capture, '', '101');
    opening.orderId = '101'; opening.status = 'FILLED';
    const fill = (...executionLegs: { price: number; quantity: number }[]) => [{ activityType: 'EXECUTION', executionType: 'FILL', executionLegs }];
    opening.orderActivityCollection = fill({ price: 100, quantity: 100 });
    const add: any = createBracketedEquityEntry('AMD', true, 'MARKET', 100, 101, capture.slots, 99);
    add.orderId = '102';
    for (const [prefix, order] of [['original', opening], ['add', add]] as const) {
        for (const [index, pair] of order.childOrderStrategies.entries()) {
            pair.orderId = `${prefix}-${index}`;
            const [stop, limit] = pair.childOrderStrategies;
            stop.orderId = `${prefix}-s-${index}`; limit.orderId = `${prefix}-l-${index}`;
            pairs.push({ symbol: 'AMD', STOP: { orderID: stop.orderId, price: Number(stop.stopPrice), quantity: 10 }, LIMIT: { orderID: limit.orderId, price: Number(limit.price), quantity: 10 } });
        }
    }
    net = 200;
    const account = { positions: new Map([['AMD', { netQuantity: net }]]), exitPairs: new Map([['AMD', pairs]]) };
    target.observeTargetOrders([opening, add], account);
    assert.equal(target.sizeTargetEntry('AMD', true, 101, 99, 100, []), undefined);
    await handlers.adjustAllExits('AMD', 106, {});
    assert.equal(requests.length, 18);
    assert.ok(!requests.some(request => /original-s-[01]$/.test(request.id)));
    requests.length = 0;
    await handlers.keyGPressedAtPrice('AMD', 106);
    assert.equal(requests.length, 9);
    const addLimit = add.childOrderStrategies[2].childOrderStrategies[1];
    addLimit.orderActivityCollection = fill({ price: 119, quantity: 10 });
    const originalLimit = opening.childOrderStrategies[2].childOrderStrategies[1];
    originalLimit.orderActivityCollection = fill({ price: 108.49, quantity: 5 }, { price: 108.50, quantity: 5 });
    target.observeTargetOrders([opening, add], account);
    assert.equal(target.targetPolicy('AMD').rules.get('original-l-0').mixed, true);
    assert.equal(target.targetPolicy('AMD').rules.get('original-l-1').mixed, false);
    handlers.overrideTargetExits('AMD');
    assert.deepEqual(requests.at(-1), { cancel: ['long-entry'] });
    symbolState = structuredClone(saved);
    assert.equal(target.targetPolicy('AMD').active, false);
    assert.throws(() => target.requireTargetEntry('AMD', true), /blocks new long/);
    assert.doesNotThrow(() => target.requireTargetEntry('AMD', false));
});

test('P is not routed to an exit action in the browser', () => {
    const keyboard = load('../controllers/keyboardHandler.ts', {
        '../models/models': { getUIState: () => ({ activeSymbol: 'AMD' }), getPositionNetQuantity: () => 80 },
        '../models/tradingState': { getSymbolState: () => ({}) },
        '../utils/helper': { getSecondsSinceMarketOpen: () => 600, getCurrentMarketTime: () => 0 },
        './handler': new Proxy({}, { get: () => assert.fail('P reached an exit handler') }),
        '../firestore': { logInfo: () => assert.fail('P was logged as a handled trading key') },
    });
    keyboard.handleKeyPressed('KeyP', false);
    keyboard.handleKeyPressed('KeyP', true);
});
