'use strict';

/**
 * The page with charts: the calculations in the browser against the recorded measurements, and the read-only routes.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const APP_DIR = path.join(__dirname, '..', '..');
const { HISTORY_TOTALS, HISTORY_VALUES, MeasurementHistory } = require('../../.homeybuild/lib/shared/measurement-history');
const { DashboardService } = require('../../.homeybuild/lib/modbus/services/dashboard-service');
const { DashboardService: Aurora3DashboardService } = require('../../.homeybuild/lib/aurora3/services/dashboard-service');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LAYOUT = { values: HISTORY_VALUES, totals: HISTORY_TOTALS };
const ZONE = 'Europe/Amsterdam';

const chart = (() => {
  const source = fs.readFileSync(path.join(APP_DIR, 'public/charts-data.js'), 'utf8');
  const window = {};
  vm.runInThisContext(`((window) => {${source}\n})`)(window);
  return window.adlarChartData;
})();

const toArrayBuffer = (buffer) => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length);
const close = (actual, expected, margin, label) => {
  assert.ok(Math.abs(actual - expected) <= margin, `${label ?? ''} ${actual} instead of ${expected}`);
};

/** Records with the real recorder; `measure(time)` gives the values and amounts of one measurement, null is an outage. */
async function record(context, from, to, stepMs, measure) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'charts-'));
  const real = { ...fs.promises };
  let clock = from;
  context.mock.method(Date, 'now', () => clock);
  for (const name of ['open', 'readFile', 'writeFile', 'mkdir', 'rm']) {
    context.mock.method(fs.promises, name, (file, ...rest) => (
      real[name](String(file).startsWith('/userdata') ? path.join(folder, file.slice(9)) : file, ...rest)
    ));
  }
  const store = {};
  const history = new MeasurementHistory({
    getStoreValue: (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    unsetStoreValue: async () => {},
  }, (message) => assert.fail(message));
  await history.start();
  for (; clock < to; clock += stepMs) {
    const measured = measure(clock);
    if (!measured) continue;
    history.observe(measured.values, 60_000);
    Object.entries(measured.amounts).forEach(([id, amount]) => history.add(id, amount));
  }
  const content = await history.read();
  await history.stop();
  context.mock.restoreAll();
  fs.rmSync(folder, { recursive: true, force: true });
  return { content, now: clock };
}

/** A file made by hand: `records` is a list of { at, seconds, values, totals } */
function build(records) {
  const content = Buffer.alloc(64 + 8928 * 256);
  content.write('ADLH', 0, 'latin1');
  content.writeUInt16LE(1, 4);
  content.writeUInt16LE(256, 6);
  content.writeUInt32LE(8928, 8);
  content.writeUInt32LE(300, 12);
  for (const {
    at, seconds = 300, values = {}, totals = {},
  } of records) {
    const place = 64 + ((at / 300_000) % 8928) * 256;
    content.writeUInt32LE(at / 1000, place);
    content.writeUInt16LE(seconds, place + 4);
    for (let i = 0; i < 90; i++) content.writeInt16LE(-32768, place + 16 + i * 2);
    for (let i = 30; i < 40; i++) content.writeInt32LE(-2147483648, place + 16 + i * 6);
    for (const [id, parts] of Object.entries(values)) {
      const [position, factor] = HISTORY_VALUES[id];
      parts.forEach((value, part) => content.writeInt16LE(Math.round(value * factor), place + 16 + position * 6 + part * 2));
    }
    for (const [id, value] of Object.entries(totals)) {
      const [position, factor] = HISTORY_TOTALS[id];
      content.writeInt32LE(Math.round(value * factor), place + 16 + position * 6);
    }
  }
  return toArrayBuffer(content);
}

