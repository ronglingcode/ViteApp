import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEntryAreas, entryAreaOrderPrice, entryAreaZones, entryAreasValidationError } from './entryAreas.ts';

test('one-sided and bounded intervals have inclusive boundaries for either direction', () => {
    for (const side of [true, false]) {
        for (const price of [660, 730, 900, 1e12]) assert.doesNotThrow(() => checkEntryAreas([{ low: 660 }], price, side));
        assert.throws(() => checkEntryAreas([{ low: 660 }], 659.99, side));
        for (const price of [0.01, 660, 700]) assert.doesNotThrow(() => checkEntryAreas([{ high: 700 }], price, side));
        for (const price of [0, 700.01, Infinity, NaN]) assert.throws(() => checkEntryAreas([{ high: 700 }], price, side));
        for (const price of [660, 680, 700]) assert.doesNotThrow(() => checkEntryAreas([{ low: 660, high: 700 }], price, side));
        for (const price of [659.99, 700.01]) assert.throws(() => checkEntryAreas([{ low: 660, high: 700 }], price, side));
    }
    assert.doesNotThrow(() => checkEntryAreas([{ high: 650 }, { low: 700 }], 1e12, true));
    assert.throws(() => checkEntryAreas([{ high: 650 }, { low: 700 }], 680, true));
});

test('empty lists block and malformed bounds never grant unrestricted access', () => {
    for (const areas of [undefined, [], [{}], [null], [[]], [{ low: null }], [{ high: null }],
        [{ low: undefined }], [{ low: '660' }], [{ high: Infinity }], [{ low: NaN }], [{ low: 701, high: 700 }],
        [{ low: 660 }, {}]]) assert.throws(() => checkEntryAreas(areas, 730, true));
    assert.equal(entryAreasValidationError([{ low: 660 }]), '');
    assert.equal(entryAreasValidationError([{ high: 700 }]), '');
});

test('order buffers respect existing edges without creating a missing edge', () => {
    assert.equal(entryAreaOrderPrice([{ low: 660 }], 730, 730.01, true), 730.01);
    assert.equal(entryAreaOrderPrice([{ high: 700 }], 650, 649.99, false), 649.99);
    assert.equal(entryAreaOrderPrice([{ low: 660 }], 660, 659.99, false), 660);
    assert.equal(entryAreaOrderPrice([{ high: 700 }], 700, 700.01, true), 700);
});

test('chart projection preserves omitted bounds, colors, deduplication and disabled sides', () => {
    const plan = { long: { enabled: true, entryAreas: [{ low: 660 }, { low: 660 }] },
        short: { enabled: true, entryAreas: [{ high: 700 }] } };
    assert.deepEqual(entryAreaZones(plan), [
        { low: 660, label: 'Long entry area', color: 'green' },
        { high: 700, label: 'Short entry area', color: 'red' },
    ]);
    plan.long.enabled = false;
    assert.equal(entryAreaZones(plan).length, 1);
    assert.deepEqual(entryAreaZones({ long: { enabled: true, entryAreas: [{}] } }), []);
});
