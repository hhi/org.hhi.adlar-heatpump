'use strict';

/**
 * Recording on the real Aurora I/II device: the setting, restarting, deleting, and the totals next to the counters.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { FakeHomey, sleep } = require('../support/fake-homey');

const { STORE_KEY_INDOOR_CHANGED_AT } = require('../../.homeybuild/lib/shared/adaptive/indoor-staleness');

const DRIVER = 'intelligent-heatpump-modbus';
const fake = new FakeHomey();
const real = { ...fs.promises };
let folder;

const local = (name) => (typeof name === 'string' && name.startsWith('/userdata') ? path.join(folder, name.slice(9)) : name);
const files = () => {
  const target = path.join(folder, '.history');
  return fs.existsSync(target) ? fs.readdirSync(target) : [];
};

// eslint-disable-next-line mocha/no-top-level-hooks
before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'history-device-'));
  ['open', 'readFile', 'writeFile', 'mkdir', 'rm'].forEach((name) => {
    fs.promises[name] = (file, ...rest) => real[name](local(file), ...rest);
  });
  await fake.start();
});
// eslint-disable-next-line mocha/no-top-level-hooks
after(async () => {
  await fake.stop();
  Object.assign(fs.promises, real);
  fs.rmSync(folder, { recursive: true, force: true });
  setImmediate(() => process.exit());
});

const column = (content, position, part = 1) => {
  const values = [];
  for (let at = 64; at < content.length; at += 256) {
    if (content.readUInt32LE(at) > 0) values.push(content.readInt16LE(at + 16 + position * 6 + part * 2));
  }
  return values;
};
const total = (content, position) => {
  let sum = 0;
  for (let at = 64; at < content.length; at += 256) {
    const value = content.readUInt32LE(at) > 0 ? content.readInt32LE(at + 16 + position * 6) : -2147483648;
    if (value !== -2147483648) sum += value;
  }
  return sum;
};

test('records from the start, keeps the file over a restart and deletes it with the device', async () => {
  const device = await fake.startDevice(DRIVER);
  assert.equal(files().length, 1);
  const [name] = files();
  await sleep(300);
  const saved = await fake.stopDevice(device);
  const content = fs.readFileSync(path.join(folder, '.history', name));
  assert.ok(column(content, 1).length >= 1, 'the unfinished 5 minutes are written when the app stops');

  const restarted = await fake.startDevice(DRIVER, saved);
  assert.deepEqual(files(), [name]);
  await restarted.onDeleted();
  await fake.stopDevice(restarted);
  assert.deepEqual(files(), []);
});

test('the setting works at once, and a device from before this version records too', async () => {
  const first = await fake.startDevice(DRIVER);
  const saved = await fake.stopDevice(first);
  delete saved.settings.record_history;
  const device = await fake.startDevice(DRIVER, saved);
  assert.equal(files().length, 1);
  const [name] = files();

  device.saved.settings.record_history = true;
  await device.userSaves({ record_history: false });
  assert.deepEqual(files(), []);
  assert.equal(device.getStoreValue('history_file'), null);
  await device.userSaves({ record_history: true });
  assert.equal(files().length, 1);
  assert.notEqual(files()[0], name);
  await device.userSaves({ record_history: false });
  const off = await fake.startDevice(DRIVER, await fake.stopDevice(device));
  assert.deepEqual(files(), []);
  await fake.stopDevice(off);
});

test('live monitoring shows the values of the device, and nothing when recording is off', async () => {
  const device = await fake.startDevice(DRIVER);
  await sleep(300);
  const base = `http://127.0.0.1:${device.homey.app.dashboard.listeningPort}`;
  const info = async () => (await fetch(`${base}/api/history/info`)).json();
  const { name, timeZone, recording } = await info();
  assert.deepEqual([name, timeZone, recording], ['Heat pump', 'Europe/Amsterdam', true]);
  const content = Buffer.from(await (await fetch(`${base}/api/history`)).arrayBuffer());
  assert.equal(content.length, 2_285_632);
  assert.ok(column(content, 1).length >= 1, 'the current 5 minutes are in it');

  await device.userSaves({ record_history: false });
  assert.equal((await info()).recording, false);
  assert.equal((await fetch(`${base}/api/history`)).status, 503);
  await fake.stopDevice(device);
});

test('an indoor temperature that stays the same for 24 hours becomes a gap, also after a restart', async () => {
  const HOUR = 3_600_000;
  const saved = await fake.stopDevice(await fake.startDevice(DRIVER));
  /** Last recorded indoor temperature of a device that starts now; null: a gap */
  const recorded = async (unchangedHours, received) => {
    const start = structuredClone(saved);
    delete start.store.history_file;
    start.values['measure_temperature.indoor'] = 20.5;
    start.store[STORE_KEY_INDOOR_CHANGED_AT] = Date.now() - unchangedHours * HOUR;
    const device = await fake.startDevice(DRIVER, start);
    for (let wait = 0; wait < 100 && !device.coordinator.getCurrentSnapshot(); wait++) await sleep(20);
    if (received) await device.coordinator.getAdaptiveControl().receiveExternalTemperature(received);
    device.applyModbusSnapshot({ ...device.coordinator.getCurrentSnapshot(), sourcePollGroup: 'fast' });
    await sleep(50);
    const content = await device.history.read();
    await fake.stopDevice(device);
    assert.ok(column(content, 5).length > 0, 'the other values are recorded');
    // Highest value: at the start of the test the device may have recorded the previous temperature as well
    const value = column(content, 4, 2).at(-1);
    return value === -32768 ? null : value / 100;
  };
  assert.equal(await recorded(1), 20.5);
  assert.equal(await recorded(23.9), 20.5);
  assert.equal(await recorded(24.1), null);
  assert.equal(await recorded(24.1, 20.5), null, 'the same value again is not a change');
  assert.equal(await recorded(24.1, 20.7), 20.7, 'recording goes on with a new value');
});