test('three days with a changing COP, two prices, an outage and the end of summer time: the page has the recorded totals', async (context) => {
  const from = Date.UTC(2026, 9, 23, 22); // 24 October 00:00 in Amsterdam
  const to = from + 3 * DAY + HOUR; // the 25th has 25 hours
  const outage = [from + 30 * HOUR, from + 33 * HOUR];
  const step = 20_000;
  const days = [0, 1, 2].map(() => ({
    energy: 0, heat: 0, cost: 0, runtime: 0, outdoor: 0, n: 0,
  }));
  const dayOf = (time) => (time < from + DAY ? 0 : Number(time >= from + 2 * DAY + HOUR) + 1);
  const { content, now } = await record(context, from, to, step, (time) => {
    if (time >= outage[0] && time < outage[1]) return null;
    const hours = (time - from) / HOUR;
    const outdoor = 6 + 5 * Math.sin((hours / 24) * 2 * Math.PI);
    const on = hours % 3 < 2;
    const power = on ? 900 + 300 * Math.sin(hours) : 12;
    const heatPower = on ? (power * (3.2 + outdoor * 0.12)) / 1000 : 0;
    const price = Math.floor(hours) % 24 < 12 ? 0.21 : 0.34;
    const amounts = {
      energy: (power * step) / HOUR, heat: (heatPower * 1000 * step) / HOUR, cost: (power * step * price) / HOUR / 1000, runtime: on ? step / 1000 : 0,
    };
    const day = days[dayOf(time)];
    Object.entries(amounts).forEach(([id, amount]) => {
      day[id] += amount;
    });
    day.outdoor += outdoor;
    day.n++;
    return {
      values: {
        outdoor, power, heatPower, price, compressor: on ? 45 : 0, defrosting: false,
      },
      amounts,
    };
  });

  const model = chart.parse(toArrayBuffer(content), LAYOUT, now);
  const zone = chart.createZone(ZONE);
  const list = chart.days(model, zone);
  assert.deepEqual(list.map((day) => zone.stamp(day.start)), ['2026-10-26 00:00', '2026-10-25 00:00', '2026-10-24 00:00']);
  assert.deepEqual(list.map((day) => (day.end - day.start) / HOUR), [24, 25, 24]);
  list.reverse().forEach((day, i) => {
    const expected = days[i];
    close(day.energy, expected.energy / 1000, 0.001, `energy ${i}`);
    close(day.heat, expected.heat / 1000, 0.001, `heat ${i}`);
    close(day.cost, expected.cost, 0.001, `cost ${i}`);
    close(day.runtime, expected.runtime / 3600, 0.01, `runtime ${i}`);
    close(day.cop, expected.heat / expected.energy, 0.002, `COP ${i}`);
    close(day.price, (expected.cost * 1000) / expected.energy, 0.0005, `price ${i}`);
    close(day.outdoor, expected.outdoor / expected.n, 0.02, `outdoor ${i}`);
  });
  const cops = list.map((day) => day.cop);
  assert.ok(Math.max(...cops) - Math.min(...cops) > 0.05, 'the days have a different COP, so the check means something');
  close(list[1].measured, 22 / 25, 0.003, 'measured on the day with the outage');
  close(list[0].measured, 1, 0.003);

  // The outage is a gap, not a zero
  const at = chart.indexOf(model, outage[0] + HOUR);
  assert.equal(chart.summarize(model, 'outdoor', at, at + 12), null);
  assert.equal(chart.costPoint(model, at, at + 12), null);
  assert.equal(chart.copPoint(model, at, at + 12), null);

  // Every way to divide the same period gives the same totals
  const whole = chart.period(model, from, to);
  close(whole.energy, days.reduce((sum, day) => sum + day.energy, 0) / 1000, 0.002);
  close(whole.cop, whole.heat / whole.energy, 1e-9);
});

test('a point combines the lowest, the highest and the average by measured time', () => {
  const at = Date.UTC(2026, 11, 30, 12);
  const model = chart.parse(build([
    { at, values: { supply: [30, 32, 35] } },
    { at: at + 5 * MINUTE, seconds: 60, values: { supply: [20, 44, 45] } },
  ]), LAYOUT, at + 12 * MINUTE);
  const i = chart.indexOf(model, at);
  const point = chart.summarize(model, 'supply', i, i + 3);
  assert.deepEqual([point.min, point.max], [20, 45]);
  close(point.average, (32 * 300 + 44 * 60) / 360, 1e-9);
  assert.equal(chart.hasValue(model, 'supply'), true);
  assert.equal(chart.hasValue(model, 'highPressure'), false);
  assert.equal(chart.hasTotal(model, 'cost'), false);
});

test('COP and price only use the records that have both values', () => {
  const at = Date.UTC(2026, 11, 30, 12);
  const model = chart.parse(build([
    { at, totals: { energy: 100, heat: 400, cost: 0.03 } },
    { at: at + 5 * MINUTE, totals: { energy: 100 } }, // no flow measurement and no price
    { at: at + 10 * MINUTE, totals: { energy: 100, heat: -50, cost: 0.03 } }, // defrosting
    { at: at + 15 * MINUTE, totals: { energy: 1, heat: 30, cost: 0 } }, // after a stop: too little for a COP
  ]), LAYOUT, at + 20 * MINUTE);
  const totals = chart.period(model, at, at + 20 * MINUTE);
  close(totals.energy, 0.301, 1e-9);
  close(totals.heat, 0.38, 1e-9);
  close(totals.cop, 380 / 201, 1e-9);
  close(totals.price, 60 / 201, 1e-9);
  assert.equal(totals.starts, null);
  const i = chart.indexOf(model, at);
  assert.equal(chart.copPoint(model, i, i + 1), 4);
  assert.equal(chart.copPoint(model, i + 1, i + 2), null);
  assert.equal(chart.copPoint(model, i + 2, i + 3), null);
  assert.equal(chart.copPoint(model, i + 3, i + 4), null);
  close(chart.costPoint(model, i, i + 1), 0.36, 1e-9);
});

test('records of an earlier round are not shown, and a wrong file is refused', () => {
  const now = Date.UTC(2026, 11, 30, 12, 2);
  const slot = now - 2 * MINUTE;
  const records = [
    { at: slot - 31 * DAY, values: { supply: [1, 1, 1] } }, // same place as the current 5 minutes
    { at: slot - 31 * DAY - HOUR, values: { supply: [2, 2, 2] } },
    { at: slot - 31 * DAY + 5 * MINUTE, values: { supply: [3, 3, 3] } },
  ];
  const model = chart.parse(build(records), LAYOUT, now);
  assert.equal(model.n, 8928);
  assert.equal(model.start, slot - 31 * DAY + 5 * MINUTE);
  assert.equal(model.first, model.start);
  assert.deepEqual([...model.values.supply.average].filter((value) => !Number.isNaN(value)), [3]);
  assert.deepEqual(chart.days(chart.parse(build([]), LAYOUT, now), chart.createZone(ZONE)), []);
  assert.throws(() => chart.parse(new ArrayBuffer(2_285_632), LAYOUT, now), /Unknown/);
  assert.throws(() => chart.parse(build([]).slice(0, 5000), LAYOUT, now), /Incomplete/);
});

