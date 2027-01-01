/**
 * Tuya live monitoring, Expert page: the dialog itself shows the progress, the error and the received value.
 * The page script runs unchanged on a minimal DOM.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const texts = { nl: require('../../locales/nl.json').tuya_dashboard };

class Element {
  constructor(tag) {
    Object.assign(this, {
      tag, children: [], listeners: {}, dataset: {}, attributes: {}, hidden: false, open: false, value: '', text: '',
    });
  }

  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join(' ');
  }

  set textContent(value) {
    this.children = [];
    this.text = String(value);
  }

  append(...nodes) {
    this.children.push(...nodes.map((node) => (node instanceof Element ? node : Object.assign(new Element('#text'), { text: String(node) }))));
  }

  prepend(...nodes) {
    const rest = this.children;
    this.children = [];
    this.append(...nodes);
    this.children.push(...rest);
  }

  replaceChildren(...nodes) {
    this.text = '';
    this.children = [];
    this.append(...nodes);
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  setAttribute(key, value) {
    this.attributes[key] = value;
  }

  all() {
    return [this, ...this.children.flatMap((child) => child.all())];
  }

  contains(node) {
    return this.all().includes(node);
  }

  reportValidity() {
    return true;
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
  }
}

test('the control dialog reports progress, the received value and errors itself', async () => {
  const html = fs.readFileSync(path.join(root, 'public/tuya/index.html'), 'utf8');
  const ids = Object.fromEntries([...html.matchAll(/<(\w+)[^>]* id="([\w-]+)"/g)].map(([, tag, id]) => [id, new Element(tag)]));
  ids['control-dialog'].append(ids['dialog-content'], ids['dialog-error'], ids['dialog-status']);
  const state = { value: 35, status: 'sent', refuse: false };
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const routes = {
    '/api/texts': () => texts,
    '/api/devices': () => [{ id: 'a', name: 'Demo' }],
    '/api/devices/a/snapshot': () => ({ status: { connectionState: 'online', faultActive: null }, data: { timestamp: 1, freshness: 'live' } }),
    '/api/devices/a/capabilities': () => [{
      id: 'target_temperature', title: 'Setpoint', type: 'number', min: 15, max: 60, unit: '°C', writable: true, value: state.value,
    }],
    '/api/devices/a/dps': () => [{
      id: 4, name: 'Setpoint', raw: state.value, value: state.value, capabilities: ['target_temperature'], writable: ['target_temperature'],
    }],
    '/api/devices/a/commands/1': () => ({
      id: '1', capability: 'target_temperature', value: 40, status: state.status,
    }),
  };
  const timers = [];
  const connections = [];
  const storage = () => ({ getItem: () => null, setItem: () => {} });
  const window = {
    location: { pathname: '/expert' },
    AbortController,
    Node: Element,
    setTimeout: (callback, ms) => timers.push({ callback, ms }),
    clearTimeout: () => {},
    addEventListener: () => {},
    adlarPageBar: { add() {}, showTexts() {}, showConnection: (value) => connections.push(value) },
    adlarAccessFetch: async () => (state.refuse ? json({ error: 'invalid_value' }, 400) : json({ id: '1' }, 202)),
  };
  const document = {
    hidden: false,
    documentElement: {},
    body: { dataset: {} },
    getElementById: (id) => ids[id],
    createElement: (tag) => new Element(tag),
    createTextNode: (text) => text,
    addEventListener: () => {},
    querySelectorAll: () => Object.values(ids).flatMap((node) => node.all()).filter((node) => node.dataset.capability),
  };
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/tuya/dashboard.js'), 'utf8'), {
    window, document, navigator: { language: 'nl' }, localStorage: storage(), sessionStorage: storage(), fetch: async (route) => json(routes[route]()),
  });
  await settle();
  const refresh = async () => {
    timers.filter((timer) => timer.ms === 5000).pop().callback();
    await settle();
  };

  assert.deepEqual(connections, ['online'], 'the bar at the top shows the connection');

  ids.content.all().find((node) => node.className === 'btn-write').listeners.click();
  assert.equal(ids['control-dialog'].open, true);
  const form = ids['dialog-content'].all().find((node) => node.tag === 'form');
  const submit = async (value) => {
    form.all().find((node) => node.tag === 'input').value = value;
    await form.listeners.submit({ preventDefault() {} });
    await settle();
  };

  await submit('40');
  assert.ok(ids['dialog-status'].textContent.includes(texts.nl.sent), ids['dialog-status'].textContent);
  assert.match(ids['dialog-content'].textContent, /: 35 °C/);

  state.value = 40;
  state.status = 'observed';
  await refresh();
  assert.ok(ids['dialog-status'].textContent.includes(texts.nl.observed));
  assert.match(ids['dialog-content'].textContent, /: 40 °C/);

  state.refuse = true;
  await submit('99');
  assert.equal(ids['dialog-error'].hidden, false);
  assert.equal(ids['dialog-error'].textContent, texts.nl.invalid_value);
  await refresh();
  assert.equal(ids['dialog-error'].hidden, false, 'the error stays until the next attempt');
  assert.equal(ids['dialog-status'].textContent, '', 'the progress of the earlier command is gone');

  state.refuse = false;
  await submit('40');
  assert.equal(ids['dialog-error'].hidden, true);
  ids.content.all().find((node) => node.className === 'btn-write').listeners.click();
  assert.equal(ids['dialog-status'].textContent, '', 'a new dialog starts empty');
});
