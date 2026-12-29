/**
 * 3.19.2: the savings potential is 20% of the electricity of the past 24 hours, times the difference
 * between the average price and the price of the cheapest block. Expected amounts are calculated by hand.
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
const { EnergyLast24h } = require('../../.homeybuild/lib/shared/energy-last-24h');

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
const START = Date.UTC(2026, 11, 28, 23); // Midnight in the Netherlands
const near = (actual, expected, margin, message) => assert.ok(Math.abs(actual - expected) <= margin, `${message ?? ''} ${actual} ≠ ${expected}`);

// ==================== Electricity of the past 24 hours ====================

/** A heat pump with 0.6 kWh per hour at night (0–6) and 0.2 kWh during the day: 7.2 kWh per day */
const meterAt = (hour) => {
  const day = Math.floor(hour / 24);
  const rest = hour - day * 24;
  return 1000 + day * 7.2 + Math.min(rest, 6) * 0.6 + Math.max(0, rest - 6) * 0.2;
};

test('the past 24 hours give a whole day at every moment of the day', () => {
  const energy = new EnergyLast24h();
  for (let minute = 0; minute <= 4 * 24 * 60; minute += 5) {
    const hour = minute / 60;
    energy.add(START + hour * HOUR, meterAt(hour));
    if (hour >= 24) near(energy.getKwh(START + hour * HOUR, meterAt(hour)), 7.2, 0.05, `hour ${hour}`);
  }
  assert.ok(energy.getState().length <= 26, 'one reading per hour');
});

test('with 6 to 24 hours the known part counts for a whole day, with less nothing is known', () => {
  const energy = new EnergyLast24h();
  for (let hour = 0; hour <= 12; hour++) energy.add(START + hour * HOUR, 50 + hour * 0.3);
  near(energy.getKwh(START + 12 * HOUR, 53.6), 7.2, 1e-9);
  assert.strictEqual(energy.getKwh(START + 5 * HOUR, 51.5), null);
});

test('a meter that starts again gives no negative or invented use', () => {
  const energy = new EnergyLast24h();
  for (let hour = 0; hour <= 30; hour++) energy.add(START + hour * HOUR, 50 + hour * 0.3);
  assert.strictEqual(energy.getKwh(START + 30.5 * HOUR, 0.1), null);
  energy.add(START + 31 * HOUR, 0.2);
  for (let hour = 32; hour <= 56; hour++) energy.add(START + hour * HOUR, 0.2 + (hour - 31) * 0.3);
  near(energy.getKwh(START + 56 * HOUR, 0.2 + 25 * 0.3), 7.2, 1e-9);
});

test('the readings survive a restart', () => {
  const energy = new EnergyLast24h();
  for (let hour = 0; hour <= 30; hour++) energy.add(START + hour * HOUR, 50 + hour * 0.3);
  const restarted = new EnergyLast24h();
  restarted.restoreState(JSON.parse(JSON.stringify(energy.getState())));
  near(restarted.getKwh(START + 30 * HOUR, 59), 7.2, 1e-9);
  restarted.restoreState({ wrong: true });
  assert.strictEqual(restarted.getKwh(START + 30 * HOUR, 59), null);
});

// ==================== The amount ====================

function createService(driver, prices) {
  const store = {};
  const capabilities = { adlar_external_energy_total: meterAt(0), adlar_external_energy_daily: 0 };
  const device = {
    capabilities,
    homey: {
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      clock: { getTimezone: () => 'Europe/Amsterdam' },
      flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
    },
    getSetting: (key) => ({ adaptive_price_block_hours: 4 }[key]),
    getSettings: () => ({}),
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    getCapabilityValue: (key) => capabilities[key] ?? null,
    hasCapability: () => true,
    setCapabilityValue: async () => {},
    log: () => {},
    error: (...args) => {
      throw new Error(args.join(' '));
    },
  };
  const service = new services[driver]({ device, logger: () => {} });
  const average = prices.reduce((sum, price) => sum + price, 0) / prices.length;
  service.energyOptimizer.priceData = prices.map((price, hour) => ({ timestamp: START + hour * HOUR, price, category: 'normal' }));
  service.energyOptimizer.calculateEffectivePrice = (price) => price;
  return { service, device, average };
}

for (const driver of DRIVERS) {
  // Night 0–4 h € 0.18, the rest of the day € 0.30: average € 0.28, cheapest block € 0.18
  const PRICES = Array.from({ length: 24 }, (_, hour) => (hour < 4 ? 0.18 : 0.30));

  const amountsPerHour = async (context, prices) => {
    let now = START;
    context.mock.method(Date, 'now', () => now);
    const { service, device } = createService(driver, prices);
    const amounts = {};
    for (let hour = 0; hour <= 48; hour++) {
      now = START + hour * HOUR;
      device.capabilities.adlar_external_energy_total = meterAt(hour);
      device.capabilities.adlar_external_energy_daily = meterAt(hour) - meterAt(Math.floor(hour / 24) * 24);
      // eslint-disable-next-line no-await-in-loop
      amounts[hour] = await service.calculateDailySavingsPotential();
    }
    return amounts;
  };

  test(`${driver}: 7.2 kWh, € 0.28 on average and € 0.18 in the cheapest block save € 0.144 per day`, async (context) => {
    const amounts = await amountsPerHour(context, PRICES);
    // 7.2 × 20% × (0.28 − 0.18) = 0.144, just after midnight as well as in the evening
    for (const hour of [24, 25, 30, 36, 47, 48]) near(amounts[hour], 0.144, 0.001, `hour ${hour}`);
  });

  test(`${driver}: equal prices save nothing`, async (context) => {
    const amounts = await amountsPerHour(context, Array(24).fill(0.27));
    near(amounts[48], 0, 1e-9);
  });

  test(`${driver}: negative prices at night count in full`, async (context) => {
    // Average (4 × −0.10 + 20 × 0.02) / 24 = 0; the block costs −0.10: 7.2 × 20% × 0.10 = 0.144
    const amounts = await amountsPerHour(context, Array.from({ length: 24 }, (_, hour) => (hour < 4 ? -0.10 : 0.02)));
    near(amounts[48], 0.144, 0.001);
  });
}
