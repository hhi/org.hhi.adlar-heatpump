'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appDir = path.resolve(__dirname, '../..');
for (const kind of ['modbus', 'aurora3', 'tuya']) {
  const modulePath = path.join(appDir, `.homeybuild/lib/${kind}/services/dashboard-service.js`);
  if (!fs.existsSync(modulePath)) continue;
  const module = require(modulePath);
  const service = kind === 'tuya'
    ? new module.TuyaDashboardService({ appDir, timers: { setTimeout }, logger() {} })
    : new module.DashboardService({
      appDir,
      publicDir: kind === 'aurora3' && fs.existsSync(path.join(appDir, 'public/aurora3')) ? path.join(appDir, 'public/aurora3') : undefined,
      logger() {},
    });
  const request = (url) => new Promise((resolve, reject) => {
    const headers = {};
    let status;
    const response = {
      setHeader(name, value) {
        headers[name.toLowerCase()] = value;
      },
      writeHead(code, values) {
        status = code;
        Object.entries(values ?? {}).forEach(([name, value]) => {
          headers[name.toLowerCase()] = value;
        });
      },
      end(content) {
        resolve({
          status, headers, body: String(content), raw: content,
        });
      },
    };
    const handler = kind === 'tuya' ? service.handle : service._handleRequest;
    Promise.resolve(handler.call(service, { method: 'GET', url }, response)).catch(reject);
  });

  if (kind === 'modbus') {
    test('register changelog decodes signed temperatures and L28, retaining the raw words', async () => {
      service.setGetChangeLogCallback(() => new Map([
        [0x0300, { intervals: [], lastValue: 0xFFFB, previousValue: null }],
        [0x0811, { intervals: [], lastValue: 0xFFF1, previousValue: 0 }],
      ]));
      for (const [scale, expected] of [['x1', -5], ['x10', -0.5]]) {
        service.setGetTemperatureScaleCallback(() => scale);
        const result = await request('/api/register-changelog');
        const [temperature, coefficient] = JSON.parse(result.body);
        assert.equal(temperature.lastValue, 65531);
        assert.equal(temperature.lastValueDecoded, expected);
        assert.equal(temperature.previousValueDecoded, null);
        assert.equal(coefficient.lastValueDecoded, -15);
      }
    });
  }

  test(`${kind}: process schema has the app favicon and a consistent model/protocol title`, async () => {
    const page = await request('/processchema');
    assert.equal(page.status, 200);
    assert.match(page.body, /<link rel="icon" type="image\/png" sizes="32x32" href="\/favicon.png">/);
    const title = page.body.match(/<title>(.*?)<\/title>/)?.[1];
    assert.match(title, /\((?:Tuya|Modbus)\) — Processchema$/);
    assert.match(title, kind === 'aurora3' ? /Aurora III/ : /Aurora I\/II|BLN-TB/);
    const icon = await request('/favicon.png');
    assert.equal(icon.status, 200);
    assert.equal(icon.headers['content-type'], 'image/png');
    assert.ok(Buffer.isBuffer(icon.raw));
    assert.deepEqual(icon.raw, fs.readFileSync(path.join(appDir, 'assets/dashboard-favicon.png')));
    const overview = await request('/');
    assert.match(overview.body, /href="\/favicon.png"/);
  });

  test(`${kind}: every page shows the version of the app and can load the shared bar`, async () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(appDir, 'app.json'), 'utf8'));
    for (const url of ['/', '/interactive', '/live', '/expert', '/changelog', '/grafieken', '/processchema', ...(kind === 'aurora3' ? [] : ['/heating-curve'])]) {
      const page = await request(url);
      assert.equal(page.status, 200, url);
      assert.ok(page.body.includes(`<meta name="app-version" content="${version}">`), url);
      for (const [, file] of page.body.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js))"/g)) {
        const answer = await request(file);
        assert.equal(answer.status, 200, `${url} ${file}`);
        assert.match(answer.headers['content-type'], file.endsWith('.css') ? /^text\/css/ : /^text\/javascript/, `${url} ${file}`);
      }
    }
  });
}