test('before and after a change: equal periods, and the frequency and supply while the compressor runs', () => {
  const change = Date.UTC(2026, 11, 20, 12);
  const now = change + 5 * HOUR + 2 * MINUTE;
  const records = [];
  for (let at = change - 30 * HOUR; at < now - 5 * MINUTE; at += 5 * MINUTE) {
    const isAfter = at >= change;
    // Before: 150 of 300 seconds at 60 Hz with 40 °C and then off; after: all the time at 30 Hz with 35 °C
    records.push({
      at,
      values: { compressor: isAfter ? [30, 30, 30] : [0, 30, 60], supply: isAfter ? [35, 35, 35] : [30, 40, 40], outdoor: isAfter ? [4, 4, 4] : [7, 7, 7] },
      totals: {
        energy: isAfter ? 50 : 100, heat: isAfter ? 200 : 300, runtime: isAfter ? 300 : 150, starts: isAfter ? 0 : 1,
      },
    });
    // Without the compressor: does not count for the supply temperature
    if (!isAfter && at % HOUR === 0) {
      records.at(-1).totals = {
        energy: 0, heat: 0, runtime: 0, starts: 0,
      };
    }
  }
  const model = chart.parse(build(records), LAYOUT, now);
  const { span, before, after } = chart.beforeAfter(model, change);
  assert.equal(span, 5 * HOUR);
  close(before.energy, (55 * 100) / 1000, 1e-9);
  close(after.energy, (60 * 50) / 1000, 1e-9);
  assert.deepEqual([before.cop, after.cop, before.starts, after.starts], [3, 4, 55, 0]);
  close(before.frequency, 60, 1e-9);
  close(after.frequency, 30, 1e-9);
  close(before.supply, 40, 1e-9);
  close(after.supply, 35, 1e-9);
  close(before.outdoor, 7, 1e-9);
  close(before.measured, 1, 1e-9);
  assert.equal(chart.beforeAfter(model, now - 50 * MINUTE), null);
  assert.equal(chart.beforeAfter(model, change - 29.5 * HOUR), null);
  assert.equal(chart.beforeAfter(model, change - 20 * HOUR).span, 10 * HOUR);
  assert.equal(chart.beforeAfter(chart.parse(build([]), LAYOUT, now), change), null);
  assert.equal(chart.whileRunning(chart.parse(build([]), LAYOUT, now), 'supply', 0, 100), null);
});

test('a setting has the value from before the next change, and is unknown before the first reading', () => {
  const overview = {
    settings: [
      { code: 'P57', value: 22, since: 100 }, {
        code: '0x0301', value: 40, since: 100, followsCurve: true,
      },
    ],
    changes: [
      {
        time: 200, code: 'P57', from: 30, to: 32, origin: 'external',
      }, {
        time: 250, code: '0x0301', from: 38, to: 40, origin: 'external-offline',
      }, {
        time: 300, code: 'P57', from: 32, to: 22, origin: 'adaptive',
      }, {
        time: 300, code: '0x0301', from: 40, to: 40, origin: 'flow',
      },
    ],
  };
  assert.deepEqual([99, 100, 199, 200, 299, 300, 999].map((time) => chart.settingAt(overview, 'P57', time)), [null, 30, 30, 32, 32, 22, 22]);
  assert.equal(chart.settingAt(overview, 'P99', 300), null);
  assert.deepEqual(overview.changes.map((change) => chart.isAutomatic(overview, change)), [false, true, true, false]);

  const texts = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales/nl.json'), 'utf8')).charts.csv;
  const at = Date.UTC(2026, 11, 30, 12);
  const model = chart.parse(build([{ at }, { at: at + 5 * MINUTE }]), LAYOUT, at + 12 * MINUTE);
  const settings = [{ name: 'L28', at: (time) => (time >= at + 7 * MINUTE ? -0.7 : null) }];
  const lines = chart.csv(model, chart.createZone(ZONE), at, at + 10 * MINUTE, [], texts, true, settings).split('\r\n');
  assert.ok(lines[0].endsWith(';"L28"'));
  assert.deepEqual(lines.slice(1, 3).map((line) => line.split(';').at(-1)), ['', '-0,7']);
});

test('the time axis follows the clock of Homey when summer time starts and ends', () => {
  const zone = chart.createZone(ZONE);
  const march = Date.UTC(2026, 2, 28, 23); // 29 March 00:00, a day of 23 hours
  assert.equal(zone.nextDay(march) - march, 23 * HOUR);
  assert.deepEqual(
    zone.ticks(march, march + 23 * HOUR, 6 * HOUR).map(zone.stamp),
    ['2026-03-29 00:00', '2026-03-29 06:00', '2026-03-29 12:00', '2026-03-29 18:00', '2026-03-30 00:00'],
  );
  const october = Date.UTC(2026, 9, 24, 22);
  assert.equal(zone.nextDay(october) - october, 25 * HOUR);
  assert.equal(zone.dayStart(october + 24.5 * HOUR), october);
  const days = zone.ticks(october - 6 * DAY, october + 6 * DAY, 2 * DAY).map(zone.stamp);
  assert.ok(days.length === 6 && days.every((day) => day.endsWith('00:00')), days.join());
  // A browser in another time zone does not matter: everything comes from the time zone of Homey
  assert.equal(chart.createZone('Asia/Kolkata').stamp(Date.UTC(2026, 0, 1, 20)), '2026-01-02 01:30');
});

