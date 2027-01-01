/**
 * Heating curve page of Aurora I/II: shows the values that the app already read, and keeps every control locked until
 * its own value is known. The script in the page runs unchanged.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../../public/heating_curve_line.html'), 'utf8');
const PRESET = 0x0314;
const L27 = 0x0810;
const L28 = 0x0811;
const L29 = 0x0812;
const ALL = [[PRESET, 18], [L27, 0], [L28, -5], [L29, 55]];
const CONTROLS = ['l28-slider', 'l29-slider', 'toggle-preset', 'toggle-l27', 'apply-btn'];

/** Opens the page; `cache()` and `read(address)` answer for the app, `retry()` runs the planned next attempt. */
function open({ cache, read = () => ({ ok: false }) }) {
  const elements = new Map();
  const drawing = new Proxy({}, { get: () => () => {}, set: () => true });
  function element(id) {
    if (!elements.has(id)) {
      const tag = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))[0];
      const classes = new Set();
      elements.set(id, {
        width: 700,
        height: 400,
        textContent: '',
        innerHTML: '',
        style: {},
        checked: false,
        value: '',
        disabled: / disabled/.test(tag),
        hidden: / hidden/.test(tag),
        classes,
        listeners: {},
        addEventListener(name, listener) {
          this.listeners[name] = listener;
        },
        getContext: () => drawing,
        classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      });
    }
    return elements.get(id);
  }
  const reads = [];
  const timers = [];
  const writes = [];
  const reply = (body, ok = true) => ({ ok, json: async () => body });
  const context = vm.createContext({
    document: { getElementById: element },
    window: { adlarPageBar: { isLight: () => false }, addEventListener() {} },
    setTimeout: (run) => timers.push(run),
    fetch: async (url, options) => {
      if (url === '/api/register-cache') {
        const entries = await cache();
        return entries
          ? reply(entries.map(([address, rawValue, isCoil = false]) => ({ address, rawValue, isCoil })))
          : reply({ error: 'Not connected' }, false);
      }
      const { address } = JSON.parse(options.body);
      reads.push(address);
      return reply(await read(address));
    },
    adlarAccessFetch: async (_url, options) => {
      writes.push(JSON.parse(options.body)); return reply({ ok: true });
    },
  });
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/i)[1], context);
  const settle = () => new Promise((resolve) => {
    setImmediate(() => setImmediate(resolve));
  });
  return {
    element,
    reads,
    timers,
    writes,
    settle,
    retry: async () => {
      timers.shift()(); await settle();
    },
  };
}

test('values that the app already read are shown at once, without asking the heat pump', async () => {
  const page = open({ cache: () => ALL });
  await page.settle();
  assert.deepEqual(page.reads, []);
  assert.equal(page.element('toggle-preset').checked, true);
  assert.equal(page.element('toggle-l27').checked, true);
  assert.match(page.element('prereqs-status').textContent, /zijn actief/);
  assert.equal(page.element('l28-value').textContent, -5);
  assert.equal(page.element('l29-value').textContent, '55°C');
  assert.match(page.element('load-status').textContent, /^Geladen — Preset=HL8 \(18\), L27=0, L28=-5 \(helling -0\.5\), L29=55°C$/);
  for (const id of CONTROLS) assert.equal(page.element(id).disabled, false, id);
  assert.equal(page.element('graph').hidden, false);
  assert.equal(page.timers.length, 0);
});

test('until a value is known nothing is shown as a setting and nothing can be changed', () => {
  const page = open({ cache: () => new Promise(() => {}) });
  for (const id of CONTROLS) assert.equal(page.element(id).disabled, true, id);
  assert.equal(page.element('graph').hidden, true);
  assert.equal(page.element('curve-info').hidden, true);
  assert.equal(page.element('load-status').textContent, 'Waarden ophalen…');
  assert.match(html, /id="l28-value">…</);
  assert.match(html, /id="prereqs-status">Waarden ophalen…</);
  assert.equal(page.element('prereqs-status').classes.has('missing'), false);
});

test('one value that fails does not hold back the others, and is asked again by itself', async () => {
  let answers = false;
  const page = open({
    cache: () => ALL.filter(([address]) => address !== PRESET),
    read: () => (answers ? { ok: true, rawValue: 18 } : { ok: false, error: 'Timeout' }),
  });
  await page.settle();
  assert.deepEqual(page.reads, [PRESET]);
  assert.equal(page.element('toggle-l27').checked, true);
  assert.equal(page.element('l28-slider').disabled, false);
  assert.equal(page.element('toggle-preset').disabled, true);
  assert.equal(page.element('prereqs-status').textContent, '', 'no verdict while one of both is unknown');
  for (let attempt = 0; attempt < 10; attempt++) await page.retry();
  assert.equal(page.element('toggle-preset').disabled, true);
  answers = true;
  await page.retry();
  assert.equal(page.element('toggle-preset').checked, true);
  assert.match(page.element('prereqs-status').textContent, /zijn actief/);
  assert.equal(page.timers.length, 0);
});

test('the page recovers by itself after the app was not reachable or not connected', async () => {
  let state = 'gone';
  const page = open({
    cache: () => {
      if (state === 'gone') throw new Error('Failed to fetch');
      return state === 'ready' ? ALL : null;
    },
  });
  await page.settle();
  assert.match(page.element('load-status').textContent, /vanzelf opnieuw/);
  state = 'starting';
  await page.retry();
  assert.equal(page.element('apply-btn').disabled, true);
  state = 'ready';
  await page.retry();
  assert.equal(page.element('apply-btn').disabled, false);
  assert.match(page.element('load-status').textContent, /^Geladen/);
});

test('a retry leaves what the user changed in the meantime alone', async () => {
  let known = ALL.filter(([address]) => address !== PRESET);
  const page = open({ cache: () => known });
  await page.settle();
  page.element('l29-slider').value = '60';
  page.element('l29-slider').listeners.input();
  page.element('toggle-l27').checked = false;
  await page.element('toggle-l27').listeners.change();
  known = ALL;
  await page.retry();
  assert.equal(page.element('l29-slider').value, '60');
  assert.equal(page.element('toggle-l27').checked, false);
  assert.deepEqual(page.writes, [{ address: L27, rawValue: 1, isCoil: false }]);
  assert.match(page.element('prereqs-status').textContent, /Niet voldaan: Custom stooklijn actief/);
});

test('another preset, a disabled custom curve, unsigned values and an unused curve are shown as they are', async () => {
  const other = open({ cache: () => [[PRESET, 4], [L27, 1], [L28, 0xFFFB], [L29, 48], [L27, 0, true]] });
  await other.settle();
  assert.equal(other.element('toggle-preset').checked, false);
  assert.equal(other.element('toggle-l27').checked, false);
  assert.match(other.element('prereqs-status').textContent, /Niet voldaan: Preset HL8 .*Custom stooklijn actief/);
  assert.equal(other.element('l28-value').textContent, -5);
  const unused = open({ cache: () => [[PRESET, 18], [L27, 0], [L28, 0], [L29, 0]] });
  await unused.settle();
  assert.equal(unused.element('l29-value').textContent, '55°C');
});
