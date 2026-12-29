/**
 * Tests for the Aurora I/II running status (R16): Running Status 1 (0x0000) bit 14 MACHINE_RUN
 * is not set by every firmware, so `running` falls back to the compressor frequency (0x0040).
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

const { Adlar2ModbusService } = require('../../.homeybuild/lib/modbus/protocol/adlar2-modbus-service');
const { STATUS_1_BITS } = require('../../.homeybuild/lib/modbus/protocol/adlar-modbus-registers');

function statusFor(status1, compressorFreq) {
  const service = new Adlar2ModbusService({ transport: { host: '127.0.0.1' } });
  const { cache } = service.tcp; // getRegisterCache() returns a copy on Aurora II
  cache.set(0x0000, status1);
  cache.set(0x0040, compressorFreq);
  return service.getSnapshot().status;
}

test('running follows MACHINE_RUN when the firmware sets it', () => {
  const status = statusFor(STATUS_1_BITS.MACHINE_RUN, 0);
  assert.strictEqual(status.running, true);
  assert.strictEqual(status.compressorOn, false);
});

test('running falls back to the compressor when MACHINE_RUN stays empty', () => {
  // Observed on 3-4 Nov: only bit 12 set while the compressor ran at 45 Hz.
  const status = statusFor(STATUS_1_BITS.CONST_TEMP_SHUTDOWN, 45);
  assert.strictEqual(status.running, true);
  assert.strictEqual(status.compressorOn, true);
});

test('running is false with MACHINE_RUN empty and the compressor off', () => {
  const status = statusFor(STATUS_1_BITS.CONST_TEMP_SHUTDOWN, 0);
  assert.strictEqual(status.running, false);
  assert.strictEqual(status.compressorOn, false);
});

test('defrosting still follows SYSTEM_DEFROST only', () => {
  assert.strictEqual(statusFor(0, 45).defrosting, false);
  assert.strictEqual(statusFor(STATUS_1_BITS.SYSTEM_DEFROST, 45).defrosting, true);
});

test('the heat output in the live monitoring table is 0 at standstill and while defrosting', () => {
  const heatOutput = (status1, compressorFreq) => {
    const service = new Adlar2ModbusService({ transport: { host: '127.0.0.1' } });
    const registers = {
      0x0000: status1, 0x0040: compressorFreq, 0x004F: 30, 0x0050: 35, 0x0058: 20,
    };
    for (const [address, value] of Object.entries(registers)) service.tcp.cache.set(Number(address), value);
    return service.getSnapshot().cop.thermalPowerKw;
  };
  assert.ok(Math.abs(heatOutput(0, 45) - 6.98) < 0.01);
  assert.strictEqual(heatOutput(0, 0), 0);
  assert.strictEqual(heatOutput(STATUS_1_BITS.SYSTEM_DEFROST, 45), 0);
});

test('an impossible heat output is left empty in the live monitoring table, together with the COP', () => {
  const copFor = (outlet) => {
    const service = new Adlar2ModbusService({ transport: { host: '127.0.0.1' } });
    const registers = {
      0x0040: 45, 0x004F: 30, 0x0050: outlet, 0x0058: 20, 0x005C: 16,
    };
    for (const [address, value] of Object.entries(registers)) service.tcp.cache.set(Number(address), value);
    return service.getSnapshot().cop;
  };
  const normal = copFor(35);
  assert.ok(Math.abs(normal.thermalPowerKw - 6.98) < 0.01);
  assert.strictEqual(normal.valid, true);
  const impossible = copFor(300);
  assert.strictEqual(impossible.thermalPowerKw, null);
  assert.strictEqual(impossible.valid, false);
  assert.match(impossible.reason, /40 kW/);
});

test('the live monitoring table shows no heat output for cold water, except in a mode that can cool', () => {
  const heatOutput = (mode) => {
    const service = new Adlar2ModbusService({ transport: { host: '127.0.0.1' } });
    const registers = {
      0x0000: 0, 0x0040: 45, 0x004F: 30, 0x0050: 28, 0x0058: 20, 0x0304: mode,
    };
    for (const [address, value] of Object.entries(registers)) service.tcp.cache.set(Number(address), value);
    return service.getSnapshot().cop.thermalPowerKw;
  };
  for (const heating of [1, 2, 3, 5, 7]) assert.strictEqual(heatOutput(heating), 0, String(heating));
  for (const cooling of [0, 4]) assert.ok(heatOutput(cooling) > 2.7, String(cooling));
});
