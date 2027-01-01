/* eslint-disable max-classes-per-file */

'use strict';

/**
 * A Homey that runs the compiled app and its real drivers and devices, without a Homey.
 *
 * As strict as Homey on the points that matter here: an unknown capability, setting or Flow card and a value of the
 * wrong type give an error (kept in `homey.sdkErrors`), and settings are saved only after onSettings() has returned.
 * `device.staleReads` lists every setting that was read during onSettings() while it still had its old value.
 * Timers of the app run ten times faster.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const net = require('node:net');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const BUILD = path.join(ROOT, '.homeybuild');
const SPEED = 10;

const sleep = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

class SimpleClass extends EventEmitter {
  constructor() {
    super();
    this.errors = [];
  }

  log() {}

  error(...args) {
    this.errors.push(args.map(String).join(' '));
  }
}

class App extends SimpleClass {}

class Driver extends SimpleClass {
  getDevices() {
    return this.devices;
  }
}

class Device extends SimpleClass {
  sdkError(message) {
    this.homey.sdkErrors.push(message);
    return new Error(message);
  }

  requireCapability(id) {
    if (!this.hasCapability(id)) throw this.sdkError(`Invalid Capability: ${id}`);
  }

  getName() {
    return 'Heat pump';
  }

  getData() {
    return this.saved.data;
  }

  getStoreValue(key) {
    const value = this.saved.store[key];
    return value === undefined ? null : structuredClone(value);
  }

  getStoreKeys() {
    return Object.keys(this.saved.store);
  }

  async setStoreValue(key, value) {
    this.saved.store[key] = value === undefined ? null : JSON.parse(JSON.stringify(value));
  }

  async unsetStoreValue(key) {
    delete this.saved.store[key];
  }

  noteStaleRead(key) {
    const saving = this.saving.getStore();
    if (saving?.active && key in saving.changes && saving.changes[key] !== this.saved.settings[key]) this.staleReads.add(key);
  }

  getSetting(key) {
    this.noteStaleRead(key);
    return this.saved.settings[key] ?? null;
  }

  getSettings() {
    return new Proxy({ ...this.saved.settings }, {
      get: (target, key) => {
        this.noteStaleRead(key);
        return target[key];
      },
    });
  }

  async setSettings(settings) {
    for (const key of Object.keys(settings)) {
      if (!(key in this.saved.settings)) throw this.sdkError(`Unknown setting: ${key}`);
      if (this.saving.getStore()?.active) this.staleReads.add(`setSettings: ${key}`);
    }
    Object.assign(this.saved.settings, settings);
  }

  /** The user saves the settings page: all changes in one call, stored only after onSettings() */
  async userSaves(changes) {
    const oldSettings = { ...this.saved.settings };
    const newSettings = { ...oldSettings, ...changes };
    const changedKeys = Object.keys(changes).filter((key) => changes[key] !== oldSettings[key]);
    const saving = { active: true, changes };
    try {
      return await this.saving.run(saving, () => this.onSettings({ oldSettings, newSettings, changedKeys }));
    } finally {
      saving.active = false;
      Object.assign(this.saved.settings, changes);
      await sleep(40); // what the app postpones until after saving
    }
  }

  getCapabilities() {
    return [...this.saved.capabilities];
  }

  hasCapability(id) {
    return this.saved.capabilities.includes(id);
  }

  getCapabilityValue(id) {
    return this.saved.values[id] ?? null;
  }

  async setCapabilityValue(id, value) {
    this.requireCapability(id);
    const { capabilities } = this.homey.manifest;
    const definition = capabilities[id] || capabilities[id.split('.')[0]];
    if (definition && value !== null) {
      const valid = {
        boolean: typeof value === 'boolean',
        number: typeof value === 'number' && Number.isFinite(value),
        string: typeof value === 'string',
        enum: (definition.values || []).some((option) => option.id === value),
      }[definition.type];
      if (!valid) throw this.sdkError(`Invalid value for ${id} (${definition.type}): ${value}`);
    }
    this.saved.values[id] = value;
  }

  async addCapability(id) {
    if (!this.hasCapability(id)) this.saved.capabilities.push(id);
  }

  async removeCapability(id) {
    this.requireCapability(id);
    this.saved.capabilities = this.saved.capabilities.filter((other) => other !== id);
    delete this.saved.values[id];
  }

  getCapabilityOptions(id) {
    this.requireCapability(id);
    return { ...this.saved.options[id] };
  }

  async setCapabilityOptions(id, options) {
    this.requireCapability(id);
    this.saved.options[id] = { ...options };
  }

  registerCapabilityListener(id, listener) {
    (this.capabilityListeners ??= new Map()).set(id, listener);
  }

  /** What the user can operate, from the manifest */
  operableTiles() {
    return this.getCapabilities().filter((id) => {
      const definition = this.homey.manifest.capabilities[id] || this.homey.manifest.capabilities[id.split('.')[0]];
      return this.saved.options[id]?.setable ?? definition?.setable ?? /^(target_temperature|onoff)/.test(id);
    });
  }

  /** The user operates a tile: without a listener Homey refuses it */
  async triggerCapabilityListener(id, value, options = {}) {
    this.requireCapability(id);
    const listener = this.capabilityListeners?.get(id);
    if (!listener) throw this.sdkError(`Capability ${id} is not setable`);
    await listener(value, options);
    this.saved.values[id] = value;
  }

  async setAvailable() {
    return undefined;
  }

  async setUnavailable() {
    return undefined;
  }

  async setWarning() {
    return undefined;
  }

  async unsetWarning() {
    return undefined;
  }
}

