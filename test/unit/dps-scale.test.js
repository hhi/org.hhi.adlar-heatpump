/**
 * DPS scale factors must match the Tuya DP model of the heat pump.
 * The model lists a "scale" per DP (actual value = raw / 10^scale) in
 * docs/Heatpump specs/DPsettings2one.csv. The voltage DPs (103/111/112) had
 * scale 3 in the code while the model says scale 1: 2305 showed as 2.3 V.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};

const { AdlarMapping } = require('../../.homeybuild/lib/tuya/definitions/adlar-mapping');

/** Read "scale" per DP from the Tuya DP model; only DPs with scale > 0. */
function scalesFromSpec() {
  const csv = fs.readFileSync(
    path.join(__dirname, '../../docs/Heatpump specs/DPsettings2one.csv'),
    'utf8',
  );
  const scales = {};
  let dp = null;
  for (const line of csv.split(/\r?\n/)) {
    const id = line.match(/^(\d+);/);
    if (id) dp = Number(id[1]);
    const scale = line.match(/"scale"+:\s*(\d+)/);
    if (scale && dp !== null && Number(scale[1]) > 0) scales[dp] = Number(scale[1]);
  }
  return scales;
}

test('dpsScales matches the scale of every DP in the Tuya DP model', () => {
  const spec = scalesFromSpec();
  assert.ok(Object.keys(spec).length > 0, 'no scales found in the DP model');
  assert.deepStrictEqual({ ...AdlarMapping.dpsScales }, spec);
});

test('voltage: raw 2305 is 230.5 V on all three phases', () => {
  for (const dp of [103, 111, 112]) {
    assert.strictEqual(AdlarMapping.transformDpsValue(dp, 2305), 230.5);
  }
});

test('current, power and energy keep their scale', () => {
  assert.strictEqual(AdlarMapping.transformDpsValue(102, 10500), 10.5);
  assert.strictEqual(AdlarMapping.transformDpsValue(104, 25000), 2500);
  assert.strictEqual(AdlarMapping.transformDpsValue(105, 12345), 123.45);
});
