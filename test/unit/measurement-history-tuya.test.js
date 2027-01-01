'use strict';

/**
 * Recording of Aurora I/II through Tuya: the heat pump reports only changes, and live monitoring can have several.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  after, afterEach, before, test,
} = require('node:test');
const { FakeHomey, sleep } = require('../support/fake-homey');

const { HISTORY_TOTALS, HISTORY_VALUES } = require('../../.homeybuild/lib/shared/measurement-history');
const { TuyaDashboardService } = require('../../.homeybuild/lib/tuya/services/dashboard-service');
const { SettingOrigins, settingNumber } = require('../../.homeybuild/lib/tuya/definitions/recorded-settings');

const DRIVER = 'intelligent-heat-pump';
const MINUTE = 60_000;
const SLOT = 5 * MINUTE;
const NOT_MEASURED = -32768;
const SETTINGS = {
  1: true, 2: 'heating', 4: 35, 5: 'ECO', 10: 0, 11: 'H1', 13: 'OFF', 101: 50,
};
const MEASURED = {
  16: 210, 20: 48, 21: 30, 22: 35, 23: -2, 24: 71, 25: 95, 26: 6, 33: false, 35: 41, 36: -4, 38: 49, 39: 20, 40: 52, 41: 3, 104: 12340,
};
const fake = new FakeHomey();
const real = { ...fs.promises };
const started = new Set();
let folder;

const local = (name) => (typeof name === 'string' && name.startsWith('/userdata') ? path.join(folder, name.slice(9)) : name);
const files = () => (fs.existsSync(path.join(folder, '.history')) ? fs.readdirSync(path.join(folder, '.history')) : []);

async function start(saved) {
  const device = await fake.startDevice(DRIVER, saved);
  started.add(device);
  // The app itself does not accept port 0
  const { tuyaDashboard } = fake.homey.app;
  if (tuyaDashboard.listeningPort === null) await tuyaDashboard.start(0);
  return device;
}
async function stop(device) {
  started.delete(device);
  return fake.stopDevice(device);
}

// eslint-disable-next-line mocha/no-top-level-hooks
before(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'history-tuya-'));
  ['open', 'readFile', 'writeFile', 'mkdir', 'rm', 'rename'].forEach((name) => {
    fs.promises[name] = (file, ...rest) => real[name](local(file), ...rest.map(local));
  });
  await fake.start();
  // With the files of the repository: a build without `homey` has no app.json and pages
  const { app } = fake.homey;
  app._tuyaDashboard = new TuyaDashboardService({
    appDir: path.join(__dirname, '../..'),
    timers: { setTimeout: (callback, ms) => fake.homey.setTimeout(callback, ms) },
    logger() {},
  });
});
// eslint-disable-next-line mocha/no-top-level-hooks
afterEach(async () => {
  for (const device of started) await stop(device);
});
// eslint-disable-next-line mocha/no-top-level-hooks
after(async () => {
  await fake.stop();
  Object.assign(fs.promises, real);
  fs.rmSync(folder, { recursive: true, force: true });
  setImmediate(() => process.exit());
});

const client = (device) => device.serviceCoordinator.getTuyaConnection().getTuyaInstance();
const report = async (device, dps) => {
  client(device).emit('data', { dps });
  await sleep(20);
};
const base = (device) => `http://127.0.0.1:${device.homey.app.tuyaDashboard.listeningPort}`;
const get = async (device, url, headers) => (await fetch(base(device) + url, { headers })).json();
const listed = (overview) => overview.changes.map(({
  code, from, to, origin,
}) => [code, from, to, origin]);
const changes = async (device) => listed(await get(device, '/api/history/settings'));

/** The record of the five minutes with this time; null: nothing was measured */
function recordAt(content, time) {
  const at = 64 + (Math.floor(time / SLOT) % 8928) * 256;
  if (content.readUInt32LE(at) * 1000 !== Math.floor(time / SLOT) * SLOT) return null;
  return {
    seconds: content.readUInt16LE(at + 4),
    value(id) {
      const raw = content.readInt16LE(at + 16 + HISTORY_VALUES[id][0] * 6 + 2);
      return raw === NOT_MEASURED ? null : raw / HISTORY_VALUES[id][1];
    },
    total(id) {
      const raw = content.readInt32LE(at + 16 + HISTORY_TOTALS[id][0] * 6);
      return raw === -2147483648 ? null : raw / HISTORY_TOTALS[id][1];
    },
  };
}

