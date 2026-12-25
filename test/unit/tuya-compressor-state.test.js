'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const Device = require('../../.homeybuild/drivers/intelligent-heat-pump/device');

Module._load = originalLoad;

const FREQUENCY = 'measure_frequency.compressor_strength'; // DPS 20
const STATE = 'adlar_state_compressor_state'; // DPS 27

function makeDevice({ values = {}, capabilities = [FREQUENCY, STATE] } = {}) {
  const health = [];
  const logs = [];
  const errors = [];
  const device = Object.assign(new Device(), {
    log: (...args) => logs.push(args.join(' ')),
    error: (...args) => errors.push(args.join(' ')),
    getSettings: () => ({}),
    hasCapability: (id) => capabilities.includes(id),
    getCapabilityValue: (id) => values[id] ?? null,
    // As in Homey, the new value is only readable after the asynchronous write
    setCapabilityValue: async (id, value) => {
      await Promise.resolve();
      values[id] = value;
    },
  });
  device.serviceCoordinator = {
    getCapabilityHealth: () => ({ updateCapabilityHealth: (id, value) => health.push([id, value]) }),
    getAdaptiveControl: () => null,
  };
  const receive = async (dps) => {
    device.updateCapabilitiesFromDps(dps);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(errors, []);
  };
  return {
    values, health, logs, receive,
  };
}

test('Tuya compressor state is off at standstill, even while DPS 27 stays true', async () => {
  const { values, health, receive } = makeDevice();

  await receive({ 20: 0, 27: true });
  assert.equal(values[FREQUENCY], 0);
  assert.equal(values[STATE], false);

  await receive({ 27: true });
  assert.equal(values[STATE], false);
  assert.ok(health.filter(([id]) => id === STATE).every(([, value]) => value === false));
});

test('Tuya compressor state follows the frequency when DPS 27 is not sent again', async () => {
  const { values, logs, receive } = makeDevice();

  await receive({ 20: 45, 27: true });
  assert.equal(values[STATE], true);
  await receive({ 20: 0 });
  assert.equal(values[STATE], false);
  await receive({ 20: 30 });
  assert.equal(values[STATE], true);

  const changes = logs.filter((line) => line.includes('Compressor state changed'));
  assert.equal(changes.length, 2);
  assert.match(changes[0], /stopped/);
  assert.match(changes[1], /running/);
});

test('Tuya compressor state uses the new frequency from the same update, not the previous one', async () => {
  const { values, receive } = makeDevice({ values: { [FREQUENCY]: 45, [STATE]: true } });

  await receive({ 20: 0, 27: true });
  assert.equal(values[STATE], false);
  await receive({ 20: 45, 27: false });
  assert.equal(values[STATE], true);
});

test('Tuya compressor state uses DPS 27 as long as no frequency is known', async () => {
  const { values, receive } = makeDevice();

  await receive({ 27: true });
  assert.equal(values[STATE], true);
  await receive({ 27: false });
  assert.equal(values[STATE], false);
});

test('Tuya frequency update leaves a missing compressor state capability alone', async () => {
  const { values, receive } = makeDevice({ capabilities: [FREQUENCY] });

  await receive({ 20: 45 });
  assert.deepEqual(values, { [FREQUENCY]: 45 });
});
