/**
 * 3.19.3: the advantage per kWh in the cheapest block is the average price of today minus the average
 * price of the cheapest block of today. Expected amounts are calculated by hand from real prices.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};
const { calculateDayAdvantage } = require('../../.homeybuild/lib/shared/adaptive/price-day-advantage');

const DRIVERS = ['tuya', 'modbus', 'aurora3'].filter((driver) => fs.existsSync(
  path.join(__dirname, `../../.homeybuild/lib/${driver}/services/adaptive-control-service.js`),
));
const services = Object.fromEntries(DRIVERS.map((driver) => [
  driver,
  // eslint-disable-next-line import/no-dynamic-require, global-require
  require(`../../.homeybuild/lib/${driver}/services/adaptive-control-service`).AdaptiveControlService,
]));
Module._load = originalLoad;

const HOUR = 3600 * 1000;
const AMSTERDAM = 'Europe/Amsterdam';
const near = (actual, expected, margin, message) => assert.ok(Math.abs(actual - expected) <= margin, `${message ?? ''} ${actual} ≠ ${expected}`);
const hours = (start, prices) => prices.map((price, i) => ({ timestamp: start + i * HOUR, price }));

/** All-in prices per hour (€/kWh) of two days in December 2026 */
const DAY_24 = [0.1542, 0.1678, 0.1562, 0.1496, 0.1432, 0.1453, 0.183, 0.2246, 0.2669, 0.2809, 0.2687, 0.256,
  0.2453, 0.2521, 0.2631, 0.2843, 0.2986, 0.304, 0.2994, 0.2962, 0.2982, 0.2954, 0.2972, 0.2899];
const DAY_28 = [0.1408, 0.1381, 0.1359, 0.1304, 0.1306, 0.1316, 0.1351, 0.1418, 0.1673, 0.1908, 0.1896, 0.1776,
  0.1729, 0.1712, 0.2066, 0.2324, 0.2763, 0.2923, 0.3166, 0.3156, 0.2929, 0.2819, 0.2549, 0.2206];
const MIDNIGHT_24 = Date.UTC(2026, 11, 23, 23);
const MIDNIGHT_28 = Date.UTC(2026, 11, 27, 23);

test('two real days: the average minus the cheapest four hours', () => {
  // 24 December: average 0.2425, 02:00–06:00 (0.1562 + 0.1496 + 0.1432 + 0.1453) / 4 = 0.1486
  near(calculateDayAdvantage(hours(MIDNIGHT_24, DAY_24), 4, MIDNIGHT_24 + 9 * HOUR, AMSTERDAM), 0.0939, 0.0001);
  // 28 December: average 0.2018, 03:00–07:00 (0.1304 + 0.1306 + 0.1316 + 0.1351) / 4 = 0.1319
  near(calculateDayAdvantage(hours(MIDNIGHT_28, DAY_28), 4, MIDNIGHT_28 + 9 * HOUR, AMSTERDAM), 0.0699, 0.0001);
});

test('the amount is the same all day and the prices of tomorrow do not count', () => {
  // Tomorrow the prices are far apart; that says nothing about today
  const prices = [...hours(MIDNIGHT_24, DAY_24), ...hours(MIDNIGHT_24 + 24 * HOUR, Array.from({ length: 24 }, (_, i) => (i < 4 ? -0.5 : 0.9)))];
  for (let minute = 0; minute < 24 * 60; minute += 5) {
    near(calculateDayAdvantage(prices, 4, MIDNIGHT_24 + minute * 60000, AMSTERDAM), 0.0939, 0.0001, `minute ${minute}`);
  }
});

test('equal prices give no advantage, negative prices count in full', () => {
  near(calculateDayAdvantage(hours(MIDNIGHT_24, Array(24).fill(0.27)), 4, MIDNIGHT_24, AMSTERDAM), 0, 1e-9);
  // Average (4 × −0.10 + 20 × 0.02) / 24 = 0; the block costs −0.10
  near(calculateDayAdvantage(hours(MIDNIGHT_24, DAY_24.map((_, i) => (i < 4 ? -0.10 : 0.02))), 4, MIDNIGHT_24, AMSTERDAM), 0.10, 1e-9);
});

