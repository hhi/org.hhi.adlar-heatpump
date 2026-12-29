/**
 * Heat output (v3.19.0): one calculation for the sensor, live monitoring and the widget of all drivers.
 */

'use strict';

/* eslint-disable mocha/handle-done-callback -- node:test passes a context, not a completion callback. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const EventEmitter = require('node:events');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};

const {
  HeatMeter, heatToWaterW, thermalPowerKw, thermalPowerSensorValue,
} = require('../../.homeybuild/lib/shared/water-heat');
const aurora2 = require('../../.homeybuild/lib/modbus/services/widget-state-service');
const aurora3 = require('../../.homeybuild/lib/aurora3/services/widget-state-service');
const tuya = require('../../.homeybuild/lib/tuya/services/widget-state-service');
const TuyaDevice = require('../../.homeybuild/drivers/intelligent-heat-pump/device');

Module._load = originalLoad;

const POWER = 'adlar_thermal_power';

test('heat output: heating, cooling, standstill and missing measurements', () => {
  assert.ok(Math.abs(thermalPowerKw(17, 4.5, true, undefined) - 5.34) < 0.01);
  assert.equal(thermalPowerKw(17, -4.5, true, undefined), thermalPowerKw(17, 4.5, true, undefined));
  assert.equal(thermalPowerKw(17, 4.5, false, undefined), 0);
  assert.equal(thermalPowerKw(null, 4.5, true, undefined), null);
  assert.equal(thermalPowerKw(17, null, true, undefined), null);
  assert.equal(thermalPowerKw(20, 50, true, undefined), null); // 69.8 kW: a misread sensor
  assert.equal(thermalPowerKw(20, -50, true, undefined), null);
  assert.equal(thermalPowerKw(20, 50, false, undefined), 0);

  const data = { waterFlowRate: 17, inletTemperature: 31.5, outletTemperature: 36 };
  assert.equal(thermalPowerSensorValue(data, true), 5.3);
  assert.equal(thermalPowerSensorValue(data, false), 0);
  assert.equal(thermalPowerSensorValue({}, false), 0);
  for (const missing of Object.keys(data)) {
    assert.equal(thermalPowerSensorValue({ ...data, [missing]: undefined }, true), null, missing);
  }
  assert.equal(thermalPowerSensorValue({ ...data, inletTemperature: NaN }, true), null);
});

test('delivered heat: heating, defrosting, cooling, standstill and impossible values', () => {
  const heating = {
    waterFlowRate: 10, inletTemperature: 30, outletTemperature: 35, systemMode: 'Heating',
  };
  const cold = { ...heating, outletTemperature: 28 };
  assert.equal(Math.round(heatToWaterW(heating, true)), 3490);
  assert.equal(Math.round(heatToWaterW({ ...cold, isDefrosting: true }, true)), -1396);
  assert.equal(Math.round(heatToWaterW({ ...cold, isDefrosting: true, systemMode: 'cold' }, true)), -1396);
  assert.equal(Math.round(heatToWaterW(cold, true)), -1396, 'cold water just after a start');
  for (const systemMode of ['Cooling', 'Hot Water + Cooling', 'cold', 'Cool', 'Auto', undefined]) {
    assert.equal(heatToWaterW({ ...cold, systemMode }, true), null, `cooling in ${systemMode}`);
    assert.equal(Math.round(heatToWaterW({ ...heating, systemMode }, true)), 3490, `hot water in ${systemMode}`);
  }
  assert.equal(heatToWaterW(heating, false), null);
  assert.equal(heatToWaterW({ ...heating, outletTemperature: 300 }, true), null);
  for (const missing of ['waterFlowRate', 'inletTemperature', 'outletTemperature']) {
    assert.equal(heatToWaterW({ ...heating, [missing]: undefined }, true), null, missing);
    assert.equal(heatToWaterW({ ...heating, [missing]: NaN }, true), null, missing);
  }
});

test('the heat meter counts a value until the next one, and at most one minute over a gap', (context) => {
  let now = Date.UTC(2026, 11, 20);
  context.mock.method(Date, 'now', () => now);
  let total = 0;
  const meter = new HeatMeter((wh) => {
    total += wh;
  });
  const totalAfter = (seconds, heatW, maxGapMs) => {
    now += seconds * 1000;
    meter.measure(heatW, maxGapMs);
    return Math.round(total * 1000) / 1000;
  };
  assert.equal(totalAfter(0, 3600), 0);
  assert.equal(totalAfter(30, 7200), 30);
  assert.equal(totalAfter(30, -3600), 90);
  assert.equal(totalAfter(30, null), 60);
  assert.equal(totalAfter(600, 3600), 60, 'nothing counts after null');
  assert.equal(totalAfter(600, 3600), 120, 'one minute of a gap');
  assert.equal(totalAfter(240, 3600, 240000), 360, 'a longer reading interval');
  assert.equal(totalAfter(-60, null), 360, 'the clock was set back');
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
  const measured = [];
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
  device.heatMeter.measure = (heatW) => measured.push(heatW && Math.round(heatW));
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
  // Running (twice), defrosting, standstill, flow from a Flow card, no flow; nothing for an unknown state or without a connection
  assert.deepEqual(measured, [5340, 5340, 5340, null, 6282, null]);
});

/** A heat pump that delivers 3.5 kW, measured and calculated every 30 seconds as in the driver. */
async function runTuya(context, { copSettings, power = 900, connected = () => true }) {
  const clock = { now: Date.UTC(2026, 11, 20, 11) };
  context.mock.method(Date, 'now', () => clock.now);
  const values = {
    'measure_temperature.temp_top': 30,
    'measure_temperature.temp_bottom': 35,
    'measure_temperature.around_temp': 5,
    'measure_frequency.compressor_strength': 45,
    measure_water: 10,
    measure_power: power,
    adlar_enum_mode: 'heating',
    adlar_cop: null,
    adlar_cop_method: null,
    [POWER]: null,
  };
  const heat = { wh: 0 };
  let step = 0;
  const device = Object.assign(new TuyaDevice(), {
    homey: { __: (key) => key },
    log: () => {},
    error: (...args) => assert.fail(args.join(' ')),
    getSetting: () => null,
    getCapabilities: () => Object.keys(values),
    getStoreValue: () => null,
    setStoreValue: async () => {},
    hasCapability: (id) => id in values,
    getCapabilityValue: (id) => values[id],
    setCapabilityValue: async (id, value) => {
      values[id] = value;
    },
    copSettings,
    lastCompressorState: true,
    lastDefrostState: false,
  });
  device.serviceCoordinator = { getTuyaConnection: () => ({ isDeviceConnected: () => connected(step) }) };
  await device.initializeRollingCOP();
  device.compressorTracker = {
    addHeat: (wh) => {
      heat.wh += wh;
    },
  };
  for (; step <= 120; step++) {
    device.updateThermalPower();
    await device.calculateAndUpdateCOP();
    clock.now += 30 * 1000;
  }
  return { values, heat };
}

