/**
 * Average COP from reading to capability, for the two Modbus drivers.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const START = Date.UTC(2026, 11, 20, 11);

for (const [driver, waterFlow, heatingMode, coolingMode] of [
  ['modbus', { value: 20, unit: 'L/min' }, 'Heating', 'Cooling'],
  ['aurora3', { value: 1.2, unit: 'm³/h' }, 'Heat', 'Cool'],
]) {
  const { ModbusCOPService } = require(`../../.homeybuild/lib/${driver}/services/modbus-cop-service`);

  const start = (context, settings = {}) => {
    const clock = { now: START };
    context.mock.method(Date, 'now', () => clock.now);
    const capabilities = { adlar_external_power: 1200 };
    const store = {};
    const service = new ModbusCOPService({
      device: {
        homey: { __: (key) => key },
        log: () => {},
        hasCapability: () => true,
        getSetting: (key) => ({ cop_calculation_enabled: true, ...settings })[key],
        getCapabilityValue: (key) => capabilities[key] ?? null,
        getStoreValue: (key) => store[key],
        setStoreValue: async (key, value) => {
          store[key] = structuredClone(value);
        },
        triggerFlowCard: async () => {},
      },
    });
    const run = (minutes, {
      inlet = 30, outlet = 35, frequency = 45, defrosting = false, modeName = heatingMode, step = 5,
    } = {}) => {
      for (let passed = 0; passed < minutes * 60; passed += step) {
        service.processSnapshot({
          power: {},
          status: { defrosting },
          control: { modeName },
          sensors: {
            waterFlow,
            inletT6: { value: inlet },
            outletT7: { value: outlet },
            retourTE1: { value: inlet },
            aanvoerTA: { value: outlet },
            compRunningFreq: { value: frequency },
          },
        }, (id, value) => {
          capabilities[id] = value;
        });
        clock.now += step * 1000;
      }
    };
    return { capabilities, run, service };
  };

  test(`${driver}: heating, defrosting, standstill and cooling in the daily COP`, (context) => {
    const { capabilities, run } = start(context);
    run(55);
    run(1);
    const heating = capabilities.adlar_cop_daily;
    assert.ok(Math.abs(heating - 5.81) < 0.02, String(heating));

    run(10, { inlet: 30, outlet: 28, defrosting: true });
    run(6, { frequency: 0 });
    const withDefrost = capabilities.adlar_cop_daily;
    assert.ok(withDefrost < heating - 1, String(withDefrost));

    run(16 * 60, { frequency: 0, step: 10 });
    assert.equal(capabilities.adlar_cop_daily, withDefrost);
    run(60, { inlet: 12, outlet: 7, modeName: coolingMode });
    assert.equal(capabilities.adlar_cop_daily, withDefrost);
    run(9 * 60, { frequency: 0, step: 10 });
    assert.equal(capabilities.adlar_cop_daily, null);
    assert.equal(capabilities.adlar_cop_weekly, null);
  });

  test(`${driver}: a long reading interval set by the user counts in full`, (context) => {
    const { run, service } = start(context, { poll_superfast_s: 120 });
    run(60, { step: 120 });
    run(2, { frequency: 0, step: 120 });
    assert.equal(service.getRollingCOPCalculator().getDailyCOP().runtimeHours, 1);
  });
}