test('the CSV has every 5 minutes with the values of the file, and nothing where nothing was measured', () => {
  const texts = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales/nl.json'), 'utf8')).charts.csv;
  const at = Date.UTC(2026, 9, 25, 0, 55); // 02:55 summer time; the next hour is 02:00 again
  const model = chart.parse(build([
    {
      at, seconds: 298, values: { supply: [-1.25, 30.5, 31], power: [10, 1234, 2000], defrosting: [0, 0.25, 1] }, totals: { energy: 102.833, heat: -12.5 },
    },
    { at: at + 10 * MINUTE, values: { power: [0, 5, 9] }, totals: { energy: 0.4, heat: 0 } },
  ]), LAYOUT, at + 12 * MINUTE);
  const columns = [
    { id: 'supply', name: 'Aanvoer (°C)', decimals: 2 }, {
      id: 'power', name: 'Stroom (kW)', decimals: 3, scale: 0.001,
    },
  ];
  const zone = chart.createZone(ZONE);
  const lines = chart.csv(model, zone, at, at + HOUR, columns, texts, true).split('\r\n');
  assert.equal(lines[0], '\ufeff"Tijd";"Tijd (UTC)";"Gemeten (s)";"Aanvoer (°C), laagste";"Aanvoer (°C), gemiddeld";"Aanvoer (°C), hoogste";'
    + '"Stroom (kW), laagste";"Stroom (kW), gemiddeld";"Stroom (kW), hoogste";"Stroom (kWh)";"Warmte (kWh)";"Ontdooien (deel van de tijd)"');
  assert.deepEqual(lines.slice(1), [
    '2026-10-25 02:55;2026-10-25T00:55:00.000Z;298;-1,25;30,50;31,00;0,010;1,234;2,000;0,102833;-0,012500;0,250',
    '2026-10-25 02:00;2026-10-25T01:00:00.000Z;0;;;;;;;;;',
    '2026-10-25 02:05;2026-10-25T01:05:00.000Z;300;;;;0,000;0,005;0,009;0,000400;0,000000;',
    '',
  ]);
  const english = chart.csv(model, zone, at, at + HOUR, columns, texts, false).split('\r\n');
  assert.ok(english[1].startsWith('2026-10-25 02:55,2026-10-25T00:55:00.000Z,298,-1.25,30.50'));
});

async function startDashboard(source, Service = DashboardService) {
  const service = new Service({ appDir: APP_DIR, logger: () => {}, port: 0 });
  if (source) service.setHistorySource(source);
  await service.start();
  const request = (url, options = {}) => new Promise((resolve, reject) => {
    const call = http.request({
      host: '127.0.0.1', port: service.listeningPort, path: url, agent: false, ...options,
    }, (response) => {
      const parts = [];
      response.on('data', (part) => parts.push(part));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(parts) }));
    });
    call.on('error', reject);
    call.end();
  });
  return { request, stop: () => service.destroy() };
}

test('the routes give the page, the layout in the language of the browser and the file, and only for reading', async () => {
  const content = Buffer.from(build([{ at: Date.UTC(2026, 11, 30, 12), values: { supply: [30, 31, 32] } }]));
  const overview = {
    settings: [{
      code: 'P57', address: '0x0139', unit: 'Hz', options: null, followsCurve: false, value: 22, since: 1,
    }],
    changes: [{
      time: 2, code: 'P57', from: 32, to: 22, origin: 'flow',
    }],
  };
  const state = { recording: true, content, overview };
  const dash = await startDashboard({
    name: () => 'Heat pump', timeZone: () => ZONE, isRecording: () => state.recording, read: async () => state.content, settings: () => state.overview,
  });
  try {
    const page = await dash.request('/grafieken');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.match(page.body.toString(), /href="\/favicon\.png"/);
    assert.match(page.body.toString(), /href="\/heating-curve"/);
    for (const [, url] of page.body.toString().matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)) {
      assert.equal((await dash.request(url)).status, 200, url);
    }

    const info = async (language) => JSON.parse((await dash.request('/api/history/info', { headers: { 'accept-language': language } })).body);
    assert.deepEqual([(await info('nl-BE,en;q=0.8')).language, (await info('fr')).texts.title, (await info('sv')).language], ['nl', 'Graphiques', 'en']);
    const layout = await info('nl');
    assert.deepEqual([layout.connected, layout.recording, layout.timeZone, layout.name], [true, true, ZONE, 'Heat pump']);
    assert.deepEqual(layout.values.supply, [1, 100]);

    const file = await dash.request('/api/history');
    assert.equal(file.status, 200);
    assert.ok(file.body.equals(content));
    assert.equal(file.headers['cache-control'], 'no-store');
    assert.equal(file.headers['access-control-allow-origin'], undefined);
    close(Number(file.headers['x-adlar-time']), Date.now(), 5000);

    const settings = await dash.request('/api/history/settings');
    assert.deepEqual([settings.status, JSON.parse(settings.body)], [200, overview]);
    assert.equal(settings.headers['access-control-allow-origin'], undefined);

    for (const url of ['/grafieken', '/api/history', '/api/history/info', '/api/history/settings']) {
      const post = await dash.request(url, { method: 'POST', headers: { 'content-type': 'application/json' } });
      assert.equal(post.status, 404, `POST ${url}`);
    }

    state.overview = null;
    assert.equal((await dash.request('/api/history/settings')).status, 503);
    state.content = null; // the file can not be read now
    assert.equal((await dash.request('/api/history')).status, 503);
    state.content = content;
    state.recording = false; // the setting is off
    assert.equal((await dash.request('/api/history')).status, 503);
    assert.equal((await info('nl')).recording, false);
  } finally {
    await dash.stop();
  }

  const aurora3 = await startDashboard({
    name: () => 'Heat pump', timeZone: () => ZONE, isRecording: () => true, read: async () => content, settings: () => overview,
  }, Aurora3DashboardService);
  try {
    const page = (await aurora3.request('/grafieken')).body.toString();
    assert.doesNotMatch(page, /heating-curve/);
    for (const [, url] of page.matchAll(/(?:src|href)="(\/[^"]*)"/g)) assert.equal((await aurora3.request(url)).status, 200, url);
    assert.equal(JSON.parse((await aurora3.request('/api/history/info')).body).fanUnit, 'rpm');
    assert.ok((await aurora3.request('/api/history')).body.equals(content));
    assert.equal((await aurora3.request('/api/history', { method: 'POST', headers: { 'content-type': 'application/json' } })).status, 404);
  } finally {
    await aurora3.stop();
  }

  const empty = await startDashboard(null);
  try {
    const info = JSON.parse((await empty.request('/api/history/info')).body);
    assert.deepEqual([info.connected, info.recording], [false, false]);
    assert.equal((await empty.request('/api/history')).status, 503);
    assert.equal((await empty.request('/api/history/settings')).status, 503);
  } finally {
    await empty.stop();
  }
});

