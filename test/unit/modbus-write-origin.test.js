// Tests intentionally load the TypeScript build output.
/* eslint-disable node/no-unpublished-require, no-underscore-dangle */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { Duplex } = require('node:stream');
const { setTimeout: wait } = require('node:timers/promises');

const {
  currentWriteOrigin, withDefaultWriteOrigin, withoutWriteOrigin, withWriteOrigin,
} = require('../../.homeybuild/lib/modbus/protocol/write-origin');
const { ADLAR2_WATCHED_SETTING_REGISTERS } = require('../../.homeybuild/lib/modbus/protocol/watched-registers');

const WATCHED = 0x0313; // koelcurve, bewaakt
const NOT_WATCHED = 0x0301; // verwarmingssetpoint, DPS 4

// Fake bridge: answers FC03 per address from a value map, echoes writes.
class FakeBridge extends Duplex {
  constructor() {
    super({ allowHalfOpen: true });
    this.values = new Map();
  }

  _read() {}

  _write(payload, encoding, callback) {
    const request = Buffer.from(payload);
    queueMicrotask(() => this.reply(request));
    callback();
  }

  connect() {
    setImmediate(() => {
      if (!this.destroyed) this.emit('connect');
    });
    return this;
  }

  setKeepAlive() {
    return this;
  }

  setTimeout() {
    return this;
  }

  reply(request) {
    if (this.destroyed) return;
    const fc = request[7];
    if (fc === 3) {
      const start = request.readUInt16BE(8);
      const count = request.readUInt16BE(10);
      const response = Buffer.alloc(9 + count * 2);
      request.copy(response, 0, 0, 8);
      response.writeUInt16BE(3 + count * 2, 4);
      response[8] = count * 2;
      for (let i = 0; i < count; i++) response.writeUInt16BE(this.values.get(start + i) ?? 0, 9 + i * 2);
      this.push(response);
    } else {
      if (fc === 6) this.values.set(request.readUInt16BE(8), request.readUInt16BE(10));
      this.push(request);
    }
  }
}

function loadTransport() {
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === 'net') return { Socket: FakeBridge };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require('../../.homeybuild/lib/modbus/protocol/modbus-tcp-service').ModbusTcpService;
  } finally {
    Module._load = originalLoad;
  }
}

const Transport = loadTransport();

async function connected(t, watchedRegisters = {}) {
  const service = new Transport({
    host: 'bridge.invalid',
    timeoutMs: 50,
    batchDelayMs: 0,
    watchedRegisters: { addresses: new Set([WATCHED]), ...watchedRegisters },
  });
  service.on('error', () => {});
  t.after(() => service.destroy());
  await service.connect();
  return { service, bridge: service.socket };
}

async function poll(service, addr) {
  await service._readHoldingRegistersAndDetectChange(addr, 1);
  return service.getChangeLog('poll').get(addr);
}

test('write origin follows the call chain over await and timers', async () => {
  assert.equal(currentWriteOrigin(), 'app');
  await withWriteOrigin('flow', async () => {
    await wait(1);
    assert.equal(currentWriteOrigin(), 'flow');
    // eslint-disable-next-line homey-app/global-timers
    await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(currentWriteOrigin(), 'flow');
  });
  assert.equal(currentWriteOrigin(), 'app');
});

test('a capability listener inside a flow keeps the flow origin; explicit routes override', async () => {
  await withWriteOrigin('flow', () => withDefaultWriteOrigin('capability', async () => {
    assert.equal(currentWriteOrigin(), 'flow');
  }));
  await withDefaultWriteOrigin('capability', async () => assert.equal(currentWriteOrigin(), 'capability'));
  await withWriteOrigin('settings', () => withWriteOrigin('adaptive', async () => {
    assert.equal(currentWriteOrigin(), 'adaptive');
  }));
  await withWriteOrigin('flow', () => withoutWriteOrigin(async () => assert.equal(currentWriteOrigin(), 'app')));
});

test('watched list holds no DPS-related or doubtful registers', () => {
  for (const addr of [0x0300, 0x0301, 0x0302, 0x0303, 0x0304, 0x0305, 0x0306, 0x0307, 0x030C, 0x030D,
    0x0314, 0x0315, 0x0174, 0x0813, 0x00FA, 0x0317, 0x0319]) {
    assert.equal(ADLAR2_WATCHED_SETTING_REGISTERS.has(addr), false, `0x${addr.toString(16)}`);
  }
  assert.equal(ADLAR2_WATCHED_SETTING_REGISTERS.has(WATCHED), true);
});

test('first poll without stored value is a baseline; a later poll change is external', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(WATCHED, 2);
  assert.equal((await poll(service, WATCHED)).lastOrigin, 'baseline');
  bridge.values.set(WATCHED, 3);
  const entry = await poll(service, WATCHED);
  assert.equal(entry.lastOrigin, 'external');
  assert.equal(entry.previousValue, 2);
  assert.equal(entry.lastValue, 3);
});

