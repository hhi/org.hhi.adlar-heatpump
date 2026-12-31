/**
 * G19 and 3.19.3: the app shows the median of the learned model over the past week, because the learned
 * values sway for days while the house stays the same. The pre-heat estimate uses the mean over the past
 * day; learning and heating control use the learner itself.
 */

'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};

const { ModelHistory } = require('../../.homeybuild/lib/shared/adaptive/model-history');
const { BuildingModelService: TuyaBuildingModel } = require('../../.homeybuild/lib/tuya/services/building-model-service');
const { BuildingModelService: ModbusBuildingModel } = require('../../.homeybuild/lib/modbus/services/building-model-service');
const { BuildingModelService: Aurora3BuildingModel } = require('../../.homeybuild/lib/aurora3/services/building-model-service');

const HOUR = 3600 * 1000;
const START = Date.UTC(2026, 10, 2, 0, 0, 0);
const close = (a, b) => Math.abs(a - b) < 1e-9;

function fillHours(history, startMs, hours, modelAt, samplesPerHour = 12) {
  for (let h = 0; h < hours; h++) {
    for (let i = 0; i < samplesPerHour; i++) history.addSample(startMs + h * HOUR + i * 5 * 60 * 1000, modelAt(h, i));
  }
}

// ==================== ModelHistory ====================

test('a house of 0.16 kW/K stays 0.16 while the learned heat loss sways between 0.08 and 0.24', () => {
  const history = new ModelHistory();
  // A sway that lasts almost two days, and one day on which a window stood open
  const learned = (h) => (h >= 126 && h < 150 ? 0.32 : 0.16 + 0.08 * Math.sin((2 * Math.PI * h) / 42));
  fillHours(history, START, 169, (h) => ({
    C: 12, UA: learned(h), pInt: 0.3, g: 0.9,
  }));
  const median = history.getMedian(START + 168 * HOUR);
  assert.ok(Math.abs(median.UA - 0.16) < 0.016, `within 10% of the real value, is ${median.UA}`);
  assert.ok(close(median.C, 12) && close(median.pInt, 0.3) && close(median.g, 0.9));
  // The average is pulled up by the open window
  const mean = Array.from({ length: 168 }, (_, h) => learned(h)).reduce((a, b) => a + b) / 168;
  assert.ok(Math.abs(median.UA - 0.16) < Math.abs(mean - 0.16));
});

test('the mean covers the past day only, the median the past week', () => {
  const history = new ModelHistory();
  // Six days of 0.16, then a day with an afternoon dip: three hours with a higher UA and a lower P_int
  fillHours(history, START, 6 * 24, () => ({ C: 14, UA: 0.16, pInt: 0.3 }));
  const lastDay = START + 6 * 24 * HOUR;
  fillHours(history, lastDay, 25, (h) => (h >= 15 && h < 18 ? { C: 12, UA: 0.3, pInt: 0.2 } : { C: 12, UA: 0.2, pInt: 0.3 }));
  const mean = history.getMean(lastDay + 24 * HOUR);
  assert.ok(close(mean.C, 12));
  assert.ok(close(mean.UA, (21 * 0.2 + 3 * 0.3) / 24));
  assert.ok(close(mean.pInt, (21 * 0.3 + 3 * 0.2) / 24));
  const median = history.getMedian(lastDay + 24 * HOUR);
  assert.ok(close(median.C, 14) && close(median.UA, 0.16) && close(median.pInt, 0.3));
});

test('nine real days: the shown heat loss stays within 10% of the heat balance of the house', () => {
  // Heat loss per hour as learned on 21–29 December 2026: the daily lowest, mean and highest value (kW/K).
  // The heat balance over the same days (heat / hours / temperature difference) gives 0.150.
  const days = [[0.10, 0.15, 0.20], [0.15, 0.16, 0.18], [0.11, 0.14, 0.16], [0.10, 0.17, 0.23], [0.09, 0.19, 0.28],
    [0.06, 0.08, 0.11], [0.12, 0.16, 0.23], [0.13, 0.16, 0.21], [0.12, 0.15, 0.19]];
  const history = new ModelHistory();
  const learned = (h) => {
    const [low, mean, high] = days[Math.min(8, Math.floor(h / 24))];
    const part = h % 24;
    return part < 6 ? low : (part >= 18 && high) || mean;
  };
  fillHours(history, START, days.length * 24 + 1, (h) => ({ C: 14, UA: learned(h), pInt: 0.3 }));
  for (const day of [7, 8, 9]) {
    const { UA } = history.getMedian(START + day * 24 * HOUR);
    assert.ok(Math.abs(UA - 0.15) <= 0.015, `day ${day}: ${UA}`);
  }
});

test('an hour holds the mean of its samples', () => {
  const history = new ModelHistory();
  fillHours(history, START, 19, (h, i) => ({ C: 10 + (i % 2) * 2, UA: 0.2, pInt: 0.3 }));
  assert.ok(close(history.getMedian(START + 18 * HOUR).C, 11));
});

