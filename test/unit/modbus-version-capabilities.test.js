/**
 * Firmware and protocol version (v3.19.0): they appear even when another block of the one-time poll group fails.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};

const { Adlar2ModbusService } = require('../../.homeybuild/lib/modbus/protocol/adlar2-modbus-service');
const ModbusDevice = require('../../.homeybuild/drivers/intelligent-heatpump-modbus/device');

Module._load = originalLoad;

const VERSIONS = ['adlar_firmware_mcu', 'adlar_protocol_version'];

function create() {
  const values = {};
  const quiet = () => {};
  const device = Object.assign(new ModbusDevice(), {
    homey: { flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) } },
    logger: {
      debug: quiet, info: quiet, warn: quiet, error: quiet,
    },
    getSettings: () => ({}),
    getSetting: () => null,
    hasCapability: (id) => VERSIONS.includes(id),
    getCapabilityValue: () => null,
    setCapabilityValue: async (id, value) => {
      values[id] = value;
    },
  });

  const service = new Adlar2ModbusService({ transport: { host: '127.0.0.1' } });
  service.on('error', quiet);
  service.on('data', (snapshot) => device.applyModbusSnapshot(snapshot));
  service.tcp._batchDelay = async () => {};

  // Registers read as 0, except the versions; `failing` holds the start addresses that time out.
  const poll = async (name, failing = []) => {
    service.tcp._fetchHoldingRegisters = async (start, count) => {
      if (failing.includes(start)) throw new Error('Timed out');
      return Array.from({ length: count }, (_, i) => ({ 0x0360: 433, 0x0363: 143 }[start + i] ?? 0));
    };
    service.tcp._isActive = () => false; // startPolling stores the groups without reading
    service.startPolling();
    service.tcp._isActive = () => true;
    const group = service.tcp._pollGroups.find((item) => item.name === name);
    await service.tcp._runPollGroup(group);
  };
  return { values, poll };
}

const EXPECTED = { adlar_firmware_mcu: 'v4.3.3', adlar_protocol_version: 'v1.4.3' };

test('the one-time poll group shows both versions', async () => {
  const { values, poll } = create();
  await poll('once');
  assert.deepEqual(values, EXPECTED);
});

test('both versions appear with the next medium poll when another one-time block failed', async () => {
  const { values, poll } = create();
  await poll('once', [0x0179, 0x0196]);
  assert.deepEqual(values, {});
  await poll('medium', [0x0179, 0x0196]);
  assert.deepEqual(values, EXPECTED);
});

test('unknown versions leave the sensors alone', async () => {
  const { values, poll } = create();
  await poll('medium', [0x0360]);
  assert.deepEqual(values, {});
});
