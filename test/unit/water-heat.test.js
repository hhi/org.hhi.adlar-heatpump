/**
 * Heat output (v3.19.0): one calculation for the sensor, live monitoring and the widget of all drivers.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};

const { thermalPowerKw, thermalPowerSensorValue } = require('../../.homeybuild/lib/shared/water-heat');
const aurora2 = require('../../.homeybuild/lib/modbus/services/widget-state-service');
const aurora3 = require('../../.homeybuild/lib/aurora3/services/widget-state-service');
const TuyaDevice = require('../../.homeybuild/drivers/intelligent-heat-pump/device');

Module._load = originalLoad;

const POWER = 'adlar_thermal_power';

test('heat output: heating, cooling, standstill and missing measurements', () => {
  assert.ok(Math.abs(thermalPowerKw(17, 4.5, true) - 5.34) < 0.01);
  assert.equal(thermalPowerKw(17, -4.5, true), thermalPowerKw(17, 4.5, true));
  assert.equal(thermalPowerKw(17, 4.5, false), 0);
  assert.equal(thermalPowerKw(null, 4.5, true), null);
  assert.equal(thermalPowerKw(17, null, true), null);
  assert.equal(thermalPowerKw(20, 50, true), null); // 69.8 kW: a misread sensor
  assert.equal(thermalPowerKw(20, -50, true), null);
  assert.equal(thermalPowerKw(20, 50, false), 0);

  const data = { waterFlowRate: 17, inletTemperature: 31.5, outletTemperature: 36 };
  assert.equal(thermalPowerSensorValue(data, true), 5.3);
  assert.equal(thermalPowerSensorValue(data, false), 0);
  assert.equal(thermalPowerSensorValue({}, false), 0);
  for (const missing of Object.keys(data)) {
    assert.equal(thermalPowerSensorValue({ ...data, [missing]: undefined }, true), null, missing);
  }
  assert.equal(thermalPowerSensorValue({ ...data, inletTemperature: NaN }, true), null);
});

for (const [name, { buildLiveOperationWidgetState }] of [['Aurora I/II', aurora2], ['Aurora III', aurora3]]) {
  test(`${name}: live monitoring shows no heat output while defrosting or standing still`, () => {
    const caps = {
      'measure_temperature.outlet': 36,
      'measure_temperature.inlet': 31.5,
      measure_water: 17,
      measure_power: 1500,
      adlar_defrosting: false,
      adlar_state_defrost_state: false,
      adlar_state_compressor_state: true,
      adlar_compressor_on: true,
    };
    const build = (changes) => buildLiveOperationWidgetState({
      device: {
        hasCapability: (id) => id in caps,
        getCapabilityValue: (id) => ({ ...caps, ...changes })[id],
        getName: () => 'Heat pump',
      },
      snapshot: null,
    }).process;
    const running = build({});
    assert.deepEqual([running.thermalPowerKw, running.liveCopEstimate], [5.34, 3.6]);
    for (const changes of [
      { adlar_defrosting: true, adlar_state_defrost_state: true },
      { adlar_state_compressor_state: false, adlar_compressor_on: false },
    ]) {
      const idle = build(changes);
      assert.deepEqual([idle.thermalPowerKw, idle.liveCopEstimate], [0, null]);
    }
    const misread = build({ 'measure_temperature.outlet': 300 });
    assert.deepEqual([misread.thermalPowerKw, misread.liveCopEstimate], [null, null]);
  });
}

test('Tuya: heat output from the last reported values, only while connected', () => {
  const values = {
    'measure_temperature.temp_bottom': 36, 'measure_temperature.temp_top': 31.5, measure_water: 17, [POWER]: null,
  };
  const writes = [];
  let connected = true;
  const device = Object.assign(new TuyaDevice(), {
    log: () => {},
    error: (...args) => assert.fail(args.join(' ')),
    hasCapability: (id) => id in values,
    getCapabilityValue: (id) => {
      assert.ok(id in values, `Homey refuses the unknown capability ${id}`);
      return values[id];
    },
    setCapabilityValue: async (id, value) => {
      writes.push(value);
      values[id] = value;
    },
  });
  device.serviceCoordinator = { getTuyaConnection: () => ({ isDeviceConnected: () => connected }) };
  const update = (compressor, defrost = false) => {
    device.lastCompressorState = compressor;
    device.lastDefrostState = defrost;
    device.updateThermalPower();
  };
  update(null); // nothing reported yet
  assert.deepEqual(writes, []);
  update(true);
  update(true);
  assert.deepEqual(writes, [5.3]);
  update(true, true);
  update(false);
  assert.deepEqual(writes, [5.3, 0]);
  values.adlar_external_flow = 20;
  update(true);
  assert.equal(values[POWER], 6.3);
  connected = false;
  update(false);
  assert.equal(values[POWER], 6.3);
  connected = true;
  values.adlar_external_flow = null;
  values.measure_water = null;
  update(true);
  assert.equal(values[POWER], null);
});
