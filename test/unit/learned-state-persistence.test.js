/**
 * Homey can stop the app without calling onUninit (measured on Homey Pro, see tuya-cop-persistence.test.js).
 * What the COP optimizer, the defrost learner and the Modbus COP service learned must therefore be in the device
 * store as soon as it is measured, not only after a clean shutdown.
 */

'use strict';

/* eslint-disable mocha/handle-done-callback -- node:test passes a context, not a completion callback. */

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

// Standalone apps contain only their own driver
const DRIVERS = ['tuya', 'modbus', 'aurora3'].filter((driver) => fs.existsSync(
  path.join(__dirname, `../../.homeybuild/lib/${driver}/services/adaptive-control-service.js`),
));
const services = Object.fromEntries(DRIVERS.map((driver) => [
  driver,
  // eslint-disable-next-line import/no-dynamic-require, global-require
  require(`../../.homeybuild/lib/${driver}/services/adaptive-control-service`).AdaptiveControlService,
]));
const copServices = Object.fromEntries(DRIVERS.filter((driver) => driver !== 'tuya').map((driver) => [
  driver,
  // eslint-disable-next-line import/no-dynamic-require, global-require
  require(`../../.homeybuild/lib/${driver}/services/modbus-cop-service`).ModbusCOPService,
]));
Module._load = originalLoad;

function createDevice(store, extraSettings = {}) {
  const settings = {
    adaptive_min_setpoint: 18,
    cop_optimizer_enabled: true,
    price_optimizer_enabled: false,
    wind_correction_enabled: false,
    enable_weather_forecast: false,
    ...extraSettings,
  };
  const capabilities = {
    target_temperature: 42,
    'target_temperature.indoor': 20,
    'measure_temperature.outlet': 43.5,
    'measure_temperature.temp_bottom': 43.5,
    'measure_frequency.compressor_strength': 60,
    'measure_frequency.compressor_freq': 60,
    adlar_cop: 4.02,
    adlar_cop_daily: 3.9,
    adlar_simulated_target: 42,
  };
  return {
    capabilities,
    homey: {
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      clock: { getTimezone: () => 'Europe/Amsterdam' },
      setInterval: () => ({}),
      clearInterval: () => {},
      setTimeout: () => ({}),
      clearTimeout: () => {},
      flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
    },
    getSetting: (key) => settings[key],
    getSettings: () => settings,
    getStoreValue: (key) => structuredClone(store[key]),
    setStoreValue: async (key, value) => {
      store[key] = structuredClone(value);
    },
    getCapabilityValue: (key) => capabilities[key] ?? null,
    hasCapability: (key) => Object.prototype.hasOwnProperty.call(capabilities, key),
    setCapabilityValue: async (key, value) => {
      capabilities[key] = value;
    },
    setCapabilityOptions: async () => {},
    getOutdoorTemperatureWithFallback: () => 6.4,
    log: () => {},
    error: () => {},
  };
}

async function startService(driver, store, { indoor = 20, settings = {} } = {}) {
  const service = new services[driver]({ device: createDevice(store, settings), logger: () => {} });
  await service.initialize();
  service.externalTemperature.getIndoorTemperature = () => indoor;
  service.externalTemperature.isConfigured = () => true;
  service.externalTemperature.getIndoorStaleness = () => 'fresh';
  service.isEnabled = true;
  return service;
}

/** Standstill, a run of the given minutes in 5-minute cycles, and standstill again; advances the mocked clock */
async function compressorRun(service, clock, minutes = 30) {
  const { capabilities } = service.device;
  const cycle = async (frequency) => {
    capabilities['measure_frequency.compressor_strength'] = frequency;
    capabilities['measure_frequency.compressor_freq'] = frequency;
    capabilities.adlar_cop = frequency > 0 ? 4.02 : 0;
    await service.executeControlCycle();
    clock.now += 5 * 60 * 1000;
  };
  await cycle(0);
  for (let minute = 0; minute <= minutes; minute += 5) await cycle(60);
  await cycle(0);
}