/** A heat pump on Modbus TCP; a register that is not in the map or written before is 0 */
function startModbusServer(registers) {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.on('data', (data) => {
      for (let at = 0; at + 12 <= data.length; at += 6 + data.readUInt16BE(at + 4)) {
        const code = data[at + 7];
        const bytes = code <= 2 ? Math.ceil(data.readUInt16BE(at + 10) / 8) : data.readUInt16BE(at + 10) * 2;
        const values = Buffer.alloc(bytes);
        const first = data.readUInt16BE(at + 8);
        if (code === 3 || code === 4) for (let i = 0; i < bytes / 2; i++) values.writeUInt16BE(registers.get(first + i) ?? 0, i * 2);
        if (code === 6) registers.set(first, data.readUInt16BE(at + 10));
        const body = code <= 4 ? Buffer.concat([Buffer.from([code, bytes]), values]) : data.subarray(at + 7, at + 12);
        const header = Buffer.from(data.subarray(at, at + 7));
        header.writeUInt16BE(body.length + 1, 4);
        socket.write(Buffer.concat([header, body]));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** A Tuya device that connects and stays silent */
class FakeTuya extends EventEmitter {
  async find() {
    return true;
  }

  async connect() {
    this.connected = true;
    this.emit('connected');
    return true;
  }

  isConnected() {
    return this.connected === true;
  }

  disconnect() {
    this.connected = false;
    this.emit('disconnected');
  }

  async get() {
    return { dps: {} };
  }

  async refresh() {
    return { dps: {} };
  }

  async set() {
    return { dps: {} };
  }
}

const FakeSdk = { App, Driver, Device };
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return FakeSdk;
  if (request === 'tuyapi') return FakeTuya;
  return originalLoad.call(this, request, parent, isMain);
};

function createHomey() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
  const texts = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'nl.json'), 'utf8'));
  const homey = Object.assign(new SimpleClass(), {
    manifest, version: '13.0.0', platform: 'local', platformVersion: 2, sdkErrors: [], timers: new Set(), allDrivers: {}, requests: [],
  });
  const cards = {};
  const card = (kind) => (id) => {
    const definition = manifest.flow[kind].find((other) => other.id === id);
    if (!definition) {
      homey.sdkErrors.push(`Invalid Flow Card ID: ${id}`);
      throw new Error(`Invalid Flow Card ID: ${id}`);
    }
    if (!cards[id]) {
      cards[id] = Object.assign(new EventEmitter(), {
        /** What Homey does when a Flow gets to this card: `run(args)` */
        registerRunListener(listener) {
          this.run = listener;
          return this;
        },
        registerArgumentAutocompleteListener() {
          return this;
        },
        getArgument() {
          return this;
        },
        getArgumentValues: async () => [],
        trigger: async () => {},
      });
    }
    return cards[id];
  };
  homey.flow = {
    getTriggerCard: card('triggers'), getDeviceTriggerCard: card('triggers'), getConditionCard: card('conditions'), getActionCard: card('actions'),
  };
  const timer = (start, stop, speed) => [
    (run, ms, ...args) => {
      const handle = start(run, Math.max(1, ms / speed), ...args);
      homey.timers.add(handle);
      return handle;
    },
    (handle) => {
      homey.timers.delete(handle);
      stop(handle);
    },
  ];
  [homey.setTimeout, homey.clearTimeout] = timer(setTimeout, clearTimeout, SPEED);
  [homey.setInterval, homey.clearInterval] = timer(setInterval, clearInterval, 1);
  homey.__ = (key, tokens = {}) => {
    const text = key.split('.').reduce((node, part) => node?.[part], texts);
    return typeof text === 'string' ? text.replace(/__(\w+)__/g, (match, name) => tokens[name] ?? match) : null;
  };
  homey.clock = { getTimezone: () => 'Europe/Amsterdam' };
  homey.i18n = { getLanguage: () => 'nl' };
  homey.notifications = { createNotification: async () => {} };
  homey.images = { createImage: async () => ({ setStream() {}, update: async () => {}, unregister: async () => {} }) };
  homey.cloud = { getLocalAddress: async () => '192.0.2.10:80' };
  homey.drivers = { getDriver: (id) => homey.allDrivers[id], getDrivers: () => homey.allDrivers };
  return homey;
}

