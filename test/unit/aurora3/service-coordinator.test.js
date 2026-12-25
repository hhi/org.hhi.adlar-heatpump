/**
 * Lifecycle tests for ServiceCoordinator destroy ordering (ADR-061).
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

const { ServiceCoordinator } = require('../../../.homeybuild/lib/aurora3/services/service-coordinator');

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function waitUntil(predicate) {
  for (let i = 0; i < 10; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('ADR-061: ServiceCoordinator.destroy awaits AdaptiveControlService.destroy', async () => {
  const gate = deferred();
  const calls = [];
  const coordinator = Object.create(ServiceCoordinator.prototype);
  coordinator.logger = () => {};
  coordinator.device = {
    homey: {
      clearTimeout: () => {},
    },
    removeListener: () => {},
  };
  coordinator.healthCheckInterval = null;
  coordinator._disconnectStatusTimer = null;
  coordinator._disconnectDailyResetTimer = null;
  coordinator._degradedSinceTimer = null;
  coordinator.serviceHealth = new Map();
  coordinator.isInitialized = true;
  coordinator.settingsManager = { destroy: () => calls.push('settings') };
  coordinator.capabilityHealth = { destroy: () => calls.push('capability') };
  coordinator.energyTracking = { destroy: () => calls.push('energy') };
  coordinator.flowCardManager = { destroy: () => calls.push('flowcard') };
  coordinator.buildingInsights = { destroy: async () => calls.push('insights') };
  coordinator.adaptiveControl = {
    saveEnergyOptimizerState: async () => calls.push('energy-state'),
    destroy: async () => {
      calls.push('adaptive-start');
      await gate.promise;
      calls.push('adaptive-done');
    },
  };
  coordinator.modbusConnection = { destroy: async () => calls.push('modbus') };

  let resolved = false;
  const destroyPromise = coordinator.destroy().then(() => {
    resolved = true;
  });
  await waitUntil(() => calls.includes('adaptive-start'));

  assert.strictEqual(resolved, false, 'destroy must not resolve before adaptive cleanup resolves');
  assert.strictEqual(calls.includes('modbus'), false, 'modbus cleanup must wait for adaptive cleanup');

  gate.resolve();
  await destroyPromise;

  assert.strictEqual(resolved, true);
  assert.ok(calls.indexOf('adaptive-done') < calls.indexOf('modbus'), 'modbus cleanup runs after adaptive cleanup');
});

test('poll timeout marks Homey connection visibly offline without socket disconnect', () => {
  let degradedTimeout;
  const capabilityWrites = [];
  const unavailableReasons = [];
  const availableCalls = [];
  const warningWrites = [];
  const appliedSnapshots = [];
  const connectionStates = [];
  const reconnectReasons = [];
  const coordinator = Object.create(ServiceCoordinator.prototype);

  coordinator.logger = () => {};
  coordinator._connectionQuality = 'online';
  coordinator._visibleConnectionConnected = true;
  coordinator._degradedSinceTimer = null;
  coordinator._lastDisconnectCountMs = 0;
  coordinator._consecutiveFastPollFailures = 0;
  coordinator._consecutiveSuperfastPollFailures = 0;
  coordinator._consecutiveNonFastRequiredFailures = 0;
  coordinator._structurallyUnsupportedFast = false;
  coordinator._errorCountByContext = new Map();
  coordinator.snapshotTrigger = { detect: () => {} };
  coordinator.capabilityHealth = { updateCapabilityHealth: () => {} };
  coordinator.energyTracking = {
    setConnectionState: async (connected) => {
      connectionStates.push(connected);
    },
    updateIntelligentPowerMeasurement: async () => {},
  };
  coordinator.adaptiveControl = { onConnectionRestored: () => {} };
  coordinator.device = {
    homey: {
      setTimeout: (fn) => {
        degradedTimeout = fn;
        return 'degraded-timeout';
      },
      clearTimeout: () => {},
    },
    hasCapability: () => true,
    getCapabilityValue: (capability) => (capability === 'adlar_daily_disconnect_count' ? 0 : null),
    setCapabilityValue: (capability, value) => {
      capabilityWrites.push([capability, value]);
      return Promise.resolve();
    },
    setWarning: (warning) => {
      warningWrites.push(warning);
      return Promise.resolve();
    },
    setAvailable: () => {
      availableCalls.push(true);
      return Promise.resolve();
    },
    setUnavailable: (reason) => {
      unavailableReasons.push(reason);
      return Promise.resolve();
    },
    applyModbusSnapshot: (snapshot) => {
      appliedSnapshots.push(snapshot);
    },
  };
  coordinator.modbusConnection = {
    forceReconnect: async (reason) => {
      reconnectReasons.push(reason);
    },
  };

  coordinator._setConnectionQuality('degraded');
  assert.strictEqual(typeof degradedTimeout, 'function', 'degraded timer is scheduled');

  degradedTimeout();

  assert.strictEqual(coordinator._connectionQuality, 'offline');
  assert.deepStrictEqual(
    capabilityWrites.find(([capability]) => capability === 'adlar_connection_active'),
    ['adlar_connection_active', false],
  );
  assert.ok(
    capabilityWrites.some(([capability, value]) => capability === 'adlar_connection_status' && String(value).includes('poll timeout')),
    'connection status includes poll timeout reason',
  );
  assert.deepStrictEqual(
    capabilityWrites.find(([capability]) => capability === 'adlar_daily_disconnect_count'),
    ['adlar_daily_disconnect_count', 1],
  );
  assert.deepStrictEqual(unavailableReasons, ['Modbus reageert niet op polling']);
  assert.deepStrictEqual(reconnectReasons, ['poll timeout']);

  coordinator._handleModbusData({
    sourcePollGroup: 'fast',
    sensors: {
      aanvoerTA: { value: 30 },
      retourTE1: { value: 27 },
    },
    power: {
      derivedPowerKw: 1.2,
    },
    control: {
      on: true,
    },
    status: {
      defrosting: false,
    },
  });

  assert.strictEqual(coordinator._connectionQuality, 'online');
  assert.ok(availableCalls.length >= 1, 'poll recovery must make the Homey device available again');
  assert.ok(warningWrites.includes(null), 'poll recovery clears the Modbus warning');
  assert.deepStrictEqual(
    capabilityWrites.filter(([capability]) => capability === 'adlar_connection_active').at(-1),
    ['adlar_connection_active', true],
  );
  assert.ok(
    capabilityWrites.some(([capability, value]) => capability === 'adlar_connection_status' && String(value).startsWith('Connected:')),
    'connection status is restored to Connected',
  );
  assert.strictEqual(appliedSnapshots.length, 1, 'snapshot is still forwarded after recovery');
  assert.deepStrictEqual(connectionStates, [true]);
});

test('TCP reconnect does not mark Homey visibly connected before a valid Modbus snapshot', () => {
  const capabilityWrites = [];
  const availableCalls = [];
  const connectionStates = [];
  const restoredCalls = [];
  const coordinator = Object.create(ServiceCoordinator.prototype);

  coordinator.logger = () => {};
  coordinator._connectionQuality = 'offline';
  coordinator._visibleConnectionConnected = false;
  coordinator._disconnectStatusTimer = null;
  coordinator._consecutiveFastPollFailures = 3;
  coordinator._consecutiveSuperfastPollFailures = 2;
  coordinator._consecutiveNonFastRequiredFailures = 1;
  coordinator._errorCountByContext = new Map([['poll:fast:block:0x0', 1]]);
  coordinator.serviceHealth = new Map();
  coordinator.device = {
    homey: {
      clearTimeout: () => {},
    },
    hasCapability: () => true,
    setCapabilityValue: (capability, value) => {
      capabilityWrites.push([capability, value]);
      return Promise.resolve();
    },
    setAvailable: () => {
      availableCalls.push(true);
      return Promise.resolve();
    },
  };
  coordinator.energyTracking = {
    setConnectionState: async (connected) => {
      connectionStates.push(connected);
    },
  };
  coordinator.adaptiveControl = {
    onConnectionRestored: () => restoredCalls.push(true),
  };

  coordinator._handleConnected();

  assert.strictEqual(coordinator._connectionQuality, 'offline');
  assert.strictEqual(coordinator._visibleConnectionConnected, false);
  assert.deepStrictEqual(capabilityWrites, []);
  assert.deepStrictEqual(availableCalls, []);
  assert.deepStrictEqual(connectionStates, []);
  assert.deepStrictEqual(restoredCalls, []);
  assert.strictEqual(coordinator._consecutiveFastPollFailures, 0);
  assert.strictEqual(coordinator._consecutiveSuperfastPollFailures, 0);
  assert.strictEqual(coordinator._consecutiveNonFastRequiredFailures, 0);
  assert.strictEqual(coordinator._errorCountByContext.size, 0);
});

test('medium snapshot updates capabilities and dashboard without touching fast-poll health', () => {
  const appliedSnapshots = [];
  const dashboardSnapshots = [];
  const healthUpdates = [];
  const coordinator = Object.create(ServiceCoordinator.prototype);
  coordinator.logger = () => {};
  coordinator._connectionQuality = 'degraded';
  coordinator._consecutiveFastPollFailures = 3;
  coordinator._consecutiveSuperfastPollFailures = 2;
  coordinator._lastSuccessfulFastPollAt = 1234;
  coordinator._lastErrorContext = null;
  coordinator.device = {
    applyModbusSnapshot: (snapshot) => appliedSnapshots.push(snapshot),
  };
  coordinator.snapshotTrigger = { detect: () => {} };
  coordinator.capabilityHealth = {
    updateCapabilityHealth: (capability, value) => healthUpdates.push([capability, value]),
  };
  coordinator.energyTracking = {
    updateIntelligentPowerMeasurement: () => assert.fail('energy tracking must not run on medium snapshots'),
  };
  coordinator.onSnapshot = (snapshot) => dashboardSnapshots.push(snapshot);

  coordinator._handleModbusData({ sourcePollGroup: 'medium', control: { on: false }, status: { activeFaults: [] } });

  assert.strictEqual(appliedSnapshots.length, 1);
  assert.strictEqual(dashboardSnapshots.length, 1);
  assert.deepStrictEqual(healthUpdates, [['onoff', false]]);
  assert.strictEqual(coordinator._connectionQuality, 'degraded');
  assert.strictEqual(coordinator._consecutiveFastPollFailures, 3);
  assert.strictEqual(coordinator._lastSuccessfulFastPollAt, 1234);
});

test('ADR-065 O17: heat pump curve is pending until the slow poll group has been read after a start', () => {
  const coordinator = Object.create(ServiceCoordinator.prototype);
  coordinator._curvePolled = false;
  coordinator._curveHeatingSetpoint = null;
  assert.strictEqual(coordinator._resolveHeatPumpCurve(), 'pending');

  // After the slow poll group: Reg 67, or null when the optional block is not supported
  coordinator._curvePolled = true;
  coordinator._curveHeatingSetpoint = 38;
  assert.strictEqual(coordinator._resolveHeatPumpCurve(), 38);
  coordinator._curveHeatingSetpoint = null;
  assert.strictEqual(coordinator._resolveHeatPumpCurve(), null);
});

test('ADR-065 O17: the slow poll group marks the heat pump curve as read, although it gives no snapshot', () => {
  const { Adlar3ModbusService } = require('../../../.homeybuild/lib/aurora3/protocol/adlar3-modbus-service');
  const service = new Adlar3ModbusService({ transport: { host: '127.0.0.1' } });
  service.getRegisterCache().set(67, 385); // Reg 67: climate curve output 38.5 °C

  const coordinator = Object.create(ServiceCoordinator.prototype);
  coordinator.logger = () => {};
  coordinator._curvePolled = false;
  coordinator._curveHeatingSetpoint = null;
  coordinator._connectionQuality = 'online';
  coordinator._consecutiveNonFastRequiredFailures = 0;
  coordinator.modbusConnection = { getSnapshot: () => service.getSnapshot() };
  const sources = [];
  service.on('data', (snapshot) => sources.push(snapshot.sourcePollGroup));
  service.on('poll-group-succeeded', (groupName) => coordinator._onPollGroupSucceeded(groupName));

  service.tcp.emit('poll-complete', 'fast');
  service.tcp.emit('poll-complete', 'medium');
  assert.strictEqual(coordinator._resolveHeatPumpCurve(), 'pending', 'not read before the slow group');

  service.tcp.emit('poll-complete', 'slow');
  assert.deepStrictEqual(sources, ['fast', 'medium'], 'the slow group gives no snapshot of its own');
  assert.strictEqual(coordinator._resolveHeatPumpCurve(), 38.5, 'Reg 67 after the slow group');
});

test('ADR-065 O17: without Reg 67 the slow poll group falls back to the app curve (null), not pending', () => {
  const coordinator = Object.create(ServiceCoordinator.prototype);
  coordinator.logger = () => {};
  coordinator._curvePolled = false;
  coordinator._curveHeatingSetpoint = null;
  coordinator._connectionQuality = 'online';
  coordinator._consecutiveNonFastRequiredFailures = 0;
  coordinator.modbusConnection = { getSnapshot: () => ({ control: { curveHeatingSetpointC: null } }) };

  coordinator._onPollGroupSucceeded('slow');
  assert.strictEqual(coordinator._resolveHeatPumpCurve(), null);
});
