import * as AreaRules from '../trading/core/configuration/entryAreas.ts';
import { checkEntryAreas } from '../trading/core/configuration/entryAreas.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateEntryTargets } from '../algorithms/entryTargets.ts';
import { sharesForRisk } from '../algorithms/riskSizing.ts';
import { createBracketedEquityEntry } from '../api/schwab/entryOrderFactory.ts';
import { evaluateEntryVolumeRules } from '../controllers/entryRuleDecision.ts';
import ts from 'typescript';
import * as Sizing from '../trading/core/algorithms/entrySizing.ts';
import { nativeViews } from '../trading/core/controllers/nativeViews.ts';
import { createExecutionInputs } from '../trading/core/controllers/executionInputs.ts';
import { TradeState } from '../trading/core/state/tradeState.ts';

const fixtures = JSON.parse(readFileSync(new URL('./direct-entry-fixtures.json', import.meta.url), 'utf8'));

test('entry methods use default exit partials except for 0.1R', () => {
    const source = readFileSync(new URL('../utils/helper.ts', import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    const helper: any = {};
    new Function('require', 'exports', compiled.outputText)(
        (id: string) => id === '../config/globalSettings' ? { batchCount: 10 } : Sizing, helper);
    assert.deepEqual(helper.returnDefaultEntryMethods(), ['1 R', '0.5 R', '0.3 R', '0.2 R', '0.1 R']);
    for (const [method, risk, count] of [['1 R', 1, 10], ['0.5 R', 0.5, 10], ['0.3 R', 0.3, 10], ['0.2 R', 0.2, 10], ['0.1 R', 0.1, 1]]) {
        assert.equal(helper.getRiskMultiplierFromEntryMethod(method), risk);
        assert.equal(helper.getPartialCountFromEntryMethod(method), count);
    }
});
test('native entry fixtures agree with production risk, rule, target and bracket helpers', () => {
    for (const fixture of fixtures.filter((value: any) => !value.error)) {
        const context = fixture.state.entryContext, entry = fixture.entry;
        const body = fixture.requests[0].body;
        const orderPrice = fixture.orderEntry ?? (entry.isLong ? 10.01 : 9.99);
        const orderStop = fixture.orderStop ?? (entry.isLong ? 9.49 : 10.51);
        const count = fixture.count ?? 10;
        const fixedQuantity = Sizing.fixedSharesFromMethod(fixture.action.entry_method) ?? (!fixture.action.entry_method ? context.fixedQuantity : 0);
        const targetRisk = fixedQuantity > 0 ? orderStop : entry.stopOutPrice;
        let quantity = fixedQuantity > 0 ? fixedQuantity : sharesForRisk(Math.abs(orderPrice - targetRisk), entry.multiplier, context.riskDollars);
        const targets = calculateEntryTargets(quantity, orderPrice, targetRisk, entry.isLong, fixture.action.orderbook, count);
        if (fixture.halfBuyingPower) {
            quantity /= 2;
            targets.forEach(target => { target.quantity /= 2; });
        }
        assert.equal(quantity, entry.submitEntryResult.totalQuantity, fixture.name);
        assert.deepEqual(targets, entry.submitEntryResult.profitTargets, fixture.name);
        assert.deepEqual(createBracketedEquityEntry('AAPL', entry.isLong, body.orderType, quantity, orderPrice, targets, orderStop), body, fixture.name);
        const decision = evaluateEntryVolumeRules({ volumes: context.volumes, initialSize: context.liquidityScale });
        const methodMatch = fixture.action.entry_method?.trim().match(/(?:^|\s)(\d+(?:\.\d+)?)\s*R$/i);
        const methodMultiplier = methodMatch && Number(methodMatch[1]) > 0 ? Number(methodMatch[1]) : 1;
        assert.equal(decision.multiplier * methodMultiplier, entry.multiplier, fixture.name);
    }
});
test('entry areas include both bounds and reject gaps and empty directions', () => {
    const areas = [{ low: 10, high: 11 }, { low: 12, high: 13 }];
    for (const isLong of [true, false]) {
        for (const price of [10, 10.01, 11, 12, 13]) assert.doesNotThrow(() => checkEntryAreas(areas, price, isLong));
        for (const price of [9.99, 11.01, 11.99, 13.01]) assert.throws(() => checkEntryAreas(areas, price, isLong));
        assert.throws(() => checkEntryAreas([], 10, isLong));
        assert.throws(() => checkEntryAreas(undefined, 10, isLong));
        assert.throws(() => checkEntryAreas([{ low: 11, high: 10 }], 10, isLong));
    }
});

test('configured share options preserve order and ten integer partials', () => {
    assert.deepEqual(Sizing.entryMethods([100, 50, 100, 9, 10.5, NaN]), ['1 R', '0.5 R', '0.3 R', '0.2 R', '0.1 R', '100 sh', '50 sh']);
    assert.equal(Sizing.fixedSharesFromMethod('100 sh'), 100);
    assert.equal(Sizing.fixedSharesFromMethod('0.1 R'), undefined);
    for (const quantity of [50, 100, 75]) {
        const targets = calculateEntryTargets(quantity, 10, 9, true, undefined, Sizing.FIXED_SHARE_PARTIALS);
        assert.equal(targets.length, 10);
        assert.equal(targets.reduce((sum, target) => sum + target.quantity, 0), quantity);
        assert.ok(targets.every(target => Number.isInteger(target.quantity) && target.quantity > 0));
    }
});

test('native panel takes share buttons from the symbol plan and hides them for an empty list', () => {
    for (const fixedShares of [[100, 50], []]) {
        const messages = nativeViews({ type: 'account_ready', symbol: 'AAPL', timestamp: 1,
            plan: { fixedShares, long: { gapAndGoPlan: { planConfigs: {}, support: { low: 9, high: 10 } } }, short: {} } });
        const config = messages.find(message => message.type === 'trade_button_config')!;
        assert.deepEqual(config.tradebooks[0].entryMethods, [...['1 R', '0.5 R', '0.3 R', '0.2 R', '0.1 R'], ...fixedShares.map(quantity => `${quantity} sh`)]);
    }
});

test('symbol share options reach the executor through execution inputs', () => {
    const fixtures = JSON.parse(readFileSync(new URL('../trading/state-fixtures.json', import.meta.url), 'utf8'));
    const args = structuredClone(fixtures.find((fixture: any) => fixture.kind === 'inputs').args);
    args[1].fixedShares = [100, 50];
    args[6] = new TradeState('2026-10-01', 25000, args[10] - 1000, args[6]);
    const snapshot = (createExecutionInputs as any)(...args);
    assert.deepEqual(snapshot.entryContext.fixedShares, [100, 50]);
    args[1].fixedShares.push(200);
    assert.deepEqual(snapshot.entryContext.fixedShares, [100, 50]);
});

test('live entries default to ten partials and preserve actual captured counts', () => {
    const source = readFileSync(new URL('../controllers/orderFlow.ts', import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    const flow: any = {}, requests: any[] = [];
    const mocks: Record<string, any> = {
        './targetExits': { sizeTargetEntry: () => undefined },
        '../trading/core/algorithms/entrySizing': Sizing,
        './entryAreaRules': { requireEntryPrice: (_: string, side: boolean, price: number) => { AreaRules.checkEntryAreas([{ low: 9, high: 11 }], price, side); return price; }, bufferedEntryPrice: (_: string, side: boolean, price: number, buffered: number) => AreaRules.entryAreaOrderPrice([{ low: 9, high: 11 }], price, buffered, side) },
        '../models/models': { OrderType: { STOP: 'STOP', LIMIT: 'LIMIT', MARKET: 'MARKET' }, getCurrentPrice: () => 10, getFixedQuantityFromInput: () => 999 },
        '../config/config': { getProfileSettingsForSymbol: () => ({ isEquity: true }) },
        '../firestore': { logInfo: () => {}, logError: () => {}, logDebug: () => {} },
        '../trading/core/controllers/workflows': { buyingPowerTargets: (targets: any[]) => ({ targets, totalQuantity: targets.reduce((sum, target) => sum + target.quantity, 0), insufficient: false }) },
        '../algorithms/riskManager': { calculateTotalShares: () => 1000, getAvailableBuyingPower: () => 1000000, addCents: (price: number) => price + 0.01, minusCents: (price: number) => price - 0.01 },
        '../algorithms/takeProfit': { BatchCount: 5, getPartialsCountForRiskMultiplier: (multiple: number) => Math.max(1, Math.round(10 * multiple)), getEntryProfitTargets: (_: string, quantity: number, entry: number, stop: number, isLong: boolean, walls: any, __: any, count: number) => calculateEntryTargets(quantity, entry, stop, isLong, walls, count) },
        '../api/broker': { submitEntryOrderWithMultipleBrackets: (_: string, quantity: number, isLong: boolean, type: string, entry: number, targets: any[]) => requests.push({ quantity, isLong, type, targets }) },
    };
    new Function('require', 'exports', compiled.outputText)((id: string) => mocks[id] ?? {}, flow);
    for (const quantity of [50, 100, 75]) for (const isLong of [true, false]) for (const market of [true, false]) {
        const plan = { planConfigs: { sizingCount: 5 } }, parameters = { entryMethod: `${quantity} sh` };
        if (market) flow.submitMarketEntryOrders('AAPL', 10, isLong ? 9 : 11, 9, isLong, 0.5, plan, 'test', {}, parameters);
        else flow.submitBreakoutOrders('AAPL', 10, isLong ? 9 : 11, 9, isLong, 0.5, plan, 'test', {}, '', parameters);
        const request = requests.at(-1);
        assert.equal(request.quantity, quantity);
        assert.equal(request.targets.length, 10);
        assert.equal(plan.planConfigs.sizingCount, 10);
        assert.equal(request.type, market ? 'MARKET' : 'STOP');
    }
    const dailyPlan: any = {};
    flow.submitBreakoutOrders('AAPL', 10, 9, 9, true, 1, dailyPlan, 'test', {}, '');
    assert.equal(requests.at(-1).targets.length, 10);
    assert.equal(dailyPlan.planConfigs.sizingCount, 10);
    const savedTrade: any = { planConfigs: { sizingCount: 5 } };
    flow.submitBreakoutOrders('AAPL', 10, 9, 9, true, 1, savedTrade, 'test', {}, '');
    assert.equal(requests.at(-1).targets.length, 5);
    assert.equal(savedTrade.planConfigs.sizingCount, 5);
    const reducedTrade: any = {};
    flow.submitBreakoutOrders('AAPL', 10, 9, 9, true, 0.5, reducedTrade, 'test', {}, '', { entryMethod: '0.5 R' });
    assert.equal(requests.at(-1).targets.length, 5);
    assert.equal(reducedTrade.planConfigs.sizingCount, 5);
    mocks['../models/models'].getFixedQuantityFromInput = () => 5;
    const smallTrade: any = {};
    flow.submitBreakoutOrders('AAPL', 10, 9, 9, true, 1, smallTrade, 'test', {}, '');
    assert.equal(requests.at(-1).targets.length, 5);
    assert.equal(smallTrade.planConfigs.sizingCount, 5);
});

test('live wall-reversal entries use manual areas instead of setup support or resistance', () => {
    const compiled = ts.transpileModule(readFileSync(new URL('../tradebooks/bookmapWallReversal.ts', import.meta.url), 'utf8'),
        { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    const exported: any = {};
    const plan: any = { long: { entryAreas: [{ low: 20, high: 21 }] }, short: { entryAreas: [{ low: 20, high: 21 }] } };
    const mocks: Record<string, any> = {
        './baseTradebook': { Tradebook: class {} },
        '../trading/core/configuration/entryAreas': AreaRules,
        '../models/tradingPlans/tradingPlans': { getTradingPlans: () => plan },
    };
    new Function('require', 'exports', compiled.outputText)((id: string) => mocks[id] ?? {}, exported);
    for (const isLong of [true, false]) {
        const book = Object.create(exported.BookmapWallReversal.prototype);
        Object.assign(book, { symbol: 'AAPL', isLong, entryArea: { low: 9, high: 11, requireEntryWithinRange: true } });
        assert.equal(book.getAllowedReasonForEntryPrice(20).allowed, true);
        assert.equal(book.getAllowedReasonForEntryPrice(10).allowed, false);
        plan[isLong ? 'long' : 'short'].entryAreas = [];
        assert.equal(book.getAllowedReasonForEntryPrice(20).allowed, false);
    }
});

test('volume sizing needs no price levels and preserves the thin-volume reduction', () => {
    const full = evaluateEntryVolumeRules({ initialSize: 0.4, volumes: [500000, 300000, 250000] });
    assert.equal(full.multiplier, 0.4);
    assert.deepEqual(full.messages, []);
    const thin = evaluateEntryVolumeRules({ initialSize: 0.4, volumes: [500000, 80000, 60000] });
    assert.equal(thin.multiplier, 0.2);
    assert.match(thin.messages[0], /minimum volume/);
    assert.equal(evaluateEntryVolumeRules({ initialSize: 0.4, volumes: [] }).multiplier, 0.4);
});

test('same-direction entry sizing always uses the remaining risk budget', () => {
    const compiled = ts.transpileModule(readFileSync(new URL('../algorithms/riskManager.ts', import.meta.url), 'utf8'),
        { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
    const risk: any = {};
    let quantity = 1000, average = 10.6, stop = 9.5;
    const mocks: Record<string, any> = {
        '../models/models': {
            getPositionNetQuantity: () => quantity, getAveragePrice: () => average,
            getPosition: () => quantity ? { netQuantity: quantity } : undefined,
            getExitOrdersPairs: () => [{ STOP: { price: stop, quantity: Math.abs(quantity) } }],
        },
        '../firestore': { logError: () => {} },
    };
    new Function('require', 'exports', compiled.outputText)((id: string) => mocks[id] ?? {}, risk);
    for (const isLong of [true, false]) {
        quantity = isLong ? 1000 : -1000; stop = isLong ? 9.5 : 10.5;
        average = isLong ? 10.6 : 9.4;
        assert.equal(risk.getRiskMultiplerForNextEntry('AAPL', isLong, {}), 0.1);
        average = isLong ? 10.71 : 9.29;
        assert.equal(risk.getRiskMultiplerForNextEntry('AAPL', isLong, {}), 0);
        assert.equal(risk.getRiskMultiplerForNextEntry('AAPL', !isLong, {}), 1);
        average = stop;
        assert.equal(risk.getRiskMultiplerForNextEntry('AAPL', isLong, {}), 1);
    }
    quantity = 0;
    assert.equal(risk.getRiskMultiplerForNextEntry('AAPL', true, {}), 1);
});
