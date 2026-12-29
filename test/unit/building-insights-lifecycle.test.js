/**
 * Timer lifecycle of BuildingInsightsService (ADR-062 A7, review addendum A7).
 * Runs against the compiled insights service of all three drivers.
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

function createService(driver) {
  const { BuildingInsightsService } = require(`../../.homeybuild/lib/${driver}/services/building-insights-service`);
  const active = new Set();
  const postponed = [];
  const settings = { building_insights_enabled: true, insights_min_confidence: 70 };
  const device = {
    homey: {
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      setInterval: () => {
        const handle = { id: active.size + 1 };
        active.add(handle);
        return handle;
      },
      clearInterval: (handle) => {
        active.delete(handle);
      },
      setTimeout: (run) => {
        postponed.push(run);
        return run;
      },
      clearTimeout: (run) => {
        postponed.splice(postponed.indexOf(run), 1);
      },
    },
    getSetting: (key) => settings[key],
  };
  const service = new BuildingInsightsService({
    device, buildingModelService: {}, adaptiveControlService: {}, logger: () => {},
  });
  // Isolate the timer lifecycle from persistence and evaluation
  service.restoreState = async () => {};
  service.persistState = async () => {};
  service.evaluateInsights = async () => {};
  return { service, active, postponed };
}

for (const driver of ['tuya', 'modbus', 'aurora3']) {
  test(`A7 ${driver}: initialize() twice keeps one evaluation interval and destroy() clears it`, async () => {
    const { service, active } = createService(driver);
    await service.initialize();
    await service.initialize();
    assert.strictEqual(active.size, 1);
    await service.destroy();
    assert.strictEqual(active.size, 0);
  });
}

for (const driver of ['tuya', 'modbus', 'aurora3']) {
  test(`${driver}: enabling after startup restores state and starts one periodic evaluation`, async () => {
    const { service, active } = createService(driver);
    const calls = [];
    service.enabled = false;
    service.restoreState = async () => {
      calls.push('restore');
    };
    service.evaluateInsights = async () => {
      calls.push('evaluate');
    };
    await service.initialize();
    assert.deepStrictEqual(calls, []);
    await service.onSettingsChanged({ building_insights_enabled: true });
    assert.deepStrictEqual(calls, ['restore', 'evaluate']);
    assert.strictEqual(active.size, 1);
    await service.onSettingsChanged({ building_insights_enabled: false });
    assert.strictEqual(active.size, 0);
  });

  test(`${driver}: changed settings are evaluated once, after Homey has saved them`, async () => {
    const { service, postponed } = createService(driver);
    let evaluations = 0;
    await service.initialize();
    service.evaluateInsights = async () => {
      evaluations += 1;
    };
    await service.onSettingsChanged({ building_insights_enabled: true, insights_min_confidence: 60 });
    await service.onSettingsChanged({ building_insights_enabled: true, insights_min_confidence: 50 });
    assert.strictEqual(evaluations, 0);
    assert.strictEqual(postponed.length, 1);
    postponed.pop()();
    assert.strictEqual(evaluations, 1);
    await service.onSettingsChanged({ building_insights_enabled: true });
    await service.destroy();
    assert.strictEqual(postponed.length, 0);
  });

  test(`${driver}: a ten-point change relative to the last notification bypasses the cooldown`, () => {
    const { service } = createService(driver);
    const history = { category: 'profile_mismatch', confidence: 72, detectedAt: Date.now() };
    service.insightHistory = [history];
    const current = { ...history, confidence: 82 };
    service.activeInsights.set(current.category, current);
    assert.strictEqual(service.shouldTriggerInsight({ ...current, confidence: 81 }), false);
    assert.strictEqual(service.shouldTriggerInsight(current), true);
    assert.strictEqual(service.shouldTriggerInsight({ ...current, dismissedUntil: Date.now() + 10000 }), false);
  });

  test(`${driver}: ten consecutive missing values emit one degradation, then one recovery`, () => {
    const { CapabilityHealthService } = require(`../../.homeybuild/lib/${driver}/services/capability-health-service`);
    const events = [];
    const health = new CapabilityHealthService({ device: { emit: (name) => events.push(name) } });
    health.updateCapabilityHealth('measure_temperature', 3);
    for (let i = 0; i < 9; i++) health.updateCapabilityHealth('measure_temperature', null);
    assert.deepStrictEqual(events, []);
    for (let i = 0; i < 6; i++) health.updateCapabilityHealth('measure_temperature', null);
    health.updateCapabilityHealth('measure_temperature', 4);
    assert.deepStrictEqual(events, ['capability:health-degraded', 'capability:health-recovered']);
  });
}
