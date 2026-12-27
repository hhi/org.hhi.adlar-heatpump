/**
 * Oil return in live monitoring and in the widget (v3.19.0): shown wherever defrosting is shown, and left out where the
 * heat pump does not report it.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const STATE = 'adlar_state_oil_return';
const DRIVERS = {
  aurora2: { pages: 'public', service: 'modbus' },
  aurora3: { pages: 'public/aurora3', service: 'aurora3' },
};
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const settle = () => new Promise((resolve) => {
  setImmediate(resolve);
});

function functionFrom(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}

function device(caps) {
  return {
    getName: () => 'Test',
    hasCapability: (id) => id in caps,
    getCapabilityValue: (id) => caps[id] ?? null,
  };
}

// Run the script of the widget itself and return what it draws
async function widget(state, language) {
  const root = { innerHTML: '', textContent: '' };
  const texts = JSON.parse(read(`locales/${language}.json`));
  const context = {
    document: { getElementById: () => root, documentElement: {} },
    window: { addEventListener() {} },
    setInterval() {},
    clearInterval() {},
  };
  const [, script] = read('widgets/adlar-live-operation/public/index.html').match(/<script>([\s\S]*)<\/script>/);
  vm.runInNewContext(script, context);
  context.onHomeyReady({
    __: (key) => key.split('.').reduce((node, part) => node?.[part], texts) ?? key,
    getDeviceIds: () => ['id'],
    api: async () => state,
    ready() {},
  });
  await settle();
  return root.innerHTML;
}

async function schema(driver, caps) {
  const texts = new Map();
  let markup = '';
  const container = {
    querySelector: () => (markup ? {} : null),
    set innerHTML(html) {
      markup = html;
      for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
        texts.set(id, { textContent: '', classList: { toggle() {} }, setAttribute() {} });
      }
    },
  };
  vm.runInNewContext(read('public/schema-renderer.js'), {
    document: {
      body: { dataset: { driver } },
      documentElement: { setAttribute() {} },
      getElementById: (id) => (id === 'schema-wrap' ? container : texts.get(id)),
      querySelectorAll: () => [],
    },
    localStorage: { getItem() {}, setItem() {} },
    window: { setInterval() {} },
    fetch: async (url) => ({ status: 200, ok: true, json: async () => (url === '/api/snapshot' ? { sensors: {}, status: {} } : caps) }),
  });
  await settle();
  return { value: texts.get('sc-z2-oil-return').textContent, markup };
}

for (const [driver, { pages, service }] of Object.entries(DRIVERS)) {
  const { buildLiveOperationWidgetState } = require(`../../.homeybuild/lib/${service}/services/widget-state-service`);

  test(`${driver}: the widget shows the oil return in every language`, async () => {
    for (const [language, label, yes, no] of [
      ['en', 'Oil return', 'Yes', 'No'], ['nl', 'Olieretour', 'Ja', 'Nee'],
      ['de', 'Ölrückführung', 'Ja', 'Nein'], ['fr', 'Retour d’huile', 'Oui', 'Non'],
    ]) {
      for (const [active, value] of [[true, yes], [false, no]]) {
        const state = buildLiveOperationWidgetState({ device: device({ [STATE]: active }), snapshot: null });
        assert.equal(state.status.oilReturn, active);
        const html = await widget(state, language);
        assert.ok(html.includes(`${label}</div><div class="metric-value small">${value}</div>`), `${language} ${active}`);
      }
    }
  });

  test(`${driver}: the widget leaves the oil return out as long as it is unknown`, async () => {
    for (const caps of [{}, { [STATE]: null }]) {
      const state = buildLiveOperationWidgetState({ device: device(caps), snapshot: null });
      assert.equal(state.status.oilReturn, null);
      assert.ok(!(await widget(state, 'nl')).includes('Olieretour'));
    }
  });

  test(`${driver}: live monitoring reports an active oil return next to defrosting`, () => {
    const page = read(`${pages}/dashboard-live.html`);
    const bar = { hidden: null, innerHTML: '' };
    const context = { document: { getElementById: () => bar } };
    vm.runInNewContext(functionFrom(page, 'updateAlarmBar'), context);
    context.updateAlarmBar([{ id: STATE, value: true }, { id: 'adlar_defrosting', value: false }]);
    assert.equal(bar.hidden, false);
    assert.equal(bar.innerHTML, '<span class="status-chip">Olieretour actief</span>');
    for (const value of [false, null]) {
      context.updateAlarmBar([{ id: STATE, value }]);
      assert.equal(bar.hidden, true);
    }
    const group = page.split('\n').find((line) => line.includes("'adlar_defrost_count_24h'"));
    assert.ok(group.includes(`'${STATE}'`));
    assert.match(read(`${pages}/dashboard.html`), /name: 'Oil return',\s+value: snap\.status\.oilReturn\s+\? 'ja' : 'nee'/);
  });

  test(`${driver}: the process schema shows the confirmed state`, async () => {
    for (const [value, text] of [[true, 'Actief'], [false, 'Inactief'], [null, '—']]) {
      const page = await schema(driver, [{ id: STATE, value }]);
      assert.equal(page.value, text);
      assert.match(page.markup, driver === 'aurora3' ? /• Olieretour \(3-38\):/ : /• Olieretour \(0x0000\):/);
    }
  });
}

test('Tuya does not report the oil return: no line in the widget or in the process schema', async () => {
  const { buildLiveOperationWidgetState } = require('../../.homeybuild/lib/tuya/services/widget-state-service');
  const state = buildLiveOperationWidgetState({ device: device({}), connected: true, lastDataAt: null });
  assert.ok(!(await widget(state, 'nl')).includes('Olieretour'));
  const swaps = read('public/schema-renderer.js').match(/const TUYA_TEMPLATE_SWAPS = \[[\s\S]*?\n {2}\];/)[0];
  assert.ok(swaps.includes("['• Olieretour (0x0000):', '']"));
});