// eslint-disable-next-line mocha/handle-done-callback
test('energy and costs are the same as the counters of the app', async (context) => {
  const { EnergyTrackingService } = require('../../.homeybuild/lib/modbus/services/energy-tracking-service');
  const { EnergyPriceOptimizer } = require('../../.homeybuild/lib/modbus/adaptive/energy-price-optimizer');
  const { MeasurementHistory } = require('../../.homeybuild/lib/shared/measurement-history');
  const clock = { now: Date.UTC(2026, 11, 20, 6) };
  context.mock.method(Date, 'now', () => clock.now);

  const store = {};
  const power = { value: 0 };
  const device = {
    homey: {
      clock: { getTimezone: () => 'Europe/Amsterdam' }, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, flow: {},
    },
    hasCapability: () => false,
    getCapabilityValue: () => null,
    getSetting: () => null,
    setCapabilityValue: async () => {},
    getStoreValue: (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    unsetStoreValue: async (key) => {
      delete store[key];
    },
  };
  const history = new MeasurementHistory(device, (message) => assert.fail(message));
  await history.start();
  const optimizer = new EnergyPriceOptimizer({
    thresholds: {
      veryLow: 0.04, low: 0.06, normal: 0.1, high: 0.12,
    },
    lookAheadHours: 4,
    maxPreHeatOffset: 1.5,
    maxReduceOffset: -1,
  });
  optimizer.setExternalPrices(Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [hour, 0.11 + (hour % 5) * 0.043])));
  const service = new EnergyTrackingService({
    device,
    energyPriceOptimizer: optimizer,
    readInternalPower: () => ({ value: power.value, timestamp: clock.now }),
    onEnergy: (kwh, cost) => {
      history.add('energy', kwh * 1000);
      if (cost !== null) history.add('cost', cost);
    },
  });
  await service.initialize();
  await service.setConnectionState(true);
  // Twelve hours: on and off, with changing power
  for (let step = 0; step < 12 * 360; step++) {
    const minute = step / 6;
    power.value = minute % 90 < 25 ? 4 : 900 + 700 * Math.sin(minute / 40);
    await service.updateIntelligentPowerMeasurement();
    clock.now += 10_000;
  }
  const content = await history.read();
  const energy = total(content, 30) / 1000;
  const cost = total(content, 32) / 1_000_000;
  assert.ok(store.cumulative_energy_kwh > 5, `${store.cumulative_energy_kwh} kWh`);
  assert.ok(Math.abs(energy / 1000 - store.cumulative_energy_kwh) < 0.0005, `${energy / 1000} kWh, counter ${store.cumulative_energy_kwh}`);
  assert.ok(Math.abs(cost - optimizer.getAccumulatedDailyCost()) < 0.0005, `${cost}, counter ${optimizer.getAccumulatedDailyCost()}`);
  await history.stop();
});
