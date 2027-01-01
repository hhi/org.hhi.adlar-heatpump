'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');

// Exercise the real TuyAPI handshake and socket callbacks without opening a network connection.
const sockets = [];
class TestSocket extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    sockets.push(this);
  }

  setTimeout(ms, callback) {
    this.timeoutMs = ms;
    if (callback) this.once('timeout', callback);
    return this;
  }

  connect() {
    return this;
  }

  destroy() {
    this.destroyed = true; return this;
  }

  write() {
    return true;
  }

  setKeepAlive() {
    return this;
  }
}

const tuyapiPath = require.resolve('tuyapi');
const originalLoad = Module._load;
function HomeyBase() {}
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return { Device: HomeyBase, Driver: HomeyBase, App: HomeyBase };
  if (request === 'net' && parent?.filename === tuyapiPath) return { Socket: TestSocket };
  return originalLoad.call(this, request, parent, isMain);
};
const Device = require('../../.homeybuild/drivers/intelligent-heat-pump/device');
const { TuyaConnectionService } = require('../../.homeybuild/lib/tuya/services/tuya-connection-service');
const { DeviceConstants } = require('../../.homeybuild/lib/tuya/constants');

Module._load = originalLoad;

const tick = () => new Promise((resolve) => setImmediate(resolve));

function makeDevice(t) {
  const firstSocket = sockets.length;
  const timers = new Set();
  const settingsWrites = [];
  const instance = Object.assign(Object.create(Device.prototype), {
    settingOrigins: { send() {} },
    getName: () => 'Test heat pump',
    hasCapability: () => false,
    getCapabilityValue: () => null,
    getStoreValue: () => null,
    setStoreValue: async () => {},
    setUnavailable: async () => {},
    setSettings: async (settings) => settingsWrites.push(settings),
    log: () => {},
    error: () => {},
    homey: {
      clock: { getTimezone: () => 'Europe/Amsterdam' },
      setTimeout: (callback, ms) => {
        const timer = { callback, ms };
        timers.add(timer);
        return timer;
      },
      clearTimeout: (timer) => timers.delete(timer),
      setInterval: () => null,
      clearInterval: () => {},
    },
  });
  const service = new TuyaConnectionService({ device: instance });
  instance.serviceCoordinator = { onSettings: async () => {}, getTuyaConnection: () => service };
  t.after(() => service.destroy());

  const config = (version) => ({
    id: 'test-device', key: '1234567890abcdef', ip: '127.0.0.1', version,
  });
  const save = (version, changedKeys, forceReconnect = false) => instance.onSettings({
    oldSettings: {},
    changedKeys,
    newSettings: {
      device_id: config(version).id,
      local_key: config(version).key,
      ip_address: config(version).ip,
      protocol_version: version,
      force_reconnect: forceReconnect,
    },
  });
  function runTimer(ms) {
    const timer = [...timers].reverse().find((candidate) => candidate.ms === ms);
    assert.ok(timer, `expected a Homey timer for ${ms} ms`);
    timers.delete(timer);
    timer.callback();
  }

  return {
    instance, service, save, runTimer, getSockets: () => sockets.slice(firstSocket), settingsWrites, timers,
  };
}

function completeConnection(service) {
  const client = service.getTuyaInstance();
  client.globalOptions.issueGetOnConnect = false;
  client.client.emit('connect');
}

test('one save switches protocol once and resets the reconnect checkbox', async (t) => {
  const {
    service, save, runTimer, getSockets, settingsWrites, timers,
  } = makeDevice(t);
  const saved = save('3.3', ['protocol_version', 'force_reconnect'], true);
  await tick();
  assert.equal(getSockets().length, 1);
  assert.deepEqual(settingsWrites, []);
  const deadline = [...timers].reverse().find((timer) => timer.ms === DeviceConstants.CONNECTION_ATTEMPT_TIMEOUT_MS);
  completeConnection(service);
  assert.match(await saved, /reconnected using protocol 3\.3/);
  assert.equal(timers.has(deadline), false);
  runTimer(DeviceConstants.SETTINGS_DEFER_DELAY_MS);
  assert.deepEqual(settingsWrites, [{ force_reconnect: false }]);
  assert.equal(getSockets().length, 1);
});

test('closing a 3.5 socket before negotiation gives a bounded settings failure', async (t) => {
  const {
    service, save, runTimer, getSockets, settingsWrites,
  } = makeDevice(t);
  const saved = save('3.5', ['protocol_version', 'force_reconnect'], true);
  await tick();
  const [socket] = getSockets();
  const retired = service.getTuyaInstance();
  socket.emit('connect');
  assert.equal(socket.timeoutMs, 0, 'TuyAPI stops its own deadline at TCP connect');
  socket.emit('close');
  runTimer(DeviceConstants.CONNECTION_ATTEMPT_TIMEOUT_MS);
  assert.match(await saved, /timed out during discovery or session negotiation/);
  assert.equal(socket.destroyed, true);
  assert.equal(service.getTuyaInstance(), null);
  assert.doesNotThrow(() => socket.emit('error', new Error('late socket error')));
  assert.doesNotThrow(() => retired.emit('error', new Error('late TuyAPI error')));
  await assert.rejects(retired.connect(), /connection attempt cancelled/);
  runTimer(DeviceConstants.SETTINGS_DEFER_DELAY_MS);
  assert.deepEqual(settingsWrites, [{ force_reconnect: false }]);
});

test('rapid saves use only the last queued protocol and manual recovery joins it', async (t) => {
  const {
    instance, service, save, runTimer, getSockets,
  } = makeDevice(t);
  const initial = save('3.5', ['protocol_version']);
  await tick();
  const [first] = getSockets();
  const manual = save('3.5', ['force_reconnect'], true);
  const intermediate = save('3.4', ['protocol_version']);
  const final = save('3.3', ['protocol_version']);
  await tick();
  // A scheduled retry that is already firing must not take over a settings change.
  await service.attemptReconnectionWithRecovery();
  await assert.rejects(instance.sendTuyaCommand(1, true), /Device not connected/);
  assert.equal(first.destroyed, false);
  assert.equal(getSockets().length, 1);
  runTimer(DeviceConstants.CONNECTION_ATTEMPT_TIMEOUT_MS);
  await tick();
  assert.equal(first.destroyed, true);
  assert.equal(getSockets().length, 2);
  assert.equal(service.getTuyaInstance().device.version, '3.3');
  completeConnection(service);
  assert.match(await initial, /newer connection setting/);
  assert.match(await intermediate, /newer connection setting/);
  assert.match(await final, /reconnected using protocol 3\.3/);
  assert.match(await manual, /device reconnected/);
  first.emit('error', new Error('late socket error'));
  assert.equal(service.getConnectionStatus().isConnected, true);
});

test('destroy cancels a pending session and clears the Homey deadline', async (t) => {
  const {
    service, save, getSockets, timers,
  } = makeDevice(t);
  const saved = save('3.5', ['protocol_version']);
  await tick();
  const [socket] = getSockets();
  service.destroy();
  assert.match(await saved, /connection service has stopped/);
  assert.equal(socket.destroyed, true);
  assert.equal(timers.size, 0);
});
