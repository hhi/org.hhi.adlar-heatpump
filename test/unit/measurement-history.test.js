'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, test } = require('node:test');

const {
  HISTORY_DIRECTORY, HISTORY_FILE_BYTES, HISTORY_FILE_STORE_KEY, HISTORY_INTERVAL_MS, HISTORY_RECORDS, HISTORY_RECORD_BYTES,
  HISTORY_TOTALS, HISTORY_VALUES, MeasurementHistory,
} = require('../../.homeybuild/lib/shared/measurement-history');

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 20, 11);
const GAP = 60_000;

let folder;
let clock;
let store;
let warnings;
let failWith;

/** The files of the app are in /userdata; here they go to a temporary folder. */
const real = { ...fs.promises };
const local = (name) => (typeof name === 'string' && name.startsWith('/userdata') ? path.join(folder, name.slice(9)) : name);

// eslint-disable-next-line mocha/no-top-level-hooks, mocha/handle-done-callback
beforeEach((context) => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'));
  clock = START;
  store = {};
  warnings = [];
  failWith = null;
  context.mock.method(Date, 'now', () => clock);
  const redirect = (name) => context.mock.method(fs.promises, name, async (file, ...rest) => {
    if (failWith?.[name]) throw Object.assign(new Error(`${failWith[name]}: ${file}`), { code: failWith[name] });
    return real[name](local(file), ...rest);
  });
  ['open', 'readFile', 'writeFile', 'mkdir', 'rm'].forEach(redirect);
});
// eslint-disable-next-line mocha/no-top-level-hooks
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

const create = () => new MeasurementHistory({
  getStoreValue: (key) => store[key] ?? null,
  setStoreValue: async (key, value) => {
    store[key] = value;
  },
  unsetStoreValue: async (key) => {
    delete store[key];
  },
}, (message) => warnings.push(message));

const file = () => local(`${HISTORY_DIRECTORY}/${store[HISTORY_FILE_STORE_KEY]}`);

function recordAt(content, time) {
  const start = Math.floor(time / HISTORY_INTERVAL_MS) * HISTORY_INTERVAL_MS;
  const at = 64 + ((start / HISTORY_INTERVAL_MS) % HISTORY_RECORDS) * HISTORY_RECORD_BYTES;
  if (content.readUInt32LE(at) !== start / 1000) return null;
  const record = { covered: content.readUInt16LE(at + 4) };
  for (const [id, [position, factor]] of Object.entries(HISTORY_VALUES)) {
    const parts = [0, 2, 4].map((part) => content.readInt16LE(at + 16 + position * 6 + part));
    record[id] = parts[1] === -32768 ? null : parts.map((part) => part / factor);
  }
  for (const [id, [position, factor]] of Object.entries(HISTORY_TOTALS)) {
    const total = content.readInt32LE(at + 16 + position * 6);
    record[id] = total === -2147483648 ? null : total / factor;
  }
  return record;
}

/** One measurement every 10 seconds */
function run(history, minutes, values) {
  for (let passed = 0; passed < minutes * 60; passed += 10) {
    history.observe(typeof values === 'function' ? values(clock) : values, GAP);
    clock += 10_000;
  }
}

test('positions in the file are unique and fit', () => {
  const positions = [...Object.values(HISTORY_VALUES), ...Object.values(HISTORY_TOTALS)].map(([position]) => position);
  assert.equal(new Set(positions).size, positions.length);
  assert.ok(Math.max(...positions) < 40);
  assert.equal(HISTORY_RECORD_BYTES, 256);
  assert.equal(HISTORY_FILE_BYTES, 2_285_632);
});

test('a record has the lowest, the average over time and the highest value', async () => {
  const history = create();
  await history.start();
  // 1 minute 60 Hz, 4 minutes 30 Hz: 36 on average
  run(history, 1, { compressor: 60, outdoor: -7.25, defrosting: true });
  run(history, 4, { compressor: 30, outdoor: -7.25, defrosting: false });
  history.observe({ compressor: 0 }, GAP);
  await history.stop();

  const record = recordAt(fs.readFileSync(file()), START);
  assert.deepEqual(record.compressor, [30, 36, 60]);
  assert.deepEqual(record.outdoor, [-7.25, -7.25, -7.25]);
  assert.deepEqual(record.defrosting, [0, 0.2, 1]);
  assert.equal(record.covered, 300);
  assert.equal(record.supply, null);
  assert.equal(record.energy, null);
  assert.deepEqual(warnings, []);
});

test('the average counts time, not the number of measurements', async () => {
  const history = create();
  await history.start();
  // While something changes the app measures every 2 seconds, otherwise every 10
  for (let i = 0; i < 30; i++) {
    history.observe({ supply: 40 }, GAP);
    clock += 2000;
  }
  run(history, 4, { supply: 30 });
  assert.deepEqual(recordAt(await history.read(), START).supply, [30, 32, 40]);
});