test('the values of the heat pump in the units of the page, and the file goes with the device', async () => {
  const device = await start();
  assert.equal(files().filter((name) => name.endsWith('.bin')).length, 1);
  await report(device, { ...SETTINGS, ...MEASURED });
  await sleep(50);
  device.recordHistory(); // the 30 seconds, after the heat output is calculated
  const record = recordAt(await device.history.read(), Date.now());
  const expected = {
    outdoor: 6,
    supply: 35,
    return: 30,
    dhw: 49,
    compressor: 48,
    fan: 52,
    flow: 20,
    power: 1234,
    discharge: 71,
    suction: 3,
    condensation: 41,
    evaporation: -4,
    eev: 210,
    evi: 95,
    outerCoil: -2,
  };
  for (const [id, value] of Object.entries(expected)) assert.equal(record.value(id), value, id);
  for (const id of ['compressorTarget', 'pumpPwm', 'highPressure', 'lowPressure', 'indoor', 'price']) assert.equal(record.value(id), null, id);
  // 20 L/min of water that gets 5 degrees warmer is about 7 kW
  const heatPower = device.getCapabilityValue('measure_power.thermal') ?? device.thermalPower;
  assert.ok(heatPower > 6.8 && heatPower < 7.1, `${heatPower} kW`);

  assert.equal(await device.userSaves({ record_history: false }), undefined);
  assert.deepEqual(files(), []);
  assert.equal((await fetch(`${base(device)}/api/history`)).status, 503);
  await device.userSaves({ record_history: true });
  assert.ok(files().length >= 1);
  const again = await get(device, '/api/history/settings');
  assert.deepEqual([again.settings.length, again.changes], [8, []], 'at once, not at the next report');
  await sleep(20);
  device.recordHistory();
  assert.equal(recordAt(await device.history.read(), Date.now()).value('supply'), 35);
  await device.onDeleted();
  await stop(device);
  assert.deepEqual(files(), []);
});

// eslint-disable-next-line mocha/handle-done-callback
test('a value that is not reported again stays valid while connected; an interruption is a gap without old values', async (context) => {
  const device = await start();
  let clock = Math.ceil(Date.now() / SLOT) * SLOT + SLOT;
  const begin = clock;
  context.mock.method(Date, 'now', () => clock);
  const run = (minutes) => {
    for (let i = 0; i < minutes * 2; i++) {
      device.recordHistory();
      clock += MINUTE / 2;
    }
  };
  const connection = device.serviceCoordinator.getTuyaConnection();
  await report(device, { ...SETTINGS, ...MEASURED });
  run(20);
  // The interruption of a few seconds that Tuya often has
  connection.isConnected = false;
  clock += 20_000;
  connection.isConnected = true;
  device.continueHistory();
  run(10);
  const outage = clock;
  connection.isConnected = false;
  run(30);
  connection.isConnected = true;
  device.continueHistory();
  const restored = clock;
  await report(device, { 22: 41 }); // the only value that the heat pump sends at first
  run(10);
  const complete = clock;
  await report(device, { 20: 30 });
  run(10);
  const content = await device.history.read();

  for (let time = begin + SLOT; time < begin + 25 * MINUTE; time += SLOT) {
    const record = recordAt(content, time);
    assert.ok(record.seconds >= 295, `${record.seconds} seconds`);
    assert.deepEqual([record.value('supply'), record.value('compressor')], [35, 48]);
  }
  for (let time = outage + SLOT; time < restored - SLOT; time += SLOT) assert.equal(recordAt(content, time), null, 'not connected');
  const first = recordAt(content, restored + SLOT);
  assert.deepEqual([first.value('supply'), first.value('compressor'), first.value('power')], [41, null, null], 'no values from before the interruption');
  assert.deepEqual([recordAt(content, complete + SLOT).value('supply'), recordAt(content, complete + SLOT).value('compressor')], [41, 30]);
  context.mock.restoreAll();
});

test('who changed a setting: a Flow, live monitoring, Homey, the heat pump, the control panel, or during an interruption', async () => {
  const first = await start();
  await report(first, { ...SETTINGS, ...MEASURED });
  const { settings } = await get(first, '/api/history/settings');
  assert.deepEqual(settings.map(({ code, value, unit }) => [code, value, unit]), [
    ['DPS 1', 1, ''], ['DPS 2', 1, ''], ['DPS 5', 0, ''], ['DPS 10', 0, ''], ['DPS 4', 35, '°C'], ['DPS 101', 50, '°C'], ['DPS 13', 0, ''], ['DPS 11', 1, ''],
  ]);
  assert.deepEqual(await changes(first), [], 'the first reading is not a change');

  const expected = [];
  await first.homey.flow.getActionCard('set_heating_curve').run({ device: first, curve: 'H3' });
  assert.deepEqual(await changes(first), [], 'not before the heat pump reports it');
  await report(first, { 13: 'H3' });
  expected.push(['DPS 13', 0, 3, 'flow']);

  await first.triggerCapabilityListener('target_temperature', 40);
  await report(first, { 4: 35 }); // a report that was already on its way
  await report(first, { 4: 40 });
  expected.push(['DPS 4', 35, 40, 'capability']);

  const [{ id }] = await get(first, '/api/devices');
  const posted = await fetch(`${base(first)}/api/devices/${id}/commands`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-adlar-access-code': first.getSetting('dashboard_access_code') },
    body: JSON.stringify({ capability: 'adlar_enum_work_mode', value: 'Boost' }),
  });
  assert.equal(posted.status, 202);
  await sleep(20);
  await report(first, { 5: 'Boost' });
  expected.push(['DPS 5', 0, 2, 'dashboard']);

  await first.triggerCapabilityListener('target_temperature', 45);
  await report(first, { 4: 43 });
  expected.push(['DPS 4', 40, 43, 'pump-adjusted']);
  await report(first, { 2: 'heating_and_hot_water' });
  expected.push(['DPS 2', 1, 5, 'external']);
  await report(first, { 2: 'something new', 4: null });
  assert.deepEqual(await changes(first), expected);

  client(first).emit('disconnected');
  client(first).emit('connected');
  await report(first, { 11: 'H2' });
  expected.push(['DPS 11', 1, 2, 'external-offline']);
  await report(first, { 11: 'H4' });
  expected.push(['DPS 11', 2, 4, 'external']);
  const second = await start(await stop(first));
  await report(second, { 1: false });
  expected.push(['DPS 1', 1, 0, 'external-offline']);
  assert.deepEqual(await changes(second), expected);
  await second.onDeleted();
});