for (const [name, options] of [
  ['with the defaults', {}],
  ['with the COP calculation off', { copSettings: { enableCOP: false } }],
  ...['direct_thermal', 'power_module', 'refrigerant_circuit', 'carnot_estimation', 'valve_correlation', 'temperature_difference']
    .map((calculationMethod) => [`with ${calculationMethod}`, { copSettings: { enableCOP: true, calculationMethod } }]),
  ['without a power measurement', { power: null }],
  ['with a COP above the maximum', { power: 300 }],
]) {
  test(`Tuya: an hour of 3.5 kW is 3.5 kWh ${name}`, async (context) => {
    const { values, heat } = await runTuya(context, { copSettings: { enableCOP: true, calculationMethod: 'auto' }, ...options });
    assert.equal(values[POWER], 3.5);
    assert.ok(Math.abs(heat.wh - 3490) < 5, String(heat.wh));
  });
}

test('Tuya: a short loss of the connection costs no heat, a long one counts for at most a minute', async (context) => {
  const copSettings = { enableCOP: true, calculationMethod: 'auto' };
  const short = await runTuya(context, { copSettings, connected: (step) => step % 5 !== 3 });
  assert.ok(Math.abs(short.heat.wh - 3490) < 5, String(short.heat.wh));

  // Without a connection from minute 20 to 40
  context.mock.restoreAll();
  const long = await runTuya(context, { copSettings, connected: (step) => step <= 40 || step >= 80 });
  assert.ok(Math.abs(long.heat.wh - (3490 * 41) / 60) < 5, String(long.heat.wh));
});

/** Outlet colder than inlet while the compressor runs, as just after a start: no heat, unless the heat pump may be cooling. */
const COLD_OUTLET = { waterFlowRate: 20, inletTemperature: 30, outletTemperature: 29 };