test('a gap stays empty and a measurement does not apply longer than allowed', async () => {
  const history = create();
  await history.start();
  run(history, 6, { supply: 30 });
  clock += 60 * MINUTE;
  run(history, 5, { supply: 35 });
  const content = await history.read();
  assert.equal(recordAt(content, START).covered, 300);
  // The last measurement at 5:50 applies until 6:50
  assert.equal(recordAt(content, START + 5 * MINUTE).covered, 110);
  for (let minute = 10; minute < 65; minute += 5) assert.equal(recordAt(content, START + minute * MINUTE), null, `${minute}`);
  assert.deepEqual(recordAt(content, START + 65 * MINUTE).supply, [35, 35, 35]);
});

test('a value that is not measured any more ends, the others go on', async () => {
  const history = create();
  await history.start();
  run(history, 2, { indoor: 20.55, supply: 30 });
  run(history, 5, { indoor: null, supply: 30 });
  const content = await history.read();
  assert.deepEqual(recordAt(content, START).indoor, [20.55, 20.55, 20.55]);
  assert.equal(recordAt(content, START + 5 * MINUTE).indoor, null);
  assert.deepEqual(recordAt(content, START + 5 * MINUTE).supply, [30, 30, 30]);
});

test('values that cannot be true are left out', async () => {
  const history = create();
  await history.start();
  run(history, 5, {
    supply: 3276.7, power: 40_000, return: Number.NaN, flow: 20,
  });
  const record = recordAt(await history.read(), START);
  assert.deepEqual([record.supply, record.power, record.return], [null, null, null]);
  assert.deepEqual(record.flow, [20, 20, 20]);
});

test('a day with a changing COP: totals are exact, also in small steps', async () => {
  const history = create();
  await history.start();
  const expected = { energy: 0, heat: 0, cost: 0 };
  for (let hour = 0; hour < 24; hour++) {
    const power = hour % 3 === 0 ? 3 : 1100; // W; standing still the heat pump uses 3 W
    const cop = hour % 3 === 0 ? 0 : 2.4 + hour / 12;
    const price = 0.18 + (hour % 8) / 50;
    for (let step = 0; step < 360; step++) {
      history.observe({ power, heatPower: (power * cop) / 1000 }, GAP);
      const energy = power / 360;
      history.add('energy', energy);
      history.add('heat', energy * cop);
      history.add('cost', (energy / 1000) * price);
      expected.energy += energy;
      expected.heat += energy * cop;
      expected.cost += (energy / 1000) * price;
      clock += 10_000;
    }
  }
  const content = await history.read();
  const sum = { energy: 0, heat: 0, cost: 0 };
  let copSum = 0;
  let copCount = 0;
  for (let time = START; time < clock; time += HISTORY_INTERVAL_MS) {
    const record = recordAt(content, time);
    for (const id of Object.keys(sum)) sum[id] += record[id];
    if (record.heat > 0) {
      copSum += record.heat / record.energy;
      copCount += 1;
    }
  }
  assert.ok(Math.abs(sum.energy - expected.energy) < 0.2, `${sum.energy} Wh, ${expected.energy} expected`);
  assert.ok(Math.abs(sum.heat - expected.heat) < 0.2, `${sum.heat} Wh, ${expected.heat} expected`);
  assert.ok(Math.abs(sum.cost - expected.cost) < 0.0002, `${sum.cost}, ${expected.cost} expected`);
  // The realistic check: the COP over the day follows from the totals and lies between the lowest and the highest
  assert.ok(sum.heat / sum.energy > 2.4 && sum.heat / sum.energy < 4.4);
  assert.notEqual((sum.heat / sum.energy).toFixed(3), (copSum / copCount).toFixed(3));
});

test('a counter adds only its increase, and not what happened before', async () => {
  const history = create();
  await history.start();
  history.addCounter('starts', 1520);
  clock += MINUTE;
  history.addCounter('starts', 1521);
  history.addCounter('starts', 1521);
  assert.equal(recordAt(await history.read(), START).starts, 1);
  history.addCounter('starts', 0); // counter started again
  history.addCounter('starts', 1);
  assert.equal(recordAt(await history.read(), START).starts, 2);
});

test('after a restart the unfinished 5 minutes go on', async () => {
  const first = create();
  await first.start();
  run(first, 2, { compressor: 60 });
  first.add('energy', 40);
  await first.stop();

  const second = create();
  await second.start();
  second.add('energy', 30);
  run(second, 3, { compressor: 30 });
  const record = recordAt(await second.read(), START);
  assert.deepEqual(record.compressor, [30, 42, 60]);
  assert.equal(record.energy, 70);
  assert.equal(record.covered, 300);
});