test('fewer than 18 hours gives null', () => {
  const history = new ModelHistory();
  fillHours(history, START, 18, () => ({ C: 12, UA: 0.16, pInt: 0.3 })); // 17 completed, the 18th still runs
  assert.strictEqual(history.getMedian(START + 17 * HOUR), null);
  history.addSample(START + 18 * HOUR, { C: 12, UA: 0.16, pInt: 0.3 });
  assert.ok(history.getMedian(START + 18 * HOUR));
});

test('an hour with fewer than 6 samples does not count', () => {
  const history = new ModelHistory();
  fillHours(history, START, 30, () => ({ C: 12, UA: 0.16, pInt: 0.3 }), 5);
  assert.strictEqual(history.getHourCount(), 0);
  assert.strictEqual(history.getMedian(START + 30 * HOUR), null);
});

test('hours older than a week drop out', () => {
  const history = new ModelHistory();
  fillHours(history, START, 168, () => ({ C: 20, UA: 0.5, pInt: 1 }));
  fillHours(history, START + 168 * HOUR, 170, () => ({ C: 12, UA: 0.16, pInt: 0.3 }));
  assert.ok(history.getHourCount() <= 169);
  const median = history.getMedian(START + 337 * HOUR);
  assert.ok(close(median.C, 12) && close(median.UA, 0.16) && close(median.pInt, 0.3));
  assert.ok(JSON.stringify(history.getState()).length < 12000, 'a week stays small in the store');
});

test('after a gap of more than a week the old hours no longer give a model', () => {
  const history = new ModelHistory();
  fillHours(history, START, 25, () => ({ C: 12, UA: 0.16, pInt: 0.3 }));
  assert.ok(history.getMedian(START + 100 * HOUR));
  assert.strictEqual(history.getMedian(START + 200 * HOUR), null);
});

test('hours stored before 3.19.3 have no solar gain and still count for the rest', () => {
  const history = new ModelHistory();
  const first = Math.floor(START / HOUR);
  history.restoreState({
    hours: Array.from({ length: 24 }, (_, i) => ({
      hour: first + i, C: 12, UA: 0.16, pInt: 0.3,
    })),
    current: null,
  });
  const median = history.getMedian(START + 24 * HOUR);
  assert.ok(close(median.UA, 0.16));
  assert.strictEqual('g' in median, false);
});

test('addSample reports a completed hour and ignores an invalid model', () => {
  const history = new ModelHistory();
  const model = { C: 12, UA: 0.16, pInt: 0.3 };
  for (let i = 0; i < 12; i++) assert.strictEqual(history.addSample(START + i * 5 * 60 * 1000, model), false);
  assert.strictEqual(history.addSample(START + HOUR, model), true);
  for (const bad of [{ C: 0, UA: 0.16, pInt: 0.3 }, { C: 12, UA: -1, pInt: 0.3 }, { C: 12, UA: 0.16, pInt: NaN }, null]) {
    assert.strictEqual(history.addSample(START + HOUR + 60000, bad), false);
  }
  assert.strictEqual(history.getState().current.count, 1);
});

test('clear forgets every hour', () => {
  const history = new ModelHistory();
  fillHours(history, START, 25, () => ({ C: 12, UA: 0.16, pInt: 0.3 }));
  history.clear();
  assert.strictEqual(history.getHourCount(), 0);
  assert.strictEqual(history.getState().current, null);
});

test('state survives a round trip and invalid state is rejected', () => {
  const history = new ModelHistory();
  fillHours(history, START, 25, (h) => ({ C: 12 + h / 10, UA: 0.16, pInt: 0.3 }));
  const copy = new ModelHistory();
  assert.strictEqual(copy.restoreState(JSON.parse(JSON.stringify(history.getState()))), true);
  assert.deepStrictEqual(copy.getMedian(START + 24 * HOUR), history.getMedian(START + 24 * HOUR));
  assert.deepStrictEqual(copy.getState(), history.getState());

  const empty = new ModelHistory();
  assert.strictEqual(empty.restoreState(null), false);
  assert.strictEqual(empty.restoreState({
    hours: [{
      hour: 'x', C: 12, UA: 0.16, pInt: 0.3,
    }, {
      hour: 5, C: 12, UA: 0, pInt: 0.3,
    }],
    current: {
      hour: 6, C: 0, UA: 0, pInt: 0, count: 3,
    },
  }), false);
  assert.strictEqual(empty.getHourCount(), 0);
});

// ==================== BuildingModelService ====================

function mockDevice(store) {
  const settings = { building_model_enabled: true, building_model_forgetting_factor: 0.999 };
  // Heating mode as each driver reads it: Tuya adlar_enum_mode, Aurora II adlar_mode, Aurora III adlar_mode_aurora3
  const capabilities = {
    adlar_enum_mode: 'heating', adlar_mode: '1', adlar_mode_aurora3: '2', adlar_state_defrost_state: false, adlar_cop: 3.5,
  };
  return {
    serviceCoordinator: {
      getAdaptiveControl: () => ({ getExternalTemperatureService: () => ({ getIndoorTemperature: () => 20.1, getIndoorStaleness: () => 'fresh' }) }),
      getEnergyTracking: () => ({ getCurrentPowerMeasurement: () => ({ value: 1200 }) }),
    },
    getSetting: (key) => settings[key] ?? null,
    getStoreValue: async (key) => store[key] ?? null,
    setStoreValue: async (key, value) => {
      store[key] = value;
    },
    getCapabilityValue: (key) => capabilities[key] ?? null,
    hasCapability: () => false,
    getOutdoorTemperatureWithFallback: () => 5,
    homey: {
      setInterval: () => 0,
      clearInterval: () => {},
      __: (key) => key,
      i18n: { getLanguage: () => 'en' },
      flow: { getDeviceTriggerCard: () => ({ trigger: async () => {} }) },
    },
  };
}

