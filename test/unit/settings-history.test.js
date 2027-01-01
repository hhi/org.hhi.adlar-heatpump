'use strict';

/**
 * The history of the settings: the file, its limits, and the names and units of the recorded settings.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { MAX_SETTING_CHANGES, SettingsHistory } = require('../../.homeybuild/lib/shared/settings-history');
const { ADLAR2_RECORDED_SETTINGS, describeSettings } = require('../../.homeybuild/lib/modbus/protocol/recorded-settings');
const aurora3 = require('../../.homeybuild/lib/aurora3/protocol/recorded-settings');
const tuya = require('../../.homeybuild/lib/tuya/definitions/recorded-settings');
const { ADLAR2_WATCHED_SETTING_REGISTERS } = require('../../.homeybuild/lib/modbus/protocol/watched-registers');
const registers = require('../../.homeybuild/lib/modbus/protocol/adlar-modbus-registers');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 11, 1, 12);

/** A folder instead of /userdata, a clock that the test sets, and one store for every restart */
function setUp(context) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-history-'));
  context.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const clock = { now: START };
  context.mock.method(Date, 'now', () => clock.now);
  const real = { ...fs.promises };
  const fail = {};
  const written = [];
  const timers = new Set();
  const local = (name) => (typeof name === 'string' && name.startsWith('/userdata') ? path.join(folder, name.slice(9)) : name);
  for (const name of ['readFile', 'writeFile', 'mkdir', 'rm', 'rename']) {
    context.mock.method(fs.promises, name, async (file, ...rest) => {
      if (fail[name]) throw Object.assign(new Error(`failed: ${file}`), { code: fail[name] });
      if (name === 'writeFile') written.push(rest[0].length);
      return real[name](local(file), ...rest.map(local));
    });
  }
  const store = {};
  const warnings = [];
  /** The next minute, for what the app does every minute */
  const minute = async (history) => {
    clock.now += MINUTE;
    timers.forEach((run) => run());
    await history.queue;
  };
  const create = () => new SettingsHistory({
    homey: {
      setInterval: (run, ms) => {
        assert.equal(ms, MINUTE);
        timers.add(run);
        return run;
      },
      clearInterval: (run) => timers.delete(run),
    },
    getStoreValue: (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    unsetStoreValue: async (key) => {
      delete store[key];
    },
  }, (message) => warnings.push(message));
  const files = () => fs.readdirSync(path.join(folder, '.history'));
  return {
    clock, create, fail, files, folder, minute, store, timers, warnings, written,
  };
}
const lines = (history) => history.read().changes.map(({
  time, address, from, to, origin,
}) => [(time - START) / MINUTE, address, from, to, origin]);

test('only a change is recorded, and everything is there after the app stopped without a warning', async (context) => {
  const {
    clock, create, files, store, warnings,
  } = setUp(context);
  const history = create();
  history.observe(1, 5, 'external'); // before the start: nothing
  await history.start();
  history.observe(1, 5, 'external-offline');
  history.observe(2, 40, 'external-offline');
  clock.now += 10 * MINUTE;
  history.observe(1, 5, 'external');
  history.observe(1, 7, 'flow');
  clock.now += 10 * MINUTE;
  history.observe(1, 7, 'external'); // read back
  history.observe(2, 41, 'external');
  history.observe(3, 9, 'dashboard', 8); // written before it was read
  history.observe(4, 9, 'dashboard', 9); // written, but the same
  history.observe(5, 9, 'dashboard'); // nothing known about the value before it
  await history.queue;
  const expected = [[10, 1, 5, 7, 'flow'], [20, 2, 40, 41, 'external'], [20, 3, 8, 9, 'dashboard']];
  assert.deepEqual(lines(history), expected);
  assert.deepEqual(files(), [store.history_settings_file]);

  // No stop(): Homey does not call onUninit for an update
  const next = create();
  await next.start();
  assert.deepEqual(lines(next), expected);
  assert.deepEqual(next.read().values, history.read().values);
  clock.now += 60 * MINUTE;
  next.observe(1, 6, 'external-offline');
  await next.stop();
  assert.equal(next.read(), null);
  const last = create();
  await last.start();
  assert.deepEqual(lines(last).at(-1), [80, 1, 7, 6, 'external-offline']);

  await last.remove();
  assert.deepEqual([files(), store], [[], {}]);
  await last.start();
  assert.deepEqual([last.read().changes, last.read().values.size], [[], 0]);
  assert.deepEqual(warnings, []);
});

