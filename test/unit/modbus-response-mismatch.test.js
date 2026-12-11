// Tests intentionally load the TypeScript build output.
/* eslint-disable node/no-unpublished-require, no-underscore-dangle */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { Duplex } = require('node:stream');

/** FC03/FC04 response with the given register values, whatever was asked. */
function registerResponse(request, values) {
  const response = Buffer.alloc(9 + values.length * 2);
  request.copy(response, 0, 0, 8);
  response.writeUInt16BE(3 + values.length * 2, 4);
  response[8] = values.length * 2;
  values.forEach((value, i) => response.writeUInt16BE(value, 9 + i * 2));
  return response;
}

/** FC01 response with the given data bytes. */
function coilResponse(request, bytes) {
  const response = Buffer.alloc(9 + bytes.length);
  request.copy(response, 0, 0, 8);
  response.writeUInt16BE(3 + bytes.length, 4);
  response[8] = bytes.length;
  bytes.forEach((byte, i) => {
    response[9 + i] = byte;
  });
  return response;
}

/** Echo of a write request with another address and/or value. */
function changedEcho(request, { address, value }) {
  const response = Buffer.from(request);
  if (address !== undefined) response.writeUInt16BE(address, 8);
  if (value !== undefined) response.writeUInt16BE(value, 10);
  return response;
}

// Fake bridge: answers FC01/FC03/FC04 from a value map and echoes writes.
// `override(request)` may return another response, to imitate a gateway that
// hands an answer to the wrong request.
class FakeBridge extends Duplex {
  constructor() {
    super({ allowHalfOpen: true });
    this.values = new Map();
    this.override = null;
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
    const custom = this.override ? this.override(request) : null;
    if (custom) {
      this.push(custom);
      return;
    }
    const fc = request[7];
    const start = request.readUInt16BE(8);
    if (fc === 3 || fc === 4) {
      const count = request.readUInt16BE(10);
      this.push(registerResponse(request, Array.from({ length: count }, (_, i) => this.values.get(start + i) ?? 0)));
    } else if (fc === 1) {
      this.push(coilResponse(request, [this.values.get(start) ? 1 : 0]));
    } else {
      if (fc === 6) this.values.set(start, request.readUInt16BE(10));
      this.push(request);
    }
  }
}

function loadTransport(path) {
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === 'net') return { Socket: FakeBridge };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    // eslint-disable-next-line import/no-dynamic-require, global-require
    return require(path).ModbusTcpService;
  } finally {
    Module._load = originalLoad;
  }
}

const Aurora2Transport = loadTransport('../../.homeybuild/lib/modbus/protocol/modbus-tcp-service');
const Aurora3Transport = loadTransport('../../.homeybuild/lib/aurora3/protocol/modbus-tcp-service');

async function connected(t, Transport = Aurora2Transport, config = {}) {
  const service = new Transport({
    host: 'bridge.invalid',
    timeoutMs: 200,
    batchDelayMs: 0,
    mismatchPauseMs: 0,
    ...config,
  });
  const errors = [];
  service.on('error', (err, context) => errors.push({ err, context }));
  t.after(() => service.destroy());
  await service.connect();
  return { service, bridge: service.socket, errors };
}

// The case of 2026-12-10: the read of L27–L29 (0x0810, 3 registers) got the
// answer of the FAST read at 0x0040 (19 registers: 0 Hz, fan 0, EEV 250, ...).
const FAST_ANSWER = [0, 0, 250, ...Array(16).fill(7)];

test('a read answered with too many registers is rejected and leaves cache and change log alone', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(0x0810, 0).set(0x0811, 0xFFFB).set(0x0812, 55);
  await service._readHoldingRegistersAndDetectChange(0x0810, 3);

  bridge.override = (request) => (request[7] === 3 ? registerResponse(request, FAST_ANSWER) : null);
  await assert.rejects(
    service._readHoldingRegistersAndDetectChange(0x0810, 3),
    (err) => err.name === 'ModbusResponseMismatchError' && /3 gevraagd, 19 ontvangen/.test(err.message),
  );

  assert.equal(service.cache.get(0x0811), 0xFFFB);
  assert.equal(service.cache.get(0x0812), 55);
  assert.equal(service.getChangeLog('poll').get(0x0812).changeCount, 0);
  const stats = service.getResponseStats();
  assert.equal(stats.mismatches, 1);
  assert.deepEqual(
    { ...stats.lastMismatch, at: typeof stats.lastMismatch.at },
    {
      at: 'number', fc: 3, start: 0x0810, kind: 'length', expected: 3, received: 19,
    },
  );
});

test('a read answered with too few registers writes no silent zeros', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.override = (request) => registerResponse(request, [11, 12]);

  await assert.rejects(service.readHoldingRegisters(0x0040, 5), { name: 'ModbusResponseMismatchError' });
  for (let addr = 0x0040; addr < 0x0045; addr++) assert.equal(service.cache.has(addr), false);
});

