/**
 * 3.19.2: the COP optimizer learns from whole compressor runs. These tests check the outcome: which set
 * temperature was really the most efficient, and what a run COP is when it is calculated by hand.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const DRIVERS = ['tuya', 'modbus'].filter((driver) => fs.existsSync(
  path.join(__dirname, `../../.homeybuild/lib/${driver}/adaptive/cop-optimizer.js`),
));
const MINUTE = 60 * 1000;
const START = Date.UTC(2026, 11, 1);

/** Reproducible random numbers from -1 to 1 */
function noise(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return (state / 2147483647) * 2 - 1;
  };
}

/** The COP of a real heat pump: 45% of the theoretical maximum for this water and outdoor temperature */
const realCop = (supply, outdoor) => (0.45 * (supply + 273.15)) / (supply - outdoor + 5);

for (const driver of DRIVERS) {
  // eslint-disable-next-line import/no-dynamic-require, global-require
  const { COPOptimizer } = require(`../../.homeybuild/lib/${driver}/adaptive/cop-optimizer`);
  const create = (config = {}) => new COPOptimizer({
    minAcceptableCOP: 2.5, targetCOP: 5, strategy: 'balanced', minSupplyTemp: 25, maxSupplyTemp: 55, historySize: 500, ...config,
  });

  /** A run of 5-minute measurements between two moments of standstill; returns the time after it */
  const addRun = (optimizer, start, points) => {
    optimizer.compressorStopped(start);
    points.forEach((point, i) => optimizer.addMeasurement({ timestamp: start + (i + 1) * 5 * MINUTE, outdoorTemp: 6, ...point }));
    const end = start + (points.length + 1) * 5 * MINUTE;
    optimizer.compressorStopped(end);
    return end;
  };

  test(`${driver}: the COP of a run is the heat divided by the electricity`, () => {
    const optimizer = create();
    addRun(optimizer, START, [
      { setpoint: 42, cop: 2, electricPower: 2000 }, // 4000 W heat
      { setpoint: 42, cop: 4, electricPower: 1000 }, // 4000 W
      { setpoint: 42, cop: 4, electricPower: 1000 }, // 4000 W
      { setpoint: 42, cop: 4, electricPower: 1000 }, // 4000 W
      { setpoint: 42, cop: 4, electricPower: 1000 }, // 4000 W
    ]);
    const [run] = optimizer.getHistory();
    assert.strictEqual(run.cop, 3.333, '20 000 / 6 000; the average of the measurements would be 3.6');
    assert.deepStrictEqual([run.setpoint, run.outdoorTemp, run.minutes], [42, 6, 20]);
  });

  test(`${driver}: without a power measurement the COP of a run is the average`, () => {
    const optimizer = create();
    addRun(optimizer, START, [2, 4, 4, 4, 4].map((cop) => ({ setpoint: 42, cop, electricPower: null })));
    assert.strictEqual(optimizer.getHistory()[0].cop, 3.6);
  });

  test(`${driver}: the really most efficient temperature wins, also with a rising supply and outliers`, () => {
    for (let seed = 1; seed <= 20; seed++) {
      const random = noise(seed * 7919);
      const optimizer = create();
      let time = START;
      for (let i = 0; i < 60; i++) {
        const setpoint = [40, 44, 48][i % 3];
        const outdoor = 6 + random();
        const points = [];
        const length = 6 + Math.round(3 * Math.abs(random()));
        for (let step = 0; step < length; step++) {
          // The water starts 8 °C below the set temperature and ends 6 °C above it
          const supply = setpoint - 8 + (14 * step) / (length - 1);
          const outlier = i % 17 === 0 && step === 3 ? 2 : 0;
          points.push({
            setpoint, supplyTemp: supply, outdoorTemp: outdoor, cop: realCop(supply, outdoor) + 0.2 * random() + outlier, electricPower: 1100 + 10 * supply,
          });
        }
        time = addRun(optimizer, time, points) + 60 * MINUTE;
      }
      assert.ok(realCop(40, 6) > realCop(44, 6) && realCop(44, 6) > realCop(48, 6));
      assert.strictEqual(optimizer.getOptimalSettings().get(6), 40, `seed ${seed}`);

      const action = optimizer.calculateAction(3.2, 3.2, 6, 48);
      assert.deepStrictEqual([action.action, action.magnitude], ['decrease', 2]);
    }
  });

  test(`${driver}: one exceptional run at a high temperature decides nothing`, () => {
    const optimizer = create();
    let time = START;
    const run = (setpoint, cop) => Array.from({ length: 6 }, () => ({ setpoint, cop, electricPower: 1000 }));
    for (let i = 0; i < 20; i++) time = addRun(optimizer, time, run(40, 3.9)) + 60 * MINUTE;
    for (let i = 0; i < 4; i++) time = addRun(optimizer, time, run(54, 6)) + 60 * MINUTE;
    assert.strictEqual(optimizer.getOptimalSettings().get(6), 40, 'four runs are not enough');
  });

  test(`${driver}: a higher temperature is never advised`, () => {
    const optimizer = create();
    let time = START;
    // The set temperature of 50 °C was the best so far, for whatever reason
    for (let i = 0; i < 10; i++) {
      time = addRun(optimizer, time, Array.from({ length: 6 }, () => ({ setpoint: 50, cop: 4.5, electricPower: 1000 }))) + 60 * MINUTE;
    }
    assert.strictEqual(optimizer.getOptimalSettings().get(6), 50);
    for (const cop of [1.5, 2.4, 2.6, 3, 4, 4.9, 6]) {
      for (const setpoint of [30, 40, 47, 50]) {
        const { action } = optimizer.calculateAction(cop, cop, 6, setpoint);
        assert.notStrictEqual(action, 'increase', `COP ${cop}, set to ${setpoint}`);
      }
    }
  });

  test(`${driver}: incomplete runs do not count`, () => {
    const points = (n) => Array.from({ length: n }, () => ({ setpoint: 42, cop: 4, electricPower: 1000 }));
    const measure = (optimizer, minutes) => minutes.forEach((minute) => optimizer.addMeasurement({
      timestamp: START + minute * MINUTE, outdoorTemp: 6, setpoint: 42, cop: 4, electricPower: 1000,
    }));

    const short = create();
    addRun(short, START, points(4)); // 15 minutes
    assert.strictEqual(short.getHistory().length, 0, 'a short run');

    const unseenStart = create();
    measure(unseenStart, [0, 5, 10, 15, 20, 25]);
    unseenStart.compressorStopped(START + 30 * MINUTE);
    assert.strictEqual(unseenStart.getHistory().length, 0, 'the app started during the run');

    const gap = create();
    gap.compressorStopped(START - 5 * MINUTE);
    measure(gap, [0, 5, 10, 15, 60, 65, 70, 75, 80, 85]);
    gap.compressorStopped(START + 90 * MINUTE);
    assert.strictEqual(gap.getHistory().length, 0, 'measurements are missing halfway');
  });

  test(`${driver}: a heat pump that never stops is learned from in parts of four hours`, () => {
    const optimizer = create();
    let stored = 0;
    for (let minute = 0; minute <= 25 * 60; minute += 5) {
      if (optimizer.addMeasurement({
        timestamp: START + minute * MINUTE, outdoorTemp: 6, setpoint: 35, cop: 4.8, electricPower: 700,
      })) stored++;
    }
    // The first four hours have no known start; after that five whole parts
    assert.strictEqual(stored, 5);
    assert.strictEqual(optimizer.getOptimalSettings().get(6), 36);
  });

  test(`${driver}: single measurements from an older version are dropped`, () => {
    const optimizer = create();
    const old = Array.from({ length: 300 }, (_, i) => ({
      timestamp: START + i * 5 * MINUTE, outdoorTemp: 6, supplyTemp: 54, cop: 5, compressorFreq: 60,
    }));
    optimizer.restoreState({ history: old, optimalSettings: [[6, 54]] });
    assert.strictEqual(optimizer.getHistory().length, 0);
    assert.strictEqual(optimizer.getOptimalSettings().size, 0);
    assert.strictEqual(optimizer.getEstimatedCopAtTemp(6), null, 'the forecast uses its own table again');
  });
}
