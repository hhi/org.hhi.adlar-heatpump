/**
 * Compressor starts and running hours (v3.18.0), starts per 24 hours and delivered heat (v3.19.0): the counting rules, the starting values from the device
 * settings, and the three drivers that pass the compressor state.
 */

'use strict';

const { mock, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};

const { CompressorCounters } = require('../../.homeybuild/lib/shared/compressor-counters');
const { CompressorTracker } = require('../../.homeybuild/lib/shared/compressor-tracker');
const TuyaDevice = require('../../.homeybuild/drivers/intelligent-heat-pump/device');
const ModbusDevice = require('../../.homeybuild/drivers/intelligent-heatpump-modbus/device');
const Aurora3Device = require('../../.homeybuild/drivers/intelligent-heatpump-aurora3/device');

Module._load = originalLoad;

const ROOT = path.join(__dirname, '..', '..');
const STARTS = 'adlar_compressor_starts_total';
const HOURS = 'adlar_compressor_hours_total';
const STARTS_24H = 'adlar_compressor_starts_24h';
const HEAT = 'adlar_heat_total';
const STARTS_BEFORE = 'compressor_starts_before';
const HOURS_BEFORE = 'compressor_hours_before';
const STORE_KEY = 'compressor_counters';
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Observe every 10 s from `from` up to and including `to`; returns `to`. */
function run(counters, from, to, on, defrosting = false) {
  for (let t = from; t <= to; t += 10 * SECOND) counters.observe(on, defrosting, t);
  return to;
}

const minutes = (counters) => counters.runtimeHours * 60;

test('counts a start and the running time', () => {
  const counters = new CompressorCounters();
  let t = run(counters, T0, T0 + 5 * MINUTE, false);
  t = run(counters, t + 10 * SECOND, t + 10 * SECOND + 30 * MINUTE, true);
  run(counters, t + 10 * SECOND, t + 10 * MINUTE, false);
  assert.equal(counters.starts, 1);
  assert.ok(Math.abs(minutes(counters) - 30) < 0.2, String(minutes(counters)));
  assert.equal(counters.running, false);
});

test('a compressor that already runs at the first measurement is not a start', () => {
  const counters = new CompressorCounters();
  run(counters, T0, T0 + 10 * MINUTE, true);
  assert.equal(counters.starts, 0);
  assert.equal(minutes(counters), 10);
});

test('one wrong measurement is not a new start, a real stop is', () => {
  const counters = new CompressorCounters();
  let t = run(counters, T0, T0 + MINUTE, false);
  t = run(counters, t + 10 * SECOND, t + 10 * MINUTE, true);
  counters.observe(false, false, t + 10 * SECOND);
  t = run(counters, t + 20 * SECOND, t + 10 * MINUTE, true);
  assert.equal(counters.starts, 1);
  t = run(counters, t + 10 * SECOND, t + 2 * MINUTE, false);
  run(counters, t + 10 * SECOND, t + 5 * MINUTE, true);
  assert.equal(counters.starts, 2);
});

test('the stop while defrosting does not end the run, unless it lasts longer than ten minutes', () => {
  for (const [stopMinutes, starts] of [[3, 0], [11, 1]]) {
    const counters = new CompressorCounters();
    let t = run(counters, T0, T0 + 10 * MINUTE, true);
    t = run(counters, t + 10 * SECOND, t + stopMinutes * MINUTE, false, true);
    run(counters, t + 10 * SECOND, t + 5 * MINUTE, true);
    assert.equal(counters.starts, starts);
  }
});

test('a gap in the measurements counts neither as running time nor as a start', () => {
  const counters = new CompressorCounters();
  const t = run(counters, T0, T0 + 10 * MINUTE, true);
  run(counters, t + 3 * HOUR, t + 3 * HOUR + 10 * MINUTE, true);
  assert.equal(minutes(counters), 20);
  assert.equal(counters.starts, 0);
  // With a slow poll interval two minutes is no gap; a clock set back is
  counters.observe(true, false, t + 3 * HOUR + 12 * MINUTE, 3 * MINUTE);
  assert.equal(minutes(counters), 22);
  counters.observe(true, false, t, 3 * MINUTE);
  assert.equal(minutes(counters), 22);
});

