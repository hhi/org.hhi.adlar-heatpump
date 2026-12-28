'use strict';

/** The Tuya condition "temperature differential": a missing measurement is not 0 °C. */

const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

class HomeyBase {}

const loadModule = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: HomeyBase, Driver: HomeyBase, App: HomeyBase };
  return loadModule.call(this, request, parent, isMain);
};

const App = require('../../.homeybuild/app');

function condition() {
  const listeners = {};
  const errors = [];
  const app = Object.assign(Object.create(App.prototype), {
    homey: {
      flow: {
        getConditionCard: (id) => ({
          registerRunListener: (listener) => {
            listeners[id] = listener;
          },
        }),
      },
    },
    selfHealing: { isFeatureEnabled: () => true, trackError: (...args) => errors.push(args) },
    debugLog() {},
    error: (...args) => errors.push(args),
  });
  app.registerComplexConditions();
  const check = (inlet, outlet, differential) => listeners.temperature_differential({
    device: {
      getData: () => ({ id: 'heat-pump' }),
      getCapabilityValue: (id) => ({ 'measure_temperature.temp_top': inlet, 'measure_temperature.temp_bottom': outlet }[id]),
    },
    differential,
  }, {});
  return { check, errors };
}

test('the condition compares two measured temperatures, also at and below 0 °C', async () => {
  const { check, errors } = condition();
  assert.equal(await check(35, 30, 4), true);
  assert.equal(await check(30, 35, 4), true);
  assert.equal(await check(35, 30, 5), false);
  assert.equal(await check(0, 6, 5), true);
  assert.equal(await check(-3, 0, 5), false);
  assert.deepEqual(errors, []);
});

test('the condition is not met while a temperature is missing', async () => {
  const { check, errors } = condition();
  for (const missing of [null, undefined, NaN]) {
    assert.equal(await check(missing, 35, 5), false);
    assert.equal(await check(35, missing, 5), false);
    assert.equal(await check(missing, missing, 5), false);
  }
  assert.deepEqual(errors, []);
});
