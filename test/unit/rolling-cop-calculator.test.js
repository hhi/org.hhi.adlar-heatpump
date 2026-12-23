/**
 * Average COP (ADR-071): total heat divided by total electricity while the compressor runs.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { RollingCOPCalculator, toCOPSample } = require('../../.homeybuild/lib/shared/services/rolling-cop-calculator');
const { COPCalculator } = require('../../.homeybuild/lib/shared/services/cop-calculator');

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 1);

function createCalculator(context, config) {
  const clock = { now: START };
  context.mock.method(Date, 'now', () => clock.now);
  const calculator = new RollingCOPCalculator(config);
  /** Hold one measurement for a number of seconds, repeated every `step` seconds. */
  const run = (seconds, sample, step = 30) => {
    for (let passed = 0; passed < seconds; passed += step) {
      calculator.addSample(sample);
      clock.now += step * SECOND;
    }
    calculator.addSample(null);
  };
  return { clock, calculator, run };
}

const heating = (cop, power = 1000) => ({ thermalOutput: cop * power, electricalPower: power });

test('the average weighs by energy, not by the number of measurements', (context) => {
  const { calculator, run } = createCalculator(context);
  run(3600, heating(5, 500));
  run(3600, heating(2.5, 2000));
  // 2.5 + 5 = 7.5 kWh of heat from 0.5 + 2 = 2.5 kWh
  assert.deepEqual(calculator.getDailyCOP(), { averageCOP: 3, runtimeHours: 2, measured: true });
});

test('the measuring interval makes no difference', (context) => {
  const results = [2, 5, 30].map((step) => {
    context.mock.restoreAll();
    const { calculator, run } = createCalculator(context);
    run(3600, heating(5, 500), step);
    run(3600, heating(3, 1500), step);
    return calculator.getDailyCOP();
  });
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[2], results[0]);
});

test('standstill does not lower the average; a day without the compressor is unknown', (context) => {
  const { clock, calculator, run } = createCalculator(context);
  run(8 * 3600, heating(4));
  for (const hours of [2, 8, 14]) {
    clock.now = START + (8 + hours) * HOUR;
    calculator.addSample(null);
    assert.equal(calculator.getDailyCOP().averageCOP, 4, `${hours} hours`);
  }
  clock.now = START + 33 * HOUR;
  assert.equal(calculator.getDailyCOP(), null);
});

test('less than half an hour of compressor time gives no average', (context) => {
  const { calculator, run } = createCalculator(context);
  run(29 * 60, heating(4));
  assert.equal(calculator.getDailyCOP(), null);
  run(60, heating(4));
  assert.equal(calculator.getDailyCOP().averageCOP, 4);
});

test('a gap counts for at most a minute, or longer with a longer reading interval', (context) => {
  const { clock, calculator, run } = createCalculator(context);
  run(3600, heating(4));
  calculator.addSample(heating(4));
  clock.now += 3 * HOUR;
  calculator.addSample(null);
  assert.equal(calculator.getDailyCOP().runtimeHours, 1 + 60 / 3600);

  calculator.addSample(heating(4));
  clock.now += 90 * SECOND;
  calculator.addSample(null, 240 * SECOND);
  assert.equal(calculator.getDailyCOP().runtimeHours, 1 + 150 / 3600);
});

test('week and month cover their whole period and appear after 3 and 14 days', (context) => {
  const { clock, calculator, run } = createCalculator(context);
  for (let day = 0; day < 30; day++) {
    clock.now = START + day * DAY;
    run(4 * 3600, heating(day < 23 ? 5 : 3), 60);
    assert.equal(calculator.getWeeklyCOP() !== null, day >= 3, `week, day ${day}`);
    assert.equal(calculator.getMonthlyCOP() !== null, day >= 14, `month, day ${day}`);
  }
  assert.equal(calculator.getDailyCOP().averageCOP, 3);
  assert.equal(calculator.getWeeklyCOP().averageCOP, 3);
  assert.equal(calculator.getMonthlyCOP().averageCOP, Number(((23 * 5 + 7 * 3) / 30).toFixed(2)));
});

