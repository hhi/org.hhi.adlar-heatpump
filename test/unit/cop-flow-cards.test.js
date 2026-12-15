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
  return { homey, listeners, events };
}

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
