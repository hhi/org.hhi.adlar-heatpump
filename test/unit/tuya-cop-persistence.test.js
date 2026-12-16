'use strict';

/* eslint-disable mocha/handle-done-callback -- node:test passes a context, not a completion callback. */

const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const Device = require('../../.homeybuild/drivers/intelligent-heat-pump/device');
const { SCOPCalculator } = require('../../.homeybuild/lib/tuya/services/scop-calculator');

Module._load = originalLoad;

const sample = { cop: 3.2, method: 'direct_thermal', confidence: 'high' };
const measured = { ambientTemperature: 5, compressorFrequency: 40 };

async function makeDevice(store = {}) {
  const timers = new Map();
  const writes = [];
  const device = Object.assign(new Device(), {
    homey: {
      log: () => {},
      __: (key) => key,
      setTimeout: (callback, ms) => {
        const handle = {};
        timers.set(handle, { ms, callback });
        return handle;
      },
      clearTimeout: (handle) => timers.delete(handle),
    },
    log: () => {},
    error: () => {},
    hasCapability: () => true,
    getCapabilityValue: () => true,
    setCapabilityValue: async () => {},
    getStoreValue: (key) => structuredClone(store[key]),
    setStoreValue: async (key, value) => {
      writes.push(key);
      store[key] = structuredClone(value);
    },
    updateRollingCOPCapabilities: async () => {},
  });
  device.scopCalculator = new SCOPCalculator(device.homey);
  await device.restoreSCOPData();
  await device.initializeRollingCOP();
  return {
    device, timers, writes, store,
  };
}

async function measure(device) {
  await device.addCOPMeasurementToRolling(sample, measured);
  await device.addCOPMeasurementToSCOP(sample, measured);
}

test('Tuya checkpoints real rolling and seasonal data under the existing store keys', async (context) => {
  let now = Date.UTC(2026, 11, 16, 11);
  context.mock.method(Date, 'now', () => now);
  const {
    device, timers, writes, store,
  } = await makeDevice();
  await measure(device);
  now += 30_000;
  await measure(device);

  assert.equal(timers.size, 1);
  const [[handle, timer]] = timers;
  assert.equal(timer.ms, 60_000);
  timers.delete(handle);
  timer.callback();
  await device.copSaveInProgress;

  assert.deepEqual(writes, ['rolling_cop_data', 'scop_daily_data']);
  assert.equal(store.rolling_cop_data.dataPoints.length, 2);
  assert.equal(store.scop_daily_data.dailyData[0][1].measurements.length, 1);

  const restarted = (await makeDevice(store)).device;
  assert.deepEqual(restarted.rollingCOPCalculator.exportData(), store.rolling_cop_data);
  assert.deepEqual(restarted.scopCalculator.exportData(), store.scop_daily_data);
});

test('Tuya uninit cancels the queued timer and saves both series before releasing them', async (context) => {
  context.mock.method(Date, 'now', () => Date.UTC(2026, 11, 16, 11));
  const {
    device, timers, writes, store,
  } = await makeDevice();
  await measure(device);
  let stopCount = 0;
  device.serviceCoordinator = {
    destroy: async () => {
      assert.equal(store.rolling_cop_data.dataPoints.length, 1);
      assert.equal(store.scop_daily_data.dailyData[0][1].measurements.length, 1);
      stopCount += 1;
    },
  };

  await Promise.all([device.onUninit(), device.onDeleted()]);
  assert.equal(stopCount, 1);
  assert.equal(timers.size, 0);
  assert.deepEqual(writes, ['rolling_cop_data', 'scop_daily_data']);
  assert.equal(device.rollingCOPCalculator, null);
  assert.equal(device.scopCalculator, null);
});

test('Tuya retries a failed checkpoint while retaining the other series', async (context) => {
  context.mock.method(Date, 'now', () => Date.UTC(2026, 11, 16, 11));
  const {
    device, timers, writes, store,
  } = await makeDevice();
  await measure(device);
  const write = device.setStoreValue;
  device.setStoreValue = async (key, value) => {
    if (key === 'rolling_cop_data') throw new Error('Temporary store error');
    await write(key, value);
  };
  const [[handle, timer]] = timers;
  timers.delete(handle);
  timer.callback();
  await device.copSaveInProgress;
  assert.deepEqual(writes, ['scop_daily_data']);
  assert.equal(timers.size, 1);

  device.setStoreValue = write;
  await device.onUninit();
  assert.equal(timers.size, 0);
  assert.deepEqual(writes, ['scop_daily_data', 'rolling_cop_data']);
  assert.equal(store.rolling_cop_data.dataPoints.length, 1);
});
