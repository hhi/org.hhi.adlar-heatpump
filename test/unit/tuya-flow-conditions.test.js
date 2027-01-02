'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const loadModule = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return loadModule.call(this, request, parent, isMain);
};

const { registerSimpleConditions, FLOW_PATTERNS } = require('../../.homeybuild/lib/tuya/flow-helpers');

// Runs the card the way Homey does: with the arguments from its definition, next to the device.
async function run(cardId, capability, value, args = {}) {
  const listeners = {};
  const app = {
    homey: {
      flow: {
        getConditionCard: (id) => ({
          registerRunListener: (fn) => {
            listeners[id] = fn;
          },
        }),
      },
    },
    log() {},
    error(...message) {
      throw new Error(message.join(' '));
    },
  };
  registerSimpleConditions(app, FLOW_PATTERNS.simpleConditions);
  const device = {
    hasCapability: () => true,
    getCapabilityValue: (id) => (id === capability ? value : undefined),
  };
  return listeners[cardId]({ device, ...args }, {});
}

test('Tuya: "Compressor is running" follows the compressor, without a threshold on the card', async () => {
  assert.equal(await run('compressor_running', 'adlar_state_compressor_state', true), true);
  assert.equal(await run('compressor_running', 'adlar_state_compressor_state', false), false);
  assert.equal(await run('compressor_running', 'adlar_state_compressor_state', null), false);
});

test('Tuya: "Fault is active" follows the fault code, without a threshold on the card', async () => {
  assert.equal(await run('fault_active', 'adlar_fault', 8), true);
  assert.equal(await run('fault_active', 'adlar_fault', 0), false);
  assert.equal(await run('fault_active', 'adlar_fault', null), false);
});

test('Tuya: conditions with a threshold still compare with that threshold', async () => {
  const cards = [
    ['temperature_above', 'measure_temperature.around_temp', 'temperature'],
    ['power_above_threshold', 'measure_power', 'threshold'],
    ['total_consumption_above', 'meter_power.electric_total', 'threshold'],
  ];
  for (const [card, capability, argument] of cards) {
    assert.equal(await run(card, capability, 12, { [argument]: 10 }), true, card);
    assert.equal(await run(card, capability, 10, { [argument]: 10 }), false, card);
    assert.equal(await run(card, capability, 8, { [argument]: 10 }), false, card);
  }
});
