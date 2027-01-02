/**
 * Regressietests voor de zombie-detectie en incidentadministratie in TuyaConnectionService.
 *
 * Bewaakt de reparaties uit ADR-003 Fase 0 tegen de ECHTE implementatie in
 * .homeybuild — niet tegen een nagebouwd model:
 *
 *   F0-2  waitForDataEvent() vergelijkt een timestamp die vóór de request is
 *         vastgelegd, zodat een data-event dat TuyAPI synchroon uitzendt vóór
 *         het resolven van get() (tuyapi r. 885 vs. r. 921) meetelt.
 *   F0-3  De dp-refresh-handler werkt dezelfde velden bij als de data-handler.
 *   F0-4  Een TuyAPI-instance wordt na disconnect nooit hergebruikt, ook niet
 *         wanneer isConnected al false is.
 *   REV   Een incident wordt ook afgesloten wanneer de verbinding zichzelf herstelt
 *         zonder door attemptReconnectionWithRecovery() heen te lopen. Blijft het open,
 *         dan bevriest de detector-telemetrie en wordt de volgende uitvalmelding
 *         permanent onderdrukt.
 *   WEK   Wekken is alleen opvragen: de app schrijft nooit uit zichzelf naar de warmtepomp.
 *   START Mislukt de eerste verbinding na het starten, dan blijft de app het proberen.
 *
 * Draait de fix terug, dan falen deze tests.
 */

'use strict';

const { afterEach, test, describe } = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