// eslint-disable-next-line mocha/handle-done-callback
test('a command that seems to fail but arrives has its origin, and an old command does not explain a later change', (context) => {
  let clock = 1_000_000;
  context.mock.method(Date, 'now', () => clock);
  const origins = new SettingOrigins();
  origins.connected();
  assert.equal(origins.report(4, 35), 'external-offline');
  origins.send(4, 40, 'flow');
  clock += 4 * MINUTE;
  assert.equal(origins.report(4, 40), 'flow');
  origins.send(4, 45, 'flow');
  clock += 11 * MINUTE;
  assert.equal(origins.report(4, 45), 'external');
  origins.send(4, 45, 'flow'); // the value that it already has
  assert.equal(origins.report(4, 38), 'external');

  // The command got lost with the connection: a later change is not its answer
  origins.send(4, 45, 'flow');
  origins.connected();
  origins.report(4, 38);
  clock += MINUTE;
  assert.equal(origins.report(4, 42), 'external');
  // Arrived just before the connection was lost
  origins.send(4, 45, 'flow');
  origins.connected();
  assert.equal(origins.report(4, 45), 'flow');
  // Sent in the new connection, before the first report
  origins.connected();
  origins.send(4, 50, 'flow');
  origins.report(4, 45);
  assert.equal(origins.report(4, 50), 'flow');
  assert.deepEqual([settingNumber(2, 'floor_heatign_and_hot_water'), settingNumber(2, 3), settingNumber(4, '35'), settingNumber(1, false)], [6, null, null, 0]);
});

test('two heat pumps: each its own values and settings, and the choice stays with the address', async () => {
  const one = await start();
  const saved = await stop(await start(structuredClone(one.saved)));
  Object.assign(saved.data, { id: 'second-id' });
  Object.assign(saved.store, { device_id: 'second-id' });
  ['history_file', 'history_settings_file'].forEach((key) => delete saved.store[key]);
  const first = await start(await stop(one));
  const two = await start(saved);
  two.getName = () => 'Second';
  await report(first, { ...SETTINGS, ...MEASURED, 22: 31 });
  await report(two, {
    ...SETTINGS, ...MEASURED, 22: 44, 13: 'L8',
  });
  const info = await get(first, '/api/history/info?language=en', { 'accept-language': 'nl' });
  assert.deepEqual([info.language, info.navigation['/grafieken'], info.navigation['/'], info.fanUnit], ['en', 'Charts', 'Dashboard', 'Hz']);
  assert.equal(info.devices.length, 2);
  assert.equal(info.device, info.devices[0].id);
  const supply = async (query) => {
    const content = Buffer.from(await (await fetch(`${base(first)}/api/history${query}`)).arrayBuffer());
    return recordAt(content, Date.now()).value('supply');
  };
  const other = `?device=${info.devices[1].id}`;
  assert.deepEqual([await supply(''), await supply(other)], [31, 44]);
  assert.equal((await get(first, `/api/history/info${other}`)).name, 'Second');
  const curve = async (query) => (await get(first, `/api/history/settings${query}`)).settings.find(({ code }) => code === 'DPS 13').value;
  assert.deepEqual([await curve(''), await curve(other)], [0, 16]);

  const gone = await get(first, '/api/history/info?device=gone');
  assert.deepEqual([gone.connected, gone.devices.length], [false, 2], 'not the values of another heat pump');
  assert.equal((await fetch(`${base(first)}/api/history?device=gone`)).status, 503);

  const page = await (await fetch(`${base(first)}/grafieken${other}`)).text();
  for (const [, url] of page.matchAll(/(?:src|href)="(\/[^"]*)"/g)) assert.equal((await fetch(base(first) + url)).status, 200, url);
  assert.equal((await fetch(`${base(first)}/api/history`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base(first)}/api/history`)).headers.get('access-control-allow-origin'), null);
});