test('every page of Aurora I/II and III has the tab, and every language has all texts of the page', () => {
  const pages = fs.readdirSync(path.join(APP_DIR, 'public')).filter((name) => name.endsWith('.html'));
  assert.equal(pages.length, 8);
  for (const name of pages) {
    assert.match(fs.readFileSync(path.join(APP_DIR, 'public', name), 'utf8'), /<a href="\/grafieken"( class="active")?>Grafieken<\/a>/, name);
  }

  const aurora3 = fs.readdirSync(path.join(APP_DIR, 'public/aurora3')).filter((name) => name.endsWith('.html'));
  assert.equal(aurora3.length, 6);
  for (const name of aurora3) {
    assert.match(fs.readFileSync(path.join(APP_DIR, 'public/aurora3', name), 'utf8'), /<a href="\/grafieken">Grafieken<\/a>/, name);
  }

  const shape = (value, at = '') => (typeof value === 'object'
    ? Object.entries(value).flatMap(([key, child]) => shape(child, `${at}.${key}`))
    : [`${at} ${[...value.matchAll(/__\w+__/g)].map(([mark]) => mark).sort().join()}`]);
  const texts = Object.fromEntries(['en', 'nl', 'de', 'fr'].map((language) => (
    [language, JSON.parse(fs.readFileSync(path.join(APP_DIR, `locales/${language}.json`), 'utf8')).charts]
  )));
  for (const language of ['nl', 'de', 'fr']) assert.deepEqual(shape(texts[language]), shape(texts.en), language);

  const source = fs.readFileSync(path.join(APP_DIR, 'public/charts.js'), 'utf8');
  const series = [...source.matchAll(/^ {4}(\w+): \['[^']*', \d, '(\w+)'/gm)];
  assert.equal(series.length, 30);
  for (const [, id, panel] of series) {
    assert.ok(texts.en.series[id], id);
    assert.ok(texts.en.panels[panel], panel);
  }
  assert.deepEqual(series.map(([, id]) => id).sort(), Object.keys(texts.en.series).sort());
});

/** The page itself with a small imitation of the browser; `reply` is the file and the clock of the app. */
async function openPage(reply, fanUnit = 'Hz', clientWidth = 1000, browser = {}) {
  const texts = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'locales/nl.json'), 'utf8')).charts;
  const node = () => ({
    children: [],
    style: { setProperty() {} },
    dataset: {},
    attributes: {},
    listeners: {},
    textContent: '',
    clientWidth,
    getAttribute(name) {
      return this.attributes[name];
    },
    append(...items) {
      this.children.push(...items);
    },
    prepend(...items) {
      this.children.unshift(...items);
    },
    replaceChildren(...items) {
      this.children = items;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(name, listener) {
      this.listeners[name] = listener;
    },
    getBoundingClientRect: () => ({
      left: 0, top: 0, width: 100, height: 100,
    }),
    setPointerCapture() {},
    scrollIntoView() {},
    contains: () => true,
  });
  const elements = {};
  const timers = [];
  const window = {
    adlarChartData: chart,
    innerWidth: 1000,
    URLSearchParams,
    location: { search: browser.search ?? '' },
    localStorage: { getItem: () => browser.language ?? null },
    innerHeight: 800,
    addEventListener() {},
    setInterval: (run) => timers.push(run),
    ResizeObserver: class {
      observe() {}
    },
  };
  const document = {
    documentElement: {},
    getElementById: (id) => {
      elements[id] ??= node();
      return elements[id];
    },
    createElement: node,
    createElementNS: node,
    querySelectorAll: (selector) => (selector === 'nav a' && browser.links) || [],
    addEventListener() {},
  };
  const requests = [];
  const fetch = async (address) => {
    requests.push(address);
    const [url] = address.split('?');
    if (url.endsWith('settings')) return { ok: Boolean(reply.settings), json: async () => structuredClone(reply.settings) };
    return url.endsWith('info') ? {
      ok: true,
      json: async () => ({
        language: 'nl', texts, connected: true, recording: true, name: 'Heat pump', timeZone: ZONE, fanUnit, ...LAYOUT, ...browser.info,
      }),
    } : { ok: true, arrayBuffer: async () => build(reply.records), headers: { get: () => String(reply.now) } };
  };
  for (const name of ['charts-settings.js', 'charts.js']) {
    const source = fs.readFileSync(path.join(APP_DIR, 'public', name), 'utf8');
    vm.runInThisContext(`((window, document, fetch) => {${source}\n})`)(window, document, fetch);
  }
  const settle = () => new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  await settle();
  return {
    elements,
    window,
    requests,
    range: () => elements.range.textContent,
    drag(from, to) {
      const { pointerdown, pointerup } = elements.stack.listeners;
      pointerdown({ button: 0, clientX: from, pointerId: 1 });
      pointerup({ clientX: to, clientY: 10 });
    },
    refresh: async () => {
      timers.forEach((run) => run());
      await settle();
    },
  };
}

