/**
 * Performance report and SCOP hour counting, for all three drivers:
 * - Health score reads the boolean adlar_connection_active, not the localized status text
 *   (Tuya stored "Verbonden (14:32:05)" and always lost 20 points).
 * - The condensation approach is informational: not scored, no "heat exchanger fouled" advice,
 *   and only computed while heating (compressor frequency > 0 Hz, defrost known to be off).
 * - SCOP counts one measurement per UTC hour; stored data is regrouped on import.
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

const TELEMETRY_CAPS = {
  tuya: {
    inlet: 'measure_temperature.temp_top',
    outlet: 'measure_temperature.temp_bottom',
    condenser: 'measure_temperature.bottom_temp_f',
    compressorFreq: 'measure_frequency.compressor_strength',
  },
  modbus: {
    inlet: 'measure_temperature.inlet',
    outlet: 'measure_temperature.outlet',
    condenser: 'measure_temperature.inner_coil',
    compressorFreq: 'measure_frequency.compressor_freq',
  },
};

function createReport(driver, caps, lang = 'nl') {
  const { PerformanceReportService } = require(`../../.homeybuild/lib/${driver}/services/performance-report-service`);
  const device = {
    homey: { i18n: { getLanguage: () => lang } },
    getSetting: () => null,
    hasCapability: (id) => Object.prototype.hasOwnProperty.call(caps, id),
    getCapabilityValue: (id) => (Object.prototype.hasOwnProperty.call(caps, id) ? caps[id] : null),
  };
  return new PerformanceReportService({ device }).generateReport();
}

// ─── Health: connection status ────────────────────────────────────────────────

for (const driver of DRIVERS) {
  test(`${driver}: health is 100 when connected, whatever the status text`, () => {
    for (const text of ['Verbonden (14:32:05)', 'Connected (14:32:05)', 'Verbunden (14:32:05)', 'Connected: 7 dec 14:32']) {
      const report = createReport(driver, {
        adlar_connection_active: true,
        adlar_connection_status: text,
        adlar_daily_disconnect_count: 0,
      });
      assert.strictEqual(report.scores.health.score, 100, text);
    }
  });

  test(`${driver}: health loses 20 points only when the connection is confirmed lost`, () => {
    const lost = createReport(driver, {
      adlar_connection_active: false,
      adlar_connection_status: 'Connected (14:32:05)',
      adlar_daily_disconnect_count: 0,
    });
    assert.strictEqual(lost.scores.health.score, 80);

    const unknown = createReport(driver, { adlar_daily_disconnect_count: 0 });
    assert.strictEqual(unknown.scores.health.score, 100);
  });
}

// ─── Telemetry: condensation approach ─────────────────────────────────────────

function heatingCaps(driver, overrides = {}) {
  const c = TELEMETRY_CAPS[driver];
  return {
    [c.inlet]: 41,
    [c.outlet]: 47,
    [c.condenser]: 44,
    [c.compressorFreq]: 79,
    adlar_state_compressor_state: true,
    adlar_state_defrost_state: false,
    ...overrides,
  };
}

for (const driver of ['tuya', 'modbus']) {
  const c = TELEMETRY_CAPS[driver];

  test(`${driver}: a negative condensation approach is shown as information, without warning`, () => {
    for (const lang of ['nl', 'en', 'de', 'fr']) {
      const report = createReport(driver, heatingCaps(driver), lang);
      const approach = report.scores.telemetry.refrigerantCircuit.condensationApproach;
      assert.strictEqual(approach.value, -3);
      assert.strictEqual(approach.informational, true);
      assert.strictEqual(approach.ok, true);
      assert.strictEqual(approach.optimal, undefined);
      assert.ok(typeof approach.interpretation === 'string' && approach.interpretation.length > 0, lang);
      assert.ok(report.scores.telemetry.detail.endsWith('/7 checks OK'), report.scores.telemetry.detail);
      const advice = report.recommendations.join(' ').toLowerCase();
      for (const word of ['condensat', 'kondensation', 'warmtewisselaar', 'heat exchanger', 'wärmetauscher', 'échangeur']) {
        assert.ok(!advice.includes(word), `${lang}: ${word}`);
      }
    }
  });

  test(`${driver}: the condensation approach does not change the telemetry score`, () => {
    const scores = [-3, 0, 5, 6, 12].map((approach) => {
      const report = createReport(driver, heatingCaps(driver, { [c.condenser]: 47 + approach }));
      return report.scores.telemetry.score;
    });
    assert.ok(scores.every((s) => s === scores[0]), scores.join(','));
  });

  test(`${driver}: the condensation approach is skipped outside stable heating`, () => {
    const cases = {
      'compressor state on at 0 Hz': { [c.compressorFreq]: 0 },
      'no compressor frequency': { [c.compressorFreq]: null },
      defrosting: { adlar_state_defrost_state: true },
      'defrost state unknown': { adlar_state_defrost_state: null },
      'no condenser temperature': { [c.condenser]: null },
    };
    for (const [name, overrides] of Object.entries(cases)) {
      const report = createReport(driver, heatingCaps(driver, overrides));
      const approach = report.scores.telemetry.refrigerantCircuit.condensationApproach;
      assert.strictEqual(approach.value, undefined, name);
      assert.strictEqual(approach.informational, true, name);
    }
  });
}

test('aurora3: the condensation approach is informational and not scored', () => {
  const report = createReport('aurora3', {});
  const approach = report.scores.telemetry.refrigerantCircuit.condensationApproach;
  assert.strictEqual(approach.informational, true);
  assert.ok(report.scores.telemetry.detail.endsWith('/7 checks OK'), report.scores.telemetry.detail);
});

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
