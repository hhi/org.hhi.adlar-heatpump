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
const running = {
  ...measured, electricalPower: 1_000, waterFlowRate: 10, inletTemperature: 30, outletTemperature: 35,
};
const heat = { thermalOutput: 4_000, electricalPower: 1_000 };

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
  });
  device.scopCalculator = new SCOPCalculator(device.homey);
  await device.restoreSCOPData();
  await device.initializeRollingCOP();
  return {
    device, timers, writes, store,
  };
}

/** An hour of measurements, one every 30 seconds. */
function runForAnHour(device, clock) {
  for (let step = 0; step <= 120; step++) {
    device.rollingCOPCalculator.addSample(heat);
    clock.now += 30_000;
  }
}

function mockClock(context) {
  const clock = { now: Date.UTC(2026, 11, 16, 11) };
  context.mock.method(Date, 'now', () => clock.now);
  return clock;
}

/** Let the device run its own COP calculation on fixed readings. */
function prepareCalculation(device, readings = running) {
  const capabilities = {};
  Object.assign(device, {
    copSettings: { enableCOP: true },
    connected: true,
    readings,
    isDeviceConnected: () => device.connected,
    gatherDeviceDataSources: () => ({ ...device.readings }),
    getExternalDeviceData: async () => ({}),
    checkCOPEfficiencyTriggers: async () => {},
    triggerFlowCard: async () => {},
    setCapabilityValue: async (key, value) => {
      capabilities[key] = value;
    },
  });
  return capabilities;
}

test('Tuya stores the averages every five minutes, also without shutdown', async (context) => {
  const clock = mockClock(context);
  const { device, writes, store } = await makeDevice();
  prepareCalculation(device);
  for (let step = 0; step <= 120; step++) {
    await device.calculateAndUpdateCOP();
    clock.now += 30_000;
  }
  const rollingWrites = writes.filter((key) => key === 'rolling_cop_data').length;
  assert.equal(rollingWrites, 12);

  const restarted = (await makeDevice(store)).device;
  assert.deepEqual(restarted.rollingCOPCalculator.exportData(), store.rolling_cop_data);
  assert.equal(restarted.rollingCOPCalculator.getDailyCOP().runtimeHours, 1);
});

test('Tuya shows the daily COP, keeps it during standstill and makes it unknown after a day', async (context) => {
  const clock = mockClock(context);
  const { device } = await makeDevice();
  const capabilities = prepareCalculation(device);
  const minutes = async (count) => {
    for (let minute = 0; minute < count; minute++) {
      await device.calculateAndUpdateCOP();
      clock.now += 60_000;
    }
  };
  await minutes(60);
  assert.equal(capabilities.adlar_cop, 3.49);
  assert.equal(capabilities.adlar_cop_daily, 3.49);
  assert.equal(capabilities.adlar_cop_weekly, null);
  assert.equal(capabilities.adlar_cop_monthly, null);

  device.readings = { ...running, compressorFrequency: 0, electricalPower: 30 };
  await minutes(16 * 60);
  assert.equal(capabilities.adlar_cop_daily, 3.49);
  await minutes(9 * 60);
  assert.equal(capabilities.adlar_cop_daily, null);
});

test('Tuya does not count the last known values while the connection is lost', async (context) => {
  const clock = mockClock(context);
  const { device } = await makeDevice();
  prepareCalculation(device);
  const steps = async (count) => {
    for (let step = 0; step < count; step++) {
      await device.calculateAndUpdateCOP();
      clock.now += 30_000;
    }
  };
  await steps(120);
  device.connected = false;
  await steps(240);
  assert.equal(device.rollingCOPCalculator.getDailyCOP().runtimeHours, 1);
});

test('Tuya uninit cancels the queued SCOP timer and saves everything before releasing the calculators', async (context) => {
  const clock = mockClock(context);
  const {
    device, timers, writes, store,
  } = await makeDevice();
  runForAnHour(device, clock);
  await device.addCOPMeasurementToSCOP(sample, measured);
  let stopCount = 0;
  device.serviceCoordinator = {
    destroy: async () => {
      assert.equal(store.rolling_cop_data.hours.length, 1);
      assert.equal(store.scop_daily_data.dailyData[0][1].measurements.length, 1);
      stopCount += 1;
    },
  };

  await Promise.all([device.onUninit(), device.onDeleted()]);
  assert.equal(stopCount, 1);
  assert.equal(timers.size, 0);
  assert.deepEqual([...writes].sort(), ['rolling_cop_data', 'scop_daily_data']);
  assert.equal(device.rollingCOPCalculator, null);
  assert.equal(device.scopCalculator, null);
});

test('Tuya retries a failed write while retaining the other series', async (context) => {
  const clock = mockClock(context);
  const {
    device, timers, writes, store,
  } = await makeDevice();
  const write = device.setStoreValue;
  device.setStoreValue = async (key, value) => {
    if (key === 'rolling_cop_data') throw new Error('Temporary store error');
    await write(key, value);
  };
  runForAnHour(device, clock);
  await device.saveRollingCOPData();
  await device.addCOPMeasurementToSCOP(sample, measured);
  assert.deepEqual(writes, []);
  const [[handle, timer]] = timers;
  assert.equal(timer.ms, 60_000);
  timers.delete(handle);
  timer.callback();
  await device.copSaveInProgress;
  assert.deepEqual(writes, ['scop_daily_data']);
  assert.equal(timers.size, 1);

  device.setStoreValue = write;
  await device.onUninit();
  assert.equal(timers.size, 0);
  assert.deepEqual(writes, ['scop_daily_data', 'rolling_cop_data']);
  assert.equal(store.rolling_cop_data.hours.length, 1);
});

test('Tuya writes overlapping snapshots in order', async (context) => {
  const clock = mockClock(context);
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
  runForAnHour(device, clock);
  const first = device.saveRollingCOPData();
  runForAnHour(device, clock);
  const second = device.saveRollingCOPData();
  await Promise.resolve();
  assert.equal(snapshots.length, 1);
  release();
  await Promise.all([first, second]);

  assert.equal(snapshots[0].hours.length, 1);
  assert.ok(snapshots[1].hours.length > 1);
  assert.deepEqual(store.rolling_cop_data, snapshots[1]);
});

test('Tuya: SCOP follows the COP over the whole hour, not that just after a start', async (context) => {
  const clock = mockClock(context);
  const { device } = await makeDevice();
  const capabilities = prepareCalculation(device);
  const minutes = async (count, readings) => {
    device.readings = { ...running, ...readings };
    for (let step = 0; step < count * 2; step++) {
      await device.calculateAndUpdateCOP();
      clock.now += 30_000;
    }
  };
  for (let cycle = 0; cycle < 8; cycle++) {
    await minutes(1, { outletTemperature: 31 });
    await minutes(39);
    await minutes(50, { compressorFrequency: 0, electricalPower: 30 });
  }
  await device.updateSCOPCapabilities();
  assert.ok(capabilities.adlar_cop_daily > 3, String(capabilities.adlar_cop_daily));
  assert.ok(Math.abs(capabilities.adlar_scop - capabilities.adlar_cop_daily) < 0.1,
    `SCOP ${capabilities.adlar_scop}, daily COP ${capabilities.adlar_cop_daily}`);
});
