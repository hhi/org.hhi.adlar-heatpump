/**
 * Interactive live monitoring pages: a value that the user chose stays in its field until the heat pump reports it.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicDir = path.resolve(__dirname, '../../public');

function page() {
  const listeners = {};
  const field = { id: 'mode', value: '0' };
  const clock = { now: 1_000_000 };
  const document = {
    activeElement: null,
    getElementById: (id) => (id === field.id ? field : null),
    addEventListener: (type, listener) => {
      listeners[type] = listener;
    },
  };
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(publicDir, 'edited-fields.js'), 'utf8'), { document, window, Date: { now: () => clock.now } });
  const fields = window.adlarEditedFields;
  return {
    field,
    document,
    clock,
    fields,
    choose(value) {
      field.value = value;
      listeners.change({ target: field });
    },
    refresh(reported) {
      if (fields.mayUpdate(field.id, reported)) field.value = String(reported);
      return field.value;
    },
  };
}

test('a written value stays until the heat pump reports it, then the field follows again', () => {
  const p = page();
  assert.equal(p.refresh('1'), '1');
  p.choose('2');
  assert.equal(p.refresh('1'), '2', 'a choice that has not been sent yet is kept');
  p.fields.written('mode', 2);
  assert.equal(p.refresh('1'), '2', 'the old value does not come back');
  assert.equal(p.refresh('2'), '2');
  assert.equal(p.refresh('0'), '0', 'a change made elsewhere is shown again');
});

test('a value that the heat pump does not take over gives way to the reported value', () => {
  const p = page();
  p.choose('2');
  p.fields.written('mode', 2);
  p.clock.now += 59_000;
  assert.equal(p.refresh('1'), '2');
  p.clock.now += 1_000;
  assert.equal(p.refresh('1'), '1');
});

test('a newer choice wins over the confirmation of an earlier one', () => {
  const p = page();
  p.choose('1');
  p.choose('2');
  p.fields.written('mode', 1);
  assert.equal(p.refresh('1'), '2');
});

test('unknown values and a field in use are left alone; numbers and booleans are compared by value', () => {
  const p = page();
  assert.equal(p.refresh(null), '0');
  p.document.activeElement = p.field;
  assert.equal(p.refresh('1'), '0');
  p.document.activeElement = null;
  p.fields.written('mode', 35);
  assert.equal(p.refresh('34.0'), '35');
  assert.equal(p.refresh('35.0'), '35.0');
  p.fields.written('mode', true);
  assert.equal(p.refresh(false), 'true');
  assert.equal(p.refresh(true), 'true');
  assert.equal(p.refresh(false), 'false');
});

test('both interactive pages use it for every write', () => {
  for (const file of ['dashboard-interactive.html', 'aurora3/dashboard-interactive.html']) {
    const source = fs.readFileSync(path.join(publicDir, file), 'utf8');
    assert.match(source, /<script src="\/edited-fields\.js"><\/script>/, file);
    assert.equal(source.match(/adlarEditedFields\.written\(/g).length, source.match(/adlarAccessFetch\(/g).length, file);
  }
});