test('estimates count only when less than half of the compressor time was measured', (context) => {
  const { calculator, run } = createCalculator(context);
  run(3600, { estimatedCOP: 4 });
  run(1800, { estimatedCOP: 2.5 });
  assert.deepEqual(calculator.getDailyCOP(), { averageCOP: 3.5, runtimeHours: 1.5, measured: false });
  run(5400, heating(5));
  assert.deepEqual(calculator.getDailyCOP(), { averageCOP: 5, runtimeHours: 3, measured: true });
});

test('defrosting takes heat off and adds electricity', (context) => {
  const { calculator, run } = createCalculator(context);
  run(3000, heating(4, 1200));
  run(600, { thermalOutput: -2400, electricalPower: 1200 });
  assert.equal(calculator.getDailyCOP().averageCOP, 3); // (4 × 5 − 2 × 1) / 6
});

test('toCOPSample separates defrosting, starting, cooling, standstill and sensor errors', () => {
  const base = {
    electricalPower: 1200, waterFlowRate: 20, inletTemperature: 30, outletTemperature: 35, compressorFrequency: 45, systemMode: 'Heating',
  };
  const sample = (changes) => {
    const data = { ...base, ...changes };
    return toCOPSample(COPCalculator.calculateCOP(data, {}), data);
  };
  assert.equal(Math.round(sample({}).thermalOutput), 6977);
  assert.equal(sample({}).electricalPower, 1200);
  const cold = { inletTemperature: 30, outletTemperature: 28 };
  assert.ok(sample({ ...cold, isDefrosting: true }).thermalOutput < 0);
  assert.ok(sample({ ...cold, isDefrosting: true, systemMode: 'cold_and_hotwater' }).thermalOutput < 0);
  assert.ok(sample(cold).thermalOutput < 0, 'cold water just after a start');
  for (const systemMode of ['Cooling', 'Hot Water + Cooling', 'cold', 'Cool', 'Auto', undefined]) {
    assert.equal(sample({ ...cold, systemMode }), null, String(systemMode));
    assert.ok(sample({ systemMode }).thermalOutput > 0, `hot water in ${systemMode}`);
  }
  const cooling = { ...base, ...cold, systemMode: 'Cooling' };
  assert.equal(toCOPSample(COPCalculator.calculateCOP(cooling, { enableOutlierDetection: false }), cooling), null);
  assert.equal(sample({ outletTemperature: 60 }), null, 'above the maximum COP');
  assert.equal(sample({ inletTemperature: 300, outletTemperature: 30, isDefrosting: true }), null, 'impossible heat');
  assert.equal(sample({ compressorFrequency: 0 }), null, 'standstill');
  const standstill = { ...base, compressorFrequency: 0 };
  assert.equal(toCOPSample(COPCalculator.calculateCOP(standstill, { forceMethod: 'direct_thermal' }), standstill), null);
  assert.ok(sample({ electricalPower: undefined, ambientTemperature: 8 }).estimatedCOP > 0);
});

test('the trend compares the start and the end of the chosen period', (context) => {
  const { clock, calculator, run } = createCalculator(context);
  assert.equal(calculator.getTrendAnalysis(), null);
  for (let hour = 0; hour < 48; hour++) {
    clock.now = START + hour * HOUR;
    run(1800, heating(hour < 24 ? 5 : 3), 60);
  }
  assert.deepEqual(calculator.getTrendAnalysis(48), { trend: 'degrading', strength: 0.4, trendKey: 'significant_decline' });
  assert.equal(calculator.getTrendAnalysis(24).trend, 'stable');
  assert.equal(calculator.getTrendAnalysis(1).trend, 'stable');
});

test('the trend card fires once per change of direction, with the daily COP', () => {
  const cards = [];
  const calculator = new RollingCOPCalculator({
    device: { triggerFlowCard: async (id, tokens, state) => cards.push({ id, tokens, state }), getCapabilityValue: () => 3.5 },
  });
  const analysis = (trend, strength) => ({ trend, strength, trendKey: '' });
  calculator.checkAndTriggerTrendChange(analysis('stable', 0));
  calculator.checkAndTriggerTrendChange(null);
  calculator.checkAndTriggerTrendChange(analysis('improving', 0.4));
  calculator.checkAndTriggerTrendChange(analysis('improving', 0.4));
  assert.deepEqual(cards, [{
    id: 'cop_trend_detected',
    tokens: {
      trend_direction: 'improving', trend_strength: 0.4, trend_description: 'Strong improvement in efficiency', current_daily_cop: 3.5,
    },
    state: { trend: 'improving' },
  }]);
});
