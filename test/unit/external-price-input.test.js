/**
 * v3.18.0: prices per quarter and all-in prices (settings price_input_interval and price_input_type).
 * The conversion itself, and the flow card of all three drivers with the real optimizer.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { resolvePriceInput, toHourlyMarketPrices } = require('../../.homeybuild/lib/shared/adaptive/external-price-input');
const {
  countSentPrices, isUnexpectedPriceCount, PRICE_COUNT_NOTICE_STORE_KEY,
} = require('../../.homeybuild/lib/shared/adaptive/external-price-count-notice');

const SURCHARGES = { storageFee: 0.0182, energyTax: 0.11085, vatPercentage: 21 };
const RANGE = { MIN: -1, MAX: 5 };
const asOffsets = (prices) => Object.fromEntries(prices.map((p, i) => [String(i), p]));
const allIn = (market) => market * 1.21 + 0.0182 + 0.11085;
const convert = (prices, interval, type, surcharges = SURCHARGES) => (
  toHourlyMarketPrices(prices, {
    interval, type, surcharges, range: RANGE,
  })
);

test('missing or unknown settings give prices per hour and bare market prices', () => {
  assert.deepStrictEqual(resolvePriceInput(() => undefined), { interval: 'hour', type: 'market' });
  assert.deepStrictEqual(resolvePriceInput(() => null), { interval: 'hour', type: 'market' });
  assert.deepStrictEqual(resolvePriceInput(() => 'other'), { interval: 'hour', type: 'market' });
  const settings = { price_input_interval: 'quarter', price_input_type: 'all_in' };
  assert.deepStrictEqual(resolvePriceInput((key) => settings[key]), { interval: 'quarter', type: 'all_in' });
});

test('with the defaults the prices pass unchanged, invalid values included', () => {
  const prices = {
    0: 0.1, 1: -0.02, x: 0.3, 2: 'a',
  };
  assert.strictEqual(convert(prices, 'hour', 'market'), prices);
});

test('quarters are averaged per hour, from the start of the current hour', () => {
  assert.deepStrictEqual(
    convert(asOffsets([0.1, 0.2, 0.3, 0.4, -0.05, -0.05, 0.05, 0.05, 0.3]), 'quarter', 'market'),
    { 0: 0.25, 1: 0, 2: 0.3 },
  );
  const day = convert(asOffsets(Array.from({ length: 96 }, (_, i) => Math.floor(i / 4) / 100)), 'quarter', 'market');
  assert.deepStrictEqual(day, asOffsets(Array.from({ length: 24 }, (_, i) => i / 100)));
});

test('quarters that are not a price or out of range do not count in the average', () => {
  const prices = {
    0: 0.1, 1: 90, 2: NaN, 3: 0.3, 4: 'a', '-1': 0.5, x: 0.5,
  };
  assert.deepStrictEqual(convert(prices, 'quarter', 'market'), { 0: 0.2 });
});

test('all-in prices lose the surcharges once, also when negative or without surcharges', () => {
  const market = [0.08, 0.04, 0, -0.05];
  assert.deepStrictEqual(convert(asOffsets(market.map(allIn)), 'hour', 'all_in'), asOffsets(market));
  const none = { storageFee: 0, energyTax: 0, vatPercentage: 0 };
  assert.deepStrictEqual(convert({ 0: 0.2258 }, 'hour', 'all_in', none), { 0: 0.2258 });
});

test('all-in prices per quarter', () => {
  const quarters = [0.06, 0.08, 0.1, 0.12, 0.2, 0.2, 0.2, 0.2].map(allIn);
  assert.deepStrictEqual(convert(asOffsets(quarters), 'quarter', 'all_in'), { 0: 0.09, 1: 0.2 });
});

test('the price limit applies to the bare price, per quarter as per hour', () => {
  const limit = allIn(RANGE.MAX);
  for (const price of [5.2, allIn(0.3), limit, allIn(RANGE.MIN), -0.95]) {
    assert.deepStrictEqual(
      convert(asOffsets(Array(4).fill(price)), 'quarter', 'all_in'), convert({ 0: price }, 'hour', 'all_in'), String(price),
    );
  }
  assert.deepStrictEqual(convert(asOffsets([limit + 0.01, allIn(0.1), allIn(0.3), 90]), 'quarter', 'all_in'), { 0: 0.2 });
  assert.deepStrictEqual(convert(asOffsets([5.2, 0.1, 0.3, 0.2]), 'quarter', 'market'), { 0: 0.2 });
});

test('the number of prices counts empty places and the highest offset', () => {
  assert.strictEqual(countSentPrices('[0.1, null, 0.2, null]'), 4);
  assert.strictEqual(countSentPrices('{"0":0.1,"23":0.2,"x":1,"-1":1}'), 24);
  assert.strictEqual(countSentPrices('{"x":1}'), 0);
});

test('a right choice is never reported and a wrong choice always when tomorrow is included, per hour', () => {
  for (let hour = 0; hour < 24; hour++) {
    for (const hours of [24 - hour, 48 - hour, 49 - hour]) {
      assert.strictEqual(isUnexpectedPriceCount(hours, 'hour'), false);
      assert.strictEqual(isUnexpectedPriceCount(hours * 4, 'quarter'), false);
      if (hours > 24) assert.strictEqual(isUnexpectedPriceCount(hours * 4, 'hour'), true);
      assert.strictEqual(isUnexpectedPriceCount(hours, 'quarter'), hours % 4 !== 0);
    }
    // A list that starts at 14:15, 14:30 or 14:45 instead of 14:00
    for (const late of [1, 2, 3]) {
      assert.strictEqual(isUnexpectedPriceCount((48 - hour) * 4 - late, 'quarter'), true);
    }
  }
});

test('the notices are there in four languages, with the number of prices', () => {
  for (const language of ['en', 'nl', 'de', 'fr']) {
    const texts = require(`../../locales/${language}.json`).flow_notices;
    assert.match(texts.price_count_per_hour, /__count__/);
    assert.match(texts.price_count_per_quarter, /__count__/);
  }
});

/** The flow card handler of a driver with the real optimizer and the given settings. */
function createHandler(driver, settings) {
  const folder = driver === 'aurora3' ? 'modbus' : driver;
  const { EnergyPriceOptimizer } = require(`../../.homeybuild/lib/${folder}/adaptive/energy-price-optimizer`);
  const { FlowCardManagerService } = require(`../../.homeybuild/lib/${driver}/services/flow-card-manager-service`);
  const optimizer = new EnergyPriceOptimizer({
    thresholds: {
      veryLow: 0.04, low: 0.06, normal: 0.1, high: 0.12,
    },
    lookAheadHours: 4,
    maxPreHeatOffset: 1.5,
    logger: () => {},
  });
  optimizer.setFinancialComponents(SURCHARGES);
  optimizer.setPriceMode('all_in');
  const stored = [];
  const notices = [];
  const store = {};
  const device = {
    getSetting: (key) => settings[key],
    hasCapability: () => false,
    error: () => {},
    getName: () => 'Heat pump',
    getStoreValue: (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    homey: {
      __: (key, tags) => `${key} ${tags.count}`,
      notifications: { createNotification: async ({ excerpt }) => notices.push(excerpt) },
    },
    serviceCoordinator: { getAdaptiveControl: () => ({ getEnergyPriceOptimizer: () => optimizer }) },
  };
  const service = Object.create(FlowCardManagerService.prototype);
  Object.assign(service, {
    device, logger: () => {}, onExternalPricesData: async (prices) => stored.push(prices),
  });
  const args = (prices) => ({ prices_json: JSON.stringify(prices) });
  const send = (prices) => (driver === 'tuya'
    ? service.handleReceiveExternalEnergyPrices(device, args(prices))
    : service.handleReceiveExternalEnergyPrices(args(prices)));
  return {
    optimizer, stored, send, notices, store, device,
  };
}

for (const driver of ['tuya', 'modbus', 'aurora3']) {
  test(`${driver}: without the settings the flow card works as before`, async () => {
    const { optimizer, stored, send } = createHandler(driver, {});
    await send([0.08, 0.2]);
    assert.deepStrictEqual(stored, [{ 0: 0.08, 1: 0.2 }]);
    assert.ok(Math.abs(optimizer.getEffectivePrice() - allIn(0.08)) < 1e-9);
  });

  test(`${driver}: all-in prices per quarter show the price that was sent and keep the category`, async () => {
    const { optimizer, stored, send } = createHandler(driver, {
      price_input_interval: 'quarter', price_input_type: 'all_in',
    });
    await send([...Array(4).fill(allIn(0.03)), ...Array(4).fill(allIn(0.2))]);
    assert.deepStrictEqual(stored, [{ 0: 0.03, 1: 0.2 }], 'bare hourly prices are kept for a restart');
    assert.ok(Math.abs(optimizer.getEffectivePrice() - allIn(0.03)) < 1e-6);
    assert.strictEqual(optimizer.getCurrentPrice(Date.now()).category, 'very_low');
  });

  test(`${driver}: only unusable quarters give an error and keep the known prices`, async () => {
    const { optimizer, stored, send } = createHandler(driver, { price_input_interval: 'quarter' });
    await send(Array(8).fill(0.08));
    await assert.rejects(send([90, 90, 90, 90]));
    assert.strictEqual(stored.length, 1);
    assert.strictEqual(optimizer.getCurrentPrice(Date.now()).price, 0.08);
  });

  test(`${driver}: an unexpected number of prices is used and reported once`, async () => {
    const settings = {};
    const {
      stored, send, notices, store,
    } = createHandler(driver, settings);
    await send(Array(35).fill(0.1));
    assert.deepStrictEqual(notices, []);
    await send(Array(140).fill(0.1));
    await send(Array(136).fill(0.1));
    assert.deepStrictEqual(notices, ['Heat pump: flow_notices.price_count_per_hour 140']);
    assert.strictEqual(stored.length, 3, 'the prices are used');

    settings.price_input_interval = 'quarter';
    await send(Array(136).fill(0.1));
    await send(Array(35).fill(0.1));
    await send(Array(32).fill(0.1));
    await send(Array(31).fill(0.1));
    assert.deepStrictEqual(notices.slice(1), ['Heat pump: flow_notices.price_count_per_quarter 35']);

    // A flow that sends a wrong list every day stays quiet; after two days without one it is reported again
    const daysAgo = (days) => {
      store[PRICE_COUNT_NOTICE_STORE_KEY].at = Date.now() - days * 24 * 60 * 60 * 1000;
    };
    daysAgo(1);
    await send(Array(35).fill(0.1));
    assert.strictEqual(notices.length, 2);
    daysAgo(2);
    await send(Array(35).fill(0.1));
    assert.strictEqual(notices.length, 3);
  });

  test(`${driver}: a failed notice does not stop the prices and is tried again`, async () => {
    const {
      stored, send, store, device,
    } = createHandler(driver, {});
    device.homey.notifications.createNotification = async () => {
      throw new Error('no notifications');
    };
    await send(Array(96).fill(0.1));
    assert.strictEqual(stored.length, 1);
    assert.deepStrictEqual(store, {});
  });
}