test('with less than three quarters of the day known, or without a whole block, there is no amount', () => {
  assert.strictEqual(calculateDayAdvantage([], 4, MIDNIGHT_24, AMSTERDAM), null);
  assert.strictEqual(calculateDayAdvantage(hours(MIDNIGHT_24 + 7 * HOUR, DAY_24.slice(7)), 4, MIDNIGHT_24 + 8 * HOUR, AMSTERDAM), null, '17 hours');
  assert.notStrictEqual(calculateDayAdvantage(hours(MIDNIGHT_24 + 6 * HOUR, DAY_24.slice(6)), 4, MIDNIGHT_24 + 8 * HOUR, AMSTERDAM), null, '18 hours');
  const everyFifthMissing = hours(MIDNIGHT_24, DAY_24).filter((_, i) => i % 5 !== 4);
  assert.strictEqual(calculateDayAdvantage(everyFifthMissing, 8, MIDNIGHT_24, AMSTERDAM), null, 'never 8 hours in a row');
});

test('the days on which the clock changes have 23 and 25 hours', () => {
  const spring = Date.UTC(2026, 2, 28, 23); // 29 March 2026, 23 hours
  const autumn = Date.UTC(2026, 9, 24, 22); // 25 October 2026, 25 hours
  for (const [start, length] of [[spring, 23], [autumn, 25]]) {
    // The last hour of the day is cheap; the hour after midnight is free and does not count
    const prices = Array.from({ length: length + 1 }, (_, i) => (i === length && -1) || (i === length - 1 && 0.1) || 0.3);
    const average = (0.3 * (length - 1) + 0.1) / length;
    near(calculateDayAdvantage(hours(start, prices), 1, start + 12 * HOUR, AMSTERDAM), average - 0.1, 1e-9, `${length} hours`);
  }
});

// ==================== In the app ====================

function createService(driver, settings) {
  const store = {};
  const written = {};
  const device = {
    homey: {
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      clock: { getTimezone: () => AMSTERDAM },
      flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
    },
    getSetting: (key) => settings[key] ?? null,
    getSettings: () => settings,
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    getCapabilityValue: () => null,
    hasCapability: () => true,
    setCapabilityValue: async (key, value) => {
      written[key] = value;
    },
    log: () => {},
    error: (...args) => {
      throw new Error(args.join(' '));
    },
  };
  return { service: new services[driver]({ device, logger: () => {} }), written };
}

/** Replaces the clock of the app; returns a function to set the time */
function mockNow(context, start) {
  let now = start;
  context.mock.method(Date, 'now', () => now);
  return (time) => {
    now = time;
  };
}

for (const driver of DRIVERS) {
  test(`${driver}: the sensor keeps the amount all day, also after new prices and a restart`, async (context) => {
    const setNow = mockNow(context, MIDNIGHT_24);
    let { service, written } = createService(driver, { adaptive_price_block_hours: 4 });
    const receive = (day, from) => service.energyOptimizer.setExternalPrices(Object.fromEntries(day.slice(from).map((price, i) => [i, price])));
    receive(DAY_24, 0);
    for (let hour = 0; hour < 24; hour++) {
      setNow(MIDNIGHT_24 + hour * HOUR + 60000);
      // The prices arrive again every three hours, without the hours that have passed
      if (hour % 3 === 0) receive(DAY_24, hour);
      if (hour === 14) {
        const state = JSON.parse(JSON.stringify(service.energyOptimizer.getState()));
        ({ service, written } = createService(driver, { adaptive_price_block_hours: 4 }));
        service.energyOptimizer.restoreState(state);
      }
      // eslint-disable-next-line no-await-in-loop
      await service.updateEnergyPriceCapabilities();
      assert.strictEqual(written.adlar_price_savings_potential, 0.094, `hour ${hour}`);
    }
  });

  test(`${driver}: the block length from the settings counts`, async (context) => {
    mockNow(context, MIDNIGHT_24);
    const { service, written } = createService(driver, { adaptive_price_block_hours: 1 });
    service.energyOptimizer.setExternalPrices(Object.fromEntries(DAY_24.map((price, i) => [i, price])));
    await service.updateEnergyPriceCapabilities();
    assert.strictEqual(written.adlar_price_savings_potential, 0.099, '0.2425 − 0.1432');
  });
}