function mockClock(context) {
  const clock = { now: Date.UTC(2026, 11, 20, 11) };
  context.mock.method(Date, 'now', () => clock.now);
  return clock;
}

for (const driver of DRIVERS) {
  test(`${driver}: a compressor run survives a stop without onUninit`, async (context) => {
    const clock = mockClock(context);
    const store = {};
    const service = await startService(driver, store);
    await compressorRun(service, clock);
    await compressorRun(service, clock);
    assert.strictEqual(service.getCOPOptimizer().getDiagnostics().samplesCollected, 2);

    // The process is gone: no destroy(), a new service reads the same store
    const restarted = await startService(driver, store);
    assert.strictEqual(restarted.getCOPOptimizer().getDiagnostics().samplesCollected, 2);
    assert.strictEqual(store.cop_optimizer_state.history[0].cop, 4.02);
    assert.strictEqual(store.cop_optimizer_state.history[0].minutes, 30);
  });

  test(`${driver}: the COP optimizer learns on the set temperature, not on the measured supply`, async (context) => {
    const clock = mockClock(context);
    const store = {};
    const service = await startService(driver, store);
    await compressorRun(service, clock); // Set to 42 °C, the supply is 43.5 °C
    assert.strictEqual(store.cop_optimizer_state.history[0].setpoint, 42);

    // A supply far above the set temperature is hot water
    service.device.capabilities['measure_temperature.outlet'] = 55;
    service.device.capabilities['measure_temperature.temp_bottom'] = 55;
    await compressorRun(service, clock);
    assert.strictEqual(store.cop_optimizer_state.history.length, 1);
  });

  test(`${driver}: without an outdoor temperature the cycle advises, but learns and corrects nothing with it`, async () => {
    const store = {};
    const service = await startService(driver, store, { indoor: 18.5, settings: { wind_correction_enabled: true } });
    service.device.getOutdoorTemperatureWithFallback = () => null;
    const used = [];
    service.buildingModel.calculateThermalAdjustment = () => used.push('thermal');
    service.windCorrection.calculateCorrection = () => used.push('wind');
    service.copOptimizer.calculateAction = () => used.push('cop');
    service.device.capabilities.adlar_simulated_target = null;
    await service.executeControlCycle();
    assert.deepStrictEqual(used, []);
    assert.strictEqual(store.cop_optimizer_state, undefined);
    assert.ok(service.device.capabilities.adlar_simulated_target > 0);
  });

  test(`${driver}: a defrost event survives a stop without onUninit`, async () => {
    const store = {};
    const service = await startService(driver, store);
    await service.onDefrostComplete(1.5, 240);

    const restarted = await startService(driver, store);
    assert.strictEqual(restarted.defrostLearner.getEventCount(), 1);
  });

  test(`${driver}: work that ends after destroy() does not replace the stored data`, async (context) => {
    const clock = mockClock(context);
    const store = {};
    const service = await startService(driver, store);
    await compressorRun(service, clock);
    await service.onDefrostComplete(1.5, 240);
    await service.destroy();

    await service.onDefrostComplete(2, 200);
    await service.saveLearnedState('cop_optimizer_state');
    assert.strictEqual(store.cop_optimizer_state.history.length, 1);
    assert.strictEqual(store.defrost_learning_state.history[0].durationSec, 240);
  });

  test(`${driver}: a service that never restored leaves the stored data alone`, async () => {
    const saved = { history: [{ cop: 4 }], optimalSettings: [] };
    const store = { cop_optimizer_state: structuredClone(saved) };
    const service = new services[driver]({ device: createDevice(store), logger: () => {} });
    await service.destroy();
    assert.deepStrictEqual(store.cop_optimizer_state, saved);
  });

  test(`${driver}: a failed write does not stop the control cycle`, async (context) => {
    const clock = mockClock(context);
    const store = {};
    const service = await startService(driver, store);
    const { setStoreValue } = service.device;
    service.device.setStoreValue = async (key, value) => {
      if (key === 'cop_optimizer_state') throw new Error('store unavailable');
      await setStoreValue(key, value);
    };
    await compressorRun(service, clock);
    service.device.setStoreValue = setStoreValue;
    await compressorRun(service, clock);
    assert.strictEqual(store.cop_optimizer_state.history.length, 2);
  });
}

