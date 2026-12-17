'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

class HomeyBase {}

const loadModule = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: HomeyBase, Driver: HomeyBase, App: HomeyBase };
  return loadModule.call(this, request, parent, isMain);
};

const App = require('../../.homeybuild/app');
const TuyaDevice = require('../../.homeybuild/drivers/intelligent-heat-pump/device');

function harness() {
  const events = [];
  const listeners = {};
  const card = (id) => ({
    registerRunListener: (fn) => {
      listeners[id] = fn;
    },
    registerArgumentAutocompleteListener() {},
    on() {},
    trigger: async (device, tokens, state) => {
      events.push({ id, tokens, state });
    },
  });
  const homey = { flow: { getConditionCard: card, getDeviceTriggerCard: card } };
  const app = {
    homey,
    log() {},
    debugLog() {},
    error() {},
    scopedFeature: (id) => id,
    selfHealing: { isFeatureEnabled: () => true, trackError() {} },
  };
  App.prototype.registerChangedTriggerRunListeners.call(app);
  App.prototype.registerComplexConditions.call(app);
  return { homey, listeners, events };
}

test('Tuya temperature, frequency and water-flow triggers accept zero and reject invalid numbers', async () => {
  const { listeners } = harness();
  const cards = [
    ['ambient_temperature_changed', 'temperature'],
    ['inlet_temperature_changed', 'temperature'],
    ['outlet_temperature_changed', 'temperature'],
    ['compressor_efficiency_alert', 'frequency'],
    ['fan_motor_efficiency_alert', 'frequency'],
    ['water_flow_alert', 'flow_rate'],
  ];
  for (const [id, field] of cards) {
    const below = (value) => ({ condition: 'below', [field]: value });
    const above = (value) => ({ condition: 'above', [field]: value });
    const run = listeners[id];
    assert.equal(await run(below(10), below(0)), true, id);
    assert.equal(await run(above(0), above(5)), true, id);
    assert.equal(await run(above(10), below(0)), false, id);
    for (const invalid of [undefined, null, '0', NaN, Infinity]) {
      assert.equal(await run(below(10), below(invalid)), false, id);
      assert.equal(await run(below(invalid), below(0)), false, id);
    }
  }
});

test('Tuya water-flow condition compares the flow_rate argument with the current measurement', async () => {
  const { listeners } = harness();
  const run = listeners.water_flow_rate_check;
  const device = { getCapabilityValue: () => 10 };
  assert.equal(await run({ device, flow_rate: 5 }), true);
  assert.equal(await run({ device, flow_rate: 10 }), false);
  assert.equal(await run({ device, flow_rate: 15 }), false);
  assert.equal(await run({ device }), false);
  assert.equal(await run({ device: { getCapabilityValue: () => 0 }, flow_rate: 5 }), false);
});

test('Tuya COP method condition matches the last calculated method ID', async () => {
  const { listeners } = harness();
  const device = Object.create(TuyaDevice.prototype);
  const run = listeners.cop_calculation_method_is;
  const methods = [
    'direct_thermal', 'carnot_estimation', 'temperature_difference', 'insufficient_data',
    'power_module', 'power_estimation', 'refrigerant_circuit', 'valve_correlation', 'idle_mode',
  ];
  const card = require('../../.homeycompose/flow/conditions/cop_calculation_method_is.json');
  assert.deepEqual(card.args.find(({ name }) => name === 'method').values.map(({ id }) => id), methods);
  for (const method of methods) {
    device.copDiagnostic = { method };
    assert.equal(await run({ device, method }), true, method);
    assert.equal(await run({ device, method: 'unknown' }), false, method);
  }
  assert.equal(await run({ device, method: 'direct_thermal' }), false);
  device.copSettings = { enableCOP: false };
  assert.equal(await run({ device, method: 'idle_mode' }), false);
  device.copSettings = null;
  device.copDiagnostic = null;
  assert.equal(await run({ device, method: 'idle_mode' }), false);
});

for (const driver of ['tuya', 'modbus', 'aurora3']) {
  test(`${driver}: COP change checks deliver direction and COP to both app listeners`, async () => {
    const { homey, events, listeners } = harness();
    let calc;
    let sample;
    if (driver === 'tuya') {
      const device = Object.assign(Object.create(TuyaDevice.prototype), {
        homey,
        log() {},
        error: assert.fail,
        categoryLog() {},
        getStoreValue: () => null,
        hasCapability: () => false,
      });
      await device.initializeRollingCOP();
      calc = device.getRollingCOPCalculator();
      sample = () => device.updateRollingCOPCapabilities();
    } else {
      const { ModbusCOPService } = require(`../../.homeybuild/lib/${driver}/services/modbus-cop-service`);
      const device = { getCapabilityValue: () => null, triggerFlowCard: async (id, tokens, state) => events.push({ id, state, tokens }) };
      const service = new ModbusCOPService({ device });
      calc = service.getRollingCOPCalculator();
      sample = () => {
        service.lastCapabilityUpdateMs = 0;
        service.maybeUpdateRollingCOPCapabilities(() => {});
      };
    }
    let daily = 3;
    let monthly = 4;
    calc.getDailyCOP = () => ({ averageCOP: daily });
    calc.getDailyCOPWithIdleAwareness = calc.getDailyCOP;
    calc.getMonthlyCOP = () => ({ averageCOP: monthly });
    await sample();
    daily = 3.5;
    monthly = 3.5;
    await sample();
    assert.deepEqual(events.map((e) => e.id), ['daily_cop_efficiency_changed', 'monthly_cop_efficiency_changed']);
    for (const [index, e] of events.entries()) {
      const condition = index === 0 ? 'above' : 'below';
      const other = index === 0 ? 'below' : 'above';
      assert.equal(await listeners[e.id]({ condition, threshold: 3.5 }, e.state), true);
      assert.equal(await listeners[e.id]({ condition: other, threshold: 3.5 }, e.state), false);
    }
  });

  test(`${driver}: the COP condition checks the selected device and supports legacy flows`, async () => {
    const { homey, listeners } = harness();
    const { FlowCardManagerService } = require(`../../.homeybuild/lib/${driver}/services/flow-card-manager-service`);
    const manager = new FlowCardManagerService({ device: { homey } });
    await manager.registerActionBasedConditionCards();
    const suffix = driver === 'tuya' ? '' : `_${driver}`;
    const run = listeners[`cop_trend_analysis${suffix}`];
    const args = { hours: 10, device: { getRollingCOPCalculator: () => ({ getTrendAnalysis: () => ({ trend: 'stable' }) }) } };
    assert.equal(await run({ ...args, trend: 'stable' }), true);
    assert.equal(await run({ ...args, trend: 'degrading' }), false);
    assert.equal(await run(args), false);
    args.device = { getRollingCOPCalculator: () => ({ getTrendAnalysis: () => ({ trend: 'improving' }) }) };
    assert.equal(await run(args), true);
  });
}

test('COP trend triggers use the selected direction and any includes a change to stable', async () => {
  const { listeners } = harness();
  const run = listeners.cop_trend_detected;
  for (const trend of ['improving', 'degrading', 'stable']) {
    assert.equal(await run({ trend_type: 'any' }, { trend }), true);
    for (const selected of ['improving', 'degrading']) {
      assert.equal(await run({ trend_type: selected }, { trend }), selected === trend);
    }
  }
});