test('a setting that keeps changing gets few lines and does not push out the others', async (context) => {
  const { clock, create } = setUp(context);
  const history = create();
  await history.start();
  history.observe(1, 0, 'external');
  history.observe(2, 0, 'external');
  clock.now += MINUTE;
  history.observe(2, 1, 'flow');
  // Every 30 seconds another value, for 25 days
  let value = 0;
  for (let i = 0; i < 25 * 24 * 120; i++) {
    clock.now += 30_000;
    value = (value + 1 + (i % 3)) % 50;
    history.observe(1, value, 'external');
  }
  const { changes, values } = history.read();
  assert.equal(changes.length, MAX_SETTING_CHANGES);
  assert.deepEqual([changes[0].address, changes[0].origin], [2, 'flow']);
  assert.equal(changes.at(-1).to, value);
  assert.equal(values.get(2).since, START);
  // What was before the oldest line of the busy setting is not known any more
  assert.ok(values.get(1).since > START + DAY);
  assert.ok(changes.filter(({ address }) => address === 1).every(({ time }) => time >= values.get(1).since));
  // The lines still connect: every change starts from the value of the previous one
  const own = changes.filter(({ address }) => address === 1);
  own.slice(1).forEach(({ from }, i) => assert.equal(from, own[i].to));
  await history.stop();
});

test('two quick changes back and forth stay visible; from the fourth on they count as one', async (context) => {
  const { clock, create } = setUp(context);
  const history = create();
  await history.start();
  history.observe(1, 0, 'external');
  for (const [seconds, value, origin] of [[10, 1, 'flow'], [20, 0, 'dashboard'], [30, 2, 'external'], [40, 3, 'flow'], [50, 0, 'flow']]) {
    clock.now = START + seconds * 1000;
    history.observe(1, value, origin);
  }
  assert.deepEqual(lines(history).map((line) => line.slice(2)), [[0, 1, 'flow'], [1, 0, 'dashboard']]);
  clock.now += 10 * MINUTE;
  history.observe(1, 4, 'flow');
  assert.deepEqual(lines(history).at(-1).slice(2), [0, 4, 'flow']);
  await history.stop();
});

test('changes disappear after 31 days, and a clock that was wrong does not leave changes in the future', async (context) => {
  const { clock, create } = setUp(context);
  const history = create();
  clock.now = Date.UTC(2000, 0, 1); // right after a start of Homey
  await history.start();
  history.observe(1, 0, 'external');
  assert.equal(history.read().values.size, 0);
  clock.now = START + 400 * DAY;
  history.observe(1, 0, 'external');
  history.observe(1, 1, 'flow');
  clock.now = START;
  history.observe(1, 2, 'flow');
  assert.deepEqual(lines(history), [[0, 1, 0, 1, 'flow'], [0, 1, 1, 2, 'flow']]);
  assert.equal(history.read().values.get(1).since, START);
  clock.now = START + 32 * DAY;
  assert.deepEqual(history.read().changes, []);
  assert.deepEqual(history.read().values.get(1), { value: 2, since: START });
  await history.stop();
});

