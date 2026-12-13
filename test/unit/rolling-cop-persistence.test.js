/**
 * RollingCOPCalculator persistence: export/import through JSON (as the device store does)
 * must keep the device callbacks, so the COP trend flow card still fires after a restart.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { RollingCOPCalculator } = require('../../.homeybuild/lib/shared/services/rolling-cop-calculator');

function createDevice(triggered) {
  return {
    triggerFlowCard: async (cardId, tokens) => {
      triggered.push({ cardId, tokens });
    },
    getCapabilityValue: () => 3.5,
  };
}

function point(minutesAgo, cop) {
  return {
    timestamp: Date.now() - minutesAgo * 60 * 1000, cop, method: 'test', confidence: 'high',
  };
}

async function fireTrendChange(calculator) {
  // Private members are reachable in the compiled JavaScript
  calculator.lastTrend = 'stable';
  await calculator.checkAndTriggerTrendChange({ trend: 'improving', trendStrength: 0.4 });
}

test('exportData stores only the data points', () => {
  const calculator = new RollingCOPCalculator({ device: createDevice([]) });
  calculator.addDataPoint(point(30, 3.2));
  const exported = calculator.exportData();
  assert.deepStrictEqual(Object.keys(exported), ['dataPoints']);
  assert.strictEqual(exported.dataPoints.length, 1);
});

test('trend flow card fires after export/import through JSON', async () => {
  const before = new RollingCOPCalculator({ device: createDevice([]) });
  before.addDataPoint(point(60, 3.0));
  before.addDataPoint(point(30, 3.4));
  const stored = JSON.parse(JSON.stringify(before.exportData()));

  const triggered = [];
  const after = new RollingCOPCalculator({ device: createDevice(triggered) });
  after.importData(stored);

  assert.strictEqual(after.exportData().dataPoints.length, 2);
  await fireTrendChange(after);
  assert.strictEqual(triggered.length, 1);
  assert.strictEqual(triggered[0].cardId, 'cop_trend_detected');
  assert.strictEqual(triggered[0].tokens.current_daily_cop, 3.5);
});

test('a config stored by an older version is ignored on import', async () => {
  const triggered = [];
  const calculator = new RollingCOPCalculator({ timeWindow: 24 * 60, device: createDevice(triggered) });
  // Older versions stored the whole config; as JSON the device became {}
  calculator.importData({ dataPoints: [point(30, 3.1)], config: { device: {}, timeWindow: 5 } });

  assert.strictEqual(calculator.config.timeWindow, 24 * 60);
  assert.strictEqual(typeof calculator.config.device.getCapabilityValue, 'function');
  assert.strictEqual(calculator.exportData().dataPoints.length, 1);
  await fireTrendChange(calculator);
  assert.strictEqual(triggered.length, 1);
});
