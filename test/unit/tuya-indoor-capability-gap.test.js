/**
 * Reproduction for todo/evohome-binnentemperatuur.md (Tuya driver).
 *
 * Runs the real compiled code on one simulated Homey device:
 * - the capability groups of MyDevice.handleOptionalCapabilities(),
 * - the flow card input through AdaptiveControlService.receiveExternalTemperature(),
 * - the learning step of BuildingModelService.collectAndLearn(),
 * - the enable path of AdaptiveControlService.onSettings().
 *
 * Tests named "current behaviour" document what the code does today. Tests marked
 * todo describe the behaviour after a fix; node --test reports them without failing.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};

const DeviceModule = require('../../.homeybuild/drivers/intelligent-heat-pump/device');
const { AdaptiveControlService } = require('../../.homeybuild/lib/tuya/services/adaptive-control-service');

const TuyaDevice = DeviceModule.default || DeviceModule;
const INDOOR = 'measure_temperature.indoor';
const TARGET = 'target_temperature.indoor';
const NO_INDOOR = 'No indoor temperature (external sensor flow not running)';
const FIX_TODO = 'fix pending, see todo/evohome-binnentemperatuur.md';

function createDevice(initialSettings) {
  const settings = { ...initialSettings };
  // Capabilities as the v1.4.0/v2.3.5 migrations leave them before handleOptionalCapabilities() runs
  const capabilities = {
    target_temperature: 35,
    [INDOOR]: null,
    [TARGET]: 20,
    adlar_external_indoor_temperature: null,
    adlar_last_indoor_temp_received: null,
    adlar_simulated_target: null,
    adaptive_control_diagnostics: null,
  };
  const options = {};
  const store = {};
  const timeouts = [];

  const device = Object.create(TuyaDevice.prototype);
  Object.assign(device, {
    settings,
    capabilities,
    store,
    timeouts,
    homey: {
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      clock: { getTimezone: () => 'UTC' },
      setInterval: () => ({ mocked: true }),
      clearInterval: () => {},
      setTimeout: (fn, ms) => {
        timeouts.push({ fn, ms });
        return { mocked: true };
      },
      clearTimeout: () => {},
      flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
    },
    getSetting: (key) => settings[key],
    setSettings: async (patch) => {
      Object.assign(settings, patch);
    },
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    hasCapability: (key) => Object.prototype.hasOwnProperty.call(capabilities, key),
    getCapabilityValue: (key) => capabilities[key] ?? null,
    setCapabilityValue: async (key, value) => {
      capabilities[key] = value;
    },
    addCapability: async (key) => {
      // A capability that Homey adds starts without a value
      if (!Object.prototype.hasOwnProperty.call(capabilities, key)) capabilities[key] = null;
    },
    removeCapability: async (key) => {
      delete capabilities[key];
      delete options[key];
    },
    getCapabilityOptions: (key) => options[key] ?? {},
    setCapabilityOptions: async (key, value) => {
      options[key] = value;
    },
    getOutdoorTemperatureWithFallback: () => 5,
    log: () => {},
    error: () => {},
    debugLog: () => {},
  });

  const logs = [];
  device.logs = logs;
  const adaptive = new AdaptiveControlService({
    device,
    logger: (...args) => {
      logs.push(JSON.stringify(args));
    },
  });
  device.serviceCoordinator = {
    getAdaptiveControl: () => adaptive,
    getEnergyTracking: () => ({ getCurrentPowerMeasurement: () => ({ value: 2000 }) }),
  };
  return { device, adaptive };
}

async function learnOnce(adaptive) {
  const model = adaptive.getBuildingModelService();
  await model.collectAndLearn();
  return { blockingReason: model.lastBlockingReason, status: await model.getDiagnosticStatus() };
}

/**
 * Switch adaptive control on in the order of MyDevice.onSettings(): first the capability
 * groups, then the services, and only after onSettings() resolves does Homey save the value.
 *
 * @param getSettingReturnsNew - true when getSetting() inside onSettings() already returns the new value
 */
