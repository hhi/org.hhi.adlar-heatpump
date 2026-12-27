'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const root = path.join(__dirname, '../../.homeybuild');

/** Homey SDK device that records what really reaches the store */
class SdkDevice {
  constructor() {
    this.stored = {};
    this.writes = [];
    this.errors = [];
    this.failing = new Set();
    this.timers = new Map();
    let id = 0;
    this.homey = {
      setTimeout: (callback, ms) => {
        id += 1;
        this.timers.set(id, { callback, ms });
        return id;
      },
      clearTimeout: (timer) => this.timers.delete(timer),
    };
  }

  getStoreValue(key) {
    return this.stored[key];
  }

  async setStoreValue(key, value) {
    this.writes.push(key);
    await this.duringWrite?.(key);
    if (this.failing.has(key)) throw new Error('store unavailable');
    this.stored[key] = value;
  }

  async unsetStoreValue(key) {
    delete this.stored[key];
  }

  error(...args) {
    this.errors.push(args);
  }

  async minute() {
    const due = [...this.timers.values()];
    this.timers.clear();
    due.forEach(({ callback }) => callback());
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const load = Module._load;
Module._load = function mocked(request, ...rest) {
  return request === 'homey' ? { Device: SdkDevice } : load.call(this, request, ...rest);
};
const { BufferedStoreDevice, BUFFERED_STORE_KEYS, STORE_FLUSH_INTERVAL_MS } = require(path.join(root, 'lib/shared/buffered-store-device.js'));
Module._load = load;
const { resumeMeter } = require(path.join(root, 'lib/shared/measured-power.js'));

test('counters are written once a minute, reading gives the newest value', async () => {
  const device = new BufferedStoreDevice();
  for (let i = 1; i <= 60; i += 1) {
    await device.setStoreValue('cumulative_energy_kwh', i);
    await device.setStoreValue('daily_consumption_kwh', i);
  }
  assert.deepEqual(device.writes, []);
  assert.equal(device.getStoreValue('cumulative_energy_kwh'), 60);
  assert.deepEqual([...device.timers.values()].map(({ ms }) => ms), [STORE_FLUSH_INTERVAL_MS]);

  await device.minute();
  assert.deepEqual(device.writes, ['cumulative_energy_kwh', 'daily_consumption_kwh']);
  assert.equal(device.stored.cumulative_energy_kwh, 60);
  assert.equal(device.getStoreValue('cumulative_energy_kwh'), 60);
  assert.equal(device.timers.size, 0, 'no timer without waiting values');
});

test('other keys are written immediately', async () => {
  const device = new BufferedStoreDevice();
  await device.setStoreValue('building_model_state', { a: 1 });
  assert.deepEqual(device.stored, { building_model_state: { a: 1 } });
  assert.equal(device.timers.size, 0);
});

test('zero, null and later changes to an object are kept correctly', async () => {
  const device = new BufferedStoreDevice();
  const state = { cost: 1 };
  await device.setStoreValue('energy_optimizer_state', state);
  state.cost = 2;
  assert.deepEqual(device.getStoreValue('energy_optimizer_state'), { cost: 1 });
  device.stored.daily_cost_cache = 5;
  await device.setStoreValue('daily_cost_cache', 0);
  assert.equal(device.getStoreValue('daily_cost_cache'), 0);
  device.stored.external_solar_power = 5;
  await device.setStoreValue('external_solar_power', null);
  assert.equal(device.getStoreValue('external_solar_power'), null);
});

test('a value that arrives while writing is not lost', async () => {
  const device = new BufferedStoreDevice();
  await device.setStoreValue('cumulative_energy_kwh', 1);
  device.duringWrite = async () => {
    device.duringWrite = null;
    await device.setStoreValue('cumulative_energy_kwh', 2);
  };
  await device.minute();
  assert.equal(device.getStoreValue('cumulative_energy_kwh'), 2);
  await device.minute();
  assert.equal(device.stored.cumulative_energy_kwh, 2);
});

test('a failed write is reported and tried again', async () => {
  const device = new BufferedStoreDevice();
  device.failing.add('cumulative_energy_kwh');
  await device.setStoreValue('cumulative_energy_kwh', 7);
  await device.setStoreValue('daily_consumption_kwh', 3);
  await device.minute();
  assert.equal(device.errors.length, 1);
  assert.equal(device.stored.daily_consumption_kwh, 3);
  assert.equal(device.getStoreValue('cumulative_energy_kwh'), 7);
  device.failing.clear();
  await device.minute();
  assert.equal(device.stored.cumulative_energy_kwh, 7);
});

test('stopping writes everything and later values go straight to the store', async () => {
  const device = new BufferedStoreDevice();
  await device.setStoreValue('cumulative_energy_kwh', 7);
  await device.closeStore();
  assert.equal(device.stored.cumulative_energy_kwh, 7);
  assert.equal(device.timers.size, 0);
  await device.setStoreValue('cumulative_energy_kwh', 8);
  assert.equal(device.stored.cumulative_energy_kwh, 8);
});

test('stopping during a write leaves the newest value', async () => {
  const device = new BufferedStoreDevice();
  await device.setStoreValue('cumulative_energy_kwh', 1);
  let release;
  device.duringWrite = () => new Promise((resolve) => {
    release = resolve;
  });
  await device.minute();
  await device.setStoreValue('cumulative_energy_kwh', 2);
  device.duringWrite = null;
  const closing = device.closeStore();
  release();
  await closing;
  assert.equal(device.stored.cumulative_energy_kwh, 2);
  assert.equal(device.timers.size, 0);
});

test('a deleted device writes nothing', async () => {
  const device = new BufferedStoreDevice();
  await device.setStoreValue('cumulative_energy_kwh', 7);
  device.discardStore();
  await device.minute();
  assert.deepEqual(device.writes, []);
});

test('removing a value also removes the waiting one', async () => {
  const device = new BufferedStoreDevice();
  device.stored.external_solar_power = 1;
  await device.setStoreValue('external_solar_power', 2);
  await device.unsetStoreValue('external_solar_power');
  await device.minute();
  assert.equal(device.getStoreValue('external_solar_power'), undefined);
});

test('a meter continues from the shown reading after a missed save, not after a reset or rounding', () => {
  assert.equal(resumeMeter(100, 100.04), 100.04);
  assert.equal(resumeMeter(100, 100.005), 100);
  assert.equal(resumeMeter(100, 99.9), 100);
  assert.equal(resumeMeter(0, 2750), 0);
  assert.equal(resumeMeter(100, null), 100);
});

const drivers = fs.readdirSync(path.join(root, 'drivers')).filter((name) => fs.existsSync(path.join(root, 'drivers', name, 'device.js')));
test('every driver uses the buffer, writes it on stop and drops it on delete', () => {
  assert.ok(drivers.length > 0);
  for (const driver of drivers) {
    const source = fs.readFileSync(path.join(root, 'drivers', driver, 'device.js'), 'utf8');
    assert.match(source, /extends buffered_store_device_1\.BufferedStoreDevice/, driver);
    assert.match(source, /async onUninit\(\) \{[^]*?finally \{\s*await this\.closeStore\(\);/, driver);
    assert.match(source, /async onDeleted\(\) \{[^]*?finally \{\s*this\.discardStore\(\);/, driver);
  }
});

test('everything the energy meter writes per reading is buffered', () => {
  const services = ['tuya', 'modbus', 'aurora3'].map((name) => path.join(root, 'lib', name, 'services/energy-tracking-service.js')).filter((file) => fs.existsSync(file));
  assert.ok(services.length > 0);
  for (const file of services) {
    const keys = [...fs.readFileSync(file, 'utf8').matchAll(/setStoreValue\('([^']+)'/g)].map((match) => match[1]);
    assert.ok(keys.length >= 9);
    assert.deepEqual(keys.filter((key) => !BUFFERED_STORE_KEYS.has(key)), [], file);
  }
});
