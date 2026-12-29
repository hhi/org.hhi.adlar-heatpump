/**
 * 3.19.2: radiation from a Flow or weather service is limited to what a clear sky gives. The expected
 * values come from the sun's height in an almanac and the usual clear sky values for the Netherlands.
 */

'use strict';

/* eslint-disable mocha/handle-done-callback -- node:test passes a context, not a completion callback. */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const { maxHorizontalRadiation, maxTiltedRadiation, limitToClearSky } = require('../../.homeybuild/lib/shared/utils/clear-sky');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};
const services = ['tuya', 'modbus', 'aurora3']
  .map((driver) => [driver, path.join(__dirname, `../../.homeybuild/lib/${driver}/services/building-model-service.js`)])
  .filter(([, file]) => fs.existsSync(file))
  // eslint-disable-next-line import/no-dynamic-require, global-require
  .map(([driver, file]) => [driver, require(file).BuildingModelService]);
Module._load = originalLoad;

const LAT = 52.1;
const LON = 5.18;
const limit = (iso, radiation, surface = 'horizontal') => limitToClearSky(radiation, surface, new Date(iso), LAT, LON);

test('500 W/m² at sunrise on 29 December is impossible', () => {
  // Sunrise 08:47; at 08:40 the sun is still below the horizon
  assert.ok(limit('2026-12-29T07:40:00Z', 471) < 60);
  assert.ok(limit('2026-12-29T08:20:00Z', 523) < 100);
  assert.ok(limit('2026-12-27T14:00:00Z', 356) < 230);
});

test('at night nothing is possible', () => {
  for (const hour of ['00', '03', '20', '23']) {
    assert.strictEqual(limit(`2026-12-29T${hour}:00:00Z`, 100), 0);
    assert.strictEqual(limit(`2026-12-29T${hour}:00:00Z`, 100, 'tilted'), 0);
  }
});

test('a clear day passes unchanged, in winter and in summer', () => {
  // De Bilt: about 210 W/m² at noon in late December, 890 in June, 480 on 1 March
  for (const [iso, clearSky] of [
    ['2026-12-29T11:40:00Z', 210], ['2026-06-21T11:40:00Z', 890], ['2026-03-01T11:40:00Z', 480],
    ['2026-06-21T06:00:00Z', 390], ['2026-12-29T09:30:00Z', 90],
  ]) assert.strictEqual(limit(iso, clearSky), clearSky, iso);
});

test('the maximum stays within 1.5 times the clear sky, so wrong values are recognized', () => {
  assert.ok(maxHorizontalRadiation(new Date('2026-12-29T11:40:00Z'), LAT, LON) < 1.5 * 210);
  assert.ok(maxHorizontalRadiation(new Date('2026-06-21T11:40:00Z'), LAT, LON) < 1.5 * 890);
});

test('sloping solar panels may give more than a horizontal surface', () => {
  // Panels that face the winter sun give 600 W/m² and more at noon
  const noon = new Date('2026-12-29T11:40:00Z');
  assert.strictEqual(limitToClearSky(600, 'tilted', noon, LAT, LON), 600);
  assert.ok(limitToClearSky(600, 'horizontal', noon, LAT, LON) < 320);
  for (let hour = 0; hour < 24; hour++) {
    const date = new Date(Date.UTC(2026, 11, 29, hour));
    assert.ok(maxTiltedRadiation(date, LAT, LON) >= maxHorizontalRadiation(date, LAT, LON));
  }
});

test('without a location of the user the limit allows for a house further south', () => {
  const noon = new Date('2026-12-29T11:40:00Z');
  const atDefault = limitToClearSky(2000, 'horizontal', noon, 52.37, 4.9);
  assert.strictEqual(atDefault, limitToClearSky(2000, 'horizontal', noon, null, undefined));
  assert.ok(atDefault > 400, 'Marseille reaches 400 W/m² at noon in December');
  assert.ok(limitToClearSky(471, 'horizontal', new Date('2026-12-29T07:40:00Z'), 52.37, 4.9) < 150);
});

for (const [driver, BuildingModelService] of services) {
  test(`${driver}: the building model learns with the limited radiation of every source`, (context) => {
    let now = Date.parse('2026-12-29T07:40:00Z');
    context.mock.timers.enable({ apis: ['Date'], now });
    const settings = {
      forecast_location_lat: LAT, forecast_location_lon: LON, solar_panel_wp: 4000, solar_panel_efficiency: 0.85,
    };
    const store = { external_solar_radiation_timestamp: now };
    const capabilities = { adlar_external_solar_radiation: 471 };
    const service = new BuildingModelService({
      device: {
        getSetting: (key) => settings[key] ?? null,
        getStoreValue: (key) => store[key] ?? null,
        getCapabilityValue: (key) => capabilities[key] ?? null,
        hasCapability: () => false,
        homey: {},
      },
      logger: () => {},
    });

    const sunrise = service.getSolarRadiationWithPriority();
    assert.strictEqual(sunrise.source, 'knmi_radiation');
    assert.ok(sunrise.radiation < 60, `${sunrise.radiation}`);

    now = Date.parse('2026-12-29T11:40:00Z');
    context.mock.timers.setTime(now);
    store.external_solar_radiation_timestamp = now;
    capabilities.adlar_external_solar_radiation = 180;
    assert.strictEqual(service.getSolarRadiationWithPriority().radiation, 180, 'a possible value stays as it is');

    // 2040 W from 4000 Wp: 2040 / 4 / 0.85 = 600 W/m² on the sloping panels
    store.external_solar_power_timestamp = now;
    capabilities.adlar_external_solar_power = 2040;
    assert.deepStrictEqual(service.getSolarRadiationWithPriority(), { radiation: 600, source: 'solar_panels' });

    delete store.external_solar_power_timestamp;
    delete store.external_solar_radiation_timestamp;
    service.setWeatherForecastService({ getCurrentSolarRadiation: () => 700 });
    const forecast = service.getSolarRadiationWithPriority();
    assert.strictEqual(forecast.source, 'open_meteo');
    assert.ok(forecast.radiation < 320);
  });
}
