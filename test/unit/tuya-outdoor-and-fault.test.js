'use strict';

/**
 * The Tuya heat pump: what is learned and calculated uses measured temperatures, never a made-up 0 °C, and the
 * description of a fault is there in every language of the app.
 */

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { FakeHomey } = require('../support/fake-homey');

const TUYA = 'intelligent-heat-pump';
const OUTDOOR = '26';
const FAULT = '15';
const DEFROST = '33';

const fake = new FakeHomey();
// eslint-disable-next-line mocha/no-top-level-hooks
before(() => fake.start());
// eslint-disable-next-line mocha/no-top-level-hooks
after(async () => {
  await fake.stop();
  setImmediate(() => process.exit());
});

const adaptiveOf = (device) => device.serviceCoordinator.getAdaptiveControl();
const learnedOutdoor = (device) => adaptiveOf(device).defrostLearner.getState().history.map((event) => event.outdoorTemp);
const settle = () => new Promise(setImmediate);

/** A defrost of five minutes; cycles shorter than 10 seconds are not learned */
async function defrostCycle(device) {
  device.updateCapabilitiesFromDps({ [DEFROST]: false });
  device.updateCapabilitiesFromDps({ [DEFROST]: true });
  device.defrostStartTime -= 5 * 60 * 1000;
  device.updateCapabilitiesFromDps({ [DEFROST]: false });
  await settle();
}

test('a defrost is learned at the measured outdoor temperature', async () => {
  const device = await fake.startDevice(TUYA);
  for (const outdoor of [-4, 0, 3]) {
    device.updateCapabilitiesFromDps({ [OUTDOOR]: outdoor });
    await settle();
    await defrostCycle(device);
  }
  assert.deepEqual(learnedOutdoor(device), [-4, 0, 3]);

  const restarted = await fake.startDevice(TUYA, await fake.stopDevice(device));
  assert.deepEqual(learnedOutdoor(restarted), [-4, 0, 3]);
  await fake.stopDevice(restarted);
});

test('without the heat pump sensor the external outdoor temperature counts', async () => {
  const device = await fake.startDevice(TUYA);
  await device.setCapabilityValue('adlar_external_ambient', 2.5);
  await defrostCycle(device);
  assert.deepEqual(learnedOutdoor(device), [2.5]);
  await fake.stopDevice(device);
});

test('without an outdoor temperature nothing is learned, but the defrost is counted', async () => {
  const device = await fake.startDevice(TUYA);
  await defrostCycle(device);
  assert.deepEqual(learnedOutdoor(device), []);
  assert.equal(device.getCapabilityValue('adlar_defrost_count_24h'), 1);
  await fake.stopDevice(device);
});

test('defrost data that an older version stored at 0 °C is not used any more', async () => {
  const saved = await fake.stopDevice(await fake.startDevice(TUYA));
  const history = [1, 2, 3].map((hour) => ({
    timestamp: Date.now() - hour * 3600 * 1000, outdoorTemp: 0, humidity: null, durationSec: 300,
  }));
  saved.store.defrost_learning_state = { history, bucketMap: [] };
  const device = await fake.startDevice(TUYA, saved);
  assert.deepEqual(learnedOutdoor(device), []);
  await fake.stopDevice(device);
});

test('every fault code has a description in every language of the app', async () => {
  const card = fake.homey.flow.getDeviceTriggerCard('fault_detected');
  const { trigger } = card;
  const { getLanguage } = fake.homey.i18n;
  const device = await fake.startDevice(TUYA);
  const descriptionOf = async (language, code) => {
    let tokens = null;
    card.trigger = async (_device, sent) => {
      tokens = sent;
    };
    fake.homey.i18n.getLanguage = () => language;
    device.updateCapabilitiesFromDps({ [FAULT]: 0 });
    device.updateCapabilitiesFromDps({ [FAULT]: code });
    await settle();
    assert.equal(tokens?.fault_code, code);
    return tokens.fault_description;
  };

  try {
    for (let code = 1; code <= 15; code++) {
      const texts = [];
      for (const language of ['en', 'nl', 'de', 'fr']) texts.push(await descriptionOf(language, code));
      assert.ok(texts.every((text) => typeof text === 'string' && text.length > 5), `${code}: ${texts}`);
      assert.equal(new Set(texts).size, 4, `${code}: ${texts}`);
    }
    assert.equal(await descriptionOf('de', 1), 'Hochdruckschutz');
    assert.equal(await descriptionOf('fr', 13), 'Erreur de communication');
    assert.equal(await descriptionOf('de', 77), 'Unbekannte Störung (code: 77)');
    // Homey has more languages than the app
    assert.equal(await descriptionOf('es', 1), 'High pressure protection');
  } finally {
    card.trigger = trigger;
    fake.homey.i18n.getLanguage = getLanguage;
    await fake.stopDevice(device);
  }
});
