/**
 * The bar at the right of the navigation: the same on every page of the three dashboards, with light or dark, the
 * connection, the time of the last reading and the version of the app.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '../../public');
const script = fs.readFileSync(path.join(PUBLIC, 'page-bar.js'), 'utf8');
const LIGHT = '(prefers-color-scheme: light)';

class Element {
  constructor(tag) {
    Object.assign(this, {
      tag, children: [], attributes: {}, listeners: {}, dataset: {}, style: {}, className: '', textContent: '', hidden: false,
    });
  }

  append(...nodes) {
    this.children = [...this.children.filter((child) => !nodes.includes(child)), ...nodes];
  }

  prepend(...nodes) {
    this.children = [...nodes, ...this.children];
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(name, listener) {
    this.listeners[name] = listener;
  }

  querySelectorAll(selector) {
    return this.children.filter((child) => `.${child.className}` === selector);
  }
}

/** Opens a page with two stylesheets; `reply(url)` answers for the app. */
function open({
  saved = null, systemLight = false, lang = 'nl', version = '1.2.3', pageData = {}, reply = () => ({ diagnostics: { connectionQuality: 'online' } }), blocked = false,
} = {}) {
  const storage = new Map(saved ? [['adlar-schema-theme', saved]] : []);
  const media = [{ mediaText: LIGHT }, { mediaText: '(max-width: 600px)' }, { mediaText: LIGHT }];
  const events = {};
  const themeChanges = [];
  const timers = [];
  const requests = [];
  const nav = new Element('nav');
  const mode = new Element('div');
  mode.className = 'schema-toolbar';
  nav.append(new Element('a'), mode);
  const system = { matches: systemLight, addEventListener: (_name, listener) => Object.assign(events, { system: listener }) };
  const document = {
    hidden: false,
    documentElement: Object.assign(new Element('html'), { lang }),
    body: { dataset: pageData },
    styleSheets: [{ cssRules: [{}, { media: media[0] }, { media: media[1] }] }, { cssRules: [{ media: media[2] }] }],
    createElement: (tag) => new Element(tag),
    querySelector: (selector) => (selector === 'nav' ? nav : version && { content: version }),
    addEventListener: (name, listener) => Object.assign(events, { [name]: listener }),
  };
  let later = 0;
  const clock = new Proxy(Date, { get: (date, key) => (key === 'now' ? () => Date.now() + later : date[key]) });
  const window = {
    matchMedia: () => system,
    Event: function Event(type) {
      this.type = type;
    },
    dispatchEvent: ({ type }) => themeChanges.push(type),
    addEventListener: (name, listener) => Object.assign(events, { [name]: listener }),
    setTimeout: (run) => timers.push(run),
    clearTimeout: () => timers.splice(0),
  };
  const refuse = () => {
    throw new Error('blocked');
  };
  vm.runInNewContext(script, {
    window,
    document,
    Date: clock,
    localStorage: blocked ? { getItem: refuse, setItem: refuse } : { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    fetch: async (url) => {
      requests.push(url);
      const body = await reply(url);
      return { ok: !body?.error, status: body === null ? 204 : 200, json: async () => body };
    },
  });
  const settle = () => new Promise((resolve) => {
    setImmediate(resolve);
  });
  const bar = () => nav.children.at(-1);
  const find = (name) => bar().children.find((child) => child.className.split(' ')[0] === name);
  return {
    api: window.adlarPageBar,
    root: document.documentElement,
    document,
    media,
    storage,
    events,
    themeChanges,
    timers,
    requests,
    system,
    settle,
    mode,
    bar,
    find,
    buttons: () => find('page-bar-theme').children,
    connection: () => find('page-bar-connection'),
    updated: () => find('page-bar-updated'),
    wait(ms) {
      later += ms;
    },
    async ready() {
      events.DOMContentLoaded();
      await settle();
    },
  };
}

test('a choice for light or dark wins from the device, on every page', async () => {
  const page = open({ saved: 'light' });
  // Before the page is there: nothing of the other theme is ever visible
  assert.deepEqual(page.media.map(({ mediaText }) => mediaText), ['all', '(max-width: 600px)', 'all']);
  assert.equal(page.root.style.colorScheme, 'light');
  assert.equal(page.api.isLight(), true);

  await page.ready();
  assert.deepEqual(page.buttons().map((button) => button.attributes['aria-pressed']), ['false', 'true', 'false']);
  page.buttons()[0].listeners.click();
  assert.equal(page.storage.get('adlar-schema-theme'), 'dark');
  assert.deepEqual(page.media.map(({ mediaText }) => mediaText), ['not all', '(max-width: 600px)', 'not all']);
  assert.equal(page.root.attributes['data-theme'], 'dark');
  assert.equal(page.api.isLight(), false);
  assert.equal(page.themeChanges.length, 2, 'a page that draws itself hears about it');

  page.buttons()[2].listeners.click();
  assert.deepEqual(page.media.map(({ mediaText }) => mediaText), [LIGHT, '(max-width: 600px)', LIGHT]);
});

test('without a choice the page follows the device, also when that changes', () => {
  const page = open({ saved: 'purple' });
  assert.equal(page.root.attributes['data-theme'], 'auto');
  assert.equal(page.api.isLight(), false);
  page.system.matches = true;
  page.events.system();
  assert.equal(page.api.isLight(), true);
  assert.equal(page.themeChanges.length, 2);
});

test('a choice in another tab, or before going back, is taken over; a browser that keeps nothing still works', async () => {
  const page = open();
  page.storage.set('adlar-schema-theme', 'light');
  page.events.storage({ key: 'something-else' });
  assert.equal(page.api.isLight(), false);
  page.events.storage({ key: 'adlar-schema-theme' });
  assert.equal(page.api.isLight(), true);
  page.storage.set('adlar-schema-theme', 'dark');
  page.events.pageshow({ persisted: true });
  assert.equal(page.api.isLight(), false);

  const blocked = open({ blocked: true });
  await blocked.ready();
  blocked.buttons()[1].listeners.click();
  assert.equal(blocked.api.isLight(), true);
});

test('the bar holds the controls of the page itself, light or dark, the connection, the last reading and the version', async () => {
  const page = open();
  await page.ready();
  assert.deepEqual(page.bar().children.map(({ className }) => className), [
    'schema-toolbar', 'page-bar-theme', 'page-bar-connection good', 'page-bar-updated', 'page-bar-version',
  ]);
  assert.equal(page.find('page-bar-version').textContent, 'v1.2.3');
  const unknown = open({ version: '' });
  await unknown.ready();
  assert.equal(unknown.find('page-bar-version'), undefined);
});

test('the connection is that of the heat pump, and says so when Homey itself does not answer', async () => {
  let answer = { diagnostics: { connectionQuality: 'online' } };
  const page = open({ reply: () => answer });
  await page.ready();
  assert.deepEqual(page.requests, ['/api/snapshot']);
  const next = async (value) => {
    answer = value;
    page.timers.pop()();
    await page.settle();
    return [page.connection().textContent, page.connection().className.split(' ')[1]];
  };
  assert.deepEqual(await next({ diagnostics: { connectionQuality: 'degraded' } }), ['Verbinding hapert', 'warning']);
  assert.deepEqual(await next({ diagnostics: { connectionQuality: 'offline' } }), ['Warmtepomp niet verbonden', 'bad']);
  assert.deepEqual(await next(null), ['Wachten op eerste meting', undefined]);
  assert.deepEqual(await next({ error: true }), ['Homey niet bereikbaar', 'bad']);
  assert.deepEqual(await next(Promise.reject(new Error('no network'))), ['Homey niet bereikbaar', 'bad']);
  assert.deepEqual(await next({ status: { connectionState: 'unknown' } }), ['Wachten op eerste meting', undefined]);
  assert.deepEqual(await next({ status: { connectionState: 'online' } }), ['Verbonden', 'good']);
});

test('a page with several heat pumps chooses which one; a late answer of the previous one does not count', async () => {
  const answers = {};
  const page = open({
    pageData: { connection: 'page' },
    reply: (url) => new Promise((resolve) => {
      answers[url] = resolve;
    }),
  });
  await page.ready();
  assert.deepEqual(page.requests, []);
  assert.equal(page.connection().textContent, 'Verbinden…');
  page.api.watch('/a');
  page.api.watch('/b');
  await page.settle();
  answers['/b']({ status: { connectionState: 'online' } });
  await page.settle();
  answers['/a']({ status: { connectionState: 'offline' } });
  await page.settle();
  assert.equal(page.connection().textContent, 'Verbonden');
  page.api.watch(null);
  assert.equal(page.connection().hidden, true);
  page.events.visibilitychange();
  await page.settle();
  assert.equal(page.requests.length, 2, 'nothing is asked any more');
});

test('the time is that of the last reading, and says so when it is outdated', async () => {
  const at = new Date();
  at.setHours(12, 34, 56, 0);
  let answer = { ts: at.getTime(), serverNowMs: at.getTime() + 59_000, diagnostics: { connectionQuality: 'online' } };
  const page = open({ reply: () => answer });
  await page.ready();
  const next = async (value) => {
    answer = value;
    page.timers.pop()();
    await page.settle();
    return [page.updated().textContent, page.updated().className];
  };
  assert.equal(page.updated().textContent, 'Bijgewerkt 12:34:56');
  assert.equal(page.updated().attributes.role, undefined, 'a screen reader does not read every new time aloud');
  // By the clock of Homey: that of the device with the browser may be wrong
  assert.deepEqual(await next({ ...answer, serverNowMs: at.getTime() + 61_000 }), ['Verouderd 12:34:56', 'page-bar-updated outdated']);
  // Without an answer the last time stays, and becomes outdated by itself
  assert.equal((await next({ ...answer, serverNowMs: at.getTime() }))[0], 'Bijgewerkt 12:34:56');
  assert.equal((await next({ error: true }))[0], 'Bijgewerkt 12:34:56');
  page.wait(61_000);
  assert.deepEqual(await next({ error: true }), ['Verouderd 12:34:56', 'page-bar-updated outdated']);
  // Tuya gives the time of its last datapoint, or none yet
  assert.deepEqual(await next({ status: { connectionState: 'online' }, data: { timestamp: Date.now() + 61_000 } }).then(([, name]) => name), 'page-bar-updated');
  const before = page.updated().textContent;
  assert.equal((await next({ status: { connectionState: 'online' }, data: { timestamp: null } }))[0], before);
  // Not today: then the time alone says too little
  assert.match((await next({ ts: new Date(2026, 11, 31, 12, 34).getTime(), diagnostics: {} }))[0], /^Verouderd 31 dec.*12:34$/);

  const none = open({ reply: () => null });
  await none.ready();
  assert.equal(none.updated().hidden, true);
});

test('the time of one heat pump never stands with another one', async () => {
  const page = open({ pageData: { connection: 'page' }, reply: (url) => (url === '/a' ? { ts: Date.now(), diagnostics: {} } : null) });
  await page.ready();
  page.api.watch('/a');
  await page.settle();
  assert.equal(page.updated().hidden, false);
  page.api.watch('/b');
  await page.settle();
  assert.equal(page.updated().hidden, true);
  page.api.watch('/a');
  await page.settle();
  page.api.watch(null);
  assert.equal(page.updated().hidden, true);
});

test('a hidden page asks nothing, and asks again as soon as it is visible', async () => {
  const page = open();
  await page.ready();
  page.document.hidden = true;
  page.timers.pop()();
  await page.settle();
  assert.equal(page.requests.length, 1);
  page.document.hidden = false;
  page.events.visibilitychange();
  await page.settle();
  assert.equal(page.requests.length, 2);
  assert.equal(page.timers.length, 1, 'one next attempt, not two');
});

test('every language has every text, and an unknown one gets English', async () => {
  const texts = vm.runInNewContext(`(${script.match(/const TEXTS = (\{[\s\S]*?\n {2}\});/)[1]})`);
  for (const language of Object.keys(texts)) assert.deepEqual(Object.keys(texts[language]), Object.keys(texts.en), language);
  const page = open({ lang: 'sv' });
  await page.ready();
  assert.equal(page.connection().textContent, 'Connected');
  page.root.lang = 'de';
  page.api.showTexts();
  assert.equal(page.connection().textContent, 'Verbunden');
  assert.equal(page.buttons()[0].attributes['aria-label'], 'Dunkel');
});

const pages = ['.', 'aurora3', 'tuya'].flatMap((folder) => fs.readdirSync(path.join(PUBLIC, folder))
  .filter((name) => name.endsWith('.html')).map((name) => path.join(folder, name)));

test('every page loads the bar after its own style, and has no connection, time or theme of its own', () => {
  assert.equal(pages.length, 15);
  for (const name of pages) {
    const html = fs.readFileSync(path.join(PUBLIC, name), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const at = head.indexOf('<link rel="stylesheet" href="/styles/page-bar.css">');
    assert.ok(at > 0 && at < head.indexOf('<script src="/page-bar.js"></script>'), name);
    assert.ok(Math.max(head.lastIndexOf('</style>'), head.lastIndexOf('<!-- PAGE_STYLE -->')) < at, name);
    assert.equal(head.lastIndexOf('<link rel="stylesheet"'), at, name);
    assert.doesNotMatch(html, /conn-dot|quality-badge|data-set-theme|matchMedia|Bijgewerkt|last-update|id="(indicator|freshness)"/, name);
    assert.equal(html.match(/<nav\b/g).length, 1, name);
  }
});

test('every page has a light theme, and no style of a page repeats the bar', () => {
  for (const name of pages) {
    const html = fs.readFileSync(path.join(PUBLIC, name), 'utf8');
    const styles = [...html.matchAll(/href="(\/styles\/(?!page-bar)[^"]+\.css)"/g)].map(([, file]) => fs.readFileSync(path.join(PUBLIC, file), 'utf8'));
    if (name.startsWith('tuya')) styles.push(fs.readFileSync(path.join(PUBLIC, 'tuya/dashboard.css'), 'utf8'));
    const css = [...styles, ...[...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(([, style]) => style)].join('\n');
    assert.match(css, /@media \(prefers-color-scheme: light\)/, name);
    assert.doesNotMatch(css, /page-bar|conn-dot|status-connection/, name);
  }
});
