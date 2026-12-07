/**
 * SCOP hour counting, for all three drivers: SCOP counts one measurement per UTC hour,
 * stored data is regrouped on import, and the insufficient-data status uses the 400-hour limit.
 * The performance report tests are in performance-report.test.js.
 * Runs against the compiled services in .homeybuild.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};

const DRIVERS = ['tuya', 'modbus', 'aurora3'];

// ─── SCOP: one measurement per UTC hour ───────────────────────────────────────

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 11, 1, 0, 0, 0); // 1 Dec 2026, inside the heating season

function measurement(timestamp, cop = 4) {
  return {
    cop, method: 'direct_thermal', timestamp, ambientTemperature: 5, loadRatio: 0.5, confidence: 'high',
  };
}

function createScop(driver) {
  const { SCOPCalculator } = require(`../../.homeybuild/lib/${driver}/services/scop-calculator`);
  const logs = [];
  const calc = new SCOPCalculator({ log: (...args) => logs.push(args.join(' ')), error: () => {} });
  calc.importData({ currentSeasonStart: 2026 }); // independent of the date the test runs
  return { calc, logs };
}

for (const driver of DRIVERS) {
  test(`${driver}: 120 COP measurements within one UTC hour count as one hour`, () => {
    const { calc } = createScop(driver);
    const added = [];
    for (let i = 0; i < 120; i++) added.push(calc.addCOPMeasurement(measurement(START + 10 * HOUR + i * 30_000)));
    assert.strictEqual(added.filter(Boolean).length, 1);
    assert.strictEqual(calc.calculateSCOP().totalHours, 1);
  });

  test(`${driver}: a gap of several hours adds no extra hours`, () => {
    const { calc } = createScop(driver);
    calc.addCOPMeasurement(measurement(START + 2 * HOUR));
    calc.addCOPMeasurement(measurement(START + 7 * HOUR + 59 * 60_000));
    assert.strictEqual(calc.calculateSCOP().totalHours, 2);
  });

  test(`${driver}: stored data with a measurement every 30 s is regrouped per hour, and stays so`, () => {
    const measurements = [];
    for (let i = 0; i < 120; i++) measurements.push(measurement(START + 10 * HOUR + i * 30_000));
    measurements.push(measurement(START + 11 * HOUR + 5 * 60_000));
    const stored = {
      currentSeasonStart: 2026,
      dailyData: [['2026-12-01', {
        date: '2026-12-01',
        dayOfYear: 335,
        weightedCOP: 4,
        totalHours: measurements.length,
        methodBreakdown: { direct_thermal: measurements.length },
        qualityScore: 1,
        ambientTempAverage: 5,
        measurements,
      }]],
    };

    const { calc } = createScop(driver);
    calc.importData(JSON.parse(JSON.stringify(stored)));
    const first = calc.calculateSCOP();
    assert.strictEqual(first.totalHours, 2);
    assert.deepStrictEqual(calc.exportData().dailyData[0][1].methodBreakdown, { direct_thermal: 2 });

    // After a restart the stored last hour counts once
    assert.strictEqual(calc.addCOPMeasurement(measurement(START + 11 * HOUR + 40 * 60_000)), false);

    // Importing the regrouped data again gives the same totals
    const again = createScop(driver).calc;
    again.importData(JSON.parse(JSON.stringify(calc.exportData())));
    assert.strictEqual(again.calculateSCOP().totalHours, 2);
    assert.strictEqual(again.calculateSCOP().scop, first.scop);
  });

  test(`${driver}: confidence stays low below 400 hours; the warning is logged on a change only`, () => {
    const { calc, logs } = createScop(driver);
    for (let h = 0; h < 399; h++) calc.addCOPMeasurement(measurement(START + h * HOUR));
    const below = calc.calculateSCOP();
    calc.calculateSCOP();
    assert.strictEqual(below.totalHours, 399);
    assert.strictEqual(below.confidence, 'low');
    assert.strictEqual(below.dataQuality, 'Insufficient data - 399 of 400 hours with measurements');
    assert.strictEqual(logs.filter((l) => l.includes('Insufficient data')).length, 1);

    calc.addCOPMeasurement(measurement(START + 399 * HOUR));
    const enough = calc.calculateSCOP();
    assert.strictEqual(enough.totalHours, 400);
    assert.notStrictEqual(enough.confidence, 'low');
    assert.ok(!enough.dataQuality.startsWith('Insufficient'), enough.dataQuality);
  });
}
