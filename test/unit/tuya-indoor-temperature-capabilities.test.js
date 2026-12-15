/**
 * Indoor temperature capabilities of the Tuya driver (3.16.1, todo/evohome-binnentemperatuur.md).
 *
 * The heat pump has no indoor sensor; the flow card `receive_external_indoor_temperature`
 * delivers the value into `measure_temperature.indoor`. Before 3.16.1 the device removed that
 * capability whenever adaptive control was off, so the building model never saw the value and
 * enabling adaptive control was undone.
 *
 * Runs the real compiled code on one simulated Homey device:
 * - the capability groups of MyDevice.handleOptionalCapabilities(),
 * - the flow card input through AdaptiveControlService.receiveExternalTemperature(),
 * - the learning step of BuildingModelService.collectAndLearn(),
 * - the enable path of AdaptiveControlService.onSettings().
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
const {
  keepIndoorMeasurement, keepIndoorTarget, isReceivedIndoorTemperature,
} = require('../../.homeybuild/lib/tuya/indoor-temperature-capabilities');

const TuyaDevice = DeviceModule.default || DeviceModule;
const INDOOR = 'measure_temperature.indoor';
const TARGET = 'target_temperature.indoor';
const NO_INDOOR = 'No indoor temperature (external sensor flow not running)';
const LEGACY = 'adlar_external_indoor_temperature';
const REFUSED = 'Cannot start adaptive control: no external indoor temperature configured';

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
  // Run only the 100 ms timer that resets the switch after a failed start, not the first control cycle
  for (const { fn } of device.timeouts.filter(({ ms }) => ms === 100)) {
    await fn();
  }
}

async function deviceWith(settings, { received } = {}) {
  const created = createDevice(settings);
  if (received !== undefined) created.device.store.external_indoor_temp = received;
  await created.device.handleOptionalCapabilities();
  return created;
}

test('keepIndoorMeasurement: kept while any reader is on or a value was received', () => {
  for (const adaptiveControl of [false, true]) {
    for (const buildingModel of [false, true]) {
      for (const buildingInsights of [false, true]) {
        for (const indoorTemperatureReceived of [false, true]) {
          const state = {
            adaptiveControl, buildingModel, buildingInsights, indoorTemperatureReceived,
          };
          assert.strictEqual(
            keepIndoorMeasurement(state),
            adaptiveControl || buildingModel || buildingInsights || indoorTemperatureReceived,
            JSON.stringify(state),
          );
          assert.strictEqual(keepIndoorTarget(state), adaptiveControl || buildingInsights, JSON.stringify(state));
        }
      }
    }
  }
});

test('isReceivedIndoorTemperature: only a finite number counts as received', () => {
  assert.strictEqual(isReceivedIndoorTemperature(20), true);
  assert.strictEqual(isReceivedIndoorTemperature(0), true);
  assert.strictEqual(isReceivedIndoorTemperature(null), false);
  assert.strictEqual(isReceivedIndoorTemperature(undefined), false);
  assert.strictEqual(isReceivedIndoorTemperature(Number.NaN), false);
});

test('report: building model on, adaptive control off – the flow value reaches the model', async () => {
  const { device, adaptive } = await deviceWith({ building_model_enabled: true, adaptive_control_enabled: false });
  assert.strictEqual(device.hasCapability(INDOOR), true, 'indoor temperature stays for the building model');
  assert.strictEqual(device.hasCapability(TARGET), false, 'desired indoor temperature is not used by the model');

  await adaptive.receiveExternalTemperature(20);
  assert.strictEqual(adaptive.getExternalTemperatureService().getIndoorTemperature(), 20);

  const { blockingReason, status } = await learnOnce(adaptive);
  assert.notStrictEqual(blockingReason, NO_INDOOR);
  assert.strictEqual(status.hasIndoorTemp, true);
  assert.strictEqual(status.indoorTempValue, 20);
});

test('building insights only – indoor and desired temperature stay', async () => {
  const { device } = await deviceWith({ building_insights_enabled: true });
  assert.strictEqual(device.hasCapability(INDOOR), true);
  assert.strictEqual(device.hasCapability(LEGACY), true);
  assert.strictEqual(device.hasCapability(TARGET), true);
});

test('building insights visibility follows newSettings before Homey saves the toggle', async () => {
  const { device } = await deviceWith({ building_insights_enabled: true, building_model_enabled: true });
  const insights = ['building_insight_insulation', 'building_insight_preheating', 'building_insight_thermal_storage',
    'building_insight_profile', 'building_insights_diagnostics'];
  const visibilityAtEvaluation = [];
  device.logger = { info: () => {} };
  device.serviceCoordinator.onSettings = async () => {
    visibilityAtEvaluation.push(insights.map((capability) => device.hasCapability(capability)));
  };

  for (const enabled of [false, true]) {
    const oldSettings = { building_insights_enabled: !enabled };
    const newSettings = { building_insights_enabled: enabled };
    await device.onSettings({ oldSettings, newSettings, changedKeys: ['building_insights_enabled'] });
    for (const capability of insights) {
      assert.strictEqual(device.hasCapability(capability), enabled, capability);
    }
    assert.strictEqual(device.hasCapability(INDOOR), true, 'building model still uses indoor temperature');
    await device.setSettings(newSettings);
  }

  assert.deepStrictEqual(visibilityAtEvaluation, [insights.map(() => false), insights.map(() => true)]);
});

test('everything on (as on the own Homey Pro) – the model sees the flow value', async () => {
  const { device, adaptive } = await deviceWith({
    building_model_enabled: true, building_insights_enabled: true, adaptive_control_enabled: true,
  });
  assert.strictEqual(device.hasCapability(INDOOR), true);
  assert.strictEqual(device.hasCapability(TARGET), true);

  await adaptive.receiveExternalTemperature(20);
  const { blockingReason, status } = await learnOnce(adaptive);
  assert.notStrictEqual(blockingReason, NO_INDOOR);
  assert.strictEqual(status.indoorTempValue, 20);
});

test('all features off, a value was received before – the indoor temperature stays', async () => {
  const { device } = await deviceWith({}, { received: 20 });
  assert.strictEqual(device.hasCapability(INDOOR), true);
  assert.strictEqual(device.hasCapability(LEGACY), true);
  assert.strictEqual(device.hasCapability(TARGET), false);
});

test('all features off, never received – the indoor capabilities are removed (tidy device screen)', async () => {
  const { device } = await deviceWith({});
  assert.strictEqual(device.hasCapability(INDOOR), false);
  assert.strictEqual(device.hasCapability(LEGACY), false);
  assert.strictEqual(device.hasCapability(TARGET), false);
});

test('a flow value adds the missing indoor capability and lands in it', async () => {
  const { device, adaptive } = await deviceWith({});
  assert.strictEqual(device.hasCapability(INDOOR), false);

  await adaptive.receiveExternalTemperature(20);
  assert.strictEqual(device.capabilities[INDOOR], 20, 'the value is no longer skipped silently');
  assert.strictEqual(adaptive.getExternalTemperatureService().getIndoorTemperature(), 20);

  await device.handleOptionalCapabilities(); // next start
  assert.strictEqual(device.hasCapability(INDOOR), true, 'and stays after a restart');
});

for (const getSettingReturnsNew of [false, true]) {
  const variant = getSettingReturnsNew ? 'getSetting() already new' : 'getSetting() still old';

  test(`enabling adaptive control after flow values were received works (${variant})`, async () => {
    const { device, adaptive } = await deviceWith({ building_model_enabled: true, adaptive_control_enabled: false });
    await adaptive.receiveExternalTemperature(20);

    await enableAdaptiveControl(device, adaptive, getSettingReturnsNew);

    assert.strictEqual(adaptive.isAdaptiveControlEnabled(), true);
    assert.strictEqual(device.settings.adaptive_control_enabled, true);
    assert.ok(!device.logs.some((line) => line.includes(REFUSED)));
  });
}

test('enabling adaptive control from all off with an earlier flow value works', async () => {
  const { device, adaptive } = await deviceWith({}, { received: 20 });
  await adaptive.receiveExternalTemperature(20.5);

  await enableAdaptiveControl(device, adaptive, false);

  assert.strictEqual(adaptive.isAdaptiveControlEnabled(), true);
  assert.strictEqual(device.settings.adaptive_control_enabled, true);
});

test('enabling adaptive control without any indoor temperature is still refused', async () => {
  const { device, adaptive } = await deviceWith({ building_model_enabled: true });

  await enableAdaptiveControl(device, adaptive, false);

  assert.strictEqual(adaptive.isAdaptiveControlEnabled(), false);
  assert.strictEqual(device.settings.adaptive_control_enabled, false, 'switch reset to off');
  assert.ok(device.logs.some((line) => line.includes(REFUSED)), 'refused because the indoor temperature is missing');
});