test('own write keeps its route; the readback with the same value is no change', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(WATCHED, 2);
  await poll(service, WATCHED);
  await withWriteOrigin('flow', () => service.writeSingleRegister(WATCHED, 4));
  let entry = service.getChangeLog('poll').get(WATCHED);
  assert.equal(entry.lastOrigin, 'flow');
  assert.equal(entry.lastWriter, 'flow');
  const changes = entry.changeCount;
  entry = await poll(service, WATCHED);
  assert.equal(entry.lastOrigin, 'flow');
  assert.equal(entry.changeCount, changes);
  assert.equal(entry.awaitingReadback, false);
});

test('a readback that differs from the own write is pump-adjusted, the next change external', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(WATCHED, 2);
  await poll(service, WATCHED);
  await withWriteOrigin('dashboard', () => service.writeSingleRegister(WATCHED, 4));
  bridge.values.set(WATCHED, 3); // de pomp begrenst de waarde
  assert.equal((await poll(service, WATCHED)).lastOrigin, 'pump-adjusted');
  bridge.values.set(WATCHED, 5);
  assert.equal((await poll(service, WATCHED)).lastOrigin, 'external');
});

test('registers outside the watched list get no origin', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(NOT_WATCHED, 450);
  await poll(service, NOT_WATCHED);
  bridge.values.set(NOT_WATCHED, 460);
  const entry = await poll(service, NOT_WATCHED);
  assert.equal(entry.lastOrigin, undefined);
  assert.equal(entry.changeCount, 1);
  await withWriteOrigin('capability', () => service.writeSingleRegister(NOT_WATCHED, 470));
  assert.equal(service.getChangeLog('poll').get(NOT_WATCHED).lastOrigin, undefined);
  assert.equal(service.getChangeLog('poll').get(NOT_WATCHED).lastWriter, 'capability');
});

test('a stored value that differs at the first poll is external-offline and the new value is saved', async (t) => {
  const saved = [];
  const { service, bridge } = await connected(t, {
    loadBaseline: () => ({ [WATCHED]: { value: 2, seenAt: 1000 } }),
    saveBaseline: (baseline) => saved.push(baseline),
  });
  bridge.values.set(WATCHED, 6);
  const entry = await poll(service, WATCHED);
  assert.equal(entry.lastOrigin, 'external-offline');
  assert.equal(entry.previousValue, 2);
  assert.equal(entry.previousChangedAt, 1000);
  assert.equal(entry.changeCount, 1);
  // De poll zelf slaat niet op; dat gebeurt na het blok in de pollgroep.
  service._flushBaseline();
  assert.equal(saved.at(-1)[WATCHED].value, 6);
});

test('a stored value equal to the first poll gives no origin and no save', async (t) => {
  const saved = [];
  const { service, bridge } = await connected(t, {
    loadBaseline: () => ({ [WATCHED]: { value: 2, seenAt: 1000 } }),
    saveBaseline: (baseline) => saved.push(baseline),
  });
  bridge.values.set(WATCHED, 2);
  const entry = await poll(service, WATCHED);
  assert.equal(entry.lastOrigin, undefined);
  assert.equal(entry.changeCount, 0);
  service._flushBaseline();
  assert.equal(saved.length, 0);
});

test('an own write updates the stored value right away', async (t) => {
  const saved = [];
  const { service } = await connected(t, { saveBaseline: (baseline) => saved.push(baseline) });
  await withWriteOrigin('flow', () => service.writeSingleRegister(WATCHED, 7));
  assert.equal(saved.at(-1)[WATCHED].value, 7);
});

test('a change first seen in a new session is external-offline', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(WATCHED, 2);
  await poll(service, WATCHED);
  service._sessionStartedAt = Date.now() + 1000; // simuleer een reconnect na de vorige poll
  bridge.values.set(WATCHED, 3);
  assert.equal((await poll(service, WATCHED)).lastOrigin, 'external-offline');
});

test('a coil write does not mark a register with the same number as awaiting readback', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(WATCHED, 2);
  await poll(service, WATCHED);
  // Coil-antwoord: echo is genoeg voor jsmodbus FC05.
  await service.writeSingleCoil(WATCHED, true);
  assert.notEqual(service.getChangeLog('poll').get(WATCHED).awaitingReadback, true);
});

test('poll timers started from a marked route do not inherit its origin', async (t) => {
  const { service } = await connected(t);
  const seen = new Promise((resolve) => service.once('poll-complete', () => resolve(currentWriteOrigin())));
  withWriteOrigin('settings', () => service.startPolling([
    { name: 'medium', intervalMs: 5, blocks: [{ start: WATCHED, count: 1, label: 'test' }] },
  ]));
  assert.equal(await seen, 'app');
  service.stopPolling();
});