test('a damaged file starts again, and a full disk gives one warning without the name of the file', async (context) => {
  const {
    create, fail, folder, minute, store, warnings,
  } = setUp(context);
  const first = create();
  await first.start();
  first.observe(1, 1, 'external');
  await first.stop();
  const file = path.join(folder, '.history', store.history_settings_file);
  const damaged = [
    '', '{"version":1', 'null', '{"version":2,"values":[],"changes":[]}', '{"version":1,"values":[[1,null,2]],"changes":[]}',
    '{"version":1,"values":[],"changes":[[1,2,3,4,5]]}',
  ];
  for (const content of damaged) {
    fs.writeFileSync(file, content);
    const history = create();
    await history.start();
    assert.equal(history.read().values.size, 0, content);
  }
  assert.deepEqual(warnings, []);

  const history = create();
  await history.start();
  fail.writeFile = 'ENOSPC';
  history.observe(1, 1, 'external');
  await history.queue;
  history.observe(1, 2, 'flow');
  await history.queue;
  await minute(history);
  assert.deepEqual(warnings, ['Recording the changed settings failed: ENOSPC']);
  delete fail.writeFile;
  await minute(history); // tried again, without a new change
  const early = create();
  await early.start();
  assert.equal(lines(early).length, 1);
  await early.stop();
  history.observe(1, 3, 'flow');
  await history.stop();
  const next = create();
  await next.start();
  assert.deepEqual(lines(next).map((line) => line.slice(1)), [[1, 1, 2, 'flow'], [1, 2, 3, 'flow']]);
});

test('the file that can not be read at the start is kept, and what happened meanwhile is added to it', async (context) => {
  const {
    clock, create, fail, files, folder, minute, store, timers, warnings,
  } = setUp(context);
  const first = create();
  await first.start();
  first.observe(1, 1, 'external');
  first.observe(2, 5, 'external');
  first.observe(3, 9, 'external');
  clock.now += 5 * MINUTE;
  first.observe(1, 2, 'flow');
  await first.stop();
  const file = path.join(folder, '.history', store.history_settings_file);
  const before = fs.readFileSync(file, 'utf8');

  clock.now += 5 * MINUTE;
  fail.readFile = 'EIO';
  const second = create();
  await second.start();
  second.observe(1, 2, 'external-offline'); // not changed
  second.observe(2, 6, 'external-offline'); // changed while the app was off
  second.observe(2, 6, 'external');
  await minute(second);
  second.observe(3, 8, 'dashboard', 9);
  second.observe(4, 0, 'external-offline');
  assert.equal(second.read(), null, 'not known yet, so not an empty list either');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(warnings, ['Recording the changed settings failed: EIO']);

  // Stopped while it still can not be read: the file stays as it was
  const third = create();
  await third.start();
  third.observe(1, 3, 'flow');
  await third.stop();
  assert.equal(fs.readFileSync(file, 'utf8'), before);

  delete fail.readFile;
  await minute(second);
  const expected = [[5, 1, 1, 2, 'flow'], [10, 2, 5, 6, 'external-offline'], [11, 3, 9, 8, 'dashboard']];
  assert.deepEqual(lines(second), expected);
  assert.equal(second.read().values.get(1).since, START);
  await second.stop();
  assert.equal(timers.size, 0);
  const last = create();
  await last.start();
  assert.deepEqual(lines(last), expected);
  await last.remove();
  assert.deepEqual([files(), store, timers.size], [[], {}, 0]);

  // Turning it off deletes the file, also when it could not be read
  const fourth = create();
  await fourth.start();
  fourth.observe(1, 1, 'external');
  await fourth.stop();
  fail.readFile = 'EIO';
  const fifth = create();
  await fifth.start();
  await fifth.remove();
  assert.deepEqual([files(), store], [[], {}]);
});

