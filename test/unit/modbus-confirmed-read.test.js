// Tests intentionally load the TypeScript build output.
/* eslint-disable node/no-unpublished-require, no-underscore-dangle */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { Duplex } = require('node:stream');

/** FC03 response with the given register values, whatever was asked. */
function registerResponse(request, values) {
  const response = Buffer.alloc(9 + values.length * 2);
  request.copy(response, 0, 0, 8);
  response.writeUInt16BE(3 + values.length * 2, 4);
  response[8] = values.length * 2;
  values.forEach((value, i) => response.writeUInt16BE(value, 9 + i * 2));
  return response;
}

// Fake bridge: answers FC03 from a value map and echoes writes. `answers` holds
// FC03 answers to hand out first, to imitate a gateway that gives a read the
// answer of another request with the same number of registers.
class FakeBridge extends Duplex {
  constructor() {
    super({ allowHalfOpen: true });
    this.values = new Map();
    this.answers = [];
    this.reads = 0;
    this.onRead = null;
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
    const start = request.readUInt16BE(8);
    if (fc === 3) {
      this.reads++;
      if (this.onRead) this.onRead(this.reads);
      const count = request.readUInt16BE(10);
      const values = this.answers.length > 0
        ? this.answers.shift()
        : Array.from({ length: count }, (_, i) => this.values.get(start + i) ?? 0);
      this.push(registerResponse(request, values));
    } else {
      if (fc === 6) this.values.set(start, request.readUInt16BE(10));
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
    // eslint-disable-next-line global-require
    return require('../../.homeybuild/lib/modbus/protocol/modbus-tcp-service').ModbusTcpService;
  } finally {
    Module._load = originalLoad;
  }
}

const Transport = loadTransport();
// eslint-disable-next-line global-require
const { ADLAR2_CONFIRMED_REGISTERS } = require('../../.homeybuild/lib/modbus/protocol/watched-registers');

// P255 Smart Grid enable and P256 peak grid runtime, polled as one block of 2.
// On 2026-12-11 the block read 0 and 0 for one round, the answer of another
// 2-register read while the compressor stood still.
const SMART_GRID = 0x01FF;
const PEAK_RUNTIME = 0x0200;
const SENSOR = 0x004F;

async function connected(t, watchedRegisters = {}) {
  const service = new Transport({
    host: 'bridge.invalid',
    timeoutMs: 200,
    batchDelayMs: 0,
    mismatchPauseMs: 0,
    watchedRegisters: { addresses: new Set([SMART_GRID, PEAK_RUNTIME]), ...watchedRegisters },
    confirmRegisters: new Set([SMART_GRID, PEAK_RUNTIME]),
  });
  service.on('error', () => {});
  t.after(() => service.destroy());
  await service.connect();
  const bridge = service.socket;
  bridge.values.set(SMART_GRID, 1).set(PEAK_RUNTIME, 30);
  return { service, bridge };
}

async function pollSmartGrid(service) {
  await service._readHoldingRegistersAndDetectChange(SMART_GRID, 2);
  return service.getChangeLog('poll').get(SMART_GRID);
}

test('a swapped answer of the same length is not confirmed and changes nothing', async (t) => {
  const { service, bridge } = await connected(t);
  await pollSmartGrid(service);
  const readsBefore = bridge.reads;

  bridge.answers.push([0, 0]);
  const entry = await pollSmartGrid(service);

  assert.equal(bridge.reads - readsBefore, 2, 'the block is read twice');
  assert.equal(service.cache.get(SMART_GRID), 1);
  assert.equal(service.cache.get(PEAK_RUNTIME), 30);
  assert.equal(entry.changeCount, 0);
  assert.equal(entry.lastOrigin, 'baseline');
  assert.equal(service.getChangeLog('cache').get(SMART_GRID).changeCount, 0);
  const stats = service.getResponseStats();
  assert.equal(stats.unconfirmed, 1);
  assert.equal(stats.mismatches, 0);
  assert.deepEqual(
    { ...stats.lastUnconfirmed, at: typeof stats.lastUnconfirmed.at },
    {
      at: 'number', start: SMART_GRID, count: 2, address: SMART_GRID, previous: 1, first: 0, second: 1,
    },
  );
});

test('a real change is confirmed by the second read and labelled external', async (t) => {
  const { service, bridge } = await connected(t);
  await pollSmartGrid(service);

  bridge.values.set(SMART_GRID, 0);
  const entry = await pollSmartGrid(service);

  assert.equal(service.cache.get(SMART_GRID), 0);
  assert.equal(entry.changeCount, 1);
  assert.equal(entry.previousValue, 1);
  assert.equal(entry.lastOrigin, 'external');
  assert.equal(service.getResponseStats().unconfirmed, 0);
});

test('a third value on the second read leaves the old value for the next poll', async (t) => {
  const { service, bridge } = await connected(t);
  await pollSmartGrid(service);

  bridge.answers.push([0, 0], [2, 30]);
  const entry = await pollSmartGrid(service);
  assert.equal(service.cache.get(SMART_GRID), 1);
  assert.equal(entry.changeCount, 0);
  assert.equal(service.getResponseStats().lastUnconfirmed.second, 2);

  // The next poll reads the real value again.
  assert.equal((await pollSmartGrid(service)).changeCount, 0);
  assert.equal(service.getResponseStats().unconfirmed, 1);
});

test('an error on the second read is passed on and changes nothing', async (t) => {
  const { service, bridge } = await connected(t);
  await pollSmartGrid(service);

  bridge.answers.push([0, 0], [0, 0, 250]);
  await assert.rejects(service._readHoldingRegistersAndDetectChange(SMART_GRID, 2), { name: 'ModbusResponseMismatchError' });
  assert.equal(service.cache.get(SMART_GRID), 1);
  assert.equal(service.getChangeLog('poll').get(SMART_GRID).changeCount, 0);
  assert.equal(service.getResponseStats().mismatches, 1);
});

test('a readback that differs from the own write is confirmed, then pump-adjusted', async (t) => {
  const { service, bridge } = await connected(t);
  await pollSmartGrid(service);
  await service.writeSingleRegister(PEAK_RUNTIME, 45);
  bridge.values.set(PEAK_RUNTIME, 40); // the pump limits the value
  const readsBefore = bridge.reads;

  await pollSmartGrid(service);
  const entry = service.getChangeLog('poll').get(PEAK_RUNTIME);
  assert.equal(bridge.reads - readsBefore, 2);
  assert.equal(service.cache.get(PEAK_RUNTIME), 40);
  assert.equal(entry.lastOrigin, 'pump-adjusted');
});

test('a change in a register outside the confirm set costs no extra read', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(SENSOR, 380).set(SENSOR + 1, 420);
  await service._readHoldingRegistersAndDetectChange(SENSOR, 2);
  const readsBefore = bridge.reads;

  bridge.values.set(SENSOR, 385);
  await service._readHoldingRegistersAndDetectChange(SENSOR, 2);
  assert.equal(bridge.reads - readsBefore, 1);
  assert.equal(service.cache.get(SENSOR), 385);
});

