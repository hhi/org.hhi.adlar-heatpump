'use strict';

/**
 * Settings that the user saves must work at once, on the real devices of every driver in this app.
 *
 * Homey saves the settings only after onSettings() has returned, and passes everything the user changed in one call.
 * After saving, the app must therefore be in the same state as after a restart with those settings.
 */

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { FakeHomey } = require('../support/fake-homey');

const manifest = require('../../app.json');

const fake = new FakeHomey();
// eslint-disable-next-line mocha/no-top-level-hooks
before(() => fake.start());
// eslint-disable-next-line mocha/no-top-level-hooks
after(async () => {
  await fake.stop();
  setImmediate(() => process.exit());
});

// These reconnect, start a server or change themselves back; other tests cover them
const SKIP = /^(modbus_(host|port|unit_id|timeout_s)|poll_|device_id|local_key|ip_address|protocol_version|dashboard_|live_monitoring|force_reconnect|capability_diagnostics|info_)/;

function otherValue(setting) {
  if (setting.type === 'checkbox') return !setting.value;
  if (setting.type === 'dropdown') return setting.values.map((option) => option.id).find((id) => id !== setting.value);
  if (setting.type === 'number') {
    return [setting.max, setting.attr?.max, setting.min, setting.attr?.min, Number(setting.value) + 1]
      .find((value) => value !== undefined && value !== setting.value);
  }
  return undefined;
}

/** What the user notices of the settings, and what the control calculates with */
function state(device) {
  const coordinator = device.serviceCoordinator ?? device.coordinator;
  const adaptive = coordinator.getAdaptiveControl();
  return structuredClone({
    capabilities: device.getCapabilities().sort(),
    notOperable: device.operableTiles().filter((id) => !device.capabilityListeners?.has(id)).sort(),
    desiredIndoor: device.getCapabilityValue('target_temperature.indoor'),
    cop: device.copSettings ?? null,
    copTimer: Boolean(device.copCalculationInterval),
    priorities: adaptive.decisionMaker.getPriorities(),
    pi: [adaptive.heatingController.Kp, adaptive.heatingController.Ki],
    prices: [adaptive.energyOptimizer.priceMode, adaptive.energyOptimizer.thresholdMode, adaptive.energyOptimizer.financialComponents],
    insights: [...coordinator.buildingInsights.activeInsights.values()].map((insight) => insight.insight),
    resetBuildingModel: device.saved.settings.reset_building_model,
  });
}

async function assertSameAsAfterRestart(driverId, changes) {
  const device = await fake.startDevice(driverId);
  await device.userSaves(changes);
  const direct = state(device);
  const restarted = await fake.startDevice(driverId, await fake.stopDevice(device));
  assert.deepEqual(direct, state(restarted), JSON.stringify(changes));
  await fake.stopDevice(restarted);
}

for (const { id } of manifest.drivers) {
  test(`${id}: no setting is read with its old value while it is being saved`, async () => {
    const device = await fake.startDevice(id);
    const changes = fake.settings(id).filter((setting) => !SKIP.test(setting.id) && otherValue(setting) !== undefined);
    assert.ok(changes.length > 30);
    for (const setting of changes) {
      await device.userSaves({ [setting.id]: otherValue(setting) }).catch((error) => assert.match(error.message, /°C/));
    }
    assert.deepEqual([...device.staleReads], []);
    await fake.stopDevice(device);
  });

  test(`${id}: several changes in one save all work at once`, async () => {
    const has = new Set(fake.settings(id).map((setting) => setting.id));
    const pick = (changes) => Object.fromEntries(Object.entries(changes).filter(([key]) => has.has(key)));
    await assertSameAsAfterRestart(id, pick({
      flow_power_alerts: 'disabled',
      show_disconnect_diagnostic: true,
      enable_power_measurements: !manifest.drivers.find((driver) => driver.id === id).settings.flatMap((group) => group.children ?? [group])
        .find((setting) => setting.id === 'enable_power_measurements').value,
      price_optimizer_enabled: true,
      enable_slider_controls: true,
      enable_curve_controls: true,
      cop_calculation_method: 'temperature_difference',
      cop_min_threshold: 1,
      priority_comfort: 10,
      priority_cost: 90,
      poll_fast_s: 20,
      adaptive_pi_kp: 6,
      vat_percentage: 9,
    }));
  });

  test(`${id}: the building model and COP calculation can be switched without a restart`, async () => {
    await assertSameAsAfterRestart(id, { building_model_enabled: false, building_profile: 'heavy' });
    await assertSameAsAfterRestart(id, { cop_calculation_enabled: false, cop_optimizer_enabled: false });
  });

  test(`${id}: the desired indoor temperature works at once when a feature that uses it is switched on`, async () => {
    for (const feature of ['adaptive_control_enabled', 'building_insights_enabled']) {
      const device = await fake.startDevice(id);
      device.saved.values['measure_temperature.indoor'] = 20;
      for (const on of [false, true, false, true]) await device.userSaves({ [feature]: on });
      await device.triggerCapabilityListener('target_temperature.indoor', 21.5);
      assert.equal(device.getCapabilityValue('target_temperature.indoor'), 21.5);
      await assert.rejects(device.triggerCapabilityListener('target_temperature.indoor', 40));
      await assertSameAsAfterRestart(id, { [feature]: feature === 'building_insights_enabled' });
      await fake.stopDevice(device);
    }
  });

  test(`${id}: a new forecast location is used for the forecast that is fetched at once`, async () => {
    const device = await fake.startDevice(id);
    fake.homey.requests.length = 0;
    await device.userSaves({ forecast_location_lat: 51.1 });
    assert.match(fake.homey.requests.at(-1), /latitude=51\.1&/);
    await fake.stopDevice(device);
  });

  test(`${id}: the building model reset switches itself off again`, async () => {
    const device = await fake.startDevice(id);
    await device.userSaves({ reset_building_model: true });
    assert.equal(device.getSetting('reset_building_model'), false);
    await fake.stopDevice(device);
  });
}
