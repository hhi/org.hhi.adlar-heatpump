'use strict';

/**
 * The COP from the temperature difference is an estimate from the measurements only: equal measurements give an
 * equal COP, without a random part. For every COP calculator in this app.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const LIB = path.join(__dirname, '../../.homeybuild/lib');
const MEASURED = {
  inletTemperature: 30, outletTemperature: 35, compressorFrequency: 50, ambientTemperature: 5,
};

for (const part of ['shared', 'aurora3'].filter((name) => fs.existsSync(`${LIB}/${name}/services/cop-calculator.js`))) {
  const { COPCalculator } = require(`${LIB}/${part}/services/cop-calculator`);
  const cop = (changed) => {
    const result = COPCalculator.calculateCOP({ ...MEASURED, ...changed }, { forceMethod: 'temperature_difference' });
    assert.equal(result.method, 'temperature_difference');
    return result.cop;
  };

  test(`${part}: equal measurements give an equal COP`, () => {
    for (const difference of [0.5, 2, 5, 8, 12, 18]) {
      for (const ambientTemperature of [-10, 5, 30]) {
        const measured = { outletTemperature: 30 + difference, ambientTemperature };
        const found = new Set(Array.from({ length: 50 }, () => cop(measured)));
        assert.equal(found.size, 1, `${difference} K at ${ambientTemperature} °C: ${[...found]}`);
      }
    }
  });

  test(`${part}: the COP still follows the measurements`, () => {
    assert.ok(cop({ ambientTemperature: -10 }) < cop({ ambientTemperature: 0 }));
    assert.ok(cop({ ambientTemperature: 0 }) < cop({ ambientTemperature: 12 }));
    assert.ok(cop({ outletTemperature: 32 }) < cop({ outletTemperature: 35 }));
    assert.ok(cop({ isDefrosting: true }) < cop({}));
    assert.equal(cop({ compressorFrequency: 50, outletTemperature: 35 }), 3.08);
  });
}