test('heat output: cold water from the heat pump is not heat, except in a mode that can cool', () => {
  for (const systemMode of ['Heating', 'Hot Water', 'Hot Water + Floor Heating', 'Heat', 'Off', 'heating', 'hot_water']) {
    assert.equal(thermalPowerSensorValue({ ...COLD_OUTLET, systemMode }, true), 0, systemMode);
    assert.equal(thermalPowerSensorValue({ ...COLD_OUTLET, outletTemperature: 31, systemMode }, true), 1.4, systemMode);
  }
  for (const systemMode of ['Cooling', 'Hot Water + Cooling', 'Cool', 'Auto', 'cold', 'cold_and_hotwater', undefined]) {
    assert.equal(thermalPowerSensorValue({ ...COLD_OUTLET, systemMode }, true), 1.4, String(systemMode));
  }
  assert.equal(thermalPowerSensorValue({ ...COLD_OUTLET, outletTemperature: -50, systemMode: 'Heating' }, true), null);
});

for (const [name, { buildLiveOperationWidgetState }, heating, cooling] of [
  ['Aurora I/II', aurora2, 'Heating', 'Cooling'], ['Aurora III', aurora3, 'Heat', 'Cool'], ['Tuya', tuya, 'heating', 'cold'],
]) {
  test(`${name}: live monitoring and the widget show no heat output for cold water, except while cooling`, () => {
    const outputIn = (mode) => {
      const caps = {
        'measure_temperature.outlet': 29,
        'measure_temperature.inlet': 30,
        'measure_temperature.temp_bottom': 29,
        'measure_temperature.temp_top': 30,
        measure_water: 20,
        measure_power: 700,
        adlar_state_compressor_state: true,
        adlar_compressor_on: true,
        adlar_enum_mode: mode,
      };
      const { process } = buildLiveOperationWidgetState({
        device: { hasCapability: (id) => id in caps, getCapabilityValue: (id) => caps[id], getName: () => 'Heat pump' },
        snapshot: {
          ts: Date.now(), control: { modeName: mode }, sensors: {}, power: {}, cop: {}, status: { activeFaults: [] },
        },
        connected: true,
        lastDataAt: Date.now(),
      });
      return [process.thermalPowerKw, process.liveCopEstimate];
    };
    assert.deepEqual(outputIn(heating), [0, 0]);
    assert.deepEqual(outputIn(cooling), [1.4, 2]);
  });
}

test('Tuya: a flow from a Flow card counts for one hour, then the heat pump flow applies again', async (context) => {
  const clock = { now: Date.UTC(2026, 11, 20) };
  context.mock.method(Date, 'now', () => clock.now);
  const values = {
    'measure_temperature.temp_bottom': 35,
    'measure_temperature.temp_top': 30,
    measure_water: 10,
    adlar_enum_mode: 'heating',
    adlar_external_flow: null,
    [POWER]: null,
  };
  const events = new EventEmitter();
  const intervals = [];
  const device = Object.assign(new TuyaDevice(), {
    homey: {
      setInterval: (callback, ms) => {
        intervals.push({ callback, ms });
        return {};
      },
    },
    log: () => {},
    error: (...args) => assert.fail(args.join(' ')),
    logger: { info: () => {} },
    getSetting: () => null,
    getStoreValue: () => null,
    setStoreValue: async () => {},
    on: (...args) => events.on(...args),
    emit: (...args) => events.emit(...args),
    hasCapability: (id) => id in values,
    getCapabilityValue: (id) => values[id],
    setCapabilityValue: async (id, value) => {
      values[id] = value;
    },
    lastCompressorState: true,
  });
  device.serviceCoordinator = { getTuyaConnection: () => ({ isDeviceConnected: () => true }) };
  device.startCompressorTracking();
  const { callback: observe } = intervals.find(({ ms }) => ms === 30 * 1000);
  const { FlowCardManagerService } = require('../../.homeybuild/lib/tuya/services/flow-card-manager-service');
  const service = Object.assign(Object.create(FlowCardManagerService.prototype), { logger: () => {} });
  const outputAfter = async (minutes) => {
    clock.now += minutes * 60 * 1000;
    observe();
    await new Promise((resolve) => setImmediate(resolve));
    return values[POWER];
  };

  assert.equal(await outputAfter(0), 3.5);
  await service.handleReceiveExternalFlowData(device, { flow_value: 20 });
  assert.equal(await outputAfter(0), 7);
  assert.equal(await outputAfter(50), 7);
  await service.handleReceiveExternalFlowData(device, { flow_value: 20 }); // the same value again
  assert.equal(await outputAfter(50), 7);
  assert.equal(await outputAfter(11), 3.5);
  assert.equal(values.adlar_external_flow, null);
  await service.handleReceiveExternalFlowData(device, { flow_value: 0 }); // an explicit zero is a measurement
  assert.equal(await outputAfter(0), 0);
});
