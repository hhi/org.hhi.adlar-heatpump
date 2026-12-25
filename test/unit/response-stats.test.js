'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicDir = path.join(__dirname, '..', '..', 'public');
const LAST = Date.UTC(2026, 11, 23, 23, 35, 17);
const MINUTE = 60_000;
const STATS = {
  mismatches: 87,
  lastMismatch: {
    at: LAST, fc: 3, start: 0, kind: 'length', expected: 2, received: 8,
  },
  unconfirmed: 3,
  lastUnconfirmed: {
    at: LAST - 200 * MINUTE, start: 0x01FF, count: 2, address: 0x01FF, previous: 1, first: 39, second: 1,
  },
};

/** The page with the answer of the app; `appTime` is the clock of the app, in the Date header. */
function page() {
  const elements = {};
  for (const id of ['response-warning', 'response-details', 'response-details-text']) elements[id] = { textContent: '', hidden: true };
  const reply = { ok: true, stats: STATS, appTime: LAST };
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(publicDir, 'response-stats.js'), 'utf8'), {
    window,
    document: { getElementById: (id) => elements[id] },
    fetch: async () => {
      if (!reply.ok) throw new Error('offline');
      return { ok: true, json: async () => reply.stats, headers: { get: () => new Date(reply.appTime).toUTCString() } };
    },
  });
  return { elements, reply, load: () => window.adlarResponseStats.load() };
}

test('the warning disappears by itself an hour after the last wrong answer; the counters stay under Details', async () => {
  const p = page();
  p.reply.appTime = LAST + 59 * MINUTE;
  await p.load();
  assert.equal(p.elements['response-warning'].hidden, false);
  assert.match(p.elements['response-warning'].textContent, /genegeerd.*één tegelijk/);

  p.reply.appTime = LAST + 61 * MINUTE;
  await p.load();
  assert.equal(p.elements['response-warning'].hidden, true);
  assert.equal(p.elements['response-warning'].textContent, '');
  assert.equal(p.elements['response-details'].hidden, false);
  const details = p.elements['response-details-text'].textContent;
  assert.match(details, /Verworpen Modbus-antwoorden: 87 .*blok 0x0000 \(2 gevraagd, 8 ontvangen\)/);
  assert.match(details, /Niet bevestigd: 3 .*0x01FF: 1 → 39, herlezen 1/);
});

test('a new wrong answer brings the warning back, also when only a setting was not confirmed', async () => {
  const p = page();
  p.reply.appTime = LAST + 600 * MINUTE;
  p.reply.stats = { ...STATS, unconfirmed: 4, lastUnconfirmed: { ...STATS.lastUnconfirmed, at: LAST + 599 * MINUTE } };
  await p.load();
  assert.equal(p.elements['response-warning'].hidden, false);
});

test('nothing is shown without wrong answers, for Aurora III without the second counter, or when the app does not answer', async () => {
  const p = page();
  p.reply.stats = {
    mismatches: 0, lastMismatch: null, unconfirmed: 0, lastUnconfirmed: null,
  };
  await p.load();
  assert.deepEqual([p.elements['response-warning'].hidden, p.elements['response-details'].hidden], [true, true]);

  p.reply.stats = { mismatches: 1, lastMismatch: STATS.lastMismatch };
  await p.load();
  assert.deepEqual([p.elements['response-warning'].hidden, p.elements['response-details'].hidden], [false, false]);
  assert.doesNotMatch(p.elements['response-details-text'].textContent, /Niet bevestigd/);

  p.reply.ok = false;
  await p.load();
  assert.deepEqual([p.elements['response-warning'].hidden, p.elements['response-details'].hidden], [true, true]);
});

test('the change log pages load the script and have a place for the warning and the details', () => {
  for (const file of ['dashboard-changelog.html', 'aurora3/dashboard-changelog.html']) {
    if (!fs.existsSync(path.join(publicDir, file))) continue; // the Modbus app has no Aurora III driver
    const source = fs.readFileSync(path.join(publicDir, file), 'utf8');
    assert.match(source, /<script src="\/response-stats\.js"><\/script>/, file);
    assert.match(source, /adlarResponseStats\.load\(\)/, file);
    for (const id of ['response-warning', 'response-details', 'response-details-text']) assert.ok(source.includes(`id="${id}"`), `${file} ${id}`);
  }
});