test('a setting that keeps changing is written once a minute, and a single change at once', async (context) => {
  const {
    clock, create, minute, written,
  } = setUp(context);
  const history = create();
  await history.start();
  history.observe(1, 0, 'external');
  await history.queue;
  await minute(history);
  await minute(history);
  written.length = 0;
  history.observe(1, 1, 'flow');
  await history.queue;
  assert.equal(written.length, 1, 'at once');
  const stopped = create(); // no onUninit: the change is in the file already
  await stopped.start();
  assert.equal(lines(stopped).length, 1);
  await stopped.stop();

  // Every 2 seconds another value for 10 minutes: 300 changes
  written.length = 0;
  for (let i = 0; i < 300; i++) {
    clock.now += 2000;
    history.observe(1, 2 + (i % 7), 'external');
    await history.queue;
  }
  assert.ok(written.length >= 9 && written.length <= 10, `${written.length} times`);
  await minute(history);
  written.length = 0;
  await minute(history);
  await minute(history);
  assert.equal(written.length, 0, 'nothing changed, nothing written');
  history.observe(1, 20, 'flow');
  clock.now += 1000;
  history.observe(1, 21, 'flow');
  await history.stop(); // the last one goes along when the app stops normally
  const next = create();
  await next.start();
  assert.equal(lines(next).at(-1)[3], 21);

  // The clock jumps back: do not wait until it is that late again
  await minute(next);
  next.observe(1, 22, 'flow');
  await next.queue;
  clock.now -= 5 * DAY;
  written.length = 0;
  next.observe(1, 23, 'flow');
  await next.queue;
  assert.equal(written.length, 1);
  await next.stop();
});

test('every recorded setting is read regularly and has a name, and values have the units the user knows', () => {
  const read = new Set([registers.POLL_GROUP_MEDIUM, registers.POLL_GROUP_SLOW]
    .flatMap(({ reads }) => reads.flatMap(({ start, count }) => Array.from({ length: count }, (_, i) => start + i))));
  assert.deepEqual([...ADLAR2_RECORDED_SETTINGS].filter((address) => !read.has(address)), []);
  assert.deepEqual([...ADLAR2_WATCHED_SETTING_REGISTERS].filter((address) => !ADLAR2_RECORDED_SETTINGS.has(address)), []);

  const overviewOf = (values, changes = []) => describeSettings({
    values: new Map(Object.entries(values).map(([address, value]) => [Number(address), { value, since: START }])), changes,
  });
  const { settings } = overviewOf(Object.fromEntries([...ADLAR2_RECORDED_SETTINGS].map((address) => [address, 0])));
  assert.equal(settings.length, 57);
  assert.equal(new Set(settings.map(({ code }) => code)).size, 57);
  const aurora3Settings = aurora3.describeSettings({
    values: new Map([...aurora3.ADLAR3_RECORDED_SETTINGS].map((address) => [address, { value: 0, since: START }])), changes: [],
  }).settings;
  assert.equal(new Set(aurora3Settings.map(({ code }) => code)).size, 16);
  const tuyaSettings = tuya.describeSettings({
    values: new Map([...tuya.TUYA_RECORDED_SETTINGS].map((dps) => [dps, { value: 0, since: START }])), changes: [],
  }).settings;
  assert.equal(tuyaSettings.length, 8);
  const every = [...settings, ...aurora3Settings, ...tuyaSettings];
  for (const language of ['en', 'nl', 'de', 'fr']) {
    const {
      names, options, origins, groups,
    } = JSON.parse(fs.readFileSync(path.join(__dirname, `../../locales/${language}.json`), 'utf8')).charts.settings;
    assert.deepEqual(Object.keys(names).sort(), every.map(({ code }) => code).sort(), language);
    assert.deepEqual(Object.keys(groups).sort(), [...new Set(every.map(({ group }) => group))].sort(), language);
    assert.deepEqual(Object.keys(options).sort(), [...new Set(every.map((setting) => setting.options).filter(Boolean))].sort(), language);
    for (const origin of ['flow', 'capability', 'adaptive', 'dashboard', 'settings', 'app', 'pump-adjusted', 'external', 'external-offline']) {
      assert.ok(origins[origin], `${language} ${origin}`);
    }
  }

  // The list on the page: the settings of one group follow each other, each with the name of the manufacturer
  for (const list of [settings, aurora3Settings, tuyaSettings]) {
    const groups = list.map(({ group }) => group).filter((group, i, all) => group !== all[i - 1]);
    assert.equal(new Set(groups).size, groups.length);
    assert.deepEqual(list.filter(({ factoryName }) => !factoryName), []);
  }
  const detail = (code) => {
    const { group, factoryName, range } = every.find((setting) => setting.code === code);
    return [group, factoryName, range];
  };
  assert.deepEqual(detail('P58'), ['heatingCompressor', 'Heating min freq (-10°C ≤ ambient < 0°C)', [15, 60]]);
  assert.deepEqual(detail('0x0301'), ['operation', 'Heating Set Temperature', [15, 60]]);
  assert.deepEqual(detail('L28'), ['curves', 'Heating low temp curve coefficient k', [-5, 0]], 'the unit of its value, not of the register');
  assert.deepEqual(detail('P116'), ['water', 'Temp control mode', null], 'each value has a meaning');
  assert.deepEqual(detail('0x0306'), ['operation', 'Indoor Temperature Set Point', null], 'not in the documentation');
  assert.deepEqual(detail('4-2103.4'), ['operation', 'Silent mode', null]);
  assert.deepEqual(detail('4-2105'), ['dhw', 'DHW Mode Water Temperature Setting', null], 'not confirmed');
  assert.deepEqual(detail('DPS 101'), ['temperatures', 'Hot Water Set Temp', null]);

  const value = (address, raw) => {
    const [setting] = overviewOf({ [address]: raw }).settings;
    return [setting.code, setting.value, setting.unit];
  };
  // Set temperatures in whole degrees and in tenths
  assert.deepEqual([value(0x0301, 45), value(0x0301, 455)], [['0x0301', 45, '°C'], ['0x0301', 45.5, '°C']]);
  assert.deepEqual([value(0x0300, 25), value(0x0300, 70)], [['0x0300', 25, '°C'], ['0x0300', 7, '°C']]);
  assert.deepEqual([value(0x0306, 21), value(0x0306, 205)], [['0x0306', 21, '°C'], ['0x0306', 20.5, '°C']]);
  assert.deepEqual([value(0x0811, 0x10000 - 12), value(0x0812, 46)], [['L28', -1.2, ''], ['L29', 46, '°C']]);
  assert.deepEqual([value(0x0136, 0xFFFB), value(0x0139, 32)], [['P54', -5, ''], ['P57', 32, 'Hz']]);
  const { changes } = overviewOf({ 0x0302: 50, 0x9999: 1 }, [
    {
      time: START, address: 0x0302, from: null, to: 50, origin: 'flow',
    }, {
      time: START, address: 0x9999, from: 1, to: 2, origin: 'flow',
    },
  ]);
  assert.deepEqual(changes, [{
    time: START, code: '0x0302', from: null, to: 50, origin: 'flow',
  }]);
});