test('Back returns to exactly the period before, step by step, and a period until now moves along again', async () => {
  const now = Date.UTC(2026, 11, 30, 12, 2);
  const at = (minutes) => now - 2 * MINUTE - minutes * MINUTE;
  const records = [];
  for (let minutes = 0; minutes < 10 * 24 * 60; minutes += 5) records.push({ at: at(minutes), values: { supply: [30, 31, 32] }, totals: { energy: 50 } });
  const reply = { records, now };
  const page = await openPage(reply);
  const {
    back, periods, previous, next, days,
  } = page.elements;
  const zoomOut = page.elements['zoom-out'];
  const start = page.range();
  assert.match(start, /^di 29 dec.* 13:05 – wo 30 dec.* 13:05/);
  assert.equal(back.disabled, undefined, 'the page itself starts with the button disabled');

  const steps = [
    () => page.drag(300, 600),
    () => page.drag(200, 400),
    () => periods.children[3].onclick(),
    () => previous.onclick(),
    () => next.onclick(),
    () => days.children[1].children[4].children[0].children[0].onclick(),
    () => zoomOut.onclick(),
  ];
  const seen = [];
  for (const step of steps) {
    seen.push(page.range());
    step();
    assert.notEqual(page.range(), seen.at(-1));
    assert.equal(back.disabled, false);
  }
  while (seen.length) {
    back.onclick();
    assert.equal(page.range(), seen.pop());
  }
  assert.equal(back.disabled, true);
  back.onclick();
  assert.equal(page.range(), start);

  // Choosing what is shown already is not a step, and neither is a new measurement
  periods.children[1].onclick();
  assert.equal(back.disabled, true);
  page.drag(300, 600);
  const zoomed = page.range();
  reply.now += 10 * MINUTE;
  await page.refresh();
  assert.equal(page.range(), zoomed, 'a period in the past stays');
  back.onclick();
  assert.match(page.range(), /^di 29 dec.* 13:15 – wo 30 dec.* 13:15/);
  assert.equal(back.disabled, true);
});

const textOf = (node) => (typeof node === 'string' ? node : [node.textContent, ...node.children.map(textOf)].filter(Boolean).join(' '));
const findAll = (node, matches) => (typeof node === 'string' ? [] : [
  ...(matches(node) ? [node] : []), ...node.children.flatMap((child) => findAll(child, matches)),
]);

