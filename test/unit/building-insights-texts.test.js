/**
 * An insight and its recommendation are two different texts. They used to be the same string, so a
 * notification that shows both had every sentence twice (Home Assistant issue 25).
 * Runs against the compiled insights service of the three drivers, for every outcome and language.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'homey') return {};
  return originalLoad.call(this, request, parent, isMain);
};

const LANGUAGES = ['nl', 'en', 'de', 'fr'];
const DIAGNOSTICS = { confidence: 90, blockingReason: null, sampleCount: 500 };
const WEATHER = {
  UA: 0.3, pInt: 0.3, outdoorTemp: 10, maxHeatingPowerKw: 8,
};

function createService(driver, lang, { model, dynamicPricing = true, conditions = null }) {
  const { BuildingInsightsService } = require(`../../.homeybuild/lib/${driver}/services/building-insights-service`);
  const triggers = [];
  const settings = { building_insights_enabled: true, insights_min_confidence: 70, building_profile: 'average' };
  const service = new BuildingInsightsService({
    device: {
      homey: {
        __: (key) => key,
        i18n: { getLanguage: () => lang },
        flow: {
          getDeviceTriggerCard: (id) => ({
            trigger: async (_device, tokens) => {
              triggers.push({ id, tokens });
            },
          }),
        },
      },
      getSetting: (key) => settings[key],
      getCapabilityValue: (key) => (key === 'target_temperature.indoor' ? 21 : null),
    },
    buildingModelService: {
      getLearner: () => ({ getModel: () => model }),
      getDisplayModel: () => model,
      getPreHeatModel: () => model,
      getPreHeatConditions: () => conditions,
    },
    adaptiveControlService: { hasDynamicPricing: () => dynamicPricing },
    logger: () => {},
  });
  return { service, triggers };
}

// name, detector, situation, expected insight and recommendation in Dutch
const OUTCOMES = [
  ['insulation: high loss', 'detectInsulationInsights', { model: { C: 20, UA: 0.8 } },
    '🔴 Hoog verlies • Dak/muren/ramen', 'Laat de isolatie van dak, muren en ramen controleren.'],
  ['insulation: good', 'detectInsulationInsights', { model: { C: 20, UA: 0.1 } },
    '✅ Goed geïsoleerd', 'Je hoeft niets te doen.'],
  ['insulation: as expected', 'detectInsulationInsights', { model: { C: 20, UA: 0.3 } },
    '✅ Binnen verwachting', 'Je hoeft niets te doen.'],
  ['pre-heating: from the classes', 'detectPreHeatingInsights', { model: { C: 15, UA: 0.3 } },
    'Zeer langzaam (~24 uur voor 2°C)', 'Begin ongeveer 24 uur van tevoren met verwarmen voor 2 °C warmer.'],
  ['pre-heating: at this weather', 'detectPreHeatingInsights', { model: { C: 15, UA: 0.3 }, conditions: WEATHER },
    'Ongeveer 7 uur voor 2°C, bij 10°C buiten en vol vermogen',
    'Begin ongeveer 7 uur van tevoren met verwarmen op vol vermogen voor 2 °C warmer.'],
  ['pre-heating: not within 48 hours', 'detectPreHeatingInsights',
    { model: { C: 15, UA: 0.3 }, conditions: { ...WEATHER, outdoorTemp: -10, maxHeatingPowerKw: 3 } },
    '2 dagen of langer voor 2°C, bij -10°C buiten en vol vermogen',
    'Begin ruim op tijd met verwarmen: 2 °C warmer duurt bij dit weer 2 dagen of langer.'],
  ['storage: small and leaking', 'detectThermalStorageInsights', { model: { C: 5, UA: 0.8 } },
    '🔴 Kleine buffer • Veel verlies', 'Warmte vooraf opslaan heeft weinig zin.'],
  ['storage: small', 'detectThermalStorageInsights', { model: { C: 9, UA: 0.1 } },
    '🟡 Kleine buffer • Weinig verlies', 'Warmte vooraf opslaan levert weinig op.'],
  ['storage: leaking', 'detectThermalStorageInsights', { model: { C: 12, UA: 1.5 } },
    '🟠 Gem. buffer • Veel verlies', 'Warmte vooraf opslaan heeft weinig zin.'],
  ['storage: suitable with prices', 'detectThermalStorageInsights', { model: { C: 40, UA: 0.1 } },
    '🟢 Grote buffer • Weinig verlies', 'Verwarm extra in goedkope uren.'],
  ['storage: suitable without prices', 'detectThermalStorageInsights',
    { model: { C: 40, UA: 0.1 }, dynamicPricing: false },
    '🟢 Grote buffer • Weinig verlies • Voeg dynamische prijzen toe',
    'Verwarm dan extra in goedkope uren.'],
];

for (const driver of ['tuya', 'modbus', 'aurora3']) {
  for (const [name, detector, situation, dutchInsight, dutchRecommendation] of OUTCOMES) {
    test(`${driver}: ${name}: the flow gets two different texts in every language`, async () => {
      const seen = { insight: new Set(), recommendation: new Set() };
      for (const lang of LANGUAGES) {
        const { service, triggers } = createService(driver, lang, situation);
        await service.triggerInsightFlowCard(service[detector](DIAGNOSTICS));
        assert.strictEqual(triggers.length, 1);
        assert.strictEqual(triggers[0].id, 'building_insight_detected');
        const { insight, recommendation } = triggers[0].tokens;
        assert.ok(insight && recommendation, `${lang}: both texts are filled`);
        assert.ok(!recommendation.includes(insight) && !insight.includes(recommendation), `${lang}: ${insight}`);
        if (lang === 'nl') assert.deepStrictEqual([insight, recommendation], [dutchInsight, dutchRecommendation]);
        seen.insight.add(insight);
        seen.recommendation.add(recommendation);
      }
      assert.strictEqual(seen.insight.size, 4, 'the insight is translated');
      assert.strictEqual(seen.recommendation.size, 4, 'the recommendation is translated');
    });
  }

  test(`${driver}: profile insights have their own recommendation`, () => {
    const matches = createService(driver, 'nl', { model: { C: 15, UA: 0.3 } }).service.detectProfileMismatch(DIAGNOSTICS);
    const mismatch = createService(driver, 'nl', { model: { C: 40, UA: 0.05 } }).service.detectProfileMismatch(DIAGNOSTICS);
    assert.match(matches.insight, /^✅ Profiel 'average'/);
    assert.strictEqual(matches.recommendation, 'Je hoeft niets te doen.');
    assert.match(mismatch.insight, /^🔄 Wijzig naar '.+' profiel$/);
    assert.strictEqual(mismatch.recommendation, 'Kies dit gebouwprofiel in de instellingen.');
  });
}

test('one hour is singular, and an unknown language gets English', () => {
  const { getBuildingInsightTexts } = require('../../.homeybuild/lib/shared/adaptive/building-insight-texts');
  assert.match(getBuildingInsightTexts('en').advice.startPreHeating(1), / 1 hour ahead/);
  assert.match(getBuildingInsightTexts('de').advice.startPreHeating(1), / 1 Stunde vorher/);
  assert.match(getBuildingInsightTexts('fr').advice.startPreHeating(1), / 1 heure à/);
  assert.strictEqual(getBuildingInsightTexts('sv'), getBuildingInsightTexts('en'));
});
