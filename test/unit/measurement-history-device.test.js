'use strict';

/**
 * Recording on the real devices of Aurora I/II and III: the setting, restarting, deleting, and the totals next to the counters.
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
const all = () => {
  const target = path.join(folder, '.history');
  return fs.existsSync(target) ? fs.readdirSync(target) : [];
};
const files = () => all().filter((name) => name.endsWith('.bin'));

// eslint-disable-next-line mocha/no-top-level-hooks
before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'history-device-'));
  ['open', 'readFile', 'writeFile', 'mkdir', 'rm', 'rename'].forEach((name) => {
    fs.promises[name] = (file, ...rest) => real[name](local(file), ...rest.map(local));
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
  assert.deepEqual(all(), []);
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
  assert.deepEqual(all(), []);
  assert.equal(device.getStoreValue('history_file'), null);
  assert.equal(device.getStoreValue('history_settings_file'), null);
  await device.userSaves({ record_history: true });
  assert.equal(files().length, 1);
  assert.notEqual(files()[0], name);
  await device.userSaves({ record_history: false });
  const off = await fake.startDevice(DRIVER, await fake.stopDevice(device));
  assert.deepEqual(all(), []);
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

test('a change through a Flow, live monitoring, Homey, the control panel and during a stop is listed with who did it', async () => {
  const [HOT_WATER, P57, P96, L31, K, B] = [0x0302, 0x0139, 0x0160, 0x0814, 0x0811, 0x0812];
  [[0x0301, 35], [HOT_WATER, 50], [0x0304, 5], [P57, 32], [P96, 5], [0x0177, 2], [K, 0x10000 - 6], [B, 46]]
    .forEach(([address, value]) => fake.registers.set(address, value));
  const saved = await fake.stopDevice(await fake.startDevice(DRIVER));
  Object.assign(saved.settings, { poll_medium_s: 1, poll_slow_s: 1 });
  let device = await fake.startDevice(DRIVER, saved);
  const read = async () => (await fetch(`http://127.0.0.1:${device.homey.app.dashboard.listeningPort}/api/history/settings`)).json();
  /** Waits until the app has seen this many changes */
  const changes = async (count) => {
    for (let wait = 0; wait < 200 && (await read()).changes.length < count; wait++) await sleep(25);
    return (await read()).changes.map(({
      code, from, to, origin,
    }) => [code, from, to, origin]);
  };
  for (let wait = 0; wait < 200 && (await read()).settings.length < 57; wait++) await sleep(25);
  assert.equal((await read()).settings.length, 57, 'every setting is read');
  assert.deepEqual(await changes(0), [], 'the first reading is not a change');

  const expected = [];
  await device.homey.flow.getActionCard('modbus_write_register').run({ address: '0x0302', value: 58 });
  expected.push(['0x0302', 50, 58, 'flow']);
  await device.homey.flow.getActionCard('set_diy_heating_curve').run({ slope: -0.7, intercept: 47 });
  expected.push(['L28', -0.6, -0.7, 'flow'], ['L29', 46, 47, 'flow']);
  const base = `http://127.0.0.1:${device.homey.app.dashboard.listeningPort}`;
  const write = (code) => fetch(`${base}/api/expert/write`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-adlar-access-code': code },
    body: JSON.stringify({ address: P57, rawValue: 22, isCoil: false }),
  });
  assert.equal((await write('wrong')).status, 401);
  assert.equal((await write(device.getSetting('dashboard_access_code'))).status, 200);
  expected.push(['P57', 32, 22, 'dashboard']);
  assert.deepEqual(await changes(4), expected);
  await sleep(300); // reading the same values back is not another change
  assert.deepEqual(await changes(4), expected);

  fake.registers.set(P96, 7); // the control panel
  expected.push(['P96', 5, 7, 'external']);
  assert.deepEqual(await changes(5), expected);

  const stopped = await fake.stopDevice(device);
  fake.registers.set(L31, 18);
  device = await fake.startDevice(DRIVER, stopped);
  expected.push(['L31', 0, 18, 'external-offline']);
  assert.deepEqual(await changes(6), expected);

  await device.userSaves({ record_history: false });
  assert.equal((await fetch(`${base}/api/history/settings`)).status, 503);
  await fake.stopDevice(device);
  fake.registers.clear();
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