test('changed settings on the page: markers, the list, two moments, before and after, searching and a new change', async () => {
  const now = Date.UTC(2026, 11, 30, 12, 2);
  const at = (minutes) => now - 2 * MINUTE - minutes * MINUTE;
  const records = [];
  for (let minutes = 5; minutes < 10 * 24 * 60; minutes += 5) {
    const isAfter = at(minutes) >= at(600);
    records.push({ at: at(minutes), values: { supply: isAfter ? [35, 35, 35] : [30, 31, 32], outdoor: [5, 5, 5] }, totals: { energy: isAfter ? 40 : 50, heat: 200 } });
  }
  const setting = (code, value, rest = {}) => ({
    code, address: '0x0139', unit: '', options: null, followsCurve: false, value, since: at(9 * 24 * 60), ...rest,
  });
  const change = (minutes, code, from, to, origin) => ({
    time: at(minutes), code, from, to, origin,
  });
  const settings = {
    settings: [
      setting('P57', 22, { unit: 'Hz' }), setting('0x0301', 37, { unit: '°C', followsCurve: true, address: '0x0301' }), setting('0x0305', 1, { options: 'offOn' }), setting('P26', 4),
    ],
    changes: [
      change(900, '0x0301', 35, 36, 'adaptive'), change(600, 'P57', 32, 22, 'dashboard'), change(300, '0x0301', 36, 37, 'external'),
      change(200, '0x0305', 0, 1, 'flow'),
    ],
  };
  const reply = { records, now, settings };
  const page = await openPage(reply);
  const { elements } = page;
  const markers = () => findAll(elements.stack, (node) => /^marker/.test(node.className ?? ''));
  const names = () => elements.changes.children[0].children[1].children.map((row) => textOf(row.children[1]));
  const list = () => (elements.changes.children[0].children[1]?.children ?? []).map((row) => row.children.map(textOf).slice(1));
  const cells = (id) => Object.fromEntries(findAll(elements[id], (node) => node.children.length > 2 && node.children[0].className === 'wide')
    .map((row) => row.children.map(textOf)).map(([name, ...values]) => [name, values]));

  assert.deepEqual(markers().map((node) => node.textContent), ['P57', '0x0305']);
  assert.match(markers()[0].title, /03:00.*P57 · Minimale frequentie.*van 32\u00a0Hz naar 22\u00a0Hz/);
  assert.deepEqual(list().map((row) => [row[1], row[2]]), [['uit (0) → aan (1)', 'Flow'], ['32\u00a0Hz → 22\u00a0Hz', 'Live monitoring']]);
  // The list has the text of every marker, so that one finds the row of a button
  assert.deepEqual(names(), ['0x0305 · Aan/uit', 'P57 · Minimale frequentie verwarmen, buiten boven 0 °C']);
  assert.match(elements['automatic-label'].textContent, /\(2\)/);
  elements.automatic.checked = true;
  elements.automatic.onchange();
  assert.equal(list().length, 4);
  elements.automatic.checked = false;
  elements.automatic.onchange();

  // Before and after: 10 hours on both sides
  markers()[0].onclick();
  assert.match(textOf(elements.effect), /P57.*32\u00a0Hz → 22\u00a0Hz/);
  const effect = cells('effect');
  assert.deepEqual(effect.COP, ['4,00', '5,00']);
  assert.match(textOf(elements.effect), /ook gewijzigd: \S/);
  assert.equal(markers()[0].className, 'marker selected');

  // Two clicks are the moments A and B; dragging is not
  page.drag(300, 300);
  page.drag(900, 900);
  const lines = () => findAll(elements.stack, (node) => node.className === 'line pin').map(textOf);
  assert.deepEqual(lines(), ['A', 'B']);
  assert.deepEqual(cells('moments'), {
    'P57 · Minimale frequentie verwarmen, buiten boven 0 °C': ['32\u00a0Hz', '22\u00a0Hz', '−10'],
    '0x0301 · Ingestelde temperatuur verwarmen': ['35\u00a0°C', '37\u00a0°C', '+2'],
    [Object.keys(cells('moments'))[2]]: ['uit (0)', 'aan (1)', 'anders'],
  });
  elements.moments.children[1].onclick();
  assert.equal(Object.keys(cells('moments')).length, 4);
  const before = page.range();
  page.drag(300, 600);
  assert.notEqual(page.range(), before);
  elements.back.onclick();
  elements['clear-moments'].onclick();
  assert.deepEqual(lines(), []);

  // Choosing a setting: its own chart, and its automatic changes in the list
  elements.search.value = 'verwarmen 0x0301';
  elements.search.oninput();
  assert.equal(elements.results.children.length, 1);
  elements.search.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.equal(list().length, 2);
  assert.ok(findAll(elements.stack, (node) => /^0x0301 · Ingestelde temperatuur verwarmen \(°C\)$/.test(node.textContent)).length === 1);
  elements.chosen.children[0].onclick();
  assert.equal(list().length, 2);
  assert.deepEqual(markers().map((node) => node.textContent), ['P57', '0x0305']);

  // A new change within a minute, without a new measurement; when reading fails the previous ones stay
  settings.changes.push(change(1, 'P26', 5, 4, 'flow'));
  await page.refresh();
  assert.equal(list().length, 3);
  reply.settings = null;
  await page.refresh();
  assert.equal(list().length, 3);

  // An app that does not have the settings: the charts work without them
  const without = await openPage({ records, now, settings: null });
  assert.equal(findAll(without.elements.stack, (node) => /^marker/.test(node.className ?? '')).length, 0);
  assert.ok(textOf(without.elements.changes));
  without.drag(300, 300);
  assert.match(textOf(without.elements.moments), /29 dec, 20:05.*31,0/);
});

test('Aurora III: the fan in revolutions per minute and the pressure have their own charts', async () => {
  const now = Date.UTC(2026, 11, 30, 12, 2);
  const records = Array.from({ length: 300 }, (_, i) => ({
    at: now - 2 * MINUTE - (i + 1) * 5 * MINUTE,
    values: {
      compressor: [50, 50, 50], fan: [640, 650, 660], highPressure: [2400, 2500, 2600], lowPressure: [700, 700, 700], discharge: [70, 70, 70],
    },
  }));
  const titles = (page) => findAll(page.elements.stack, (node) => node.className === 'panel').map((panel) => panel.children[0].textContent);
  const page = await openPage({ records, now }, 'rpm');
  assert.deepEqual(titles(page), ['Compressor (Hz)', 'Ventilator (toeren per minuut)']);
  page.elements.stack.listeners.pointermove({ clientX: 400, clientY: 10 });
  assert.match(textOf(page.elements.tip), /650\u00a0toeren\/min Ventilator/);
  const refrigerant = page.elements.views.children.find((button) => button.dataset.view === 'refrigerant');
  refrigerant.onclick();
  assert.deepEqual(titles(page), ['Compressor (Hz)', 'Ventilator (toeren per minuut)', 'Koudecircuit (°C)', 'Druk (kPa)']);
  assert.match(page.elements.note.textContent, /^Aurora III geeft de druk door/);

  const other = await openPage({ records: records.map(({ at, values: { compressor, discharge } }) => ({ at, values: { compressor, fan: [40, 41, 42], discharge } })), now });
  assert.deepEqual(titles(other), ['Compressor en ventilator (Hz)']);
  other.elements.views.children.find((button) => button.dataset.view === 'refrigerant').onclick();
  assert.match(other.elements.note.textContent, /^Condensatie/);
});