async function enableAdaptiveControl(device, adaptive, getSettingReturnsNew) {
  if (getSettingReturnsNew) device.settings.adaptive_control_enabled = true;
  await device.handleOptionalCapabilities();
  await adaptive.onSettings(
    { adaptive_control_enabled: false },
    { adaptive_control_enabled: true },
    ['adaptive_control_enabled'],
  );
  device.settings.adaptive_control_enabled = true; // Homey saves the change
  for (const { fn } of device.timeouts.splice(0)) {
    await fn();
  }
}

test('current behaviour: building model on, adaptive control off – the flow value never reaches the model', async () => {
  const { device, adaptive } = createDevice({ building_model_enabled: true, adaptive_control_enabled: false });
  await device.handleOptionalCapabilities();
  assert.strictEqual(device.hasCapability(INDOOR), false, 'indoor temperature removed with adaptive control off');
  assert.strictEqual(device.hasCapability(TARGET), false, 'desired indoor temperature removed as well');

  await adaptive.receiveExternalTemperature(20);
  assert.match(device.capabilities.adlar_last_indoor_temp_received, /20\.0°C$/, 'receipt looks successful');
  assert.strictEqual(device.store.external_indoor_temp, 20, 'value is kept in the store');
  assert.strictEqual(adaptive.getExternalTemperatureService().getIndoorTemperature(), null, 'but nothing reads it');

  const { blockingReason, status } = await learnOnce(adaptive);
  assert.strictEqual(blockingReason, NO_INDOOR);
  assert.strictEqual(status.hasIndoorTemp, false);
  assert.strictEqual(status.indoorTempValue, null);
});

test('control: adaptive control on (as on the own Homey Pro) – the model sees the flow value', async () => {
  const { device, adaptive } = createDevice({ building_model_enabled: true, adaptive_control_enabled: true });
  await device.handleOptionalCapabilities();
  assert.strictEqual(device.hasCapability(INDOOR), true);

  await adaptive.receiveExternalTemperature(20);
  assert.strictEqual(adaptive.getExternalTemperatureService().getIndoorTemperature(), 20);

  const { blockingReason, status } = await learnOnce(adaptive);
  assert.notStrictEqual(blockingReason, NO_INDOOR);
  assert.strictEqual(status.hasIndoorTemp, true);
  assert.strictEqual(status.indoorTempValue, 20);
});

for (const getSettingReturnsNew of [false, true]) {
  const variant = getSettingReturnsNew ? 'getSetting() already new' : 'getSetting() still old';

  test(`current behaviour (${variant}): enabling adaptive control after flow values were received is undone`, async () => {
    const { device, adaptive } = createDevice({ building_model_enabled: true, adaptive_control_enabled: false });
    await device.handleOptionalCapabilities();
    await adaptive.receiveExternalTemperature(20);

    await enableAdaptiveControl(device, adaptive, getSettingReturnsNew);

    assert.strictEqual(device.hasCapability(INDOOR), getSettingReturnsNew, 'capability back only with the new value');
    assert.strictEqual(device.capabilities[INDOOR] ?? null, null, 'and then without a value');
    assert.strictEqual(adaptive.isAdaptiveControlEnabled(), false, 'start() refused');
    assert.ok(
      device.logs.some((line) => line.includes('Cannot start adaptive control: no external indoor temperature configured')),
      'refused because the indoor temperature is missing',
    );
    assert.strictEqual(device.settings.adaptive_control_enabled, false, 'switch reset to off');
  });
}

test('after the fix: building model on, adaptive control off – the flow value reaches the model', { todo: FIX_TODO }, async () => {
  const { device, adaptive } = createDevice({ building_model_enabled: true, adaptive_control_enabled: false });
  await device.handleOptionalCapabilities();
  await adaptive.receiveExternalTemperature(20);

  const { blockingReason, status } = await learnOnce(adaptive);
  assert.notStrictEqual(blockingReason, NO_INDOOR);
  assert.strictEqual(status.indoorTempValue, 20);
});

test('after the fix: enabling adaptive control works once a temperature was received', { todo: FIX_TODO }, async () => {
  const { device, adaptive } = createDevice({ building_model_enabled: true, adaptive_control_enabled: false });
  await device.handleOptionalCapabilities();
  await adaptive.receiveExternalTemperature(20);

  await enableAdaptiveControl(device, adaptive, false);

  assert.strictEqual(adaptive.isAdaptiveControlEnabled(), true);
  assert.strictEqual(device.settings.adaptive_control_enabled, true);
});