test('a mismatch during a poll is a block error with code mismatch', async (t) => {
  const { service, bridge, errors } = await connected(t);
  bridge.override = (request) => registerResponse(request, FAST_ANSWER);

  await service._runPollGroup({ name: 'medium', intervalMs: 30_000, blocks: [{ start: 0x0810, count: 3 }] });
  const blockError = errors.find((e) => e.err.name === 'ModbusBlockError');
  assert.ok(blockError, 'expected a ModbusBlockError');
  assert.equal(blockError.err.code, 'mismatch');
  assert.equal(blockError.context, 'poll:medium:block:0x810');
});

test('after a mismatch the next request waits for the pause', async (t) => {
  const { service, bridge } = await connected(t, Aurora2Transport, { mismatchPauseMs: 120 });
  bridge.override = (request) => registerResponse(request, FAST_ANSWER);
  await assert.rejects(service.readHoldingRegisters(0x0810, 3));

  bridge.override = null;
  const started = Date.now();
  await service.readHoldingRegisters(0x0810, 3);
  assert.ok(Date.now() - started >= 100, `next read started after ${Date.now() - started} ms`);
});

test('a write with a different echo is rejected; the cache keeps the old value and no own write is recorded', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(0x0812, 55);
  await service.readHoldingRegisters(0x0812, 1);

  bridge.override = (request) => (request[7] === 6 ? changedEcho(request, { value: 250 }) : null);
  await assert.rejects(
    service.writeSingleRegister(0x0812, 60),
    (err) => err.name === 'ModbusResponseMismatchError' && /verstuurd 60, echo 250/.test(err.message),
  );
  assert.equal(service.cache.get(0x0812), 55);
  assert.equal(service.getChangeLog('cache').get(0x0812)?.lastSource === 'expert-write', false);
  assert.equal(service.getResponseStats().lastMismatch.kind, 'echo');
  assert.equal(service.getResponseStats().lastMismatch.receivedAddress, 0x0812);
});

test('a write echo for another address is rejected', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.override = (request) => (request[7] === 6 ? changedEcho(request, { address: 0x0040 }) : null);

  await assert.rejects(
    service.writeSingleRegister(0x0812, 60),
    (err) => err.name === 'ModbusResponseMismatchError' && /FC06 0x0812 \(echo voor 0x0040\)/.test(err.message),
  );
  assert.equal(service.getResponseStats().lastMismatch.receivedAddress, 0x0040);
});

test('a coil write echoed for another address and a coil read with too many bytes are rejected', async (t) => {
  const { service, bridge } = await connected(t);
  // Only the address is checked: jsmodbus 4.0.10 always parses the FC05 echo value as false.
  bridge.override = (request) => (request[7] === 5 ? changedEcho(request, { address: 0x0004 }) : null);
  await assert.rejects(service.writeSingleCoil(0x0003, true), { name: 'ModbusResponseMismatchError' });

  bridge.override = (request) => (request[7] === 1 ? coilResponse(request, [1, 0]) : null);
  await assert.rejects(service.readSingleCoil(0x0003), { name: 'ModbusResponseMismatchError' });
  assert.equal(service.getResponseStats().mismatches, 2);
});

test('correct answers pass unchanged and count no mismatch', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.values.set(0x0810, 1).set(0x0811, 0xFFF1).set(0x0812, 52);

  await service.readHoldingRegisters(0x0810, 3);
  await service.writeSingleRegister(0x0812, 53);
  await service.writeSingleCoil(0x0003, true);
  assert.equal(service.cache.get(0x0811), 0xFFF1);
  assert.equal(service.cache.get(0x0812), 53);
  assert.deepEqual(service.getResponseStats(), {
    mismatches: 0, lastMismatch: null, unconfirmed: 0, lastUnconfirmed: null,
  });
});

test('getResponseStats returns a copy', async (t) => {
  const { service, bridge } = await connected(t);
  bridge.override = (request) => registerResponse(request, FAST_ANSWER);
  await assert.rejects(service.readHoldingRegisters(0x0810, 3));

  const stats = service.getResponseStats();
  stats.lastMismatch.start = 0;
  assert.equal(service.getResponseStats().lastMismatch.start, 0x0810);
});

test('Aurora III: FC03 and FC04 answers with the wrong length are rejected', async (t) => {
  const { service, bridge } = await connected(t, Aurora3Transport);
  bridge.values.set(100, 5);
  bridge.override = (request) => registerResponse(request, [1, 2, 3, 4]);

  await assert.rejects(service.readHoldingRegisters(100, 2), { name: 'ModbusResponseMismatchError' });
  await assert.rejects(service.readInputRegisters(200, 1), { name: 'ModbusResponseMismatchError' });
  assert.equal(service.cache.has(100), false);
  assert.equal(service.getResponseStats().mismatches, 2);
  assert.equal(service.getResponseStats().lastMismatch.fc, 4);
});

test('Aurora III: a write with a different echo is rejected', async (t) => {
  const { service, bridge } = await connected(t, Aurora3Transport);
  bridge.override = (request) => (request[7] === 6 ? changedEcho(request, { value: 1 }) : null);

  bridge.values.set(300, 7);
  await service.readHoldingRegisters(300, 1);
  await assert.rejects(service.writeSingleRegister(300, 2), { name: 'ModbusResponseMismatchError' });
  assert.equal(service.cache.get(300), 7);
});