// De service importeert 'homey' alleen voor types; stub het zodat require slaagt.
const originalLoad = Module._load;
let createTuya = null; // een test die de service zelf verbindingen laat maken, zet hier zijn nep-TuyAPI
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  if (request === 'tuyapi') {
    return function TuyAPI(options) {
      return createTuya(options);
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const {
  TuyaConnectionService,
} = require('../../.homeybuild/lib/tuya/services/tuya-connection-service');
const { DeviceConstants } = require('../../.homeybuild/lib/tuya/constants');

const WINDOW_MS = 400;

/** Minimale Homey.Device-dubbel: alleen wat de service daadwerkelijk aanraakt. */
function makeDevice({ capabilities = [] } = {}) {
  const written = new Map();
  return {
    written,
    getName: () => 'Test heatpump',
    getCapabilityValue: () => false,
    hasCapability: (id) => capabilities.includes(id),
    setCapabilityValue: async (id, value) => {
      written.set(id, value);
    },
    setStoreValue: async () => undefined,
    getStoreValue: async () => undefined,
    homey: {
      clock: { getTimezone: () => 'Europe/Amsterdam' },
      // unref: de service plant een persist-timer van 60s die het testproces
      // anders openhoudt. Intervallen blijven wel ref'd — waitForDataEvent
      // heeft er een nodig zolang het wacht.
      setTimeout: (fn, ms) => {
        const timer = setTimeout(fn, ms);
        if (typeof timer.unref === 'function') timer.unref();
        return timer;
      },
      clearTimeout: (t) => clearTimeout(t),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (t) => clearInterval(t),
    },
  };
}

/**
 * Nep-TuyAPI die de volgorde van tuyapi nabootst: het event wordt synchroon
 * uitgezonden en pas daarna resolvet de request-promise.
 */
class FakeTuya extends EventEmitter {
  constructor({ mode = 'data' } = {}) {
    super();
    this.mode = mode;
    this.disconnectCalls = 0;
    this.requests = [];
  }

  async find() {
    this.requests.push('find');
  }

  async connect() {
    this.requests.push('connect');
  }

  async set(options) {
    this.requests.push(['set', options]);
    this.emit('data', { dps: { 1: true } });
  }

  async get() {
    this.requests.push('get');
    if (this.mode === 'data' || this.mode === 'dp-refresh') {
      this.emit(this.mode === 'data' ? 'data' : 'dp-refresh', { dps: { 1: true } });
    }
    return { dps: { 1: true } };
  }

  async disconnect() {
    this.disconnectCalls += 1;
  }
}

function makeService(tuya, deviceOptions) {
  const device = makeDevice(deviceOptions);
  const service = new TuyaConnectionService({ device, logger: () => {} });
  service.testDevice = device;
  if (tuya) {
    service.tuya = tuya;
    service.setupTuyaEventHandlers();
  }
  return service;
}

describe('F0-2 — waitForDataEvent meet het juiste venster', () => {
  test('de methode accepteert een referentie-timestamp', () => {
    // De vlag-gebaseerde implementatie van vóór F0-2 nam één argument.
    // Faalt deze assertie, dan is de fix teruggedraaid.
    assert.strictEqual(
      TuyaConnectionService.prototype.waitForDataEvent.length, 2,
      'waitForDataEvent(timeoutMs, previousDataEventTime) verwacht twee argumenten',
    );
  });

  test('een data-event tijdens get() telt mee', async () => {
    const tuya = new FakeTuya({ mode: 'data' });
    const service = makeService(tuya);

    const previous = service.lastDataEventReceived; // venster opent hier
    await tuya.get({ schema: true }); // event is nu al gepasseerd

    const fresh = await service.waitForDataEvent(WINDOW_MS, previous);

    assert.strictEqual(fresh, true, 'het event vóór de resolve moet meetellen');
    assert.ok(service.lastDataEventReceived > previous);
  });

  test('geen enkel event binnen het venster levert false', async () => {
    const tuya = new FakeTuya({ mode: 'silent' });
    const service = makeService(tuya);

    const previous = service.lastDataEventReceived;
    await tuya.get({ schema: true });

    const fresh = await service.waitForDataEvent(WINDOW_MS, previous);

    assert.strictEqual(fresh, false);
  });

  test('een event ná het openen van het venster telt ook mee', async () => {
    const tuya = new FakeTuya({ mode: 'silent' });
    const service = makeService(tuya);

    const previous = service.lastDataEventReceived;
    setTimeout(() => tuya.emit('data', { dps: { 1: true } }), 120);

    const fresh = await service.waitForDataEvent(WINDOW_MS, previous);

    assert.strictEqual(fresh, true);
  });
});

describe('F0-3 — dp-refresh telt als geldig dataverkeer', () => {
  test('dp-refresh werkt dezelfde velden bij als data', async () => {
    const tuya = new FakeTuya({ mode: 'dp-refresh' });
    const service = makeService(tuya);
    service.zombieRecoveryAttempts = 2;

    const previous = service.lastDataEventReceived;
    await tuya.get({ schema: true });

    assert.ok(service.lastDataEventReceived > previous, 'lastDataEventReceived moet vooruit');
    assert.ok(service.lastDataEventTime > 0, 'lastDataEventTime moet vooruit');
    assert.strictEqual(service.zombieRecoveryAttempts, 0, 'de zombie-teller moet resetten');
  });

  test('een dp-refresh-antwoord levert een verse probe op', async () => {
    const tuya = new FakeTuya({ mode: 'dp-refresh' });
    const service = makeService(tuya);

    const previous = service.lastDataEventReceived;
    await tuya.get({ schema: true });

    const fresh = await service.waitForDataEvent(WINDOW_MS, previous);

    assert.strictEqual(fresh, true, 'dps-1-loze antwoorden mogen niet als stilte gelden');
  });
});

describe('F0-4 — de TuyAPI-instance wordt nooit hergebruikt', () => {
  test('disconnect ruimt op, ook wanneer isConnected al false is', async () => {
    const tuya = new FakeTuya({ mode: 'data' });
    const service = makeService(tuya);
    service.isConnected = false; // het Layer 0-herstelpad

    await service.disconnect();

    assert.strictEqual(service.tuya, null, 'de instance moet losgelaten worden');
    assert.strictEqual(tuya.disconnectCalls, 1, 'de socket moet gesloten worden');
    assert.strictEqual(tuya.listenerCount('data'), 0, 'listeners moeten verwijderd zijn');
  });

  test('een losgelaten instance ontvangt geen events meer', async () => {
    const tuya = new FakeTuya({ mode: 'data' });
    const service = makeService(tuya);

    await service.disconnect();
    const previous = service.lastDataEventReceived;
    tuya.emit('data', { dps: { 1: true } });

    assert.strictEqual(service.lastDataEventReceived, previous);
  });
});

describe('WEK — een warmtepomp wekken verandert haar stand niet', () => {
  test('opnieuw verbinden na herhaald mislukken vraagt waarden op en schrijft niets', async () => {
    const tuya = new FakeTuya({ mode: 'data' });
    const service = makeService(tuya);
    service.hasEverConnected = true;
    service.passiveReconnectionAttempts = DeviceConstants.WAKE_UP_ATTEMPT_THRESHOLD - 1;

    await service.establishConnection();

    assert.deepStrictEqual(tuya.requests, ['get', 'find', 'connect']);
    assert.strictEqual(service.isConnected, true);
  });

  test('ook tijdens een lange uitval wordt er niets geschreven', async () => {
    const tuya = new FakeTuya({ mode: 'data' });
    const service = makeService(tuya);
    service.outageStartTime = Date.now() - DeviceConstants.HEARTBEAT_DISCONNECTED_DELAY_MS;

    await service.performHeartbeat();

    assert.deepStrictEqual(tuya.requests, ['get']);
  });

  for (const answersAgain of [true, false]) {
    test(`een stille verbinding krijgt een tweede vraag; ${answersAgain ? 'een antwoord houdt haar open' : 'zonder antwoord volgt opnieuw verbinden'}`, async () => {
      const timeout = DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS;
      DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS = 150;
      const tuya = new FakeTuya({ mode: 'silent' });
      const service = makeService(tuya);
      service.isConnected = true;
      service.lastDataEventTime = 0;
      let reconnects = 0;
      service.forceReconnect = async () => {
        reconnects += 1;
      };
      const { get } = tuya;
      tuya.get = () => {
        if (answersAgain && tuya.requests.length === 1) tuya.mode = 'data';
        return get.call(tuya);
      };

      try {
        await service.performHeartbeat();
      } finally {
        DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS = timeout;
      }

      assert.deepStrictEqual(tuya.requests, ['get', 'get']);
      assert.strictEqual(reconnects, answersAgain ? 0 : 1);
    });
  }
});

describe('START — een mislukte eerste verbinding is niet de laatste', () => {
  const CONFIG = {
    id: 'id', key: '0123456789abcdef', ip: '192.0.2.1', version: '3.3',
  };
  const { RECONNECTION_INTERVAL_MS } = DeviceConstants;
  let started = null;

  /** Service die zelf verbindt, zonder wachttijden; `fails(n)` zegt of verbinding n mislukt. */
  function makeStartingService(fails) {
    const made = [];
    createTuya = () => {
      const tuya = new FakeTuya({ mode: 'data' });
      const attempt = made.push(tuya);
      tuya.connect = async () => {
        if (fails(attempt)) throw new Error('connect EHOSTUNREACH');
      };
      return tuya;
    };
    DeviceConstants.RECONNECTION_INTERVAL_MS = 5;
    const service = makeService(null);
    service.waitForConnection = async (ms, work) => work?.();
    started = service;
    return { service, made };
  }

  async function until(condition) {
    for (let i = 0; i < 200 && !condition(); i += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
    assert.ok(condition(), 'voorwaarde niet bereikt');
  }

  function assertMonitored(service) {
    assert.ok(service.heartbeatInterval, 'laag 1 en 2 lopen');
    assert.ok(service.dpsRefreshInterval, 'de verversing loopt');
    assert.ok(service.reconnectInterval, 'laag 3 loopt');
  }

  afterEach(async () => {
    await started.destroy();
    createTuya = null;
    DeviceConstants.RECONNECTION_INTERVAL_MS = RECONNECTION_INTERVAL_MS;
  });

  test('de app verbindt alsnog, met alle bewaking', async () => {
    const { service, made } = makeStartingService((attempt) => attempt <= 3);

    await assert.rejects(service.initialize(CONFIG));
    await until(() => service.isConnected);

    assert.strictEqual(made.length, 4);
    await until(() => service.reconnectInterval);
    assertMonitored(service);
  });

  for (const [name, action] of [
    ['nieuwe inloggegevens', (service) => service.reinitialize(CONFIG)],
    ['handmatig opnieuw verbinden', (service) => service.forceReconnect()],
  ]) {
    test(`mislukt ${name}, dan verbindt de app alsnog met alle bewaking`, async () => {
      const { service } = makeStartingService((attempt) => attempt === 2);
      await service.initialize(CONFIG);

      await assert.rejects(action(service));
      await until(() => service.isConnected);

      assertMonitored(service);
    });
  }

  test('is de app intussen gestopt, dan volgt er geen nieuwe poging', async () => {
    const { service, made } = makeStartingService(() => true);
    service.waitForConnection = async () => {
      await service.destroy();
      throw new Error('Tuya connection service has stopped');
    };

    await assert.rejects(service.initialize(CONFIG));

    assert.strictEqual(made.length, 1);
    assert.strictEqual(service.reconnectInterval, null);
    assert.strictEqual(service.heartbeatInterval, null);
    assert.strictEqual(service.dpsRefreshInterval, null);
  });
});

describe('Incidentadministratie — een hersteld incident wordt afgesloten', () => {
  test('een spontaan herstel sluit het incident, ook via de vroege return', async () => {
    const service = makeService(new FakeTuya({ mode: 'data' }));

    // Layer 0 detecteert en opent een incident.
    service.recordDetector('layer0', true);
    service.outageStartTime = Date.now() - 60_000;
    service.outageNotificationSent = false;

    assert.notStrictEqual(service.telemetryIncidentDetector, null, 'incident moet openstaan');

    // TuyAPI heeft zichzelf herverbonden vóórdat de hersteltimer afging.
    service.isConnected = true;
    await service.attemptReconnectionWithRecovery();

    assert.strictEqual(service.telemetryIncidentDetector, null, 'incident moet gesloten zijn');
    assert.strictEqual(service.outageStartTime, 0, 'outage-tracking moet gereset zijn');
    assert.strictEqual(service.outageNotificationSent, false);
  });

  test('na het herstel worden nieuwe detecties weer geteld', async () => {
    const service = makeService(new FakeTuya({ mode: 'data' }));

    service.recordDetector('layer0', true);
    service.isConnected = true;
    await service.attemptReconnectionWithRecovery();

    const before = service.getTelemetryDay().detectors.layer1;
    service.recordDetector('layer1', true);

    assert.strictEqual(
      service.getTelemetryDay().detectors.layer1, before + 1,
      'recordDetector mag niet stil blijven na een eerder incident',
    );
  });

  test('een gedetecteerde requestfout telt niet als zombie', () => {
    const service = makeService(new FakeTuya({ mode: 'data' }));
    const day = service.getTelemetryDay();
    const beforeZombie = day.disconnectsZombie;
    const beforeDetector = day.detectors.layer1;

    service.recordDetector('layer1', false); // get()/set() gaven een timeout

    assert.strictEqual(service.getTelemetryDay().detectors.layer1, beforeDetector + 1,
      'de detector telt wel');
    assert.strictEqual(service.getTelemetryDay().disconnectsZombie, beforeZombie,
      'disconnectsZombie mag niet oplopen bij een gedetecteerde requestfout');
  });
});

describe('Meetbaarheid — de zombie-teller landt in een capability', () => {
  test('een heartbeat-detectie hoogt adlar_zombie_detections_daily op', async () => {
    const service = makeService(new FakeTuya({ mode: 'data' }), {
      capabilities: ['adlar_zombie_detections_daily', 'adlar_connection_diagnostics'],
    });

    service.recordDetector('layer1', true);
    await new Promise((resolve) => setTimeout(resolve, 20)); // flush is fire-and-forget

    assert.strictEqual(service.testDevice.written.get('adlar_zombie_detections_daily'), 1);

    const raw = service.testDevice.written.get('adlar_connection_diagnostics');
    assert.strictEqual(typeof raw, 'string', 'de telemetrie moet als JSON worden weggeschreven');
    assert.ok(JSON.parse(raw).days.length >= 1);
  });

  test('zonder de capabilities gebeurt er niets', async () => {
    const service = makeService(new FakeTuya({ mode: 'data' })); // geen capabilities

    service.recordDetector('layer1', true);
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.strictEqual(service.testDevice.written.size, 0);
  });
});

describe('Publieke verbindingsstatus — alleen aanhoudende uitval', () => {
  function publicService() {
    const tuya = new FakeTuya();
    const service = makeService(tuya);
    const events = [];
    const timers = new Map();
    let timerId = 0;
    const device = service.testDevice;
    device.setCapabilityValue = async (id, value) => {
      if (id === 'adlar_connection_active') events.push(value);
    };
    device.setAvailable = async () => {
      events.push('available');
    };
    device.setUnavailable = async () => {
      events.push('unavailable');
    };
    device.homey.notifications = {
      createNotification: async ({ excerpt }) => {
        events.push(excerpt);
      },
    };
    device.homey.setTimeout = (fn) => {
      timers.set(++timerId, fn); return timerId;
    };
    device.homey.clearTimeout = (id) => timers.delete(id);
    service.publicConnected = true;
    service.publicAvailabilityApplied = true;
    service.currentStatus = 'connected';
    const check = async () => {
      const id = service.publicOutageTimer;
      const callback = timers.get(id);
      timers.delete(id);
      callback();
      await service.publicStatusWrites;
    };
    return {
      service, tuya, events, timers, check,
    };
  }

  test('korte uitval en herstel bij poging 3 blijven stil', async () => {
    const { service, tuya, events } = publicService();
    await service.updateStatusTimestamp('disconnected');
    service.publicRecoveryAttempts = 3;
    await service.updateStatusTimestamp('connected');
    tuya.emit('data', { dps: { 1: true } });
    await service.publicStatusWrites;
    assert.deepStrictEqual(events, []);
    assert.strictEqual(service.publicOutageTimer, null);
  });

  test('15 minuten alleen is onvoldoende; minstens drie pogingen vereist', async () => {
    const { service, events, check } = publicService();
    await service.updateStatusTimestamp('error');
    service.publicOutageStartedAt = Date.now() - 16 * 60 * 1000;
    service.publicRecoveryAttempts = 2;
    await check();
    assert.deepStrictEqual(events, []);
    service.publicRecoveryAttempts = 3;
    await check();
    assert.strictEqual(events[0], false);
    assert.strictEqual(events[1], 'unavailable');
    assert.strictEqual(events.length, 3);
    await check();
    assert.strictEqual(events.length, 3, 'geen dubbele melding');
  });

  test('drie pogingen voor de tijdgrens geven geen melding', async () => {
    const { service, events, check } = publicService();
    await service.updateStatusTimestamp('disconnected');
    service.publicRecoveryAttempts = 3;
    await check();
    assert.deepStrictEqual(events, []);
  });

  test('socketstatus, heartbeat en lege data beëindigen een gemelde uitval niet', async () => {
    const {
      service, tuya, events, check,
    } = publicService();
    await service.updateStatusTimestamp('disconnected');
    service.publicOutageStartedAt = Date.now() - 16 * 60 * 1000;
    service.publicRecoveryAttempts = 3;
    await check();
    await service.updateStatusTimestamp('connected');
    await service.notifyRecoveryAndCompleteOutage();
    tuya.emit('heartbeat');
    tuya.emit('data', { dps: {} });
    await service.publicStatusWrites;
    assert.strictEqual(events.length, 3);
    tuya.emit('dp-refresh', { dps: { 1: true } });
    await service.publicStatusWrites;
    assert.strictEqual(events[3], true);
    assert.strictEqual(events[4], 'available');
    assert.match(events[5], /Verbinding Hersteld/);
    tuya.emit('data', { dps: { 1: true } });
    await service.publicStatusWrites;
    assert.strictEqual(events.length, 6);
  });

  test('herstel annuleert een nog niet gepubliceerde disconnect', async () => {
    const { service, tuya, events } = publicService();
    await service.updateStatusTimestamp('disconnected');
    service.publishPublicConnection(false);
    tuya.emit('data', { dps: { 1: true } });
    await service.publicStatusWrites;
    assert.deepStrictEqual(events, []);
  });

  test('verbindingspogingen worden geteld en gegevensherstel begint een nieuw incident', async () => {
    const { service, tuya } = publicService();
    service.tuya = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await assert.rejects(service.connectTuya(), /config not initialized/);
    }
    assert.strictEqual(service.publicRecoveryAttempts, 3);
    tuya.emit('data', { dps: { 1: true } });
    await service.publicStatusWrites;
    assert.strictEqual(service.publicRecoveryAttempts, 0);
    assert.strictEqual(service.publicOutageStartedAt, 0);
    await assert.rejects(service.connectTuya(), /config not initialized/);
    assert.strictEqual(service.publicRecoveryAttempts, 1);
  });

  test('een opgeslagen offline-status onderdrukt een nieuwe storingsmelding niet', async () => {
    const { service, events, check } = publicService();
    service.publicConnected = false;
    await service.updateStatusTimestamp('disconnected');
    service.publicOutageStartedAt = Date.now() - 16 * 60 * 1000;
    service.publicRecoveryAttempts = 3;
    await check();
    assert.deepStrictEqual(events.slice(0, 1), ['unavailable']);
    assert.match(events[1], /Extended Device Outage/);
  });

  test('destroy ruimt de timer op en blokkeert late publicaties', async () => {
    const { service, events, timers } = publicService();
    await service.updateStatusTimestamp('disconnected');
    const timer = service.publicOutageTimer;
    service.publishPublicConnection(false);
    service.destroy();
    await service.publicStatusWrites;
    assert.strictEqual(timers.has(timer), false);
    assert.deepStrictEqual(events, []);
  });
});
