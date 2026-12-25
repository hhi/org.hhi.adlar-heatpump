/**
 * What the user is told when adaptive control cannot calculate an advice, and the refusal of an indoor temperature of
 * 0 °C. That value is almost always a missing reading; it raised the advice by up to 8 °C.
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
Module._load = originalLoad;

const texts = JSON.parse(fs.readFileSync(path.join(__dirname, '../../locales/nl.json'), 'utf8'));
const translate = (key) => key.split('.').reduce((value, part) => value?.[part], texts);
const TEXT = texts.adaptive_control;
const INDOOR = 'measure_temperature.indoor';
const TARGET = 'target_temperature.indoor';

/** A device that survives a restart: the store and the capability values stay, the service is new. */
function createDevice(values = {}, store = {}) {
  const settings = {};
  const capabilities = {
    target_temperature: 40, [INDOOR]: 20, [TARGET]: 20, adlar_simulated_target: 40, ...values,
  };
  const timers = [];
  return {
    capabilities,
    settings,
    store,
    timers,
    notifications: [],
    getName: () => 'Heat pump',
    getSetting: (key) => settings[key] ?? null,
    getSettings: () => settings,
    setSettings: async (patch) => {
      Object.assign(settings, patch);
    },
    getStoreValue: (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    getCapabilityValue: (key) => capabilities[key] ?? null,
    hasCapability: (key) => key in capabilities,
    setCapabilityValue: async (key, value) => {
      capabilities[key] = value;
    },
    getOutdoorTemperatureWithFallback: () => 5,
    log: () => {},
    error: () => {},
    get homey() {
      return {
        __: translate,
        i18n: { getLanguage: () => 'nl' },
        clock: { getTimezone: () => 'UTC' },
        geolocation: { getLatitude: () => 52, getLongitude: () => 5 },
        setInterval: () => ({}),
        clearInterval: () => {},
        setTimeout: (fn, ms) => timers.push({ fn, ms }),
        clearTimeout: () => {},
        notifications: {
          createNotification: async ({ excerpt }) => {
            this.notifications.push(excerpt.replace('Heat pump: ', ''));
          },
        },
        flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
      };
    },
  };
}

async function createService(driver, device) {
  const service = new services[driver]({ device, logger: () => {} });
  service.weatherForecast.startUpdates = () => {};
  await service.initialize();
  return service;
}

/** Switch on as in the device settings, including the timer that switches it off again after a refusal. */
async function switchOn(device, service) {
  device.settings.adaptive_control_enabled = true;
  await service.onSettings({}, { adaptive_control_enabled: true }, ['adaptive_control_enabled']);
  for (const { fn } of device.timers.splice(0).filter(({ ms }) => ms === 100)) await fn();
}

for (const driver of DRIVERS) {
  test(`${driver}: switching on without a measured indoor temperature says why it goes off again`, async () => {
    const device = createDevice({ [INDOOR]: null });
    const service = await createService(driver, device);
    await switchOn(device, service);
    assert.deepStrictEqual(device.notifications, [TEXT.not_started_no_indoor]);
    assert.strictEqual(device.settings.adaptive_control_enabled, false);

    await service.receiveExternalTemperature(20);
    await switchOn(device, service);
    assert.strictEqual(device.settings.adaptive_control_enabled, true);
    assert.strictEqual(device.notifications.length, 1);
  });

  test(`${driver}: without a heat pump setpoint it can be switched on again once that is known`, async () => {
    const device = createDevice({ target_temperature: null, 'target_temperature.floor': null });
    const service = await createService(driver, device);
    // Aurora I/II without a known mode has no active setpoint
    if (service.resolveActiveSetpoint) service.resolveActiveSetpoint = () => ({ capability: 'target_temperature', label: 'heating' });
    await switchOn(device, service);
    assert.deepStrictEqual(device.notifications, [TEXT.not_started_no_setpoint]);
    assert.notStrictEqual(device.store.adaptive_control_enabled, true, 'a restart does not switch it on');

    device.capabilities.target_temperature = 40;
    await switchOn(device, service);
    assert.strictEqual(service.isAdaptiveControlEnabled?.() ?? service.isEnabled, true);
    assert.notStrictEqual(service.controlLoopInterval, null, 'the cycles run');
  });

  test(`${driver}: a missing room target is reported once, also over a restart, until it was there`, async () => {
    const device = createDevice({ [TARGET]: null });
    let service = await createService(driver, device);
    await switchOn(device, service);
    await service.executeControlCycle();
    await service.executeControlCycle();
    assert.deepStrictEqual(device.notifications, [TEXT.no_advice_no_target]);
    service = await createService(driver, device);
    await service.executeControlCycle();
    assert.strictEqual(device.notifications.length, 1);

    device.capabilities[TARGET] = 20;
    await service.executeControlCycle();
    device.capabilities[TARGET] = null;
    await service.executeControlCycle();
    assert.strictEqual(device.notifications.length, 2);

    await service.onSettings({}, { adaptive_control_enabled: false }, ['adaptive_control_enabled']);
    await switchOn(device, service);
    await service.executeControlCycle();
    assert.strictEqual(device.notifications.length, 3, 'told again after switching on again');
  });

  test(`${driver}: after a restart without an indoor temperature it waits, tells and continues by itself`, async () => {
    const device = createDevice({ [INDOOR]: null }, { adaptive_control_enabled: true });
    const service = await createService(driver, device);
    assert.notStrictEqual(service.controlLoopInterval, null, 'the cycles run');
    await service.executeControlCycle();
    assert.deepStrictEqual(device.notifications, [], 'the sensor gets one cycle to send its first value');
    await service.executeControlCycle();
    await service.executeControlCycle();
    assert.deepStrictEqual(device.notifications, [TEXT.no_advice_no_indoor]);
    await service.receiveExternalTemperature(20);
    await service.executeControlCycle();
    assert.notStrictEqual(service.simulatedTargetTemp, null, 'an advice again');
  });

  test(`${driver}: an indoor temperature of 0 °C is refused, a stored one is not used`, async () => {
    const device = createDevice();
    let service = await createService(driver, device);
    await assert.rejects(service.receiveExternalTemperature(0), { message: texts.errors.indoor_temperature_zero });
    assert.strictEqual(device.capabilities[INDOOR], 20);
    await service.receiveExternalTemperature(0.5);
    assert.strictEqual(device.capabilities[INDOOR], 0.5);

    const old = createDevice({ [INDOOR]: 0 }, { adaptive_control_enabled: true, external_indoor_temp: 0 });
    service = await createService(driver, old);
    await service.executeControlCycle();
    assert.strictEqual(service.simulatedTargetTemp, null);
  });
}

test('every language has the texts', () => {
  for (const language of ['en', 'nl', 'de', 'fr']) {
    const locale = JSON.parse(fs.readFileSync(path.join(__dirname, `../../locales/${language}.json`), 'utf8'));
    for (const key of ['not_started_no_indoor', 'not_started_no_setpoint', 'no_advice_no_indoor', 'no_advice_no_target']) {
      assert.ok(locale.adaptive_control[key], `${language} ${key}`);
    }
    assert.ok(locale.errors.indoor_temperature_zero, language);
  }
});