test('Aurora III: the values of its registers, the changed settings with who did it, and nothing left after deleting', async () => {
  const id = 'intelligent-heatpump-aurora3';
  const [FUNCTIONS, HOT_WATER, HEATING] = [2103, 2105, 2107];
  const others = all(); // of the devices in the tests before this one
  const own = () => all().filter((name) => !others.includes(name));
  const registers = [
    [38, 0], [42, 300], [43, 355], [46, 487], [49, 0x10000 - 72], [50, 0x10000 - 55], [52, 711], [53, 34], [62, 63], [64, 12],
    [70, 210], [71, 95], [72, 655], [78, 52], [79, 51], [86, 2410], [87, 735],
    [2100, 2], [2101, 1], [2102, 1], [FUNCTIONS, 0x0040], [HOT_WATER, 500], [HEATING, 363], [2114, 205],
  ];
  registers.forEach(([address, value]) => fake.registers.set(address, value));
  const saved = await fake.stopDevice(await fake.startDevice(id));
  Object.assign(saved.settings, { poll_medium_s: 1, poll_fast_s: 1 });
  let device = await fake.startDevice(id, saved);
  const base = () => `http://127.0.0.1:${device.homey.app.aurora3Dashboard.listeningPort}`;
  const read = async () => (await fetch(`${base()}/api/history/settings`)).json();
  const changes = async (count) => {
    for (let wait = 0; wait < 200 && (await read()).changes.length < count; wait++) await sleep(25);
    return (await read()).changes.map(({
      code, from, to, origin,
    }) => [code, from, to, origin]);
  };
  for (let wait = 0; wait < 200 && (await read()).settings.length < 16; wait++) await sleep(25);
  assert.deepEqual((await read()).settings.map(({ code, value, unit }) => [code, value, unit]), [
    ['4-2100', 2, ''], ['4-2101', 1, ''], ['4-2103.4', 0, ''], ['4-2114', 20.5, '°C'],
    ['4-2102', 1, ''], ['4-2105', 50, '°C'], ['4-2103.6', 1, ''], ['4-2103.3', 0, ''],
    ['4-2107', 36.3, '°C'], ['4-2106', 0, '°C'], ['4-2109', 0, '°C'], ['4-2108', 0, '°C'],
    ['4-2111', 0, '°C'], ['4-2110', 0, '°C'], ['4-2113', 0, '°C'], ['4-2112', 0, '°C'],
  ]);

  // The file has what the registers say, in the units of the page
  const { HISTORY_VALUES } = require('../../.homeybuild/lib/shared/measurement-history');
  const { SENSOR_REGISTERS } = require('../../.homeybuild/lib/aurora3/protocol/adlar3-modbus-registers');
  const expectedValues = [
    ['outdoor', 'ambientTemp'], ['supply', 'outletWaterTemp'], ['return', 'inletWaterTemp'], ['dhw', 'dhwTankTemp'],
    ['compressor', 'compressorRunningFreq'], ['compressorTarget', 'compressorTargetFreq'], ['fan', 'fanSpeed'], ['flow', 'waterFlow'],
    ['pumpPwm', 'pumpPwmOutput'], ['discharge', 'dischargeTemp'], ['suction', 'suctionTemp'], ['eev', 'mainEevOpenDegree'],
    ['evi', 'auxEevOpenDegree'], ['outerCoil', 'outdoorCoilTemp'], ['highPressure', 'highPressure'], ['lowPressure', 'lowPressure'],
  ];
  const last = (content, value) => column(content, HISTORY_VALUES[value][0]).at(-1);
  let content;
  for (let wait = 0; wait < 200; wait++) {
    content = Buffer.from(await (await fetch(`${base()}/api/history`)).arrayBuffer());
    if (![undefined, -32768].includes(last(content, 'highPressure'))) break;
    await sleep(25);
  }
  for (const [value, name] of expectedValues) {
    const { address, multiply, dataType } = SENSOR_REGISTERS[name];
    const raw = fake.registers.get(address);
    let expected = (dataType === 'S16' && raw > 0x7FFF ? raw - 0x10000 : raw) * multiply;
    if (value === 'flow') expected = (expected * 1000) / 60;
    assert.equal(last(content, value), Math.round(expected * HISTORY_VALUES[value][1]), `${value} from ${address}`);
  }
  assert.deepEqual([last(content, 'fan'), last(content, 'highPressure')], [6550, 2410]);
  assert.equal(last(content, 'condensation'), -32768, 'Aurora III has no saturation temperatures');

  const expected = [];
  const run = (card, args) => device.homey.flow.getActionCard(card).run({ device, ...args });
  await run('modbus_write_register_aurora3', { address: '2105', value: 520 });
  expected.push(['4-2105', 50, 52, 'flow']);
  await device.triggerCapabilityListener('adlar_silent_mode', '1');
  expected.push(['4-2103.4', 0, 1, 'capability']);
  const post = (url, body) => fetch(`${base()}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-adlar-access-code': device.getSetting('dashboard_access_code') },
    body: JSON.stringify(body),
  });
  assert.equal((await post('/api/control', { capability: 'adlar_backup_heater_forced', value: true })).status, 200);
  expected.push(['4-2103.3', 0, 1, 'dashboard']);
  assert.equal((await post('/api/expert/write', { address: HEATING, rawValue: 400, isCoil: false })).status, 200);
  expected.push(['4-2107', 36.3, 40, 'dashboard']);
  assert.deepEqual(await changes(4), expected);
  await sleep(300); // reading the same values back is not another change
  assert.deepEqual(await changes(4), expected);

  // The control panel changes two settings in one register, and a reserved bit
  fake.registers.set(FUNCTIONS, 0x0081);
  expected.push(['4-2103.3', 1, 0, 'external'], ['4-2103.4', 1, 0, 'external'], ['4-2103.6', 1, 0, 'external']);
  assert.deepEqual(await changes(7), expected);

  const stopped = await fake.stopDevice(device);
  fake.registers.set(2114, 215);
  device = await fake.startDevice(id, stopped);
  expected.push(['4-2114', 20.5, 21.5, 'external-offline']);
  assert.deepEqual(await changes(8), expected);

  assert.equal(own().filter((name) => !name.endsWith('.tmp')).length, 2); // a write can be under way
  await device.userSaves({ record_history: false });
  assert.deepEqual(own(), []);
  assert.equal((await fetch(`${base()}/api/history`)).status, 503);
  await device.userSaves({ record_history: true });
  assert.ok(own().length >= 1);
  await device.onDeleted();
  await fake.stopDevice(device);
  assert.deepEqual(all(), others, 'its own files are gone, those of other devices stay');
  fake.registers.clear();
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
