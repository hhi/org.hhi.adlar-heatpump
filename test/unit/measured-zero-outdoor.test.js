'use strict';

/**
 * 0 °C is a measurement and a missing sensor is not: the COP, the SCOP and the learned defrosts use a measured
 * outdoor temperature as it is, and never a made-up one. For every driver in this app.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { FakeHomey, sleep } = require('../support/fake-homey');

const manifest = require('../../app.json');

const LIB = path.join(__dirname, '../../.homeybuild/lib');
const TUYA = 'intelligent-heat-pump';

const fake = new FakeHomey();
// eslint-disable-next-line mocha/no-top-level-hooks
before(() => fake.start());
// eslint-disable-next-line mocha/no-top-level-hooks
after(async () => {
  await fake.stop();
  setImmediate(() => process.exit());
});

const coordinatorOf = (device) => device.serviceCoordinator ?? device.coordinator;
const settle = () => new Promise(setImmediate);

for (const part of ['shared', 'aurora3'].filter((name) => fs.existsSync(`${LIB}/${name}/services/cop-calculator.js`))) {
  test(`${part}: the COP from the temperature difference has no jump at 0 °C`, () => {
    const { COPCalculator } = require(`${LIB}/${part}/services/cop-calculator`);
    const calculate = (ambientTemperature) => COPCalculator.calculateCOP(
      {
        inletTemperature: 30, outletTemperature: 35, compressorFrequency: 60, ambientTemperature,
      },
      { forceMethod: 'temperature_difference' },
    );
    const source = (ambientTemperature) => calculate(ambientTemperature).dataSources.ambientTemperature;

    const [below, zero, above] = [-0.1, 0, 0.1].map((outdoor) => calculate(outdoor).cop);
    assert.ok(below <= zero && zero <= above && above - below < 0.05, `${below} ${zero} ${above}`);
    assert.deepEqual(source(0), { value: 0, source: 'device' });
    assert.deepEqual(source(-4), { value: -4, source: 'device' });
    assert.deepEqual(source(undefined), { value: 10, source: 'estimated' });
    assert.deepEqual(source(null), { value: 10, source: 'estimated' });
  });
}

for (const { id } of manifest.drivers) {
  test(`${id}: the SCOP stores the measured outdoor temperature, and waits for one when it is missing`, async () => {
    const device = await fake.startDevice(id);
    const result = { cop: 4, method: 'direct_thermal', confidence: 'high' };
    const cop = device.copService;
    const calculator = device.scopCalculator ?? cop.scopCalc;
    const added = [];
    calculator.addCOPMeasurement = (measurement) => {
      added.push(measurement.ambientTemperature);
      return false;
    };
    const measure = async (ambientTemperature) => {
      const data = { ambientTemperature };
      if (id === TUYA) await device.addCOPMeasurementToSCOP(result, data);
      else if (cop.addSCOPMeasurement) cop.addSCOPMeasurement(result, data, { sensors: {} });
      else cop.addCOPMeasurement(result, data, { sensors: {} }, { timestamp: Date.now() });
    };

    if (cop) cop.lastScopMeasurementMs = 0;
    await measure(undefined);
    await measure(null);
    assert.deepEqual(added, []);
    await measure(0); // at once: the attempts without a temperature do not count as a measurement
    if (cop) cop.lastScopMeasurementMs = 0;
    await measure(-3.5);
    assert.deepEqual(added, [0, -3.5]);
    await fake.stopDevice(device);
  });
}

for (const part of ['shared', 'aurora3'].filter((name) => fs.existsSync(`${LIB}/${name}/services/cop-calculator.js`))) {
  test(`${part}: frost is not reported as a missing outdoor sensor`, () => {
    const { COPCalculator } = require(`${LIB}/${part}/services/cop-calculator`);
    const issues = (ambientTemperature) => COPCalculator.calculateCOP({ ambientTemperature }, {}).diagnosticInfo.secondaryIssues;
    for (const outdoor of [5, 0, -8]) assert.ok(!issues(outdoor).includes('no_ambient_temperature'), `${outdoor} °C`);
    assert.ok(issues(undefined).includes('no_ambient_temperature'));
  });
}

for (const { id } of manifest.drivers.filter((driver) => driver.id !== TUYA)) {
  test(`${id}: a defrost is learned at a measured outdoor temperature only`, async () => {
    const device = await fake.startDevice(id);
    const coordinator = coordinatorOf(device);
    const learned = [];
    coordinator.adaptiveControl.onDefrostComplete = async (outdoor) => {
      learned.push(outdoor);
    };
    let counted = 0;
    if (coordinator._recordDefrost24h) coordinator._recordDefrost24h = () => counted++;

    const snapshots = [];
    const { onSnapshot } = coordinator;
    coordinator.onSnapshot = (snapshot) => {
      snapshots.push(snapshot);
      onSnapshot?.(snapshot);
    };
    while (snapshots.length === 0) await sleep(20); // eslint-disable-line no-await-in-loop

    const defrost = async (outdoor) => {
      const ambient = outdoor === undefined ? undefined : { value: outdoor };
      const base = snapshots[0];
      for (const defrosting of [true, false]) {
        coordinator._handleModbusData({
          ...base,
          status: { ...base.status, defrosting },
          sensors: { ...base.sensors, ambientT1: ambient, ambientT4: ambient },
        });
      }
      await settle();
    };

    await device.setCapabilityValue('adlar_external_ambient', null);
    await device.setCapabilityValue('measure_temperature.ambient', null);
    await defrost(undefined);
    assert.deepEqual(learned, []);
    await defrost(0);
    await defrost(-4);
    await device.setCapabilityValue('adlar_external_ambient', 2.5);
    device.registerExternalDataReceived('adlar_external_ambient');
    await device.setStoreValue('external_outdoor_temp_timestamp', Date.now());
    await defrost(undefined);
    assert.deepEqual(learned, [0, -4, 2.5]);
    if (counted > 0) assert.equal(counted, 4); // the counter of Aurora I/II counts every defrost
    await fake.stopDevice(device);
  });
}