const load = (file) => {
  const loaded = require(path.join(BUILD, file));
  return loaded.default || loaded;
};

function settingsOf(manifest, driverId) {
  const flat = (items) => items.flatMap((item) => (item.children ? flat(item.children) : [item]));
  return flat(manifest.drivers.find((driver) => driver.id === driverId).settings).filter((item) => item.id);
}

class FakeHomey {
  async start() {
    this.registers = new Map();
    this.server = await startModbusServer(this.registers);
    this.homey = createHomey();
    FakeSdk.manifest = this.homey.manifest;
    const { WeatherForecastService } = require(path.join(BUILD, 'lib/shared/services/weather-forecast-service'));
    WeatherForecastService.prototype.httpGet = async (url) => {
      this.homey.requests.push(url);
      return { hourly: { time: [new Date().toISOString()], temperature_2m: [5] } };
    };
    this.homey.app = Object.assign(new (load('app'))(), { homey: this.homey, manifest: this.homey.manifest });
    await this.homey.app.onInit();
    return this;
  }

  get driverIds() {
    return this.homey.manifest.drivers.map((driver) => driver.id);
  }

  settings(driverId) {
    return settingsOf(this.homey.manifest, driverId);
  }

  /** Start a device: newly paired, or with what `saved` holds, as after a restart of the app */
  async startDevice(driverId, saved) {
    const definition = this.homey.manifest.drivers.find((driver) => driver.id === driverId);
    if (!this.homey.allDrivers[driverId]) {
      const driver = Object.assign(new (load(`drivers/${driverId}/driver`))(), {
        homey: this.homey, id: driverId, manifest: definition, devices: [],
      });
      this.homey.allDrivers[driverId] = driver;
      await driver.onInit?.();
    }
    const driver = this.homey.allDrivers[driverId];
    const credentials = {
      device_id: 'test-id', local_key: '0123456789abcdef', ip_address: '127.0.0.1', protocol_version: '3.3',
    };
    const device = Object.assign(new (load(`drivers/${driverId}/device`))(), {
      homey: this.homey,
      driver,
      manifest: definition,
      saving: new AsyncLocalStorage(),
      staleReads: new Set(),
      saved: saved ? structuredClone(saved) : {
        data: { id: 'test-id' },
        store: { ...credentials },
        settings: {
          ...Object.fromEntries(this.settings(driverId).map((item) => [item.id, item.value])),
          ...credentials,
          modbus_host: '127.0.0.1',
          modbus_port: this.server.address().port,
          dashboard_port: 0,
        },
        capabilities: [...definition.capabilities],
        values: {},
        options: structuredClone(definition.capabilitiesOptions || {}),
      },
    });
    driver.devices.push(device);
    await device.onInit();
    if (!saved) await device.onAdded?.();
    await sleep(40);
    return device;
  }

  async stopDevice(device) {
    await device.onUninit();
    device.driver.devices.splice(device.driver.devices.indexOf(device), 1);
    return device.saved;
  }

  async stop() {
    for (const driver of Object.values(this.homey.allDrivers)) {
      for (const device of [...driver.devices]) await this.stopDevice(device);
    }
    await this.homey.app.onUninit?.();
    for (const handle of this.homey.timers) clearInterval(handle);
    this.server.close();
  }
}

module.exports = { FakeHomey, sleep };
