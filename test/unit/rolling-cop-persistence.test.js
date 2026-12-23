/**
 * RollingCOPCalculator persistence: export/import through JSON, as the device store does.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { RollingCOPCalculator } = require('../../.homeybuild/lib/shared/services/rolling-cop-calculator');

const START = Date.UTC(2026, 11, 20, 8);
const SECOND = 1000;
const HOUR = 3600 * SECOND;

const viaStore = (calculator) => JSON.parse(JSON.stringify(calculator.exportData()));

function run(calculator, clock, seconds, sample) {
  for (let passed = 0; passed < seconds; passed += 30) {
    calculator.addSample(sample);
    clock.now += 30 * SECOND;
  }
  calculator.addSample(null);
}

function mockClock(context) {
  const clock = { now: START };
  context.mock.method(Date, 'now', () => clock.now);
  return clock;
}

test('the averages and the recording time survive a restart', (context) => {
  const clock = mockClock(context);
  const before = new RollingCOPCalculator();
  run(before, clock, 3600, { thermalOutput: 4000, electricalPower: 1000 });
  run(before, clock, 3600, { estimatedCOP: 3 });
  clock.now += 4 * 24 * HOUR;
  run(before, clock, 3600, { thermalOutput: 3000, electricalPower: 1000 });

  const after = new RollingCOPCalculator();
  after.importData(viaStore(before));
  assert.deepEqual(after.getDailyCOP(), before.getDailyCOP());
  assert.deepEqual(after.getWeeklyCOP(), before.getWeeklyCOP());
  assert.notEqual(after.getWeeklyCOP(), null);
  assert.deepEqual(after.exportData(), before.exportData());
});

test('the time the app was stopped does not count', (context) => {
  const clock = mockClock(context);
  const before = new RollingCOPCalculator();
  run(before, clock, 3600, { thermalOutput: 4000, electricalPower: 1000 });
  before.addSample({ thermalOutput: 4000, electricalPower: 1000 });
  const after = new RollingCOPCalculator();
  after.importData(viaStore(before));
  clock.now += 5 * HOUR;
  after.addSample({ thermalOutput: 4000, electricalPower: 1000 });
  assert.equal(after.getDailyCOP().runtimeHours, 1);
});

test('data of an older version or damaged data gives an empty start', (context) => {
  mockClock(context);
  const old = {
    dataPoints: [{
      timestamp: START, cop: 3.1, method: 'test', confidence: 'high',
    }],
    config: { device: {} },
  };
  for (const data of [undefined, null, {}, old, { version: 2 }, { version: 2, hours: [[1, 2], null, ['a', 1, 1, 1, 1, 1]] }]) {
    const calculator = new RollingCOPCalculator();
    calculator.importData(data);
    assert.deepEqual(calculator.exportData(), { version: 2, recordingSince: null, hours: [] });
  }
});

test('30 full days stay within 40 kB and older hours are removed', (context) => {
  const clock = mockClock(context);
  const calculator = new RollingCOPCalculator();
  for (let hour = 0; hour < 35 * 24; hour++) {
    calculator.addSample({ thermalOutput: 12345.678, electricalPower: 2345.678 }, HOUR);
    clock.now += HOUR;
  }
  const { hours } = calculator.exportData();
  assert.ok(hours.length <= 720 && hours.length >= 719, String(hours.length));
  assert.ok(JSON.stringify(calculator.exportData()).length < 40000);
});

test('only new totals ask for a write', (context) => {
  const clock = mockClock(context);
  const calculator = new RollingCOPCalculator();
  assert.equal(calculator.hasUnsavedData(), false);
  run(calculator, clock, 60, { thermalOutput: 4000, electricalPower: 1000 });
  assert.equal(calculator.hasUnsavedData(), true);
  calculator.exportData();
  clock.now += HOUR;
  calculator.addSample(null);
  assert.equal(calculator.hasUnsavedData(), false);
});
