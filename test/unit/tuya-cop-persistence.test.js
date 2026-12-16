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

test('Tuya restores the last rolling point without shutdown and checkpoints SCOP separately', async (context) => {
  let now = Date.UTC(2026, 11, 16, 11);
  context.mock.method(Date, 'now', () => now);
  const {
    device, timers, writes, store,
  } = await makeDevice();
  await measure(device);
  now += 30_000;
  await measure(device);

  assert.deepEqual(writes, ['rolling_cop_data', 'rolling_cop_data']);
  const restarted = (await makeDevice(store)).device;
  assert.deepEqual(restarted.rollingCOPCalculator.exportData(), store.rolling_cop_data);
  assert.deepEqual(store.rolling_cop_data.dataPoints.map((point) => point.timestamp), [now, now - 30_000]);

  assert.equal(timers.size, 1);
  const [[handle, timer]] = timers;
  assert.equal(timer.ms, 60_000);
  timers.delete(handle);
  timer.callback();
  await device.copSaveInProgress;

  assert.deepEqual(writes, ['rolling_cop_data', 'rolling_cop_data', 'scop_daily_data']);
  assert.equal(store.scop_daily_data.dailyData[0][1].measurements.length, 1);

  const restartedAfterCheckpoint = (await makeDevice(store)).device;
  assert.deepEqual(restartedAfterCheckpoint.scopCalculator.exportData(), store.scop_daily_data);
});

test('Tuya uninit cancels the queued SCOP timer and saves SCOP before releasing the calculators', async (context) => {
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
  const write = device.setStoreValue;
  device.setStoreValue = async (key, value) => {
    if (key === 'rolling_cop_data') throw new Error('Temporary store error');
    await write(key, value);
  };
  await measure(device);
  assert.deepEqual(writes, []);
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

test('Tuya writes overlapping rolling measurements in order with separate snapshots', async (context) => {
  const firstTime = Date.UTC(2026, 11, 16, 11);
  let now = firstTime;
  context.mock.method(Date, 'now', () => now);
  const { device, store } = await makeDevice();
  const write = device.setStoreValue;
  let release;
  const firstWrite = new Promise((resolve) => {
    release = resolve;
  });
  const snapshots = [];
  device.setStoreValue = async (key, value) => {
    snapshots.push(value);
    if (snapshots.length === 1) await firstWrite;
    await write(key, value);
  };
  const first = device.addCOPMeasurementToRolling(sample, measured);
  now += 1;
  const second = device.addCOPMeasurementToRolling(sample, measured);
  await Promise.resolve();
  const queuedSnapshots = snapshots.slice();
  release();
  await Promise.all([first, second]);

  assert.equal(queuedSnapshots.length, 1);
  assert.deepEqual(queuedSnapshots[0].dataPoints.map((point) => point.timestamp), [firstTime]);
  assert.deepEqual(store.rolling_cop_data.dataPoints.map((point) => point.timestamp), [now, firstTime]);
});

test('Tuya waits for the rolling write before publishing a valid COP measurement', async (context) => {
  const now = Date.UTC(2026, 11, 16, 11);
  context.mock.method(Date, 'now', () => now);
  const { device, store } = await makeDevice();
  device.copSettings = { enableCOP: true };
  device.gatherDeviceDataSources = () => ({
    ...measured, electricalPower: 1_000, waterFlowRate: 10, inletTemperature: 30, outletTemperature: 35,
  });
  device.getExternalDeviceData = async () => ({});
  device.checkCOPEfficiencyTriggers = async () => {};
  const writes = [];
  device.setCapabilityValue = async (key, value) => {
    if (key === 'adlar_cop') writes.push(value);
  };
  const write = device.setStoreValue;
  let release;
  let announceWrite;
  const writeReady = new Promise((resolve) => {
    release = resolve;
  });
  const writeStarted = new Promise((resolve) => {
    announceWrite = resolve;
  });
  device.setStoreValue = async (key, value) => {
    announceWrite();
    await writeReady;
    await write(key, value);
  };

  const measurement = device.calculateAndUpdateCOP();
  try {
    await Promise.race([writeStarted, measurement]);
    assert.deepEqual(writes, []);
    assert.equal(store.rolling_cop_data, undefined);
  } finally {
    release();
    await measurement;
  }
  const [storedPoint] = store.rolling_cop_data.dataPoints;
  assert.deepEqual(writes, [Math.round(storedPoint.cop * 100) / 100]);
  assert.equal(storedPoint.timestamp, now);
});
