/**
 * Performance report (v3.14.0, ADR-069), for all three drivers:
 * - Only efficiency, telemetry and health are scored; building, defrost, energy and pricing
 *   are informational.
 * - Efficiency compares the COP with the Carnot limit of supply and outdoor temperature,
 *   averaged over the samples of the last 24 hours (kept in the device store).
 * - Telemetry scores the water circuit while heating; refrigerant values are informational.
 * - Recommendations name a cause only where it is measured; texts are translated.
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
const LANGS = ['nl', 'en', 'de', 'fr'];
const HOUR = 60 * 60 * 1000;

const CAPS = {
  tuya: {
    inlet: 'measure_temperature.temp_top',
    outlet: 'measure_temperature.temp_bottom',
    ambient: 'measure_temperature.around_temp',
    condenser: 'measure_temperature.bottom_temp_f',
    highPressureSat: 'measure_temperature.temp_current_f',
    compressorFreq: 'measure_frequency.compressor_strength',
  },
  modbus: {
    inlet: 'measure_temperature.inlet',
    outlet: 'measure_temperature.outlet',
    ambient: 'measure_temperature.ambient',
    condenser: 'measure_temperature.inner_coil',
    highPressureSat: 'measure_temperature.hp_sat',
    compressorFreq: 'measure_frequency.compressor_freq',
  },
  aurora3: {
    inlet: 'measure_temperature.inlet',
    outlet: 'measure_temperature.outlet',
    ambient: 'measure_temperature.ambient',
    compressorFreq: 'measure_frequency.compressor_freq',
  },
};

/** A device mock; pass a shared store object to keep samples between reports */
function createDevice(caps, lang = 'nl', store = null) {
  const device = {
    homey: { i18n: { getLanguage: () => lang } },
    getSetting: () => null,
    hasCapability: (id) => Object.prototype.hasOwnProperty.call(caps, id),
    getCapabilityValue: (id) => (Object.prototype.hasOwnProperty.call(caps, id) ? caps[id] : null),
  };
  if (store) {
    device.getStoreValue = (key) => store[key] ?? null;
    device.setStoreValue = async (key, value) => {
      store[key] = value;
    };
  }
  return device;
}

function createReport(driver, caps, lang = 'nl', store = null) {
  const { PerformanceReportService } = require(`../../.homeybuild/lib/${driver}/services/performance-report-service`);
  return new PerformanceReportService({ device: createDevice(caps, lang, store) }).generateReport();
}

/** Run fn with Date.now fixed at the given time */
function at(time, fn) {
  const realNow = Date.now;
  Date.now = () => time;
  try {
    return fn();
  } finally {
    Date.now = realNow;
  }
}

/** Heating at A7/W35 with a COP of 4.4: Carnot COP 308.15 / 28 = 11.0, ratio 0.40 */
function heatingCaps(driver, overrides = {}) {
  const c = CAPS[driver];
  const caps = {
    [c.inlet]: 30,
    [c.outlet]: 35,
    [c.ambient]: 7,
    [c.compressorFreq]: 60,
    adlar_state_compressor_state: true,
    adlar_state_defrost_state: false,
    adlar_cop: 4.4,
    measure_water: 18,
    adlar_connection_active: true,
  };
  if (c.condenser) caps[c.condenser] = 32;
  if (c.highPressureSat) caps[c.highPressureSat] = 38;
  return { ...caps, ...overrides };
}

function idleCaps(driver, overrides = {}) {
  return heatingCaps(driver, { [CAPS[driver].compressorFreq]: 0, adlar_cop: null, ...overrides });
}

