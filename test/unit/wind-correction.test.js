/**
 * Wind correction (ADR-070): correction relative to the average wind, on the curve slope,
 * only in the positional mode with a heating curve.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const tuya = require('../../.homeybuild/lib/tuya/services/wind-correction-service');
const modbus = require('../../.homeybuild/lib/modbus/services/wind-correction-service');

const RADIATOR_CURVE = { atMinus15: 50, atPlus15: 35 }; // slope 0.5

function mockDevice({ settings = {}, store = {}, wind = null } = {}) {
  const allSettings = { wind_correction_enabled: true, wind_max_correction: 3, ...settings };
  return {
    store,
    getSetting: (key) => allSettings[key] ?? null,
    getStoreValue: (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    unsetStoreValue: async (key) => {
      delete store[key];
    },
    hasCapability: () => false,
    getCapabilityValue: () => null,
    wind,
  };
}

function createService(device, Service = tuya.WindCorrectionService) {
  const service = new Service({ device });
  service.setWeatherForecastService({ getCurrentWindSpeed: () => device.wind });
  return service;
}

const curveBasis = { value: 40, source: 'app_curve' };
const request = (basis = curveBasis) => ({
  roomTarget: 21, outdoorTemp: 1, basis, appCurve: RADIATOR_CURVE,
});

test('windCorrectionFor: zero at the reference wind, positive above, negative below', () => {
  const base = {
    referenceWind: 15, beta: 0.004, roomTarget: 21, outdoorTemp: 1, curveSlope: 0.5, maxCorrection: 3,
  };
  assert.strictEqual(tuya.windCorrectionFor({ ...base, windSpeed: 15 }).correction, 0);
  // 20 km/h above average, ΔT 20: outdoor 0.004 × 20 × 20 = 1.6 K colder, × slope 0.5 = 0.8 °C
  const above = tuya.windCorrectionFor({ ...base, windSpeed: 35 });
  assert.ok(Math.abs(above.outdoorShift - 1.6) < 1e-9);
  assert.ok(Math.abs(above.correction - 0.8) < 1e-9);
  const below = tuya.windCorrectionFor({ ...base, windSpeed: 5 });
  assert.ok(Math.abs(below.correction + 0.4) < 1e-9);
});

test('windCorrectionFor: limited in both directions', () => {
  const base = {
    referenceWind: 15, beta: 0.01, roomTarget: 21, outdoorTemp: -9, curveSlope: 1, maxCorrection: 2,
  };
  const storm = tuya.windCorrectionFor({ ...base, windSpeed: 80 });
  assert.strictEqual(storm.correction, 2);
  assert.strictEqual(storm.capped, true);
  const calm = tuya.windCorrectionFor({ ...base, windSpeed: 0, referenceWind: 40 });
  assert.strictEqual(calm.correction, -2);
});

test('windCorrectionFor: no correction without heating demand, slope or valid input', () => {
  const base = {
    windSpeed: 40, referenceWind: 15, beta: 0.01, roomTarget: 21, curveSlope: 0.5, maxCorrection: 3,
  };
  assert.strictEqual(tuya.windCorrectionFor({ ...base, outdoorTemp: 22 }).correction, 0);
  assert.strictEqual(tuya.windCorrectionFor({ ...base, outdoorTemp: 1, curveSlope: 0 }).correction, 0);
  assert.strictEqual(tuya.windCorrectionFor({ ...base, outdoorTemp: Number.NaN }).correction, 0);
});

test('windSensitivityFrom: unknown values fall back to medium', () => {
  assert.strictEqual(tuya.windSensitivityFrom('low'), 'low');
  assert.strictEqual(tuya.windSensitivityFrom('high'), 'high');
  assert.strictEqual(tuya.windSensitivityFrom(null), 'medium');
  assert.strictEqual(tuya.windSensitivityFrom('storm'), 'medium');
});

test('service: no correction in the classic mode or with a flat basis', () => {
  const device = mockDevice({ wind: 40 });
  const service = createService(device);
  const classic = service.calculateCorrection(request(null));
  assert.strictEqual(classic.correction, 0);
  assert.strictEqual(classic.skipped, 'classic_mode');
  const flat = service.calculateCorrection(request({ value: 40, source: 'flat' }));
  assert.strictEqual(flat.skipped, 'flat_basis');
});

test('service: switched off or without wind data gives no correction', () => {
  const off = createService(mockDevice({ wind: 40, settings: { wind_correction_enabled: false } }));
  assert.strictEqual(off.calculateCorrection(request()).skipped, 'disabled');
  const noWind = createService(mockDevice({ wind: null }));
  assert.strictEqual(noWind.calculateCorrection(request()).skipped, 'no_wind_data');
});

test('service: default reference until 24 hourly means, then their average', () => {
  const store = { wind_reference_hours: Array(23).fill(30) };
  const device = mockDevice({ wind: 30, store, settings: { wind_sensitivity: 'high' } });
  const service = createService(device);
  const early = service.calculateCorrection(request());
  assert.strictEqual(early.referenceSource, 'default');
  assert.strictEqual(early.referenceWind, tuya.WIND_REFERENCE_DEFAULT_KMH);
  // 15 km/h above the default, ΔT 20, β 0.01: 3 K colder × slope 0.5 = 1.5 °C
  assert.ok(Math.abs(early.correction - 1.5) < 1e-9);

  store.wind_reference_hours = Array(24).fill(30);
  const later = createService(mockDevice({ wind: 30, store, settings: { wind_sensitivity: 'high' } }));
  const result = later.calculateCorrection(request());
  assert.strictEqual(result.referenceSource, 'measured');
  assert.strictEqual(result.referenceWind, 30);
  assert.strictEqual(result.correction, 0);
});

test('service: hourly means join the reference window, at most 7 days', () => {
  const store = { wind_reference_hours: Array(168).fill(10) };
  const device = mockDevice({ wind: 20, store });
  const service = createService(device);
  // Two samples in one hour, then one in the next hour closes the first hour
  const hour = 3_600_000;
  const recordAt = (t, wind) => service.recordWindSample(wind, t);
  recordAt(100 * hour + 60_000, 20);
  recordAt(100 * hour + 120_000, 40);
  recordAt(101 * hour + 60_000, 0);
  const hours = store.wind_reference_hours;
  assert.strictEqual(hours.length, 168);
  assert.strictEqual(hours[hours.length - 1], 30);
});

test('service: the old α learning store values are removed', async () => {
  const store = { wind_learned_alpha: 0.006, wind_learning_count: 3 };
  createService(mockDevice({ store }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(!('wind_learned_alpha' in store));
  assert.ok(!('wind_learning_count' in store));
});

test('Tuya and Aurora II/III services give the same correction', () => {
  const store = { wind_reference_hours: Array(48).fill(18) };
  const a = createService(mockDevice({ wind: 33, store: { ...store } })).calculateCorrection(request());
  const b = createService(mockDevice({ wind: 33, store: { ...store } }), modbus.WindCorrectionService).calculateCorrection(request());
  assert.deepStrictEqual(a, b);
});

test('a running service immediately uses a fresh Flow reading and falls back when it expires', () => {
  for (const { WindCorrectionService } of [tuya, modbus]) {
    const device = mockDevice({ wind: 7 });
    device.hasCapability = () => true;
    device.getCapabilityValue = () => 25;
    const service = createService(device, WindCorrectionService);
    assert.strictEqual(service.getWindSpeed(), 7);
    device.store.external_wind_speed_timestamp = Date.now();
    assert.strictEqual(service.getWindSpeed(), 25);
    device.store.external_wind_speed_timestamp -= 3600000;
    assert.strictEqual(service.getWindSpeed(), 7);
  }
});
