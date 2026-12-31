/**
 * 3.19.3: the COP optimizer learns from whole compressor runs. These tests check the outcome: which set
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

      // The last run was set to 48 °C: one step lower, towards 40 °C
      const action = optimizer.calculateAction(3.2, 6, 48, time);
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

  /** An optimizer that knows only the given runs of 40 minutes; the last one ended at START */
  const withRuns = (runs, config) => {
    const optimizer = create(config);
    optimizer.restoreState({
      history: runs.map(([setpoint, cop, outdoorTemp = 6], i) => ({
        timestamp: START - (runs.length - 1 - i) * 90 * MINUTE, outdoorTemp, setpoint, cop, minutes: 40,
      })),
    });
    return optimizer;
  };

  test(`${driver}: a higher temperature is never advised`, () => {
    for (const cop of [1.5, 2.4, 2.6, 3, 4, 4.9, 6]) {
      // The set temperature of 50 °C was the best so far, for whatever reason
      const optimizer = withRuns([...Array(10).fill([50, 6]), [40, cop]]);
      assert.strictEqual(optimizer.getOptimalSettings().get(6), 50);
      for (const setpoint of [30, 40, 47, 50]) {
        const { action } = optimizer.calculateAction(cop, 6, setpoint, START);
        assert.notStrictEqual(action, 'increase', `COP ${cop}, set to ${setpoint}`);
      }
    }
  });

  test(`${driver}: a real run with a COP between 2.4 and 4.1 gives no advice below the minimum`, () => {
    // Measured on 29 December 2026: [set, supply, W, COP at that moment]. The low COP belongs to the start and the end.
    const measured = [[43, 38.9, 449, 2.62], [43.1, 42.7, 1126, 3.15], [44, 46, 1714, 3.46], [44, 47.5, 1630, 4.06],
      [44, 49.6, 1824, 3.57], [44, 51, 1541, 3.52], [44, 48.5, 772, 2.88], [44, 47.3, 398, 2.38]];
    const optimizer = create({ targetCOP: 3.5 });
    let time = START;
    const electricity = measured.reduce((sum, [, , power]) => sum + power, 0);
    const heat = measured.reduce((sum, [, , power, cop]) => sum + power * cop, 0);
    for (let i = 0; i < 8; i++) {
      optimizer.compressorStopped(time);
      for (const [setpoint, supplyTemp, electricPower, cop] of measured) {
        time += 5 * MINUTE;
        optimizer.addMeasurement({
          timestamp: time, outdoorTemp: 7, setpoint, supplyTemp, electricPower, cop,
        });
        const action = optimizer.calculateAction(3.3, 7, setpoint, time);
        if (i === 0) assert.strictEqual(action, null, 'no run is known yet');
        else assert.strictEqual(action.action, 'maintain', `COP ${cop} at this moment`);
      }
      time += 5 * MINUTE;
      optimizer.compressorStopped(time);
    }
    assert.strictEqual(optimizer.getHistory()[0].cop, Math.round((heat / electricity) * 1000) / 1000);
    assert.ok(optimizer.getHistory()[0].cop > 3.4);
  });

  test(`${driver}: a run with a low COP lowers the temperature by one step, not further every cycle`, () => {
    const optimizer = withRuns([[44, 2.2]]);
    let setpoint = 44;
    for (let minute = 0; minute < 120; minute += 5) {
      const action = optimizer.calculateAction(2.2, 6, setpoint, START + minute * MINUTE);
      // The heating control takes over a part of the advice every cycle
      setpoint -= Math.min(0.5, action.magnitude);
      assert.ok(setpoint >= 42);
    }
    assert.strictEqual(setpoint, 42);
    // The next run at 42 °C is still poor: one step more
    const next = withRuns([[44, 2.2], [42, 2.3]]).calculateAction(2.2, 6, 42, START);
    assert.deepStrictEqual([next.action, next.magnitude, next.priority], ['decrease', 2, 'high']);
  });

  test(`${driver}: the strategy sets the step and the learned temperature is the limit`, () => {
    const runs = [...Array(5).fill([40, 4]), ...Array(5).fill([48, 3])];
    const advice = (strategy, setpoint = 48) => withRuns(runs, { strategy }).calculateAction(3, 6, setpoint, START);
    assert.deepStrictEqual(['conservative', 'balanced', 'aggressive'].map((s) => advice(s).magnitude), [1, 2, 3]);
    assert.strictEqual(advice('aggressive', 41).action, 'maintain', 'close enough to 40 °C');
  });

  test(`${driver}: no advice from an old run, and not from a run in other weather`, () => {
    const optimizer = withRuns([[44, 2.2]]);
    assert.strictEqual(optimizer.calculateAction(2.2, 6, 44, START + 25 * 60 * MINUTE), null);
    assert.strictEqual(create().calculateAction(2.2, 6, 44, START), null, 'nothing known');
    assert.strictEqual(optimizer.calculateAction(2.2, 9, 44, START).action, 'maintain');
    assert.strictEqual(optimizer.calculateAction(2.2, 7, 44, START).action, 'decrease');
  });

  test(`${driver}: an acceptable run needs no advice`, () => {
    const runs = [...Array(5).fill([40, 6]), ...Array(5).fill([48, 5.2])];
    assert.strictEqual(withRuns(runs).calculateAction(4, 6, 48, START).action, 'maintain', 'the run reached the target of 5');
    const lower = [...Array(5).fill([40, 6]), ...Array(5).fill([48, 4])];
    assert.strictEqual(withRuns(lower).calculateAction(5.5, 6, 48, START).action, 'maintain', 'the day reached the target');
    assert.strictEqual(withRuns(lower).calculateAction(0, 6, 48, START).action, 'decrease', 'the COP of the day is unknown');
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