test('restore continues counting and drops invalid parts', () => {
  const counters = new CompressorCounters();
  const t = run(counters, T0, T0 + 10 * MINUTE, false);
  run(counters, t + 10 * SECOND, t + 10 * MINUTE, true);
  const restored = CompressorCounters.restore(JSON.parse(JSON.stringify(counters.export())));
  assert.deepEqual(restored.export(), counters.export());
  restored.observe(true, false, t + 10 * MINUTE + 10 * SECOND);
  assert.equal(restored.starts, 1);

  for (const raw of [undefined, null, 'x', [], { version: 2, starts: 5 }]) {
    assert.equal(CompressorCounters.restore(raw).starts, 0);
  }
  const partial = CompressorCounters.restore({
    version: 1, starts: 7, runtime_ms: 'x', running: 'yes', seen_at: T0,
  });
  assert.equal(partial.starts, 7);
  assert.equal(partial.runtimeHours, 0);
  assert.equal(partial.export().running, null);
});

test('starts of the last 24 hours expire, also after a restart; the total does not', () => {
  const counters = new CompressorCounters();
  let t = run(counters, T0, T0 + 5 * MINUTE, false);
  const firstStart = t + 10 * SECOND;
  t = run(counters, firstStart, t + 10 * MINUTE, true);
  t = run(counters, t + 10 * SECOND, t + 6 * HOUR, false);
  t = run(counters, t + 10 * SECOND, t + 10 * MINUTE, true);
  assert.equal(counters.starts24h(t), 2);
  const restored = CompressorCounters.restore(JSON.parse(JSON.stringify(counters.export())));
  for (const item of [counters, restored]) {
    assert.equal(item.starts24h(firstStart + 24 * HOUR - 1), 2);
    assert.equal(item.starts24h(firstStart + 24 * HOUR), 1);
    assert.equal(item.starts24h(t + 24 * HOUR), 0);
    assert.equal(item.starts, 2);
  }
});

test('delivered heat is net and stays unknown until it is measured', () => {
  const counters = new CompressorCounters();
  assert.equal(counters.heatKwh, null);
  counters.addHeat(1500);
  counters.addHeat(-200);
  counters.addHeat(NaN);
  assert.equal(counters.heatKwh, 1.3);
  assert.equal(CompressorCounters.restore(counters.export()).heatKwh, 1.3);
  assert.equal(CompressorCounters.restore({ version: 1, starts: 3, heat_wh: 0 }).heatKwh, null);
});

test('counters stored by 3.18.0 are kept', () => {
  const restored = CompressorCounters.restore({
    version: 1, starts: 12, runtime_ms: 2 * HOUR, running: true, stopped_at: null, defrost_at: null, seen_at: T0,
  });
  assert.deepEqual(
    [restored.starts, restored.runtimeHours, restored.running, restored.starts24h(T0), restored.heatKwh],
    [12, 2, true, 0, null],
  );
  for (const invalid of ['x', { 0: T0 }, [null, 'x', NaN]]) {
    assert.equal(CompressorCounters.restore({ version: 1, start_times: invalid }).starts24h(T0), 0);
  }
});

function fakeDevice({ store = {}, settings = {}, capabilities = [STARTS, HOURS] } = {}) {
  const values = {};
  const writes = [];
  const device = {
    homey: {
      setInterval: (...args) => setInterval(...args),
      clearInterval: (timer) => clearInterval(timer),
      setTimeout: (...args) => setTimeout(...args),
    },
    hasCapability: (id) => capabilities.includes(id),
    setCapabilityValue: async (id, value) => {
      writes.push([id, value]);
      if (device.refuse) throw new Error('refused');
      values[id] = value;
    },
    getSetting: (id) => settings[id],
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      device.saves += 1;
      store[key] = value;
    },
    saves: 0,
    refuse: false,
  };
  const errors = [];
  const tracker = new CompressorTracker(device, (message) => errors.push(message));
  return {
    device, tracker, values, writes, store, settings, errors,
  };
}

const stored = (starts, hours) => ({
  [STORE_KEY]: {
    version: 1, starts, runtime_ms: hours * HOUR, running: false, stopped_at: null, defrost_at: null, seen_at: T0,
  },
});
/** Runs `body` with a clock that the test moves. */
const withClock = (body) => async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  try {
    await body();
  } finally {
    mock.timers.reset();
  }
};
const flush = () => new Promise((resolve) => {
  setImmediate(resolve);
});