test('Aurora III: register 4-2103 gives three settings, and only the ones that changed are listed', () => {
  assert.equal(aurora3.ADLAR3_RECORDED_SETTINGS.has(2104), false, 'reserved');

  const change = (address, from, to) => ({
    time: START, address, from, to, origin: 'external',
  });
  const { settings, changes } = aurora3.describeSettings({
    values: new Map([[2103, 0x0068], [2110, 0x10000 - 15]].map(([address, value]) => [address, { value, since: START }])),
    changes: [change(2103, null, 0x0020), change(2103, 0x0020, 0x0068), change(2103, 0x0068, 0x0069), change(2110, 180, 0x10000 - 15), change(9999, 1, 2)],
  });
  assert.deepEqual(settings.map(({ code, value, options }) => [code, value, options]), [
    ['4-2103.4', 2, 'silent'], ['4-2103.6', 1, 'offOn'], ['4-2103.3', 1, 'offOn'], ['4-2110', -1.5, null],
  ]);
  assert.deepEqual(changes.map(({ code, from, to }) => [code, from, to]), [
    ['4-2103.3', null, 0], ['4-2103.4', null, 2], ['4-2103.6', null, 0], ['4-2103.3', 0, 1], ['4-2103.6', 0, 1], ['4-2110', 18, -1.5],
  ]);
});
