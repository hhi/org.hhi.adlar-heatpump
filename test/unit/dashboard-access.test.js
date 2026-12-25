/**
 * Live monitoring protection: every write route of the three dashboards needs the access code of the device,
 * refuses pages of other websites and refuses large requests. Viewing stays open.
 */

/* eslint-disable mocha/handle-done-callback */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const access = require('../../.homeybuild/lib/shared/dashboard-access');
const { DashboardService: ModbusDashboard } = require('../../.homeybuild/lib/modbus/services/dashboard-service');
const { DashboardService: Aurora3Dashboard } = require('../../.homeybuild/lib/aurora3/services/dashboard-service');
const { TuyaDashboardService } = require('../../.homeybuild/lib/tuya/services/dashboard-service');
const { buildLiveOperationWidgetState } = require('../../.homeybuild/lib/tuya/services/widget-state-service');

const appDir = path.resolve(__dirname, '../..');
const CODE = 'ABCD-2345';

/** Sends exactly the given headers; fetch would add or refuse some of them. */
function send(port, route, { method = 'POST', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: route, method, headers,
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch { /* a page */ }
        resolve({ status: res.statusCode, headers: res.headers, json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
const JSON_TYPE = { 'Content-Type': 'application/json' };
const WITH_CODE = { ...JSON_TYPE, 'X-Adlar-Access-Code': CODE };

function modbusLike(Dashboard, publicDir) {
  return async () => {
    const service = new Dashboard({
      appDir, publicDir, port: 0, logger: () => {},
    });
    const state = { code: CODE, writes: [] };
    const record = async (...args) => {
      state.writes.push(args);
    };
    service.setAccessCodeCallback(() => state.code);
    service.setWriteRegisterCallback(record);
    service.setWriteExpertCallback(record);
    service.setDiyHeatingCurveCallback?.(record);
    service.setCapabilityTriggerCallback?.(record);
    service.setReadRegisterCallback(async () => 21);
    await service.start();
    return { state, port: service.listeningPort, stop: () => service.destroy() };
  };
}

async function tuya() {
  const service = new TuyaDashboardService({ appDir, timers: { setTimeout }, logger: () => {} });
  const state = { code: CODE, writes: [] };
  const values = { target_temperature: 35, onoff: true };
  const reader = { getName: () => 'Tuya', hasCapability: (id) => id in values, getCapabilityValue: (id) => values[id] };
  const device = service.register('a', {
    name: () => 'Tuya',
    values: () => values,
    options: () => ({}),
    adaptiveEnabled: () => false,
    accessCode: () => state.code,
    snapshot: () => buildLiveOperationWidgetState({ device: reader, connected: true, lastDataAt: Date.now() }),
    write: async (...args) => {
      state.writes.push(args);
      // The matching value finishes the command, so the next one is accepted
      device.receive({ 4: args[1] });
    },
  });
  await service.start(0);
  return { state, port: service.listeningPort, stop: () => service.destroy() };
}

const EXPERT = ['/api/expert/write', { address: 0x0314, rawValue: 18, isCoil: false }];
const DASHBOARDS = {
  modbus: {
    open: modbusLike(ModbusDashboard),
    writes: [EXPERT, ['/api/write', { key: 'tempSetHeating', value: 35 }], ['/api/set-diy-curve', { slope: -0.5, intercept: 55 }]],
    page: '/interactive',
  },
  aurora3: {
    open: modbusLike(Aurora3Dashboard, path.join(appDir, 'public', 'aurora3')),
    writes: [EXPERT, ['/api/write', { key: 'zone1HeatingSetTemp', value: 35 }], ['/api/control', { capability: 'onoff', value: true }]],
    page: '/interactive',
  },
  tuya: {
    open: tuya,
    writes: [['/api/devices/a/commands', { capability: 'target_temperature', value: 40 }]],
    page: '/interactive',
  },
};

for (const [name, { open, writes, page }] of Object.entries(DASHBOARDS)) {
  test(`${name}: every write route needs the access code; viewing does not`, async () => {
    const dashboard = await open();
    try {
      for (const [route, body] of writes) {
        const payload = JSON.stringify(body);
        const missing = await send(dashboard.port, route, { headers: JSON_TYPE, body: payload });
        assert.equal(missing.status, 401, `${route} without code`);
        assert.equal(missing.json.code, 'access_code_required');
        assert.ok(missing.json.prompt.title);
        const wrong = await send(dashboard.port, route, { headers: { ...JSON_TYPE, 'X-Adlar-Access-Code': 'ZZZZ-2345' }, body: payload });
        assert.equal(wrong.status, 401, `${route} with a wrong code`);
        assert.equal(wrong.json.code, 'access_code_invalid');
        assert.equal(dashboard.state.writes.length, 0, `${route} wrote without the code`);
        const right = await send(dashboard.port, route, { headers: WITH_CODE, body: payload });
        assert.ok([200, 202].includes(right.status), `${route} with the code: ${right.status} ${JSON.stringify(right.json)}`);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(dashboard.state.writes.length, 1, `${route} did not write with the code`);
        dashboard.state.writes.length = 0;
      }
      const view = await send(dashboard.port, page, { method: 'GET' });
      assert.equal(view.status, 200);
      const script = await send(dashboard.port, '/access-code.js', { method: 'GET' });
      assert.equal(script.status, 200);
      assert.match(script.headers['content-type'], /^text\/javascript/);
      if (name !== 'tuya') {
        for (const file of ['/edited-fields.js', '/response-stats.js']) {
          assert.equal((await send(dashboard.port, file, { method: 'GET' })).status, 200, file);
        }
      }
    } finally {
      await dashboard.stop();
    }
  });

  test(`${name}: pages of other websites are refused, also with the right code`, async () => {
    const dashboard = await open();
    const [[route, body]] = writes;
    const payload = JSON.stringify(body);
    try {
      for (const origin of ['https://elsewhere.invalid', `http://127.0.0.1:${dashboard.port + 1}`, 'null', '']) {
        const res = await send(dashboard.port, route, { headers: { ...WITH_CODE, Origin: origin }, body: payload });
        assert.equal(res.status, 403, `origin "${origin}"`);
        assert.equal(res.headers['access-control-allow-origin'], undefined);
      }
      // A "simple" cross-site request needs no preflight, so the content type counts as well
      const simple = await send(dashboard.port, route, { headers: { ...WITH_CODE, 'Content-Type': 'text/plain' }, body: payload });
      assert.equal(simple.status, 415);
      const preflight = await send(dashboard.port, route, { method: 'OPTIONS', headers: { Origin: 'https://elsewhere.invalid' } });
      assert.equal(preflight.headers['access-control-allow-origin'], undefined);
      const read = await send(dashboard.port, page, { method: 'GET', headers: { Origin: 'https://elsewhere.invalid' } });
      assert.equal(read.headers['access-control-allow-origin'], undefined);
      assert.equal(dashboard.state.writes.length, 0);

      const own = await send(dashboard.port, route, { headers: { ...WITH_CODE, Origin: `http://127.0.0.1:${dashboard.port}` }, body: payload });
      assert.ok([200, 202].includes(own.status), `own page: ${own.status}`);
      const byName = { ...WITH_CODE, Host: `homey.local:${dashboard.port}`, Origin: `http://homey.local:${dashboard.port}` };
      const named = await send(dashboard.port, route, { headers: byName, body: payload });
      assert.ok([200, 202].includes(named.status), `own page by name: ${named.status}`);
    } finally {
      await dashboard.stop();
    }
  });

  test(`${name}: requests over 4 kB are refused, with and without a stated length`, async () => {
    const dashboard = await open();
    const [[route, body]] = writes;
    try {
      const large = JSON.stringify({ ...body, padding: 'x'.repeat(access.DASHBOARD_BODY_LIMIT) });
      const stated = await send(dashboard.port, route, { headers: { ...WITH_CODE, 'Content-Length': large.length }, body: large });
      assert.equal(stated.status, 413);
      const chunked = await send(dashboard.port, route, { headers: { ...WITH_CODE, 'Transfer-Encoding': 'chunked' }, body: large });
      assert.equal(chunked.status, 413);
      assert.equal(dashboard.state.writes.length, 0);

      // An endless request is cut off instead of received
      const received = await new Promise((resolve, reject) => {
        const socket = net.connect(dashboard.port, '127.0.0.1');
        let answer = '';
        const chunk = `400\r\n${'x'.repeat(0x400)}\r\n`;
        const pump = setInterval(() => socket.write(chunk), 1);
        const stop = () => {
          clearInterval(pump);
          resolve(answer);
        };
        socket.on('data', (data) => {
          answer += data;
        });
        socket.on('error', stop);
        socket.on('close', stop);
        socket.setTimeout(5000, () => {
          clearInterval(pump);
          socket.destroy();
          reject(new Error('connection stayed open'));
        });
        socket.write(`POST ${route} HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nX-Adlar-Access-Code: ${CODE}\r\nTransfer-Encoding: chunked\r\n\r\n`);
      });
      assert.ok(received === '' || received.startsWith('HTTP/1.1 413'), received.slice(0, 40));
      assert.equal(dashboard.state.writes.length, 0);
    } finally {
      await dashboard.stop();
    }
  });

  test(`${name}: without a stored code nothing can be written; a renewed code replaces the old one`, async () => {
    const dashboard = await open();
    const [[route, body]] = writes;
    const payload = JSON.stringify(body);
    try {
      for (const none of ['', null, undefined, 'AB']) {
        dashboard.state.code = none;
        for (const headers of [JSON_TYPE, { ...JSON_TYPE, 'X-Adlar-Access-Code': '' }, WITH_CODE, { ...JSON_TYPE, 'X-Adlar-Access-Code': 'AB' }]) {
          assert.equal((await send(dashboard.port, route, { headers, body: payload })).status, 503);
        }
      }
      dashboard.state.code = 'WXYZ-6789';
      assert.equal((await send(dashboard.port, route, { headers: WITH_CODE, body: payload })).status, 401);
      assert.equal(dashboard.state.writes.length, 0);
      const renewed = await send(dashboard.port, route, { headers: { ...JSON_TYPE, 'X-Adlar-Access-Code': 'wxyz6789' }, body: payload });
      assert.ok([200, 202].includes(renewed.status));
    } finally {
      await dashboard.stop();
    }
  });
}

test('modbus and aurora3: reading a register needs no code, but refuses other websites and large requests', async () => {
  for (const { open } of [DASHBOARDS.modbus, DASHBOARDS.aurora3]) {
    const dashboard = await open();
    const body = JSON.stringify({ address: 0x0314, includeParameterRange: false });
    try {
      assert.equal((await send(dashboard.port, '/api/expert/read', { headers: JSON_TYPE, body })).status, 200);
      assert.equal((await send(dashboard.port, '/api/expert/read', { headers: { ...JSON_TYPE, Origin: 'https://elsewhere.invalid' }, body })).status, 403);
      assert.equal((await send(dashboard.port, '/api/expert/read', { headers: JSON_TYPE, body: `"${'x'.repeat(5000)}"` })).status, 413);
      assert.equal((await send(dashboard.port, '/api/expert/read', { headers: JSON_TYPE, body: 'null' })).status, 400);
    } finally {
      await dashboard.stop();
    }
  }
});

test('guessing is slowed down per client; the block ends by itself', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const guard = new access.DashboardAccessGuard();
  const request = (code, remoteAddress = '192.0.2.1') => ({ headers: code ? { 'x-adlar-access-code': code } : {}, socket: { remoteAddress } });
  // Asking without a code is how the page finds out that it needs one: that is not a guess
  for (let i = 0; i < 10; i += 1) assert.throws(() => guard.authorize(request(''), CODE), { status: 401, code: 'access_code_required' });
  for (let i = 0; i < 5; i += 1) assert.throws(() => guard.authorize(request('ZZZZ-9999'), CODE), { status: 401, code: 'access_code_invalid' });
  assert.throws(() => guard.authorize(request(CODE), CODE), { status: 429, code: 'access_code_blocked', retryAfterS: 60 });
  guard.authorize(request(CODE, '192.0.2.2'), CODE);
  t.mock.timers.tick(60_000);
  guard.authorize(request(CODE), CODE);
  // A correct code clears the earlier mistakes
  for (let round = 0; round < 3; round += 1) {
    for (let i = 0; i < 4; i += 1) assert.throws(() => guard.authorize(request('ZZZZ-9999'), CODE), { status: 401 });
    guard.authorize(request(CODE), CODE);
  }
  for (let i = 0; i < 1000; i += 1) assert.throws(() => guard.authorize(request('ZZZZ-9999', `client-${i}`), CODE), { status: 401 });
  assert.ok(guard.failures.size <= 200);
});

test('a device gets a code once, keeps it, and gets another one on request', async () => {
  const settings = {};
  const target = {
    getSetting: (key) => settings[key],
    setSettings: async (values) => {
      Object.assign(settings, values);
    },
  };
  await access.ensureAccessCode(target);
  const first = settings[access.ACCESS_CODE_SETTING];
  assert.match(first, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  await access.ensureAccessCode(target);
  assert.equal(settings[access.ACCESS_CODE_SETTING], first);
  settings[access.ACCESS_CODE_RENEW_SETTING] = true;
  await access.ensureAccessCode(target, true);
  assert.notEqual(settings[access.ACCESS_CODE_SETTING], first);
  assert.equal(settings[access.ACCESS_CODE_RENEW_SETTING], false);
  assert.equal(new Set(Array.from({ length: 200 }, access.generateAccessCode)).size, 200);
});

test('every driver has the settings and every language has the texts', () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(appDir, file), 'utf8'));
  const { prompt, errors } = read('locales/en.json').dashboardAccess;
  for (const lang of ['en', 'nl', 'de', 'fr']) {
    const texts = read(`locales/${lang}.json`).dashboardAccess;
    assert.deepEqual(Object.keys(texts.prompt), Object.keys(prompt), lang);
    assert.deepEqual(Object.keys(texts.errors), Object.keys(errors), lang);
    assert.match(texts.errors.access_code_blocked, /__seconds__/);
    const described = access.describeRequestError(new access.DashboardRequestError(429, 'access_code_blocked', 42), `${lang};q=0.9`);
    assert.match(described.message, /42/);
  }
  assert.equal(access.describeRequestError(new access.DashboardRequestError(401, 'access_code_required'), 'constructor').prompt.title, prompt.title);
  for (const driver of ['intelligent-heat-pump', 'intelligent-heatpump-modbus', 'intelligent-heatpump-aurora3']) {
    const flat = read(`drivers/${driver}/driver.settings.compose.json`).flatMap((item) => item.children ?? [item]);
    assert.equal(flat.find((item) => item.id === access.ACCESS_CODE_SETTING)?.type, 'label', driver);
    // The question on the page names the setting and says that it is directly below the address
    const position = flat.findIndex((item) => item.id === access.ACCESS_CODE_SETTING);
    assert.equal(flat[position - 1].id, 'live_monitoring_address', driver);
    for (const lang of ['en', 'nl', 'de', 'fr']) {
      assert.ok(read(`locales/${lang}.json`).dashboardAccess.prompt.explanation.includes(flat[position].label[lang]), `${driver} ${lang}`);
    }
    assert.equal(flat.find((item) => item.id === access.ACCESS_CODE_RENEW_SETTING)?.type, 'checkbox', driver);
  }
});

test('no page writes without the access code helper', () => {
  for (const dir of ['public', 'public/aurora3', 'public/tuya']) {
    for (const file of fs.readdirSync(path.join(appDir, dir)).filter((name) => /\.(html|js)$/.test(name))) {
      const source = fs.readFileSync(path.join(appDir, dir, file), 'utf8');
      assert.doesNotMatch(source, /(?<!adlarAccessF)(?<![A-Za-z])fetch\([^)]*\/api\/(write|control|expert\/write|set-diy-curve)/, `${dir}/${file}`);
      if (source.includes('adlarAccessFetch(\'/api')) assert.match(source, /src="\/access-code\.js"/, `${dir}/${file}`);
    }
  }
});