test('starting values only change the shown totals and can be corrected', withClock(async () => {
  const {
    tracker, values, store, settings,
  } = fakeDevice({ store: stored(12, 34.26) });
  tracker.start();
  assert.deepEqual(values, { [STARTS]: 12, [HOURS]: 34.3 });

  // Homey saves the settings only after onSettings returns
  tracker.settingsChanged([STARTS_BEFORE, HOURS_BEFORE]);
  Object.assign(settings, { [STARTS_BEFORE]: 1500, [HOURS_BEFORE]: 4200.5 });
  assert.equal(values[STARTS], 12);
  mock.timers.tick(100);
  assert.deepEqual(values, { [STARTS]: 1512, [HOURS]: 4234.8 });

  Object.assign(settings, { [STARTS_BEFORE]: 1000, [HOURS_BEFORE]: 0 });
  tracker.settingsChanged([STARTS_BEFORE]);
  mock.timers.tick(100);
  assert.deepEqual(values, { [STARTS]: 1012, [HOURS]: 34.3 });

  await tracker.stop();
  assert.equal(store[STORE_KEY].starts, 12);
  Object.assign(settings, { [STARTS_BEFORE]: 5 });
  tracker.settingsChanged([STARTS_BEFORE]);
  mock.timers.tick(100);
  assert.equal(values[STARTS], 1012);
}));

test('saves at a start, every five minutes while running and on stop, not while standing still', withClock(async () => {
  const {
    device, tracker, values, writes, store,
  } = fakeDevice();
  const observe = async (on, duration) => {
    for (let ms = 0; ms < duration; ms += 10 * SECOND) {
      mock.timers.tick(10 * SECOND);
      tracker.observe(on, false);
      await flush(); // eslint-disable-line no-await-in-loop
    }
  };
  tracker.start();
  await observe(false, HOUR);
  assert.equal(device.saves, 0);
  await observe(true, 10 * SECOND);
  assert.equal(device.saves, 1);
  assert.equal(store[STORE_KEY].starts, 1);
  await observe(true, HOUR);
  assert.equal(device.saves, 13);
  assert.deepEqual(values, { [STARTS]: 1, [HOURS]: 1 });
  assert.equal(writes.length, 2 + 1 + 10); // only changes: the first values, one start, ten steps of 0.1 h
  await tracker.stop();
  assert.equal(store[STORE_KEY].runtime_ms, HOUR);
}));

test('shows and saves heat and the starts of the last 24 hours, also without a measurement', withClock(async () => {
  const {
    tracker, values, store,
  } = fakeDevice({ capabilities: [STARTS, HOURS, STARTS_24H, HEAT] });
  tracker.addHeat(1000); // not started
  tracker.start();
  assert.deepEqual(values, {
    [STARTS]: 0, [STARTS_24H]: 0, [HOURS]: 0, [HEAT]: null,
  });
  tracker.observe(false, false);
  mock.timers.tick(10 * SECOND);
  tracker.observe(true, false);
  tracker.addHeat(1260);
  tracker.observe(true, false);
  assert.deepEqual([values[STARTS_24H], values[HEAT]], [1, 1.3]);
  tracker.addHeat(-400);
  tracker.observe(true, false);
  assert.equal(values[HEAT], 0.9);

  for (let ms = 0; ms < 24 * HOUR + 5 * MINUTE; ms += 5 * MINUTE) mock.timers.tick(5 * MINUTE);
  await flush();
  assert.deepEqual([values[STARTS], values[STARTS_24H], values[HEAT]], [1, 0, 0.9]);
  assert.equal(store[STORE_KEY].heat_wh, 860);
  await tracker.stop();
}));

test('a refused value is tried again; a tracker that is not started writes nothing', async () => {
  const {
    device, tracker, values, writes, errors,
  } = fakeDevice({ store: stored(3, 1) });
  tracker.observe(true, false);
  await tracker.stop();
  assert.deepEqual([writes.length, device.saves], [0, 0]);

  device.refuse = true;
  tracker.start();
  await flush();
  assert.equal(errors.length, 2);
  device.refuse = false;
  tracker.observe(false, false);
  await flush();
  assert.deepEqual(values, { [STARTS]: 3, [HOURS]: 1 });
  await tracker.stop();
});

test('Tuya: counts the reported state while connected, not a state from before the start', withClock(async () => {
  const values = { adlar_state_compressor_state: true };
  const store = {};
  let connected = true;
  // In small steps: during one large tick, Date.now() already gives the time at the end
  const tick = (duration) => {
    for (let ms = 0; ms < duration; ms += 10 * SECOND) mock.timers.tick(10 * SECOND);
  };
  const device = Object.assign(new TuyaDevice(), {
    homey: { setInterval, clearInterval, setTimeout },
    log: () => {},
    error: (...args) => assert.fail(args.join(' ')),
    getSettings: () => ({}),
    getSetting: () => 0,
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    on: () => {},
    hasCapability: () => true,
    getCapabilityValue: (id) => values[id] ?? null,
    setCapabilityValue: async (id, value) => {
      values[id] = value;
    },
  });
  device.serviceCoordinator = {
    getCapabilityHealth: () => ({ updateCapabilityHealth: () => {} }),
    getAdaptiveControl: () => null,
    getTuyaConnection: () => ({ isDeviceConnected: () => connected }),
  };
  device.startCompressorTracking();
  tick(10 * MINUTE);
  assert.equal(values[HOURS], 0);

  device.updateCapabilitiesFromDps({ 20: 0 });
  tick(5 * MINUTE);
  device.updateCapabilitiesFromDps({ 20: 45 });
  tick(HOUR);
  assert.deepEqual([values[STARTS], values[HOURS]], [1, 1]);
  connected = false;
  tick(5 * HOUR);
  connected = true;
  tick(HOUR);
  assert.deepEqual([values[STARTS], values[HOURS]], [1, 2]);

  await device.stopCompressorTracking();
  assert.equal(store[STORE_KEY].starts, 1);
  assert.equal(device.compressorTracker, null);
  await device.stopCompressorTracking(); // onDeleted can follow onUninit
}));