for (const driver of Object.keys(copServices)) {
  test(`${driver}: rolling COP and SCOP survive a stop without onUninit`, async (context) => {
    let now = Date.UTC(2026, 11, 20, 11);
    context.mock.method(Date, 'now', () => now);
    const store = {};
    const start = async () => {
      const service = new copServices[driver]({ device: createDevice(store) });
      await service.restore();
      return service;
    };
    const service = await start();
    for (let minute = 0; minute <= 60; minute++) {
      service.rollingCOP.addSample({ thermalOutput: 4000, electricalPower: 1000 });
      service.addSCOPMeasurement(
        { cop: 4, method: 'direct_thermal', confidence: 'high' },
        { ambientTemperature: 6, electricalPower: 1000 },
        { sensors: { compRunningFreq: { value: 60 } } },
      );
      service.maybeUpdateRollingCOPCapabilities(() => {});
      now += 60 * 1000;
    }
    await new Promise(setImmediate);

    const restarted = await start();
    assert.deepStrictEqual(restarted.rollingCOP.exportData(), service.rollingCOP.exportData());
    assert.strictEqual(restarted.rollingCOP.getDailyCOP().averageCOP, 4);
    assert.deepStrictEqual(restarted.scopCalc.exportData(), service.scopCalc.exportData());
    assert.ok(JSON.stringify(store.scop_data).includes('direct_thermal'));
  });
}

// The PI controller averages the last 24 errors outside the deadband (2 hours of control cycles)
const CLASSIC = { adaptive_control_mode: 'classic', adaptive_coast_enabled: false };
const TWO_HOURS = 2 * 60 * 60 * 1000;
const piHistory = (service) => service.heatingController.getErrorHistory();

for (const driver of DRIVERS) {
  test(`${driver}: the PI history survives a stop without onUninit`, async () => {
    const store = {};
    const service = await startService(driver, store, { indoor: 18.5, settings: CLASSIC });
    for (let i = 0; i < 3; i++) await service.executeControlCycle();
    assert.deepStrictEqual(piHistory(service), [1.5, 1.5, 1.5]);

    const restarted = await startService(driver, store, { indoor: 18.5, settings: CLASSIC });
    assert.deepStrictEqual(piHistory(restarted), [1.5, 1.5, 1.5]);
  });

  test(`${driver}: a PI history from more than 2 hours ago is not restored`, async (context) => {
    let now = Date.UTC(2026, 11, 20, 18);
    context.mock.method(Date, 'now', () => now);
    const store = {};
    const service = await startService(driver, store, { indoor: 18.5, settings: CLASSIC });
    await service.executeControlCycle();

    now += TWO_HOURS;
    assert.strictEqual(piHistory(await startService(driver, store, { settings: CLASSIC })).length, 1);
    now += 1;
    assert.deepStrictEqual(piHistory(await startService(driver, store, { settings: CLASSIC })), []);
  });

  test(`${driver}: a PI history stored without a time is not restored`, async () => {
    // Older versions stored the bare list, only when the control was switched off
    const restarted = await startService(driver, { adaptive_pi_history: [2, 2, 2] }, { settings: CLASSIC });
    assert.deepStrictEqual(piHistory(restarted), []);
  });

  test(`${driver}: switching the control off leaves no PI history for later`, async () => {
    const store = {};
    const service = await startService(driver, store, { indoor: 18, settings: CLASSIC });
    await service.start();
    for (let i = 0; i < 3; i++) await service.executeControlCycle();
    await service.stop();
    assert.deepStrictEqual(piHistory(service), []);
    assert.strictEqual(store.adaptive_pi_history, null);

    await service.start();
    assert.deepStrictEqual(piHistory(service), []);
  });
}
