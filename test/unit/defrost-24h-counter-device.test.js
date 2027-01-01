'use strict';

/**
 * The defrost counters of the past 24 hours on a whole device: read from the heat pump, counted at the end of a
 * defrost, kept over a restart of the app and gone after 24 hours. For every Modbus driver in this app.
 */

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { FakeHomey, sleep } = require('../support/fake-homey');

const manifest = require('../../app.json');

// Where each driver reads that the heat pump is defrosting
const STATUS = {
  'intelligent-heatpump-modbus': { register: 0x0000, bit: 0x0100 },
  'intelligent-heatpump-aurora3': { register: 38, bit: 0x0002 },
};
const COUNT = 'adlar_defrost_count_24h';
const MINUTES = 'adlar_defrost_minutes_24h';
const HOUR = 3600 * 1000;

const fake = new FakeHomey();
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;

// eslint-disable-next-line mocha/no-top-level-hooks
before(() => fake.start());
// eslint-disable-next-line mocha/no-top-level-hooks
after(async () => {
  Date.now = realNow;
  await fake.stop();
  setImmediate(() => process.exit());
});

const pass = (ms) => {
  shift += ms;
};

async function waitUntil(check, what) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await sleep(20); // eslint-disable-line no-await-in-loop
  }
  assert.fail(what);
}

for (const { id } of manifest.drivers.filter((driver) => driver.id in STATUS)) {
  test(`${id}: a defrost is counted, kept over a restart and dropped after 24 hours`, async () => {
    const { register, bit } = STATUS[id];
    const values = (device) => [device.getCapabilityValue(COUNT), device.getCapabilityValue(MINUTES)];
    const defrosting = async (device, active) => {
      fake.registers.set(register, active ? bit : 0);
      await waitUntil(() => device.getCapabilityValue('adlar_defrosting') === active, `defrosting ${active}`);
    };

    fake.registers.clear();
    const saved = await fake.stopDevice(await fake.startDevice(id));
    Object.assign(saved.settings, { poll_superfast_s: 1, poll_fast_s: 1 });
    let device = await fake.startDevice(id, saved);
    await defrosting(device, false);
    assert.deepEqual(values(device), [0, 0]); // not empty, also before the first defrost

    await defrosting(device, true);
    assert.deepEqual(values(device), [0, 0]); // counted when it has ended
    pass(6 * 60 * 1000);
    await defrosting(device, false);
    assert.equal(values(device)[0], 1);
    assert.ok(Math.abs(values(device)[1] - 6) <= 0.1, `${values(device)[1]} minutes`);

    // After a restart the counters continue
    device = await fake.startDevice(id, await fake.stopDevice(device));
    assert.equal(values(device)[0], 1);
    await defrosting(device, false);
    await defrosting(device, true);
    pass(4 * 60 * 1000);
    await defrosting(device, false);
    assert.equal(values(device)[0], 2);
    assert.ok(Math.abs(values(device)[1] - 10) <= 0.2, `${values(device)[1]} minutes`);

    pass(24 * HOUR);
    device = await fake.startDevice(id, await fake.stopDevice(device));
    assert.deepEqual(values(device), [0, 0]);
    await fake.stopDevice(device);
  });
}