for (const [name, Device] of [['Aurora I/II', ModbusDevice], ['Aurora III', Aurora3Device]]) {
  test(`${name}: a slow poll interval is no gap in the measurements`, () => {
    const gap = (settings) => Object.assign(new Device(), { getSettings: () => settings })._maxCompressorGapMs();
    assert.equal(gap({}), MINUTE);
    assert.equal(gap({ poll_superfast_s: 5, poll_fast_s: 10 }), MINUTE);
    assert.equal(gap({ poll_superfast_s: 60, poll_fast_s: 120 }), 3 * MINUTE);
  });
}

for (const [name, Device] of [['Aurora I/II', ModbusDevice], ['Aurora III', Aurora3Device]]) {
  test(`${name}: counts from the fast snapshots and keeps the count when the device stops`, withClock(async () => {
    const values = {};
    const store = {};
    const quiet = () => {};
    const device = Object.assign(new Device(), {
      homey: { setInterval, clearInterval, setTimeout },
      logger: {
        debug: quiet, info: quiet, warn: (...args) => assert.fail(args.join(' ')), error: (...args) => assert.fail(args.join(' ')),
      },
      getSettings: () => ({}),
      getSetting: () => 0,
      getStoreValue: (key) => store[key],
      setStoreValue: async (key, value) => {
        store[key] = value;
      },
      hasCapability: (id) => [STARTS, HOURS].includes(id),
      getCapabilityValue: () => null,
      setCapabilityValue: async (id, value) => {
        values[id] = value;
      },
    });
    const snapshot = (sourcePollGroup, compressorOn, duration) => {
      for (let ms = 0; ms < duration; ms += 10 * SECOND) {
        mock.timers.tick(10 * SECOND);
        device.applyModbusSnapshot({
          sourcePollGroup,
          control: {},
          power: { inputVoltageV: 230, inputCurrentA: 5 },
          sensors: {},
          version: {},
          status: { activeFaults: [], compressorOn, defrosting: false },
        });
      }
    };
    device.compressorTracker.start();
    snapshot('superfast', false, 5 * MINUTE);
    snapshot('fast', true, 30 * MINUTE);
    snapshot('superfast', true, 30 * MINUTE);
    assert.deepEqual([values[STARTS], values[HOURS]], [1, 1]);
    snapshot('medium', true, 30 * MINUTE); // reads the frequency only in the fast groups
    assert.deepEqual([values[STARTS], values[HOURS]], [1, 1]);
    await device.onUninit();
    assert.equal(store[STORE_KEY].starts, 1);
  }));
}

test('every driver has the sensors, with Insights, and the settings', () => {
  for (const id of [STARTS, HOURS, STARTS_24H, HEAT, 'adlar_thermal_power']) {
    const capability = JSON.parse(fs.readFileSync(path.join(ROOT, '.homeycompose/capabilities', `${id}.json`), 'utf8'));
    assert.equal(capability.insights, true);
    assert.ok(fs.existsSync(path.join(ROOT, capability.icon)));
  }
  for (const driver of ['intelligent-heat-pump', 'intelligent-heatpump-modbus', 'intelligent-heatpump-aurora3']) {
    const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, 'drivers', driver, file), 'utf8'));
    const { capabilities } = read('driver.compose.json');
    for (const id of [STARTS, HOURS, STARTS_24H, HEAT, 'adlar_thermal_power']) assert.ok(capabilities.includes(id), `${driver}: ${id}`);
    const group = read('driver.settings.compose.json').find(({ id }) => id === 'compressor_counters');
    assert.deepEqual(group.children.map(({ id, value, min }) => [id, value, min]), [[STARTS_BEFORE, 0, 0], [HOURS_BEFORE, 0, 0]]);
  }
});
