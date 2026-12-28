/**
 * Resetting the building model also clears the learned emitter delay and its stored hours (ADR-066 D8), in the
 * building model service of every driver in this app.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};

const lib = path.join(__dirname, '../../.homeybuild/lib');
const drivers = ['tuya', 'modbus', 'aurora3']
  .filter((driver) => fs.existsSync(path.join(lib, driver, 'services/building-model-service.js')));
const { EmitterDelayEstimator } = require('../../.homeybuild/lib/shared/adaptive/emitter-delay');

const HOUR = 3600 * 1000;
const T0 = Math.floor(Date.UTC(2026, 11, 20) / HOUR);

/** A stored estimator with a learned delay of 90 minutes */
function learnedState() {
  const n = EmitterDelayEstimator.CANDIDATES.length;
  const rows = Array.from({ length: 80 }, (_, i) => ({
    hour: T0 + i, p: new Array(n).fill(2), d: -15, s: 0, m: 1, dT: 0,
  }));
  return {
    version: 1,
    learnedMinutes: 90,
    filters: null,
    last: { timestamp: (T0 + 80) * HOUR, tIndoor: 20 },
    current: null,
    rows,
    hoursSinceEvaluation: 0,
    evaluationPending: false,
    lastEvaluation: null,
  };
}

function createDevice() {
  const settings = {
    building_profile: 'average', building_model_emitter_type: 'radiator', building_model_buffer_volume: 0, enable_dynamic_pint: false,
  };
  const store = { building_model_emitter_delay: learnedState() };
  const values = {};
  return {
    store,
    values,
    homey: {
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      setInterval: () => ({ mocked: true }),
      clearInterval: () => {},
      flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
    },
    serviceCoordinator: { getAdaptiveControl: () => null, getEnergyTracking: () => null },
    getSetting: (key) => settings[key],
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    getCapabilityValue: () => null,
    hasCapability: (key) => key === 'adlar_building_emitter_delay',
    setCapabilityValue: async (key, value) => {
      values[key] = value;
    },
    getCapabilityOptions: () => ({}),
    setCapabilityOptions: async () => {},
    getOutdoorTemperatureWithFallback: () => 5,
  };
}

test('there is at least one driver to check', () => assert.ok(drivers.length > 0));

for (const driver of drivers) {
  test(`${driver}: a building model reset also restarts learning the emitter delay`, async () => {
    // eslint-disable-next-line global-require
    const { BuildingModelService } = require(path.join(lib, driver, 'services/building-model-service'));
    const device = createDevice();
    const service = new BuildingModelService({ device, enableDynamicPInt: false, logger: () => {} });
    await service.initialize();
    assert.strictEqual(service.getLearner().getEmitterDelay(), 90, 'the learned delay is restored');

    await service.reset();

    assert.strictEqual(service.getLearner().getEmitterDelay(), 30, 'the learner uses the start value');
    assert.strictEqual(device.values.adlar_building_emitter_delay, 30, 'and the sensor shows it');
    assert.strictEqual(device.store.building_model_emitter_delay.learnedMinutes, null);
    assert.strictEqual(device.store.building_model_emitter_delay.rows.length, 0);
    await service.destroy();
  });
}