const DRIVERS = [['Tuya', TuyaBuildingModel], ['Aurora II', ModbusBuildingModel], ['Aurora III', Aurora3BuildingModel]];

for (const [name, Service] of DRIVERS) {
  const newService = (store) => new Service({ device: mockDevice(store), buildingProfile: 'average', logger: () => {} });

  test(`${name}: the app shows the momentary model until the day fills, then the median`, async () => {
    const store = {};
    mock.timers.enable({ apis: ['Date'], now: START });
    try {
      const service = newService(store);
      for (let i = 0; i <= 12 * 12; i++) {
        mock.timers.setTime(START + i * 5 * 60 * 1000);
        // eslint-disable-next-line no-await-in-loop
        await service.collectAndLearn();
      }
      assert.deepStrictEqual(service.getDisplayModel(), service.getLearner().getModel(), '12 hours: not enough');

      for (let i = 12 * 12 + 1; i <= 24 * 12; i++) {
        mock.timers.setTime(START + i * 5 * 60 * 1000);
        // eslint-disable-next-line no-await-in-loop
        await service.collectAndLearn();
      }
      const { hours } = store.preheat_model_history;
      assert.strictEqual(hours.length, 24);
      const median = (key) => {
        const values = hours.map((h) => h[key]).sort((a, b) => a - b);
        return (values[11] + values[12]) / 2;
      };
      const model = service.getDisplayModel();
      for (const key of ['C', 'UA', 'pInt', 'g']) assert.ok(close(model[key], median(key)), key);
      assert.ok(close(model.tau, median('C') / median('UA')));
      const momentary = service.getLearner().getModel();
      assert.strictEqual(model.confidence, momentary.confidence);
      const status = await service.getDiagnosticStatus();
      assert.ok(close(status.confidence, model.confidence) && close(status.tau, model.tau), 'the shown values are the same');

      // The pre-heat estimate: the mean over the day
      const mean = (key) => hours.reduce((sum, h) => sum + h[key], 0) / 24;
      const preHeat = service.getPreHeatModel();
      for (const key of ['C', 'UA', 'pInt']) assert.ok(close(preHeat[key], mean(key)), key);
      const conditions = service.getPreHeatConditions();
      assert.ok(close(conditions.UA, preHeat.UA) && close(conditions.pInt, preHeat.pInt), 'conditions use the same model');

      const restarted = newService(store);
      await restarted.initialize();
      const restored = { ...restarted.getDisplayModel(), confidence: model.confidence };
      assert.deepStrictEqual(restored, model, 'the history survives a restart');
    } finally {
      mock.timers.reset();
    }
  });

  test(`${name}: a model reset and a profile change clear the history`, async () => {
    for (const act of [(s) => s.reset(), (s) => s.softReset('heavy')]) {
      const store = {};
      mock.timers.enable({ apis: ['Date'], now: START });
      try {
        const service = newService(store);
        for (let i = 0; i <= 24 * 12; i++) {
          mock.timers.setTime(START + i * 5 * 60 * 1000);
          // eslint-disable-next-line no-await-in-loop
          await service.collectAndLearn();
        }
        assert.strictEqual(store.preheat_model_history.hours.length, 24);
        // eslint-disable-next-line no-await-in-loop
        await act(service);
        assert.deepStrictEqual(store.preheat_model_history, { hours: [], current: null });
        assert.deepStrictEqual(service.getDisplayModel(), service.getLearner().getModel());
      } finally {
        mock.timers.reset();
      }
    }
  });
}

for (const [name, Service] of DRIVERS) {
  test(`${name}: the thermal correction of the control uses the learner, not the shown model`, () => {
    const momentary = {
      C: 30, UA: 0.1, g: 0.5, pInt: 0, tau: 300, confidence: 90,
    };
    const calculate = (shown) => Service.prototype.calculateThermalAdjustment.call({
      learner: { getModel: () => momentary },
      getDisplayModel: () => shown,
      getSolarRadiationWithPriority: () => ({ radiation: 0, source: 'test' }),
      device: { homey: { clock: { getTimezone: () => 'Europe/Amsterdam' } } },
      logger: () => {},
    }, { indoorTemp: 19, targetIndoorTemp: 21, outdoorTemp: 5 });
    const result = calculate({ ...momentary, C: 1, tau: 10 });
    assert.strictEqual(result.adjustment, 0.5);
    assert.match(result.reason, /τ=300h/);
  });
}