test('Tuya: the chosen language and heat pump go along, several can be chosen, and values are the texts of the heat pump', async () => {
  const now = Date.UTC(2026, 11, 30, 12, 2);
  const records = Array.from({ length: 300 }, (_, i) => ({ at: now - 2 * MINUTE - (i + 1) * 5 * MINUTE, values: { supply: [30, 31, 32] } }));
  const setting = (code, options, value) => ({
    code, address: code, unit: '', options, isText: true, followsCurve: false, value, since: now - DAY,
  });
  const settings = {
    settings: [setting('DPS 2', 'tuyaMode', 5), setting('DPS 13', 'tuyaCurve', 3)],
    changes: [{
      time: now - 3 * HOUR, code: 'DPS 13', from: 0, to: 3, origin: 'flow',
    }],
  };
  const devices = [{ id: 'a', name: 'Home' }, { id: 'b', name: 'Shed' }];
  const link = (href, textContent) => ({ textContent, getAttribute: () => href });
  const links = [link('/live', 'Live'), link('/interactive', 'Interactief')];
  const browser = {
    search: '?device=b', language: 'en', links, info: { devices, device: 'b', navigation: { '/live': 'Live', '/interactive': 'Controls' } },
  };
  const page = await openPage({ records, now, settings }, 'Hz', 1000, browser);
  assert.deepEqual(page.requests, ['info', '', 'settings'].map((part) => `/api/history${part && `/${part}`}?device=b&language=en`));
  assert.deepEqual(links.map(({ textContent }) => textContent), ['Live', 'Controls']);
  assert.equal(page.elements['device-choice'].hidden, false);
  assert.deepEqual([page.elements.device.value, ...page.elements.device.children.map(({ textContent }) => textContent)], ['b', 'Home', 'Shed']);
  page.elements.device.value = 'a';
  page.elements.device.onchange();
  assert.equal(page.window.location.search, '?device=a');
  assert.match(textOf(page.elements.changes), /DPS 13 · Stooklijn.*uit → H3.*Flow/);

  // One heat pump: no choice, and the page keeps asking for the same one
  const single = await openPage({ records, now }, 'Hz', 1000, { info: { devices: [devices[0]], device: 'a' } });
  assert.equal(single.elements['device-choice'].hidden, true);
  assert.deepEqual(single.requests, ['/api/history/info', '/api/history?device=a', '/api/history/settings?device=a']);
  // The chosen one is no longer there
  const gone = await openPage({ records, now }, 'Hz', 1000, { search: '?device=x', info: { devices: [devices[0]], device: 'x', connected: false } });
  assert.equal(gone.elements['device-choice'].hidden, false);

  // Modbus: the addresses without anything behind them
  const modbus = await openPage({ records, now });
  assert.deepEqual(modbus.requests, ['/api/history/info', '/api/history', '/api/history/settings']);
  assert.equal(modbus.elements.device.children.length, 0);
});

test('a telephone: the numbers on the axis of the pressure are completely visible', async () => {
  const now = Date.UTC(2026, 11, 30, 12, 2);
  const records = Array.from({ length: 300 }, (_, i) => ({
    at: now - 2 * MINUTE - (i + 1) * 5 * MINUTE, values: { highPressure: [2400, 2500, 2600], lowPressure: [700, 700, 700] },
  }));
  const page = await openPage({ records, now }, 'rpm', 310);
  page.elements.views.children.find((button) => button.dataset.view === 'refrigerant').onclick();
  const labels = findAll(page.elements.stack, (node) => node.attributes?.['text-anchor'] === 'end' && /^\d\.\d{3}$/.test(node.textContent));
  assert.ok(labels.length);
  // In the browser a number of this length is 31.3 pixels wide
  labels.forEach((label) => assert.ok(Number(label.attributes.x) >= 32, `${label.textContent} ends at ${label.attributes.x}`));
});

test('every colour of the page has a value for the light and for the dark setting', () => {
  const css = fs.readFileSync(path.join(APP_DIR, 'public/styles/dashboard-charts.css'), 'utf8');
  const [dark, light] = [...css.matchAll(/:root \{([^}]*)\}/g)].map(([, block]) => new Set([...block.matchAll(/(--[\w-]+):/g)].map(([, name]) => name)));
  assert.match(css, /@media \(prefers-color-scheme: light\) \{\s*:root/);
  assert.deepEqual([...dark].filter((name) => !light.has(name)), []);
  const rest = css.slice(css.lastIndexOf('--neutral'));
  assert.deepEqual(rest.slice(rest.indexOf('}')).match(/#[0-9a-f]{3,8}\b(?=[;, ])|rgba?\(/g), null);
  const script = ['charts.js', 'charts-settings.js'].map((name) => fs.readFileSync(path.join(APP_DIR, 'public', name), 'utf8')).join('');
  assert.equal(script.match(/'#[0-9a-f]{3,8}'/g), null);
  for (const [, colour] of script.matchAll(/^ {4}\w+: \['[^']*', \d, '\w+', '(\w+)'/gm)) assert.ok(light.has(`--${colour}`), colour);
  for (const [, name] of `${css}${script}`.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(name === '--c' || dark.has(name), name);
});