test('the stored value is compared after a restart and only moves on confirmation', async (t) => {
  const saved = [];
  const { service, bridge } = await connected(t, {
    loadBaseline: () => ({ [SMART_GRID]: { value: 1, seenAt: 1000 }, [PEAK_RUNTIME]: { value: 30, seenAt: 1000 } }),
    saveBaseline: (baseline) => saved.push(baseline),
  });

  bridge.answers.push([0, 0]);
  await service._readHoldingRegistersAndDetectChange(SMART_GRID, 2);
  assert.equal(service.getResponseStats().unconfirmed, 1);
  assert.equal(service.getChangeLog('poll').get(SMART_GRID), undefined);
  assert.equal(saved.length, 0);

  const entry = await pollSmartGrid(service);
  assert.equal(entry.lastOrigin, undefined, 'unchanged since the stored value: no origin');
  assert.equal(entry.changeCount, 0);
});

test('another group does not see the candidate value while the block is read again', async (t) => {
  const { service, bridge } = await connected(t);
  await pollSmartGrid(service);

  const seen = [];
  bridge.onRead = () => seen.push(service.cache.get(SMART_GRID));
  bridge.values.set(SMART_GRID, 0);
  await pollSmartGrid(service);
  bridge.onRead = null;

  assert.deepEqual(seen, [1, 1], 'the cache holds the confirmed value during both reads');
  assert.equal(service.cache.get(SMART_GRID), 0);
});

test('the first read after a start is read again before it counts', async (t) => {
  const { service, bridge } = await connected(t);
  const entry = await pollSmartGrid(service);

  assert.equal(bridge.reads, 2, 'no reference yet: the block is read twice');
  assert.equal(service.cache.get(SMART_GRID), 1);
  assert.equal(entry.lastOrigin, 'baseline');
  assert.equal(service.getResponseStats().unconfirmed, 0);

  await pollSmartGrid(service);
  assert.equal(bridge.reads, 3, 'with a reference an unchanged block is read once');
});

test('a swapped first read after a start is not confirmed and leaves no reference', async (t) => {
  const { service, bridge } = await connected(t);

  bridge.answers.push([0, 0]);
  await service._readHoldingRegistersAndDetectChange(SMART_GRID, 2);
  assert.equal(service.cache.has(SMART_GRID), false);
  assert.equal(service.getChangeLog('poll').get(SMART_GRID), undefined);
  const { unconfirmed, lastUnconfirmed } = service.getResponseStats();
  assert.equal(unconfirmed, 1);
  assert.equal(lastUnconfirmed.previous, null);
  assert.equal(lastUnconfirmed.first, 0);
  assert.equal(lastUnconfirmed.second, 1);

  // The next poll reads the real values twice and takes them as the first observation.
  const entry = await pollSmartGrid(service);
  assert.equal(service.cache.get(PEAK_RUNTIME), 30);
  assert.equal(entry.changeCount, 0);
  assert.equal(entry.lastOrigin, 'baseline');
});

test('the confirm set holds the polled setting registers but no sensors or self-changing registers', () => {
  for (const addr of [0x0300, 0x0301, 0x0304, 0x0305, 0x0314, 0x0174, 0x01FF, 0x011A, 0x0810, 0x0814]) {
    assert.ok(ADLAR2_CONFIRMED_REGISTERS.has(addr), `0x${addr.toString(16)} should be confirmed`);
  }
  for (const addr of [0x0000, 0x0040, 0x004F, 0x00FA, 0x0309, 0x0317, 0x0319, 0x0813]) {
    assert.ok(!ADLAR2_CONFIRMED_REGISTERS.has(addr), `0x${addr.toString(16)} should not be confirmed`);
  }
});
