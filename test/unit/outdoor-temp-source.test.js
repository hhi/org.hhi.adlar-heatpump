/**
 * Tests for R21 (v3.7.1): the outdoor temperature used by adaptive control.
 * Without a user-set forecast location the forecast is for the default location (Amsterdam);
 * the heat pump's own sensor then goes before Open-Meteo. A recent flow-card value stays first.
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

const { WeatherForecastService } = require('../../.homeybuild/lib/shared/services/weather-forecast-service');
const { AdaptiveControlService: TuyaService } = require('../../.homeybuild/lib/tuya/services/adaptive-control-service');
const { AdaptiveControlService: ModbusService } = require('../../.homeybuild/lib/modbus/services/adaptive-control-service');
const { AdaptiveControlService: Aurora3Service } = require('../../.homeybuild/lib/aurora3/services/adaptive-control-service');

function forecastService(settings) {
  return new WeatherForecastService({
    device: { getSettings: () => settings, homey: {} },
  });
}

test('isLocationUserSet: the default location (52.37, 4.90) counts as not set', () => {
  assert.strictEqual(forecastService({ forecast_location_lat: 52.37, forecast_location_lon: 4.9 }).isLocationUserSet(), false);
});

test('isLocationUserSet: missing values count as not set', () => {
  assert.strictEqual(forecastService({}).isLocationUserSet(), false);
});

test('isLocationUserSet: a changed latitude or longitude counts as set', () => {
  assert.strictEqual(forecastService({ forecast_location_lat: 52.09, forecast_location_lon: 4.9 }).isLocationUserSet(), true);
  assert.strictEqual(forecastService({ forecast_location_lat: 52.37, forecast_location_lon: 5.12 }).isLocationUserSet(), true);
});

function createService(ServiceClass, { locationSet, sensorTemp, flowTemp = null }) {
  const store = {};
  const capabilities = {};
  if (flowTemp !== null) {
    store.external_outdoor_temp_timestamp = Date.now() - 10 * 60 * 1000;
    capabilities.adlar_external_ambient = flowTemp;
  }
  const device = {
    homey: {
      __: (key) => key,
      setInterval: () => ({}),
      clearInterval: () => {},
      setTimeout: () => ({}),
    },
    getSetting: () => undefined,
    getSettings: () => ({}),
    getStoreValue: (key) => store[key] ?? null,
    getCapabilityValue: (key) => capabilities[key] ?? null,
    hasCapability: () => false,
    getOutdoorTemperatureWithFallback: () => sensorTemp,
    error: () => {},
  };
  const service = new ServiceClass({ device, logger: () => {} });
  service.weatherForecast = {
    getTempAt: () => 8,
    isLocationUserSet: () => locationSet,
  };
  return service;
}

const drivers = [['Tuya', TuyaService], ['Aurora II', ModbusService], ['Aurora III', Aurora3Service]];

for (const [name, ServiceClass] of drivers) {
  test(`${name}: location not set → heat pump sensor before Open-Meteo`, async () => {
    const service = createService(ServiceClass, { locationSet: false, sensorTemp: 3 });
    assert.strictEqual(await service.getEffectiveOutdoorTemp(), 3);
  });

  test(`${name}: location set → Open-Meteo before the heat pump sensor`, async () => {
    const service = createService(ServiceClass, { locationSet: true, sensorTemp: 3 });
    assert.strictEqual(await service.getEffectiveOutdoorTemp(), 8);
  });

  test(`${name}: without any source the outdoor temperature is unknown, not 0 °C`, async () => {
    const service = createService(ServiceClass, { locationSet: false, sensorTemp: null });
    service.weatherForecast.getTempAt = () => null;
    assert.strictEqual(await service.getEffectiveOutdoorTemp(), null);
  });

  test(`${name}: a measured 0 °C stays 0 °C`, async () => {
    const service = createService(ServiceClass, { locationSet: false, sensorTemp: 0 });
    assert.strictEqual(await service.getEffectiveOutdoorTemp(), 0);
  });

  test(`${name}: location not set and no sensor value → Open-Meteo`, async () => {
    const service = createService(ServiceClass, { locationSet: false, sensorTemp: null });
    assert.strictEqual(await service.getEffectiveOutdoorTemp(), 8);
  });

  test(`${name}: a recent flow-card value stays first`, async () => {
    const service = createService(ServiceClass, { locationSet: false, sensorTemp: 3, flowTemp: 6 });
    assert.strictEqual(await service.getEffectiveOutdoorTemp(), 6);
  });
}

test('Aurora II process schema reads the six-hour forecast and enabled model confidence', () => {
  const service = createService(ModbusService, {});
  const weather = forecastService({});
  service.weatherForecast = weather;
  service.device.getSetting = (key) => key === 'building_model_enabled';
  const { confidence } = service.getBuildingModelService().getLearner().getModel();

  assert.deepStrictEqual(service.getProcessSchemaReadings(), { forecast6h: null, modelConfidence: confidence });
  weather.forecast = {
    validUntil: Date.now() + 60000,
    hourly: Array.from({ length: 7 }, (_, index) => ({ temperature: index - 6 })),
  };
  assert.deepStrictEqual(service.getProcessSchemaReadings(), { forecast6h: 0, modelConfidence: confidence });
  weather.forecast.validUntil = Date.now() - 1;
  service.device.getSetting = () => false;
  assert.deepStrictEqual(service.getProcessSchemaReadings(), { forecast6h: null, modelConfidence: null });
});

test('forecast advice verifies the COP at the thermally feasible hour and tolerates missing temperatures', () => {
  const service = new WeatherForecastService({ device: { getCapabilityValue: () => 9, homey: { __: (key) => key } } });
  const advice = (current, temperatures) => {
    service.forecast = { hourly: temperatures.map((temperature) => ({ temperature })) };
    return service.calculateAdvice(current);
  };
  assert.strictEqual(advice(5, [5, 3, 2, -1, 12, 16]).delayHours, 0);
  assert.strictEqual(advice(5, [5, 3, 2, null, 12, 16]).delayHours, 0);
  assert.strictEqual(advice(-8, [-8, null]).delayHours, 0);
  assert.strictEqual(advice(-8, [-8, null, 6]).delayHours, 2);
});
