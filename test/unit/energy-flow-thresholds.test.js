'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EnergyFlowThresholds, registerEnergyFlowThresholds } = require('../../.homeybuild/lib/shared/energy-flow-thresholds');

function harness() {
  const values = {
    daily_consumption_threshold: [{ threshold: 10 }, { threshold: 25 }, { threshold: 10 }],
    daily_cost_threshold: [{ threshold: 5 }, { threshold: 10 }],
    total_consumption_milestone: [{ milestone: 100 }, { milestone: 250 }],
  };
  const events = [];
  const cards = {};
  const store = { triggered_energy_milestones: [100] };
  const flow = {
    getDeviceTriggerCard(id) {
      if (!cards[id]) {
        cards[id] = {
          registerRunListener(fn) {
            this.run = fn;
          },
          getArgumentValues: async () => values[id],
          async trigger(device, tokens, state) {
            const admitted = await Promise.all(values[id].map((args) => this.run(args, state)));
            events.push({ id, threshold: state.threshold, admitted });
          },
        };
      }
      return cards[id];
    },
  };
  const device = {
    homey: { flow, clock: { getTimezone: () => 'Europe/Amsterdam' } },
    getStoreValue: (key) => store[key],
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
  };
  registerEnergyFlowThresholds(flow);
  let monitor = new EnergyFlowThresholds(device, assert.fail);
  return {
    events,
    restart() {
      monitor = new EnergyFlowThresholds(device, assert.fail);
    },
    check: (id, from, to, timestamp) => monitor.check(id, from, to, Date.parse(timestamp), () => ({})),
  };
}

test('each daily Flow runs once at its own threshold, including a jump over two thresholds', async () => {
  const h = harness();
  const id = 'daily_consumption_threshold';
  const sunday = '2026-03-29T21:59Z';
  await h.check(id, 9.9, 25, sunday);
  assert.deepEqual(h.events, [
    { id, threshold: 10, admitted: [true, false, true] },
    { id, threshold: 25, admitted: [false, true, false] },
  ]);
  h.restart();
  await h.check(id, 9.9, 26, sunday);
  assert.equal(h.events.length, 2);
  await h.check(id, 0, 10, '2026-03-29T22:01Z');
  assert.equal(h.events.length, 3);
});

test('daily cost must exceed each amount and negative prices cannot rearm it that day', async () => {
  const h = harness();
  const id = 'daily_cost_threshold';
  const date = '2026-07-01T14:00Z';
  await h.check(id, 4.9, 5, date);
  assert.equal(h.events.length, 0);
  await h.check(id, 5, 5.01, date);
  h.restart();
  await h.check(id, 4.8, 10.1, date);
  assert.deepEqual(h.events, [
    { id, threshold: 5, admitted: [true, false] },
    { id, threshold: 10, admitted: [false, true] },
  ]);
});

test('250 kWh is an absolute one-off milestone and legacy milestones survive an update', async () => {
  const h = harness();
  const id = 'total_consumption_milestone';
  await h.check(id, 99, 251, '2026-07-01T14:00Z');
  h.restart();
  await h.check(id, 249, 501, '2026-07-02T14:00Z');
  assert.deepEqual(h.events, [{ id, threshold: 250, admitted: [false, true] }]);
});

for (const driver of ['tuya', 'modbus', 'aurora3']) {
  test(`${driver}: measured power reaches the configured total, daily and cost thresholds`, async () => {
    const { EnergyTrackingService } = require(`../../.homeybuild/lib/${driver}/services/energy-tracking-service`);
    const now = Date.parse('2026-07-01T10:00Z');
    const store = { daily_consumption_kwh: 9.9 };
    const tokensByCard = {};
    let cost = 4.99;
    const optimizer = {
      getCurrentPrice: () => ({ price: 1 }),
      getEffectivePrice: () => 1,
      accumulateCost: (increment) => {
        cost += increment;
      },
      getAccumulatedDailyCost: () => cost,
      getState: () => ({}),
      getPriceData: () => [{ timestamp: now, price: 1 }],
    };
    const device = {
      homey: {
        clock: { getTimezone: () => 'Europe/Amsterdam' },
        flow: {
          getDeviceTriggerCard: (id) => ({
            getArgumentValues: async () => [{ milestone: 250, threshold: id === 'daily_cost_threshold' ? 5 : 10 }],
            trigger: async (target, tokens) => {
              tokensByCard[id] = tokens;
            },
          }),
        },
      },
      getStoreValue: (key) => store[key],
      setStoreValue: async (key, value) => {
        store[key] = value;
      },
      getSetting: (key) => key === 'price_optimizer_enabled',
      hasCapability: () => false,
    };
    const service = new EnergyTrackingService({ device, energyPriceOptimizer: optimizer });
    service.isEnabled = true;
    service.currentCumulativeEnergy = 249.9;
    await service.updateCumulativeEnergy({ value: 12000, timestamp: now - 60000 }, now);
    assert.deepEqual(tokensByCard.total_consumption_milestone, { total_consumption: 250.1, milestone_value: 250 });
    assert.deepEqual(tokensByCard.daily_consumption_threshold, { daily_consumption: 10.1, threshold_value: 10, exceeded_by: 0.1 });
    assert.equal(tokensByCard.daily_cost_threshold.average_price, 1);
    assert.equal(tokensByCard.daily_cost_threshold.daily_cost, cost);
  });
}