test('when Homey stops the app at once, at most one minute is lost', async () => {
  const first = create();
  await first.start();
  run(first, 12, { supply: 30 });
  first.add('energy', 40);
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  const content = fs.readFileSync(file());
  assert.ok(recordAt(content, START));
  assert.ok(recordAt(content, START + 5 * MINUTE));
  const covered = recordAt(content, START + 10 * MINUTE)?.covered;
  assert.ok(covered >= 50 && covered <= 120, `${covered} s`);

  // The next start continues with what was written
  const second = create();
  await second.start();
  run(second, 3, { supply: 40 });
  const record = recordAt(await second.read(), START + 10 * MINUTE);
  assert.equal(record.covered, covered + 180);
  assert.deepEqual(record.supply, [30, Math.round((3000 * covered + 4000 * 180) / (covered + 180)) / 100, 40]);
});

test('after 31 days the oldest record is overwritten and the file does not grow', async () => {
  const history = create();
  await history.start();
  run(history, 5, { supply: 30 });
  clock = START + 31 * 24 * 60 * MINUTE;
  run(history, 5, { supply: 40 });
  await history.stop();
  const content = fs.readFileSync(file());
  assert.equal(content.length, HISTORY_FILE_BYTES);
  assert.equal(recordAt(content, START), null);
  assert.deepEqual(recordAt(content, START + 31 * 24 * 60 * MINUTE).supply, [40, 40, 40]);
});

test('changing to winter time makes no gap and overwrites nothing', async () => {
  clock = Date.UTC(2026, 9, 25, 0); // 02:00 in summer time; the hour from 02:00 comes twice
  const from = clock;
  const history = create();
  await history.start();
  run(history, 180, () => ({ supply: 30 }));
  const content = await history.read();
  // The clock of the test starts in October, after the first valid time
  for (let time = from; time < clock; time += HISTORY_INTERVAL_MS) assert.equal(recordAt(content, time).covered, 300);
});

test('a clock that is not set yet or goes back does no harm', async () => {
  const history = create();
  clock = 5000;
  await history.start();
  run(history, 5, { supply: 10 });
  clock = START;
  run(history, 10, { supply: 30 });
  clock = START + 2 * MINUTE; // back
  run(history, 2, { supply: 31 });
  const content = await history.read();
  assert.ok(recordAt(content, START));
  assert.deepEqual(recordAt(content, START + 5 * MINUTE).supply, [30, 30, 30]);
  assert.deepEqual(warnings, []);
});

[
  ['too short', (target) => fs.truncateSync(target, 1000)],
  ['another format', (target) => fs.writeFileSync(target, Buffer.alloc(HISTORY_FILE_BYTES, 7))],
  ['gone', (target) => fs.rmSync(target)],
].forEach(([name, damage]) => {
  test(`a file that is damaged (${name}) is made again, also while the app runs`, async () => {
    const history = create();
    await history.start();
    run(history, 6, { supply: 30 });
    await history.read();
    damage(file());
    run(history, 5, { supply: 31 });
    await history.stop();
    const content = fs.readFileSync(file());
    assert.equal(content.length, HISTORY_FILE_BYTES);
    assert.equal(recordAt(content, START), null);
    assert.ok(recordAt(content, START + 5 * MINUTE));
    assert.deepEqual(warnings, []);
  });
});

test('a full disk gives one warning without the file name, and recording goes on later', async () => {
  failWith = { writeFile: 'ENOSPC' };
  const history = create();
  await history.start();
  run(history, 20, { supply: 30 });
  await history.read();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ENOSPC/);
  assert.ok(!warnings[0].includes(store[HISTORY_FILE_STORE_KEY]));
  assert.ok(!warnings[0].includes('userdata'));

  failWith = null;
  run(history, 5, { supply: 30 });
  await history.stop();
  assert.ok(recordAt(fs.readFileSync(file()), START + 20 * MINUTE));
});

test('the file is in a hidden folder and has a name that cannot be guessed', async () => {
  await create().start();
  assert.match(HISTORY_DIRECTORY, /^\/userdata\/\.[a-z]+$/);
  assert.match(store[HISTORY_FILE_STORE_KEY], /^[0-9a-f-]{36}\.bin$/);
  const name = store[HISTORY_FILE_STORE_KEY];
  await create().start();
  assert.equal(store[HISTORY_FILE_STORE_KEY], name);
});

test('a stored name that is not ours is never used as a path', async () => {
  store[HISTORY_FILE_STORE_KEY] = '../../secret.bin';
  await create().remove();
  await create().start();
  assert.match(store[HISTORY_FILE_STORE_KEY], /^[0-9a-f-]{36}\.bin$/);
});

test('turning it off deletes the file; turning it on starts empty', async () => {
  const history = create();
  await history.start();
  run(history, 6, { supply: 30 });
  const target = file();
  await history.remove();
  assert.equal(fs.existsSync(target), false);
  assert.equal(store[HISTORY_FILE_STORE_KEY], undefined);
  run(history, 6, { supply: 30 });
  assert.equal(await history.read(), null);
  await history.start();
  assert.notEqual(file(), target);
  assert.equal(recordAt(await history.read(), START), null);
});