for (const driver of DRIVERS) {
  const c = CAPS[driver];

  // ─── Structure ──────────────────────────────────────────────────────────────

  test(`${driver}: only efficiency, telemetry and health are scored`, () => {
    const report = createReport(driver, {
      ...heatingCaps(driver),
      adlar_defrost_count_24h: 2,
      adlar_defrost_minutes_24h: 10,
      measure_power: 900,
      adlar_building_ua: 0.2,
      adlar_building_tau: 50,
    });
    assert.strictEqual(report.totalDomains, 3);
    assert.strictEqual(report.scoredDomains, 3);
    for (const key of ['efficiency', 'telemetry', 'health']) {
      assert.strictEqual(report.scores[key].status, 'scored', key);
    }
    for (const key of ['defrost', 'energy', 'building']) {
      assert.strictEqual(report.scores[key].status, 'informational', key);
      assert.strictEqual(report.scores[key].score, undefined, key);
    }
  });

  // ─── Health ─────────────────────────────────────────────────────────────────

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
    const lost = createReport(driver, { adlar_connection_active: false, adlar_daily_disconnect_count: 0 });
    assert.strictEqual(lost.scores.health.score, 80);
    assert.ok(lost.recommendations.some((r) => r.includes('Geen verbinding')), lost.recommendations.join(' | '));

    const unknown = createReport(driver, { adlar_daily_disconnect_count: 0 });
    assert.strictEqual(unknown.scores.health.score, 100);
  });

  test(`${driver}: health recommendations name the cause`, () => {
    const faultCaps = driver === 'tuya' ? { adlar_fault: 'E03' }
      : { adlar_fault: 2, adlar_fault_active: 'Wrong phase; IPM overcurrent' };
    const fault = createReport(driver, { adlar_connection_active: true, ...faultCaps }, 'en');
    assert.strictEqual(fault.scores.health.score, 75);
    const expected = driver === 'tuya' ? 'Fault code E03' : 'Active faults: Wrong phase; IPM overcurrent';
    assert.ok(fault.recommendations.some((r) => r.includes(expected)), fault.recommendations.join(' | '));
    assert.ok(!fault.recommendations.some((r) => r.includes('connection interruptions')));

    const disconnects = createReport(driver, { adlar_connection_active: true, adlar_daily_disconnect_count: 8 }, 'en');
    assert.ok(disconnects.recommendations.some((r) => r.includes('(8)')), disconnects.recommendations.join(' | '));
    assert.ok(!disconnects.recommendations.some((r) => /wifi/i.test(r)));
  });

  // ─── Efficiency ─────────────────────────────────────────────────────────────

  test(`${driver}: efficiency compares the COP with the Carnot limit`, () => {
    const report = createReport(driver, heatingCaps(driver));
    assert.strictEqual(report.scores.efficiency.status, 'scored');
    assert.strictEqual(report.scores.efficiency.carnotRatio, 0.4);
    assert.strictEqual(report.scores.efficiency.score, 85);
    assert.ok(report.recommendations.some((r) => r.startsWith('COP past bij')), report.recommendations.join(' | '));
  });

  test(`${driver}: the same Carnot ratio scores the same in mild and cold weather`, () => {
    // A7/W35 with COP 4.4 and A−5/W40 with COP 2.78: both about 0.40
    const mild = createReport(driver, heatingCaps(driver));
    const cold = createReport(driver, heatingCaps(driver, {
      [c.ambient]: -5, [c.outlet]: 40, [c.inlet]: 35, adlar_cop: 2.78,
    }));
    assert.strictEqual(mild.scores.efficiency.score, cold.scores.efficiency.score);
  });

  test(`${driver}: a small supply − outdoor difference gives no efficiency sample`, () => {
    const report = createReport(driver, heatingCaps(driver, { [c.ambient]: 28 }));
    assert.strictEqual(report.scores.efficiency.status, 'unavailable');
  });

  test(`${driver}: without heating there is no efficiency or telemetry score`, () => {
    const report = createReport(driver, idleCaps(driver, { adlar_cop_daily: 3.2 }));
    assert.strictEqual(report.scores.efficiency.status, 'unavailable');
    assert.ok(report.scores.efficiency.detail.includes('dag-COP 3.2'), report.scores.efficiency.detail);
    assert.strictEqual(report.scores.telemetry.status, 'unavailable');
    assert.strictEqual(report.scoredDomains, 1);
    assert.ok(report.summary.includes('Niet beoordeeld: Efficiëntie, Telemetrie'), report.summary);
  });

  test(`${driver}: with the compressor off the report names no COP of this moment`, () => {
    // Modbus and Aurora III write 0 at standstill, Tuya keeps the last value for a while
    for (const cop of [0, 4.4]) {
      const { detail } = createReport(driver, idleCaps(driver, { adlar_cop: cop, adlar_cop_daily: 3.2, adlar_scop: 0 })).scores.efficiency;
      assert.strictEqual(detail, 'dag-COP 3.2');
    }
    assert.match(createReport(driver, heatingCaps(driver)).scores.efficiency.detail, /(^|, )COP 4\.4/);
  });

  test(`${driver}: defrosting gives no sample`, () => {
    const report = createReport(driver, heatingCaps(driver, { adlar_state_defrost_state: true }));
    assert.strictEqual(report.scores.efficiency.status, 'unavailable');
    assert.strictEqual(report.scores.telemetry.status, 'unavailable');
  });

  // ─── Samples of the last 24 hours ───────────────────────────────────────────

  test(`${driver}: samples are kept for 24 hours, so an idle hour keeps the score`, () => {
    const store = {};
    const t0 = Date.UTC(2026, 11, 7, 10, 0, 0);
    at(t0, () => createReport(driver, heatingCaps(driver), 'nl', store));
    const idle = at(t0 + HOUR, () => createReport(driver, idleCaps(driver), 'nl', store));
    assert.strictEqual(idle.scores.efficiency.status, 'scored');
    assert.strictEqual(idle.scores.efficiency.score, 85);
    assert.strictEqual(idle.scores.telemetry.status, 'scored');

    const nextDay = at(t0 + 25 * HOUR, () => createReport(driver, idleCaps(driver), 'nl', store));
    assert.strictEqual(nextDay.scores.efficiency.status, 'unavailable');
  });

  test(`${driver}: at most one sample per 50 minutes`, () => {
    const store = {};
    const t0 = Date.UTC(2026, 11, 7, 10, 0, 0);
    at(t0, () => createReport(driver, heatingCaps(driver), 'nl', store));
    at(t0 + 10 * 60 * 1000, () => createReport(driver, heatingCaps(driver), 'nl', store));
    assert.strictEqual(store.performance_report_samples.length, 1);
    at(t0 + HOUR, () => createReport(driver, heatingCaps(driver), 'nl', store));
    assert.strictEqual(store.performance_report_samples.length, 2);
  });

  // ─── Telemetry ──────────────────────────────────────────────────────────────

  test(`${driver}: a large water temperature difference gives a flow advice`, () => {
    const report = createReport(driver, heatingCaps(driver, { [c.inlet]: 26 }));
    const delta = report.scores.telemetry.waterCircuit.waterDelta;
    assert.strictEqual(delta.value, 9);
    assert.strictEqual(delta.ok, false);
    assert.ok(report.recommendations.some((r) => r.includes('gemiddeld 9 K')), report.recommendations.join(' | '));

    const normal = createReport(driver, heatingCaps(driver));
    assert.strictEqual(normal.scores.telemetry.waterCircuit.waterDelta.ok, true);
    assert.strictEqual(normal.scores.telemetry.score, 100);
  });

  test(`${driver}: no flow while heating gives the circulation pump advice`, () => {
    const report = createReport(driver, heatingCaps(driver, { measure_water: 0 }));
    assert.strictEqual(report.scores.telemetry.waterCircuit.flowIndication.ok, false);
    assert.strictEqual(report.scores.telemetry.score, 33);
    assert.ok(report.recommendations.some((r) => r.includes('circulatiepomp')), report.recommendations.join(' | '));
  });

  test(`${driver}: refrigerant values are informational and do not change the score`, () => {
    const scores = [-3, 0, 6, 12, 40].map((offset) => {
      const overrides = {};
      if (c.condenser) overrides[c.condenser] = 35 + offset;
      if (c.highPressureSat) overrides[c.highPressureSat] = 35 + offset;
      const report = createReport(driver, heatingCaps(driver, overrides));
      const refrigerant = report.scores.telemetry.refrigerantCircuit;
      for (const check of Object.values(refrigerant)) {
        assert.strictEqual(check.informational, true);
        assert.strictEqual(check.ok, undefined);
      }
      const advice = report.recommendations.join(' ').toLowerCase();
      for (const word of ['condensat', 'warmtewisselaar', 'koudemiddel', 'superheat', 'druktemperatuur']) {
        assert.ok(!advice.includes(word), word);
      }
      return report.scores.telemetry.score;
    });
    assert.ok(scores.every((s) => s === scores[0]), scores.join(','));
  });

  test(`${driver}: the supply temperature is shown with the target, without a score`, () => {
    const report = createReport(driver, heatingCaps(driver, { target_temperature: 38 }));
    const supply = report.scores.telemetry.operationalEfficiency.supplyTempOptimality;
    assert.strictEqual(supply.value, 35);
    assert.strictEqual(supply.target, 38);
    assert.strictEqual(supply.informational, true);
    assert.strictEqual(supply.ok, undefined);
    assert.ok(!report.recommendations.join(' ').toLowerCase().includes('aanvoertemperatuur is'));
  });

  // ─── Defrost ────────────────────────────────────────────────────────────────

  test(`${driver}: frequent defrosting is only flagged above the usual outdoor temperature`, () => {
    const warm = createReport(driver, idleCaps(driver, { [c.ambient]: 10, adlar_defrost_count_24h: 6, adlar_defrost_minutes_24h: 40 }));
    assert.ok(warm.recommendations.some((r) => r.includes('6 in 24 uur')), warm.recommendations.join(' | '));
    assert.strictEqual(warm.scores.defrost.detail, '6 cycli, 40 min (3% van de dag)');

    const cold = createReport(driver, idleCaps(driver, { [c.ambient]: 1, adlar_defrost_count_24h: 20, adlar_defrost_minutes_24h: 120 }));
    assert.ok(!cold.recommendations.some((r) => r.includes('ontdooicycli')), cold.recommendations.join(' | '));
  });

  // ─── Languages ──────────────────────────────────────────────────────────────

  test(`${driver}: all texts follow the language, without open placeholders`, () => {
    const caps = {
      ...heatingCaps(driver, { [c.inlet]: 26, measure_water: 0, adlar_connection_active: false }),
      [c.ambient]: 8,
      adlar_fault: 'E03',
      adlar_daily_disconnect_count: 8,
      adlar_defrost_count_24h: 6,
      adlar_defrost_minutes_24h: 40,
      adlar_cop_daily: 3.1,
      adlar_external_energy_daily: 12.3,
      measure_power: 900,
      adlar_building_ua: 0.2,
      adlar_building_tau: 50,
    };
    const dutch = ['vandaag', 'cycli', 'dag-COP', 'geen storing', 'momentopname', 'verbinding'];
    for (const lang of LANGS) {
      const report = createReport(driver, caps, lang);
      const texts = [report.summary, ...report.recommendations,
        ...Object.values(report.scores).flatMap((s) => [s.detail, s.reason]).filter(Boolean)];
      for (const text of texts) {
        assert.ok(!/\{\w+\}/.test(text), `${lang}: ${text}`);
        if (lang !== 'nl') {
          for (const word of dutch) assert.ok(!text.includes(word), `${lang}: "${word}" in ${text}`);
        }
      }
      assert.ok(report.recommendations.length >= 5, `${lang}: ${report.recommendations.join(' | ')}`);
    }
  });
}

// ─── Condensation approach (Tuya and Aurora I/II measure it) ──────────────────

for (const driver of ['tuya', 'modbus']) {
  const c = CAPS[driver];

  test(`${driver}: a negative condensation approach is shown as information`, () => {
    const report = createReport(driver, heatingCaps(driver));
    const approach = report.scores.telemetry.refrigerantCircuit.condensationApproach;
    assert.strictEqual(approach.value, -3);
    assert.strictEqual(approach.informational, true);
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

test('aurora3: refrigerant values are not measured and stay empty', () => {
  const report = createReport('aurora3', heatingCaps('aurora3'));
  const refrigerant = report.scores.telemetry.refrigerantCircuit;
  for (const check of Object.values(refrigerant)) {
    assert.strictEqual(check.value, undefined);
    assert.strictEqual(check.informational, true);
  }
});
