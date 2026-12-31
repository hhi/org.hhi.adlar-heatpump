/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
/**
 * Building Model Service - Service wrapper for BuildingModelLearner
 *
 * Manages lifecycle, data collection, and capability updates for the building
 * thermal model learning component.
 *
 * @version 1.4.0
 * @since 1.4.0
 */

import Homey from 'homey';
import {
  BuildingModelLearner,
  getPIntMultiplier,
  type BuildingModel,
  type BuildingModelConfig,
  type MeasurementData,
  type BuildingProfileType,
} from '../../shared/adaptive/building-model-learner';
import { isTransientBlockingKey, shouldShowBlocked } from '../../shared/adaptive/building-model-blocking';
import { HeatingPowerHistory } from '../../shared/adaptive/heating-power-history';
import { ModelHistory, type ModelParameters } from '../../shared/adaptive/model-history';
import { limitToClearSky } from '../../shared/utils/clear-sky';
import { EmitterDelayTracker, EMITTER_DELAY_SETTING_KEYS } from '../../shared/adaptive/emitter-delay-tracker';
import type { PreHeatConditions } from '../../shared/utils/preheat-calculator';
import { DeviceConstants } from '../constants';
import { getSolarHour, getZonedHour, resolveHomeyTimezone } from '../../shared/utils/time-format';

interface EnergyTrackingService {
  getCurrentPowerMeasurement(): { value: number } | null;
}

interface ServiceCoordinator {
  getEnergyTracking(): EnergyTrackingService | null;
}

interface DeviceWithServiceCoordinator extends Homey.Device {
  serviceCoordinator?: ServiceCoordinator;
}

// Minimal interface to avoid circular dependency with WeatherForecastService
interface IWeatherForecastService {
  getCurrentSolarRadiation(): number | null;
}

export interface BuildingModelServiceConfig {
  device: Homey.Device;
  buildingProfile?: BuildingProfileType;
  forgettingFactor?: number;
  enableDynamicPInt?: boolean;
  logger?: (msg: string, ...args: unknown[]) => void;
}

/**
 * Building Model Service
 *
 * Responsibilities:
 * - Initialize and manage BuildingModelLearner instance
 * - Collect sensor data every 5 minutes
 * - Update building model capabilities
 * - Persist state to device store
 * - Trigger milestone flow cards
 */
export class BuildingModelService {
  private device: Homey.Device;
  private learner: BuildingModelLearner;
  private logger: (msg: string, ...args: unknown[]) => void;
  private updateInterval: NodeJS.Timeout | null = null;
  private readonly UPDATE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
  private missingCapabilitiesLogged = new Set<string>();
  private weatherForecast: IWeatherForecastService | null = null;

  // v2.8.1: Track blocking reason for user-visible guard rail status
  // Set during each collectAndLearn() cycle; null = data flowing normally
  private lastBlockingReason: string | null = null;
  // Locale key for the blocking reason (used in Tau title)
  private lastBlockingReasonKey: string | null = null;
  // v3.4.3: consecutive cycles without an accepted sample (reset by an accepted sample);
  // insights show a transient blocking reason only once this streak persists
  private blockingStreak = 0;
  // ADR-062 A6: confidence at the previous capability update (null until initialised)
  private lastConfidence: number | null = null;
  private static readonly MILESTONE_STORE_KEY = 'building_model_milestone_70';
  /** G14: hourly mean thermal power of the past week, for the pre-heat estimate */
  private static readonly POWER_HISTORY_STORE_KEY = 'preheat_power_history';
  private powerHistory = new HeatingPowerHistory();
  private static readonly MODEL_HISTORY_STORE_KEY = 'preheat_model_history';
  private modelHistory = new ModelHistory(); // G19: the learned model per hour, for the mean over a day and the median over a week
  /** ADR-066: emitter delay (start value from the settings, learned from the samples) */
  private emitterDelay: EmitterDelayTracker;

  constructor(config: BuildingModelServiceConfig) {
    this.device = config.device;
    this.logger = config.logger || (() => { });

    // Get forgetting factor from config or device settings
    // Fallback 0.999 needed for backward compatibility (devices updated before setting existed)
    // Must match default in driver.settings.compose.json
    const forgettingFactor = config.forgettingFactor
      ?? this.device.getSetting('building_model_forgetting_factor')
      ?? 0.999;

    // ADR-066: Aurora III modes do not tell floor from radiators
    this.emitterDelay = new EmitterDelayTracker(this.device, null, this.logger);

    // Configure learner with optimal parameters
    const learnerConfig: BuildingModelConfig = {
      forgettingFactor, // From settings or default
      initialCovariance: 100, // High initial uncertainty
      minSamplesForConfidence: 288, // 24 hours @ 5min intervals
      buildingProfile: config.buildingProfile || 'average', // Default to average building
      enableDynamicPInt: config.enableDynamicPInt ?? true, // Enable by default
      timeZone: resolveHomeyTimezone(this.device.homey), // ADR-062 F2: P_int windows in local time
      emitterDelayMinutes: this.emitterDelay.getDelayMinutes(), // ADR-066 D1
      logger: this.logger,
    };

    this.learner = new BuildingModelLearner(learnerConfig);
  }

  /**
   * Initialize service
   * - Restore persisted state
   * - Start periodic data collection
   * - Update capabilities with current model
   */
  public async initialize(): Promise<void> {
    this.logger('BuildingModelService: Initializing...');

    // Restore state from device store
    const storedState = await this.device.getStoreValue('building_model_state');
    if (storedState) {
      // ADR-062 §2.5: the learner reports the outcome explicitly (also for a state with 0 samples)
      const sampleCountBefore = (storedState.sampleCount as number) ?? 0;
      const result = this.learner.restoreState(storedState);
      if (result.restored) {
        const model = this.learner.getModel();
        this.logger(
          `BuildingModelService: ✅ State RESTORED from store — ${this.learner.getState().sampleCount} samples, `
          + `confidence ${model.confidence.toFixed(0)}%, C=${model.C.toFixed(1)} kWh/°C, UA=${model.UA.toFixed(3)} kW/°C, `
          + `τ=${model.tau.toFixed(1)}h${result.covarianceProjected ? ' (P projected)' : ''}`,
        );
      } else {
        this.logger(
          `BuildingModelService: ⚠️ State REJECTED on restore (was ${sampleCountBefore} samples): `
          + `${result.reasons.join('; ')} — learning restarts from profile defaults`,
        );
      }
    } else {
      this.logger('BuildingModelService: ℹ️ No persisted state found — fresh start from profile defaults');
    }

    // G14: the power history is separate from the learner and survives a model reset
    if (this.powerHistory.restoreState(await this.device.getStoreValue(BuildingModelService.POWER_HISTORY_STORE_KEY))) {
      this.logger(`BuildingModelService: Power history restored — ${this.powerHistory.getHourCount()} hours`);
    }

    // G19: the hours of the model the pre-heat estimate averages over
    if (this.modelHistory.restoreState(await this.device.getStoreValue(BuildingModelService.MODEL_HISTORY_STORE_KEY))) {
      this.logger(`BuildingModelService: Model history restored — ${this.modelHistory.getHourCount()} hours`);
    }

    // ADR-066: the learned emitter delay and its hours are stored separately from the learner
    await this.emitterDelay.restore();
    this.emitterDelay.refreshStart();
    await this._applyEmitterDelay();

    // ADR-062 A6: a restored model above 70% does not fire the milestone again
    this.lastConfidence = this.learner.getModel().confidence;

    // Update capabilities with current model
    await this.updateModelCapabilities();

    // Update diagnostics capability with initial state
    await this.updateDiagnosticsCapability();

    // Start periodic updates (every 5 minutes)
    // ADR-062 A7: a repeated initialize() replaces the running interval instead of adding one
    if (this.updateInterval) {
      this.device.homey.clearInterval(this.updateInterval);
    }
    this.updateInterval = this.device.homey.setInterval(
      () => this.collectAndLearn().catch((err) => this.logger('Learning error:', err)),
      this.UPDATE_INTERVAL_MS,
    );

    this.logger(`BuildingModelService: Initialized successfully - timer started (interval: ${this.UPDATE_INTERVAL_MS / 1000}s)`);
  }

  /**
   * Collect current sensor data and update model
   */
  private async collectAndLearn(): Promise<void> {
    // Heartbeat log - fires every 5 minutes to verify timer is running
    this.logger('BuildingModelService: Timer tick - collecting data...');
    let accepted = false;

    try {
      // Check if building model learning is enabled
      const enabled = await this.device.getSetting('building_model_enabled');
      if (!enabled) {
        this.lastBlockingReason = 'Learning disabled in settings';
        this.lastBlockingReasonKey = 'building_model.blocked_disabled';
        this.logger('BuildingModelService: Learning disabled, skipping');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }

      // Get indoor temperature from external sensor
      // @ts-expect-error - Accessing MyDevice.serviceCoordinator (not in Homey.Device base type)
      const indoorTemp = this.device.serviceCoordinator
        .getAdaptiveControl()
        .getExternalTemperatureService()
        .getIndoorTemperature();

      if (indoorTemp === null) {
        this.lastBlockingReason = 'No indoor temperature (external sensor flow not running)';
        this.lastBlockingReasonKey = 'building_model.blocked_no_indoor_temp';
        this.logger('BuildingModelService: ❌ EXIT - No indoor temp available, skipping');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }
      this.logger(`BuildingModelService: ✅ Indoor temp OK: ${indoorTemp.toFixed(1)}°C`);

      // ADR-067 D2 (R27): a reading that has stayed the same for 24 h is not a measurement of the room
      // @ts-expect-error - Accessing MyDevice.serviceCoordinator (not in Homey.Device base type)
      const indoorStaleness = this.device.serviceCoordinator
        .getAdaptiveControl()
        .getExternalTemperatureService()
        .getIndoorStaleness();
      if (indoorStaleness === 'stale') {
        this.lastBlockingReason = 'Indoor temperature unchanged for 24 h (sensor or flow stopped)';
        this.lastBlockingReasonKey = 'building_model.blocked_indoor_temp_unchanged';
        this.logger('BuildingModelService: ❌ EXIT - Indoor temp unchanged for 24 h, skipping');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }

      // Get outdoor temperature with priority fallback (v2.0.2)
      // Uses device helper method: external sensor → heat pump sensor
      // @ts-expect-error - Accessing MyDevice.getOutdoorTemperatureWithFallback() (not in Homey.Device base type)
      const outdoorTemp = this.device.getOutdoorTemperatureWithFallback();

      if (outdoorTemp === null) {
        this.lastBlockingReason = 'No outdoor temperature (ambient sensor not available)';
        this.lastBlockingReasonKey = 'building_model.blocked_no_outdoor_temp';
        this.logger('BuildingModelService: ❌ EXIT - No outdoor temp available, skipping');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }
      this.logger(`BuildingModelService: ✅ Outdoor temp OK: ${outdoorTemp.toFixed(1)}°C`);

      // ADR-057 W2b (referentieproject): Mode gate — in non-heating modes the
      // thermal power does not heat the building, so the sample would bias C/UA.
      // Aurora III Modbus: register 4-2100 "Air Conditioning Modes" via adlar_mode_aurora3.
      // Verified values: 0=Off, 1=Cool, 2=Heat, 4=Auto. Auto is accepted because
      // the active heating/cooling operation is not separately known here.
      const heatingMode = this.device.getCapabilityValue('adlar_mode_aurora3') as string | null;
      const nonHeatingModes = ['0', '1']; // 0=Off, 1=Cool
      if (heatingMode !== null && nonHeatingModes.includes(heatingMode)) {
        this.lastBlockingReason = `Not in heating mode (current: ${heatingMode})`;
        this.lastBlockingReasonKey = 'building_model.blocked_dhw_mode';
        this.logger(`BuildingModelService: ⏭️ EXIT - Mode '${heatingMode}' does not heat the building, skipping`);
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }

      // DHW gate — while heating hot water the thermal power goes into the tank, not the
      // building. Aurora III Modbus: input register 3-9 bit 2 via adlar_dhw_active.
      if (this.device.getCapabilityValue('adlar_dhw_active') === true) {
        this.lastBlockingReason = 'Hot water heating active';
        this.lastBlockingReasonKey = 'building_model.blocked_dhw_active';
        this.logger('BuildingModelService: ⏭️ EXIT - DHW heating active, skipping sample');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }

      // ADR-057 W2b: Defrost gate — during defrost the machine EXTRACTS heat
      // from the system; the sample would be inverted relative to the model.
      // Aurora III Modbus: input register 3-38 bit 1 via adlar_state_defrost_state.
      const defrostActive = this.device.getCapabilityValue('adlar_state_defrost_state') as boolean | null;
      if (defrostActive === true) {
        this.lastBlockingReason = 'Defrost cycle active';
        this.lastBlockingReasonKey = 'building_model.blocked_defrost';
        this.logger('BuildingModelService: ⏭️ EXIT - Defrost active, skipping sample');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }

      // Get electrical power consumption
      // FIX: Use EnergyTrackingService to get the best available power measurement (internal or external)
      // This solves the issue where measure_power is 0 or unavailable (causing phantom high Tau values)
      let powerElectric = 0;
      // usage of EnergyTrackingService is MANDATORY for correct power readings
      // If this fails, we skip the cycle rather than using unreliable fallback data
      const energyTracking = (this.device as DeviceWithServiceCoordinator).serviceCoordinator?.getEnergyTracking();
      const powerMeasurement = energyTracking?.getCurrentPowerMeasurement();

      if (!powerMeasurement || typeof powerMeasurement.value !== 'number') {
        this.lastBlockingReason = 'No valid power measurement available';
        this.lastBlockingReasonKey = 'building_model.blocked_no_power';
        this.logger('BuildingModelService: ❌ EXIT - No valid power measurement available - skipping cycle');
        await this.updateModelCapabilities(); // Update UI to show blocked status
        return;
      }
      powerElectric = powerMeasurement.value;

      // ADR-057 W2b (referentieproject): COP gate — no fallback in the learning path.
      // ADR-060 §2.2: skip only when COP is missing/≤ 0 WITH active power. With the compressor
      // off (COP is 0 by definition) the building receives no heat-pump heat: learn with
      // thermal power 0 (cooldown samples carry UA/C information), unless the electrical power
      // indicates auxiliary electric heating. Unknown compressor state keeps the strict gate.
      const cop = this.device.getCapabilityValue('adlar_cop') as number | null;
      const compressorOn = this.device.getCapabilityValue('adlar_state_compressor_state') as boolean | null;
      let thermalPower: number;
      if (compressorOn === false) {
        if (powerElectric > DeviceConstants.BUILDING_MODEL_AUX_HEATING_THRESHOLD_W) {
          this.lastBlockingReason = `Compressor off with ${Math.round(powerElectric)}W power (auxiliary heating)`;
          this.lastBlockingReasonKey = 'building_model.blocked_aux_heating';
          this.logger(`BuildingModelService: ⏭️ EXIT - Compressor off at ${Math.round(powerElectric)}W, auxiliary heating assumed, skipping sample`);
          await this.updateModelCapabilities(); // Update UI to show blocked status
          return;
        }
        thermalPower = 0;
        this.logger(`BuildingModelService: Compressor off (${Math.round(powerElectric)}W) — learning with thermal power 0`);
      } else {
        if (cop === null || cop <= 0) {
          this.lastBlockingReason = 'No valid COP measurement (required for thermal power)';
          this.lastBlockingReasonKey = 'building_model.blocked_no_cop';
          this.logger('BuildingModelService: ⏭️ EXIT - No valid COP, skipping sample (no fallback in learning path)');
          await this.updateModelCapabilities(); // Update UI to show blocked status
          return;
        }
        thermalPower = (powerElectric / 1000) * cop; // Convert W to kW
      }

      // Get solar radiation with priority cascade (panel > KNMI > estimation)
      const { radiation: solarRadiation, source: solarSource } = this.getSolarRadiationWithPriority();
      this.logger(`BuildingModelService: Solar radiation ${solarRadiation.toFixed(0)} W/m² (source: ${solarSource})`);

      // Create measurement data (v2.7.0: include solarSource for conditional seasonal g)
      const measurement: MeasurementData = {
        timestamp: Date.now(),
        tIndoor: indoorTemp,
        tOutdoor: outdoorTemp,
        pHeating: thermalPower,
        solarRadiation,
        solarSource: solarSource as MeasurementData['solarSource'], // ADR-057 E3: full union incl. open_meteo
        deltaTPerHour: 0, // Calculated by learner
      };

      // Add measurement to learner
      this.learner.addMeasurement(measurement);
      accepted = true;

      // ADR-066 D3: the estimator gets the measured power; a new delay goes to the learner
      const delay = await this.emitterDelay.addSample({
        ...measurement,
        pIntMultiplier: this.learner.pIntMultiplierAt(measurement.timestamp),
      });
      if (delay.delayChanged) await this._applyEmitterDelay();

      // G14: an hour completed in the power history is persisted (not every sample)
      const heatPumpPower = HeatingPowerHistory.thermalPowerKw(powerElectric, compressorOn === false ? null : cop);
      if (this.powerHistory.addSample(measurement.timestamp, heatPumpPower)) {
        await this.persistPowerHistory();
      }
      // G19: likewise for the model the pre-heat estimate averages over
      if (this.modelHistory.addSample(measurement.timestamp, this.learner.getModel())) {
        await this.persistModelHistory();
      }

      // Clear blocking reason - data is flowing successfully
      this.lastBlockingReason = null;
      this.lastBlockingReasonKey = null;

      const state = this.learner.getState();
      this.logger(`BuildingModelService: ✅ Sample #${state.sampleCount} added (power: ${thermalPower.toFixed(2)}kW, COP: ${compressorOn === false ? 'n/a (compressor off)' : (cop ?? 0).toFixed(1)})`);

      // ADR-061: persist every accepted sample. Capability/diagnostic updates remain
      // rate-limited below, but learned RLS state should survive restart/update.
      try {
        await this.persistState();
        this.logger(`BuildingModelService: 💾 State persisted after accepted sample #${state.sampleCount}`);
      } catch (persistError) {
        this.logger('BuildingModelService: Failed to persist state after sample:', persistError);
      }

      // Update capabilities every 10 samples (every 50 minutes)
      if (state.sampleCount % 10 === 0) {
        await this.updateModelCapabilities();
        await this.updateDiagnosticsCapability();
        this.logger(`BuildingModelService: 💾 Capabilities + diagnostics updated (sample ${state.sampleCount})`);
      }
    } catch (error) {
      this.logger('BuildingModelService: Error during learning:', error);
    } finally {
      // ADR-062 B2: a sample that did not reach the learner breaks the dT/dt window
      if (!accepted) {
        this.learner.interruptWindow();
        this.emitterDelay.interrupt(); // ADR-066: the hour is not usable either
      }
      // v3.4.3: count consecutive blocked cycles; an accepted sample ends the streak
      if (accepted) this.blockingStreak = 0;
      else if (this.lastBlockingReasonKey !== null) this.blockingStreak++;
    }
  }

  /**
   * Update device capabilities with current building model
   */
  private async updateModelCapabilities(): Promise<void> {
    const model = this.getDisplayModel();
    const state = this.learner.getState();

    // v2.8.1: 3-state status model: BLOCKED → LEARNING → learned
    // Priority: blocked reason > learning phase > learned
    const confidencePercent = model.confidence.toFixed(1); // v2.5.21: Show 1 decimal for visible progress
    let confidenceEmoji = '🔴'; // Default: low confidence
    if (model.confidence >= 70) {
      confidenceEmoji = '🟢'; // High confidence
    } else if (model.confidence >= 40) {
      confidenceEmoji = '🟡'; // Medium confidence
    }

    // Update capabilities with smart info distribution (v2.3.1)
    // C: confidence indicator (emoji + percentage)
    await this.updateCapabilityIfPresent('adlar_building_c', model.C, {
      title: `${this.device.homey.__('building_model.thermal_mass_title')} ${confidenceEmoji} ${confidencePercent}%`,
    });

    // UA: clean title
    await this.updateCapabilityIfPresent('adlar_building_ua', model.UA, {
      title: this.device.homey.__('building_model.heat_loss_title'),
    });

    // Tau: 3-state status display with guard rail (v2.8.1)
    // State 1: BLOCKED - external data source not available (user-visible guard rail)
    // State 2: LEARNING - data flowing, samples accumulating
    // State 3: Learned - minimum samples reached
    const minSamples = 288;
    const tauBaseTitle = this.device.homey.__('building_model.time_constant_title');
    let tauTitle: string;

    if (this.lastBlockingReasonKey) {
      // BLOCKED: Show localized blocked status only (reason shown in Building Insights)
      const blockedStatus = this.device.homey.__('building_model.status_blocked');
      tauTitle = `${tauBaseTitle} (${blockedStatus})`;
    } else if (state.sampleCount >= minSamples) {
      // Learned: Show sample count only
      tauTitle = `${tauBaseTitle} (#${state.sampleCount})`;
    } else {
      // LEARNING: Show status with progress ratio
      const learningStatus = this.device.homey.__('building_model.status_learned');
      tauTitle = `${tauBaseTitle} (${learningStatus}, #${state.sampleCount}/${minSamples})`;
    }

    await this.updateCapabilityIfPresent('adlar_building_tau', model.tau, {
      title: tauTitle,
    });

    // ADR-066 D6: emitter delay, learned or start value
    const emitterSource = this.emitterDelay.getDiagnostics().source === 'learned'
      ? 'building_model.emitter_delay_learned'
      : 'building_model.emitter_delay_start';
    await this.updateCapabilityIfPresent('adlar_building_emitter_delay', this.emitterDelay.getDelayMinutes(), {
      title: `${this.device.homey.__('building_model.emitter_delay_title')} (${this.device.homey.__(emitterSource)})`,
    });

    // g: solar gain factor (v2.9.6 - seasonal multiplier removed, astronomical estimation encodes seasonality)
    const now = new Date();
    const hour = Math.floor(getZonedHour(now, resolveHomeyTimezone(this.device.homey))); // ADR-062 F2

    // Get localized short month name using browser's locale
    const lang = this.device.homey.i18n.getLanguage();
    const monthName = now.toLocaleDateString(lang, { month: 'short', timeZone: resolveHomeyTimezone(this.device.homey) });
    await this.updateCapabilityIfPresent('adlar_building_g', model.g, {
      title: `${this.device.homey.__('building_model.solar_gain_title')} (${monthName})`,
    });

    // P_int: internal gains with time-of-day variation (v2.3.1 - localized)
    // ADR-056: vensters en multiplier komen uit getPIntMultiplier() — zelfde bron als het leren
    const pIntMultiplier = getPIntMultiplier(hour);
    let periodKey = 'building_model.period_day';
    if (pIntMultiplier === 0.4) {
      periodKey = 'building_model.period_night';
    } else if (pIntMultiplier === 1.8) {
      periodKey = 'building_model.period_evening';
    }
    const periodName = this.device.homey.__(periodKey);
    await this.updateCapabilityIfPresent('adlar_building_pint', model.pInt, {
      title: `${this.device.homey.__('building_model.internal_gains_title')} (${periodName} ×${pIntMultiplier.toFixed(1)})`,
    });

    this.logger(
      'BuildingModelService: Model updated - '
      + `C=${model.C.toFixed(1)} kWh/°C, `
      + `UA=${model.UA.toFixed(2)} kW/°C, `
      + `τ=${model.tau.toFixed(1)}h, `
      + `g=${model.g.toFixed(2)}, `
      + `P_int=${model.pInt.toFixed(2)} kW, `
      + `confidence=${model.confidence.toFixed(0)}%`,
    );

    // ADR-062 A6: fire once when the confidence crosses 70%; the flag is cleared by a reset or soft reset
    const previousConfidence = this.lastConfidence;
    this.lastConfidence = model.confidence;
    if (previousConfidence !== null && previousConfidence < 70 && model.confidence >= 70
      && !this.device.getStoreValue(BuildingModelService.MILESTONE_STORE_KEY)) {
      await this.device.setStoreValue(BuildingModelService.MILESTONE_STORE_KEY, true);
      await this.device.homey.flow
        .getDeviceTriggerCard('learning_milestone_reached')
        .trigger(this.device, {
          confidence: model.confidence,
          milestone: '70%',
          thermal_mass: model.C,
          time_constant: model.tau,
        })
        .catch((err: unknown) => this.logger('Failed to trigger milestone card:', err));
    }
  }

  /**
   * Update building_model_diagnostics capability with current diagnostic data
   * Called automatically every 10 samples (50 minutes) alongside updateModelCapabilities()
   * Also available on-demand via "Diagnose building model" flow card action
   */
  private async updateDiagnosticsCapability(): Promise<void> {
    if (!this.device.hasCapability('building_model_diagnostics')) {
      return; // Capability not present, skip silently (may be old device)
    }

    try {
      const diagnostics = await this.getDiagnostics();
      await this.device.setCapabilityValue('building_model_diagnostics', JSON.stringify(diagnostics));
      this.logger('BuildingModelService: 📊 building_model_diagnostics capability updated');
    } catch (error) {
      this.logger('BuildingModelService: Failed to update building_model_diagnostics capability:', error);
    }
  }

  private async updateCapabilityIfPresent(
    capability: string,
    value: number,
    options?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.device.hasCapability(capability)) {
      if (!this.missingCapabilitiesLogged.has(capability)) {
        this.logger(`BuildingModelService: Skipping missing capability ${capability}`);
        this.missingCapabilitiesLogged.add(capability);
      }
      return;
    }

    try {
      await this.device.setCapabilityValue(capability, value);
    } catch (error) {
      this.logger(`BuildingModelService: Failed to set ${capability} value:`, error);
      return;
    }

    if (options) {
      try {
        await this.setCapabilityOptionsIfChanged(capability, options);
      } catch (error) {
        this.logger(`BuildingModelService: Failed to set ${capability} options:`, error);
      }
    }
  }

  /**
   * Write capability options only when they actually differ from the current ones.
   *
   * `setCapabilityOptions()` rewrites the device manifest, which makes Homey broadcast a
   * device-update to every client. The Flow editor rebuilds its device list on that event,
   * so the device dropped out of the Flow card device pickers on every write. The dynamic
   * titles written here change only every few learning cycles, so most writes were redundant.
   *
   * The patch is merged over the existing options so keys owned by other writers are kept.
   *
   * @param capability - Capability id to update
   * @param patch - Option keys to apply
   */
  private async setCapabilityOptionsIfChanged(
    capability: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    let current: Record<string, unknown> = {};
    try {
      current = (this.device.getCapabilityOptions(capability) ?? {}) as Record<string, unknown>;
    } catch {
      // No options set yet - treat as empty and let setCapabilityOptions() surface real errors.
    }

    const hasChange = Object.entries(patch).some(([key, value]) => current[key] !== value);
    if (!hasChange) {
      return;
    }

    await this.device.setCapabilityOptions(capability, { ...current, ...patch });
  }

  /** ADR-062 A6: a reset or soft reset makes the 70% milestone fire again on the next crossing. */
  private async _clearMilestone(): Promise<void> {
    this.lastConfidence = this.learner.getModel().confidence;
    await this.device.setStoreValue(BuildingModelService.MILESTONE_STORE_KEY, false);
  }

  /**
   * ADR-062 A5: changed learning settings take effect directly, with the values from newSettings.
   * A change of dynamic P_int soft-resets (θ[3] changes meaning), unless the profile changes in the
   * same save: the ServiceCoordinator soft-resets for that afterwards.
   */
  public async applyLearningSettings(newSettings: Record<string, unknown>, changedKeys: string[]): Promise<void> {
    // ADR-066 D5: emitter type, buffer tank or control mode change the start value of the emitter delay
    if (EMITTER_DELAY_SETTING_KEYS.some((key) => changedKeys.includes(key))) {
      if (this.emitterDelay.refreshStart(newSettings)) {
        await this._applyEmitterDelay((newSettings.building_profile as BuildingProfileType | null) ?? undefined);
      }
      await this.emitterDelay.persist();
      await this.updateModelCapabilities();
    }
    if (changedKeys.includes('building_model_forgetting_factor')) {
      this.learner.setForgettingFactor((newSettings.building_model_forgetting_factor as number | null) ?? 0.999);
    }
    if (changedKeys.includes('enable_dynamic_pint')) {
      const enabled = (newSettings.enable_dynamic_pint as boolean | null) ?? true;
      const profile = ((newSettings.building_profile as BuildingProfileType | null)
        ?? this.device.getSetting('building_profile') ?? 'average') as BuildingProfileType;
      const ownReset = !changedKeys.includes('building_profile');
      if (this.learner.setDynamicPInt(enabled, profile, ownReset)) {
        this.logger(`BuildingModelService: dynamic P_int ${enabled ? 'on' : 'off'}${ownReset ? ' — soft reset' : ''}`);
        if (ownReset) {
          await this._clearMilestone();
          await this._clearModelHistory();
        }
        await this.persistState();
        await this.updateModelCapabilities();
      }
    }
  }

  /**
   * ADR-066 D7: pass the active emitter delay to the learner. A jump of 60 minutes or more, or a
   * model from before 3.7.0 pinned at the bounds, restarts from the building profile (soft reset).
   */
  private async _applyEmitterDelay(profile?: BuildingProfileType): Promise<void> {
    const profileType = (profile ?? this.device.getSetting('building_profile') ?? 'average') as BuildingProfileType;
    const restart = this.learner.applyEmitterDelay(this.emitterDelay.getDelayMinutes(), profileType);
    if (!restart) return;
    this.logger(
      `BuildingModelService: ${restart === 'jump' ? 'emitter delay changed by 60 min or more' : 'model from before 3.7.0 pinned at the bounds'}`
      + ` — soft reset to profile '${profileType}'`,
    );
    await this._clearMilestone();
    await this._clearModelHistory();
    await this.persistState();
    await this.updateModelCapabilities();
  }

  /**
   * Persist learner state to device store
   */
  private async persistState(): Promise<void> {
    const state = this.learner.getState();
    await this.device.setStoreValue('building_model_state', state);
  }

  /**
   * G14: persist the power history; a failure is logged and never blocks learning
   */
  private async persistPowerHistory(): Promise<void> {
    try {
      await this.device.setStoreValue(BuildingModelService.POWER_HISTORY_STORE_KEY, this.powerHistory.getState());
    } catch (error) {
      this.logger('BuildingModelService: ⚠️ Failed to persist power history:', error);
    }
  }

  /**
   * G19: persist the model history; a failure is logged and never blocks learning
   */
  private async persistModelHistory(): Promise<void> {
    try {
      await this.device.setStoreValue(BuildingModelService.MODEL_HISTORY_STORE_KEY, this.modelHistory.getState());
    } catch (error) {
      this.logger('BuildingModelService: ⚠️ Failed to persist model history:', error);
    }
  }

  /** After a reset the old hours describe another model */
  private async _clearModelHistory(): Promise<void> {
    this.modelHistory.clear();
    await this.persistModelHistory();
  }

  /**
   * The model that the app shows: the median over the past week. The momentary values of the learner
   * sway too much to show. While less than a day is known, the momentary model. Learning and heating
   * control use the learner itself.
   */
  public getDisplayModel(): BuildingModel {
    const model = this.learner.getModel();
    const median = this.modelHistory.getMedian(Date.now());
    if (!median) return model;
    return {
      ...model,
      C: median.C,
      UA: median.UA,
      g: median.g ?? model.g,
      pInt: median.pInt,
      tau: median.C / median.UA,
    };
  }

  /**
   * G19: the model for the pre-heat estimate. The mean over the past day, so the outcome does not
   * follow the daily pattern of the learned values; the momentary model while the day is not full.
   */
  public getPreHeatModel(): ModelParameters {
    const mean = this.modelHistory.getMean(Date.now());
    if (mean) return mean;
    const { C, UA, pInt } = this.learner.getModel();
    return { C, UA, pInt };
  }

  /**
   * G14 (ADR-062 B7): conditions for the physical pre-heat estimate, or null while the power
   * history holds less than a day or no outdoor temperature is available
   */
  public getPreHeatConditions(): PreHeatConditions | null {
    const maxHeatingPowerKw = this.powerHistory.getMaxHourlyMeanKw(Date.now());
    if (maxHeatingPowerKw === null) return null;
    // @ts-expect-error - Accessing MyDevice.getOutdoorTemperatureWithFallback() (not in Homey.Device base type)
    const outdoorTemp = this.device.getOutdoorTemperatureWithFallback() as number | null;
    if (outdoorTemp === null || outdoorTemp === undefined) return null;
    const model = this.getPreHeatModel();
    return {
      UA: model.UA, pInt: model.pInt, outdoorTemp, maxHeatingPowerKw,
    };
  }

  /**
   * Get learner instance (for use by other components)
   */
  public getLearner(): BuildingModelLearner {
    return this.learner;
  }

  /**
   * Calculate thermal adjustment for weighted decision maker
   * v2.6.0: Building model integration - 4th component
   *
   * This method provides a temperature adjustment recommendation based on
   * the building's thermal properties (τ, C, UA, g, pInt) and current conditions.
   *
   * Corrections applied:
   * - g (solar gain): reduces effective τ during sunny periods
   * - pInt (internal gains): reduces effective τ based on time of day (evening ×1.8)
   *
   * Logic:
   * - Far from target (>1°C, >2h predicted): boost +0.5°C
   * - Near target (<0.5°C, <0.5h predicted): slowdown -0.3°C (overshoot prevention)
   * - Otherwise: maintain (0°C)
   *
   * @param params - Current indoor/target/outdoor temps
   * @returns ThermalAction with adjustment and reason
   */
  public calculateThermalAdjustment(params: {
    indoorTemp: number;
    targetIndoorTemp: number;
    outdoorTemp: number;
  }): { adjustment: number; reason: string; priority: 'low' | 'medium' | 'high' } {
    const model = this.learner.getModel();

    // Check confidence - if too low, return no adjustment
    if (model.confidence < 50) {
      return {
        adjustment: 0,
        reason: `Thermal: confidence ${model.confidence.toFixed(0)}% < 50% - disabled`,
        priority: 'low',
      };
    }

    const tempDelta = params.targetIndoorTemp - params.indoorTemp;

    // Can't calculate if we're already at or above target
    if (tempDelta <= 0) {
      return {
        adjustment: 0,
        reason: 'Thermal: at or above target',
        priority: 'low',
      };
    }

    // v2.6.0: Apply g and pInt corrections to thermal prediction
    // g = solar gain coefficient (kW per kW/m² radiation)
    // pInt = internal gains (kW from occupants/appliances)
    const hour = Math.floor(getZonedHour(new Date(), resolveHomeyTimezone(this.device.homey))); // ADR-062 F2

    // Time-based pInt multiplier — ADR-056: zelfde vensters als het leren (getPIntMultiplier),
    // voorheen week dit advies af (17–22u) van het leervenster (18–23u)
    const pIntMultiplier = getPIntMultiplier(hour);
    const effectivePInt = model.pInt * pIntMultiplier;

    // Calculate solar gain using priority cascade (panel > KNMI > estimation)
    // getSolarRadiationWithPriority returns W/m², g is kW per kW/m²
    const { radiation: solarRadiation } = this.getSolarRadiationWithPriority();
    const solarGain = model.g * (solarRadiation / 1000); // kW

    // Total extra gains (kW)
    const totalGains = solarGain + effectivePInt;

    // Calculate base tau
    const baseTau = model.C / model.UA;

    // Correct tau for extra gains
    // Extra gains reduce effective tau (building warms faster)
    // Formula: effectiveTau = baseTau / (1 + totalGains / (UA × ΔT))
    const gainCorrection = tempDelta > 0.1 ? totalGains / (model.UA * tempDelta) : 0;
    const effectiveTau = baseTau / Math.max(1.0, 1 + gainCorrection);

    // Predict time to reach target using corrected thermal model
    // T(t) = T_final × (1 - e^(-t/τ)) → t = τ × ln(ΔT_target / ΔT_residual)
    const residualDelta = 0.3; // Acceptable residual error
    const predictedHours = tempDelta > residualDelta
      ? effectiveTau * Math.log(tempDelta / residualDelta)
      : 0;

    this.logger('BuildingModelService: Thermal adjustment calculation', {
      baseTau: baseTau.toFixed(1),
      effectiveTau: effectiveTau.toFixed(1),
      tempDelta: tempDelta.toFixed(2),
      predictedHours: predictedHours.toFixed(1),
      g: model.g.toFixed(3),
      solarRadiation: solarRadiation.toFixed(0),
      solarGain: solarGain.toFixed(3),
      pInt: model.pInt.toFixed(3),
      effectivePInt: effectivePInt.toFixed(3),
      totalGains: totalGains.toFixed(3),
      confidence: model.confidence.toFixed(0),
    });

    // Decision logic
    if (predictedHours > 2.0 && tempDelta > 1.0) {
      // Far from target: boost setpoint to accelerate heating
      return {
        adjustment: +0.5,
        reason: `Thermal: τ=${effectiveTau.toFixed(0)}h (corr.), ${predictedHours.toFixed(1)}h to target → +0.5°C boost`,
        priority: 'medium',
      };
    }
    if (predictedHours < 0.5 && tempDelta < 0.5) {
      // Near target: reduce setpoint to prevent overshoot
      return {
        adjustment: -0.3,
        reason: `Thermal: τ=${effectiveTau.toFixed(0)}h (corr.), approaching target → -0.3°C slowdown`,
        priority: 'medium',
      };
    }

    // Default: maintain
    return {
      adjustment: 0,
      reason: `Thermal: τ=${effectiveTau.toFixed(0)}h (corr.), maintain`,
      priority: 'low',
    };
  }

  /** Returns day of year (1–365/366) for a given Date */
  private getDayOfYear(date: Date): number {
    const start = new Date(date.getFullYear(), 0, 0);
    return Math.floor((date.getTime() - start.getTime()) / 86400000);
  }

  /**
   * Compute astronomical sunrise and sunset times as decimal hours (local solar time).
   *
   * Algorithm: solar declination angle + hour angle (NOAA simplified equations).
   *
   * Edge cases:
   *   - Polar night (cosω > 1)  → { sunrise: 12, sunset: 12 } → 0 radiation all day
   *   - Polar day  (cosω < -1) → { sunrise: 0, sunset: 24 }  → radiation 24 h
   *   - Latitude clamped to ±89.9° to avoid tan(90°) = ±Infinity
   */
  private computeSunriseSunset(lat: number, dayOfYear: number): { sunrise: number; sunset: number } {
    const latRad = (Math.max(-89.9, Math.min(89.9, lat)) * Math.PI) / 180;
    const declRad = (23.45 * Math.sin((((2 * Math.PI) / 365) * (dayOfYear - 81))) * Math.PI) / 180;
    const cosOmega = -Math.tan(latRad) * Math.tan(declRad);
    if (cosOmega > 1) return { sunrise: 12, sunset: 12 }; // polar night
    if (cosOmega < -1) return { sunrise: 0, sunset: 24 }; // polar day
    const halfDay = (Math.acos(cosOmega) * 180) / Math.PI / 15;
    return { sunrise: 12 - halfDay, sunset: 12 + halfDay };
  }

  /**
   * Estimate solar radiation using astronomical sunrise/sunset times.
   *
   * Location-aware (latitude) and season-aware (day of year):
   *   - Strictly 0 outside the sunrise–sunset window
   *   - Peak irradiance scales with solar declination: ~200 W/m² (winter) → ~800 W/m² (summer)
   *   - Sinusoidal curve between sunrise and sunset with peak at solar noon
   *
   * @param hour      - Fractional local hour (e.g. 14.5 = 14:30)
   * @param lat       - Latitude in degrees from settings (default 52.37 = Amsterdam)
   * @param dayOfYear - Day of year 1–365
   */
  private estimateSolarRadiation(hour: number, lat: number, dayOfYear: number): number {
    const { sunrise, sunset } = this.computeSunriseSunset(lat, dayOfYear);
    const dayLength = sunset - sunrise;
    if (dayLength <= 0 || hour < sunrise || hour > sunset) return 0;
    const declDeg = 23.45 * Math.sin((((2 * Math.PI) / 365) * (dayOfYear - 81)));
    const peak = 500 + (declDeg / 23.45) * 300; // 200–800 W/m²
    return Math.max(0, peak * Math.sin(((hour - sunrise) / dayLength) * Math.PI));
  }

  /**
   * Set WeatherForecastService for Open Meteo solar radiation fallback.
   * Called by AdaptiveControlService after all services are initialized.
   */
  public setWeatherForecastService(service: IWeatherForecastService): void {
    this.weatherForecast = service;
  }

  /**
   * Limit radiation to what a clear sky gives at this moment. A Flow can deliver a wrong or old value,
   * such as 500 W/m² at sunrise.
   */
  private _limitToClearSky(radiation: number, surface: 'horizontal' | 'tilted'): number {
    const limited = limitToClearSky(
      radiation,
      surface,
      new Date(),
      this.device.getSetting('forecast_location_lat') as number | null,
      this.device.getSetting('forecast_location_lon') as number | null,
    );
    if (limited < radiation) {
      this.logger('Solar radiation above the clear sky maximum — limited', {
        received: radiation.toFixed(0), limitedTo: limited.toFixed(0),
      });
    }
    return limited;
  }

  /**
   * Get solar radiation with priority cascade
   *
   * Priority order:
   * 1. Solar panel power (most accurate - hyperlocal measurement)
   * 2. Flow card input / KNMI (regional measurement via external source)
   * 3. Open Meteo shortwave_radiation (model-based, already fetched)
   * 4. Sinusoidal estimation (last fallback)
   *
   * @returns Solar radiation in W/m² and the source used
   */
  public getSolarRadiationWithPriority(): { radiation: number; source: string } {
    const TTL_MS = 1 * 60 * 60 * 1000;
    const now = Date.now();

    // Priority 1: Solar panels (convert W to W/m²) — only if flow card sent data within TTL
    const solarPowerTs = this.device.getStoreValue('external_solar_power_timestamp') as number | null;
    if (solarPowerTs && (now - solarPowerTs) < TTL_MS) {
      const power = this.device.getCapabilityValue('adlar_external_solar_power') as number | null;
      const wp = this.device.getSetting('solar_panel_wp') as number || 0;
      const eff = this.device.getSetting('solar_panel_efficiency') as number || 0.85;

      if (power !== null && power > 0 && wp > 0) {
        // At STC: 1000 W/m² → Wp output
        // radiation = power / (Wp / 1000) / efficiency
        const radiation = this._limitToClearSky((power / (wp / 1000)) / eff, 'tilted');
        this.logger('Solar radiation from panels', {
          power,
          wp,
          efficiency: eff,
          radiation: radiation.toFixed(0),
        });
        return { radiation, source: 'solar_panels' };
      }
    }

    // Priority 2: KNMI flow card radiation (direct W/m²) — only if within TTL
    const knmiTs = this.device.getStoreValue('external_solar_radiation_timestamp') as number | null;
    if (knmiTs && (now - knmiTs) < TTL_MS) {
      const radiation = this.device.getCapabilityValue('adlar_external_solar_radiation') as number | null;
      if (radiation !== null && radiation >= 0) {
        this.logger('Solar radiation from flow card / KNMI', { radiation });
        return { radiation: this._limitToClearSky(radiation, 'horizontal'), source: 'knmi_radiation' };
      }
    }

    // Priority 3: Open Meteo shortwave_radiation (already fetched, no extra API cost)
    if (this.weatherForecast) {
      const radiation = this.weatherForecast.getCurrentSolarRadiation();
      if (radiation !== null && radiation >= 0) {
        this.logger('Solar radiation from Open Meteo', { radiation: radiation.toFixed(0) });
        return { radiation: this._limitToClearSky(radiation, 'horizontal'), source: 'open_meteo' };
      }
    }

    // Priority 4: Astronomical estimation (last fallback - location & season aware)
    const nowDate = new Date();
    // ADR-062 F3: mean solar time from the longitude (solar noon ≈ 12:00), not UTC or the wall clock
    const lon = (this.device.getSetting('forecast_location_lon') as number | null) ?? 4.90;
    const hour = getSolarHour(nowDate, lon);
    const lat = (this.device.getSetting('forecast_location_lat') as number) ?? 52.37;
    const dayOfYear = this.getDayOfYear(nowDate);
    const radiation = this.estimateSolarRadiation(hour, lat, dayOfYear);
    this.logger('Solar estimation (astronomical)', {
      hour: hour.toFixed(2), lat, dayOfYear, radiation: radiation.toFixed(0),
    });
    return { radiation, source: 'estimation' };
  }

  /**
   * Get diagnostic status of building model learning
   * Useful for troubleshooting why tau/C/UA values are not updating
   */
  public async getDiagnosticStatus(): Promise<{
    enabled: boolean;
    hasIndoorTemp: boolean;
    hasOutdoorTemp: boolean;
    indoorTempValue: number | null;
    outdoorTempValue: number | null;
    sampleCount: number;
    confidence: number;
    tau: number;
    lastUpdateSamples: number;
    isDefault: boolean;
    blockingReason: string | null;
    blockingReasonKey: string | null; // Locale key (building_model.blocked_*); null when not blocked or still collecting initial samples
    predictionRmse24h: number | null; // ADR-062 B6: RMSE of the prediction error (°C/h) over 24 h; diagnostic only
    blockingStreak: number; // v3.4.3: consecutive cycles without an accepted sample
    blockingTransient: boolean; // v3.4.3: blocking reason belongs to normal operation (no COP, defrost, hot water, aux heating)
  }> {
    const enabled = await this.device.getSetting('building_model_enabled');

    // Get indoor temperature from external sensor
    let indoorTemp: number | null = null;
    try {
      // @ts-expect-error - Accessing MyDevice.serviceCoordinator
      indoorTemp = this.device.serviceCoordinator
        .getAdaptiveControl()
        .getExternalTemperatureService()
        .getIndoorTemperature();
    } catch (err) {
      // Service not available
    }

    // Get outdoor temperature with priority fallback (v2.0.2)
    // @ts-expect-error - Accessing MyDevice.getOutdoorTemperatureWithFallback() (not in Homey.Device base type)
    const outdoorTemp = this.device.getOutdoorTemperatureWithFallback();

    // Get model state
    const model = this.getDisplayModel();
    const state = this.learner.getState();

    // Determine blocking reason
    // v2.8.1: Use live lastBlockingReason from collectAndLearn() cycles
    // This is more accurate than re-checking sensors here, because it reflects
    // the actual last attempt to collect data (including power measurement check)
    let blockingReason: string | null = this.lastBlockingReason;
    let blockingReasonKey: string | null = this.lastBlockingReasonKey;
    if (!enabled) {
      blockingReason = 'Learning disabled in settings';
      blockingReasonKey = 'building_model.blocked_disabled';
    } else if (blockingReason === null) {
      // No blocking from collectAndLearn, but check initial samples phase
      if (indoorTemp === null) {
        blockingReason = 'No indoor temperature (external sensor flow not running)';
        blockingReasonKey = 'building_model.blocked_no_indoor_temp';
      } else if (outdoorTemp === null || outdoorTemp === undefined) {
        blockingReason = 'No outdoor temperature (ambient sensor not available)';
        blockingReasonKey = 'building_model.blocked_no_outdoor_temp';
      } else if (state.sampleCount < 10) {
        blockingReason = `Collecting initial samples (${state.sampleCount}/10)`;
      }
    }

    // Check if still using default values
    const isDefault = Math.abs(model.tau - 50) < 0.5 && state.sampleCount < 10;

    return {
      enabled,
      hasIndoorTemp: indoorTemp !== null,
      hasOutdoorTemp: outdoorTemp !== null && outdoorTemp !== undefined,
      indoorTempValue: indoorTemp,
      outdoorTempValue: outdoorTemp,
      sampleCount: state.sampleCount,
      confidence: model.confidence,
      tau: model.tau,
      lastUpdateSamples: state.sampleCount % 10,
      isDefault,
      blockingReason,
      blockingReasonKey,
      predictionRmse24h: this.learner.getPredictionRmse24h(),
      blockingStreak: this.blockingStreak,
      blockingTransient: isTransientBlockingKey(blockingReasonKey),
    };
  }

  /**
   * Get diagnostic data as structured JSON for building_model_diagnostics capability
   * @returns Diagnostic data object with all building model learning information
   */
  public async getDiagnostics(): Promise<object> {
    const status = await this.getDiagnosticStatus();
    const state = this.learner.getState();
    const model = this.getDisplayModel();

    // Determine learning status
    // v3.4.3: a blocking reason counts only when insights would show it (transient reasons
    // only once they persist), and 'converged' requires the insights confidence threshold
    const minConfidence = (this.device.getSetting('insights_min_confidence') as number | null) ?? 70;
    let learningStatus: string;
    if (!status.enabled) {
      learningStatus = 'disabled';
    } else if (shouldShowBlocked(status)) {
      learningStatus = 'insufficient_data';
    } else if (status.isDefault || status.confidence < minConfidence) {
      learningStatus = 'learning';
    } else {
      learningStatus = 'converged';
    }

    // Calculate P matrix trace for validation
    const pTrace = state.P.reduce((sum, row, i) => sum + row[i], 0);

    // Determine parameter sources
    const parameterSource = status.isDefault ? 'default' : 'learned';

    // Build recommendations
    const recommendations: string[] = [];
    if (status.blockingReason) {
      if (status.blockingReason.includes('indoor temperature')) {
        recommendations.push('Configure indoor temperature sensor in device settings');
      }
      if (status.blockingReason.includes('outdoor temperature')) {
        recommendations.push('Check ambient temperature sensor availability');
      }
      if (status.blockingReason.includes('disabled')) {
        recommendations.push('Enable building model learning in advanced settings');
      }
      if (status.blockingReason.includes('initial samples')) {
        recommendations.push(`Wait for ${10 - status.sampleCount} more samples (${(10 - status.sampleCount) * 5} minutes)`);
      }
    }

    // Validation warnings
    const warnings: string[] = [];
    if (model.C <= 0 || model.C > 100) {
      warnings.push(`⚠️ Unrealistic thermal mass C=${model.C.toFixed(1)} kWh/°C (expected 0-100)`);
    }
    if (model.UA <= 0 || model.UA > 2) {
      warnings.push(`⚠️ Unrealistic heat loss UA=${model.UA.toFixed(3)} kW/°C (expected 0-2)`);
    }
    if (model.tau < 0) {
      warnings.push(`🚨 CRITICAL: Negative time constant τ=${model.tau.toFixed(1)}h indicates RLS corruption`);
    } else if (model.tau > 500) {
      warnings.push(`⚠️ Unrealistic time constant τ=${model.tau.toFixed(1)}h (expected 0-500)`);
    }
    // ADR-057 W1 (referentieproject): thresholds derived from RLS_COVARIANCE — after the
    // first update the trace is clamped to ≤ TRACE_MAX, so the old "10-400 healthy" range
    // produced a false over-confidence warning on every healthy state
    const { INITIAL, TRACE_MAX, TRACE_HEALTHY_MIN } = BuildingModelLearner.RLS_COVARIANCE;
    if (pTrace > 4 * INITIAL || pTrace <= 0) {
      warnings.push(`⚠️ P matrix trace=${pTrace.toFixed(1)} outside valid range (0, ${4 * INITIAL}] - possible RLS state corruption`);
    } else if (state.sampleCount > 1 && pTrace > TRACE_MAX) {
      warnings.push(`⚠️ P matrix trace=${pTrace.toFixed(1)} > ${TRACE_MAX} after updates - state may predate covariance bounding`);
    } else if (state.sampleCount > 1 && pTrace < TRACE_HEALTHY_MIN) {
      warnings.push('⚠️ P matrix trace at floor - algorithm may be over-confident');
    }

    // ADR-057 W3 (referentieproject): excitation warning — structural reverts mean
    // parameters are pinned against physical bounds and the model is not learning effectively
    const excitation = this.learner.getExcitationDiagnostics();
    if (excitation.consecutiveReverts >= 10) {
      warnings.push(
        `⚠️ RLS parameters pinned against physical bounds (${excitation.consecutiveReverts} consecutive reverts) - `
        + 'model may not be learning effectively (poor excitation)',
      );
    }

    return {
      timestamp: Date.now(),
      timestampReadable: new Date().toLocaleString('nl-NL', { timeZone: resolveHomeyTimezone(this.device.homey) }),
      enabled: status.enabled,
      status: learningStatus,
      dataAvailability: {
        hasIndoorTemp: status.hasIndoorTemp,
        hasOutdoorTemp: status.hasOutdoorTemp,
        indoorTempValue: status.indoorTempValue,
        outdoorTempValue: status.outdoorTempValue,
      },
      learning: {
        samplesCollected: status.sampleCount,
        confidence: status.confidence,
        isDefault: status.isDefault,
        blockingReason: status.blockingReason,
        blockingStreak: status.blockingStreak,
        blockingTransient: status.blockingTransient,
        nextUpdateIn: {
          samples: 10 - status.lastUpdateSamples,
          minutes: (10 - status.lastUpdateSamples) * 5,
        },
      },
      parameters: {
        tau: {
          value: Number(model.tau.toFixed(1)),
          unit: 'hours',
          source: parameterSource,
          description: 'Time constant (thermal inertia)',
        },
        C: {
          value: Number(model.C.toFixed(1)),
          unit: 'kWh/°C',
          source: parameterSource,
          description: 'Thermal mass (heat capacity)',
        },
        UA: {
          value: Number(model.UA.toFixed(3)),
          unit: 'kW/°C',
          source: parameterSource,
          description: 'Heat loss coefficient',
        },
        g: {
          value: Number(model.g.toFixed(3)),
          unit: 'dimensionless',
          source: parameterSource,
          description: 'Solar gain factor',
        },
        pInt: {
          value: Number(model.pInt.toFixed(2)),
          unit: 'kW',
          source: parameterSource,
          description: 'Internal heat gains',
        },
      },
      rlsState: {
        theta: state.theta.map((v) => Number(v.toFixed(6))),
        P_diag: state.P.map((row, i) => Number(row[i].toFixed(3))),
        P_trace: Number(pTrace.toFixed(1)),
        sampleCount: state.sampleCount,
        // ADR-057 W3: excitation diagnostics
        consecutiveReverts: excitation.consecutiveReverts,
        totalReverts: excitation.totalReverts,
        rateLimitActivations: excitation.rateLimitActivations,
        boundedSteps: excitation.boundedSteps, // ADR-062 B12
      },
      emitterDelay: this.emitterDelay.getDiagnostics(), // ADR-066 D6
      validation: {
        parametersRealistic: warnings.length === 0,
        warnings,
      },
      recommendations,
    };
  }

  /**
   * Log diagnostic status for troubleshooting
   * Enhanced with RLS state verification (v2.4.4 - detect corrupt state after app restart)
   */
  public async logDiagnosticStatus(): Promise<void> {
    const status = await this.getDiagnosticStatus();
    const state = this.learner.getState();
    const model = this.learner.getModel();

    this.logger('═══ Building Model Diagnostic Status ═══');
    this.logger(`Enabled: ${status.enabled ? '✅' : '❌'}`);
    this.logger(`Indoor temp: ${status.hasIndoorTemp ? `✅ ${status.indoorTempValue}°C` : '❌ Not available'}`);
    this.logger(`Outdoor temp: ${status.hasOutdoorTemp ? `✅ ${status.outdoorTempValue}°C` : '❌ Not available'}`);
    this.logger(`Samples collected: ${status.sampleCount}`);
    this.logger(`Confidence: ${status.confidence.toFixed(0)}%`);
    this.logger(`Current tau: ${status.tau.toFixed(1)}h ${status.isDefault ? '(DEFAULT)' : '(LEARNED)'}`);
    this.logger(`Next update in: ${10 - status.lastUpdateSamples} samples (${(10 - status.lastUpdateSamples) * 5}min)`);

    if (status.blockingReason) {
      this.logger(`⚠️ BLOCKING REASON: ${status.blockingReason}`);
    } else {
      this.logger('✅ Learning active, collecting data');
    }

    // Enhanced diagnostics: RLS algorithm state verification
    this.logger('');
    this.logger('📊 RLS Algorithm Internal State:');

    // Calculate P matrix trace (sum of diagonal elements)
    // ADR-057 W1 (referentieproject): thresholds from RLS_COVARIANCE (trace ≤ TRACE_MAX after first update)
    const covBounds = BuildingModelLearner.RLS_COVARIANCE;
    const pTrace = state.P.reduce((sum, row, i) => sum + row[i], 0);
    let pTraceStatus = '✅ OK';
    if (pTrace > 4 * covBounds.INITIAL || pTrace <= 0) {
      pTraceStatus = '⚠️ OUTSIDE VALID RANGE (corrupt?)';
    } else if (state.sampleCount > 1 && pTrace < covBounds.TRACE_HEALTHY_MIN) {
      pTraceStatus = '⚠️ AT FLOOR (over-confident?)';
    }
    this.logger(`   P matrix trace: ${pTrace.toFixed(1)} ${pTraceStatus}`);
    this.logger(`   P[0][0]: ${state.P[0][0].toFixed(3)} (1/C variance)`);
    this.logger(`   P[1][1]: ${state.P[1][1].toFixed(3)} (UA/C variance)`);

    // Theta parameters (RLS internal parameters)
    this.logger('');
    this.logger('🔢 Theta Parameters (RLS):');
    this.logger(`   θ[0] (1/C):    ${state.theta[0].toFixed(6)} ${state.theta[0] <= 0 ? '❌ NEGATIVE!' : '✅'}`);
    this.logger(`   θ[1] (UA/C):   ${state.theta[1].toFixed(6)} ${state.theta[1] <= 0 ? '❌ NEGATIVE!' : '✅'}`);
    this.logger(`   θ[2] (g/C):    ${state.theta[2].toFixed(6)}`);
    this.logger(`   θ[3] (P_int/C): ${state.theta[3].toFixed(6)}`);

    // Physical building parameters
    this.logger('');
    this.logger('🏠 Learned Building Parameters (momentary):');
    const cStatus = model.C > 0 && model.C < 100 ? '✅' : '⚠️ UNREALISTIC';
    const uaStatus = model.UA > 0 && model.UA < 2 ? '✅' : '⚠️ UNREALISTIC';
    let tauStatus = '⚠️ UNREALISTIC';
    if (model.tau > 0 && model.tau < 500) {
      tauStatus = '✅';
    } else if (model.tau < 0) {
      tauStatus = '❌ NEGATIVE (IMPOSSIBLE!)';
    }
    this.logger(`   C (Thermal Mass):  ${model.C.toFixed(1)} kWh/°C ${cStatus}`);
    this.logger(`   UA (Heat Loss):    ${model.UA.toFixed(3)} kW/°C ${uaStatus}`);
    this.logger(`   τ (Time Constant): ${model.tau.toFixed(1)}h ${tauStatus}`);
    this.logger(`   g (Solar Gain):    ${model.g.toFixed(3)}`);
    this.logger(`   P_int (Internal):  ${model.pInt.toFixed(2)} kW`);

    // State persistence verification
    const stateJson = JSON.stringify(state);
    const stateSize = stateJson.length;
    const pMatrixValid = Array.isArray(state.P) && state.P.length === 4
      && state.P.every((row) => Array.isArray(row) && row.length === 4);

    this.logger('');
    this.logger('💾 State Persistence Check:');
    this.logger(`   State JSON size: ${(stateSize / 1024).toFixed(2)} KB`);
    this.logger(`   P matrix structure: ${pMatrixValid ? '✅ Valid 4×4' : '❌ CORRUPT'}`);
    this.logger(`   Sample count: ${state.sampleCount} ${state.sampleCount > 0 ? '✅' : '❌ Zero'}`);

    // Diagnosis summary
    if (model.tau < 0 || model.C < 0 || model.UA < 0) {
      this.logger('');
      this.logger('🚨 CRITICAL: Negative parameters detected!');
      this.logger('   This indicates RLS state corruption.');
      this.logger('   Recommendation: Reset building model via flow card action.');
    } else if (pTrace > 4 * covBounds.INITIAL) {
      this.logger('');
      this.logger('⚠️ WARNING: High covariance matrix trace detected.');
      this.logger('   This may indicate state restore failure after app restart.');
      this.logger('   Recommendation: Reset building model if confidence remains 0%.');
    }

    this.logger('═══════════════════════════════════════');
  }

  /**
   * Soft reset building model - transition to a new building profile
   * Preserves partial learning progress (halved samples, intermediate uncertainty)
   * while re-initializing model parameters to the new profile defaults.
   *
   * Called automatically when user changes the building_profile setting.
   *
   * @param newProfile - The new building profile type to transition to
   */
  public async softReset(newProfile: BuildingProfileType): Promise<void> {
    this.logger('BuildingModelService: Soft reset triggered for new profile:', newProfile);

    try {
      // Log old values before soft reset
      const oldModel = this.learner.getModel();
      const oldState = this.learner.getState();
      this.logger('═══════════════════════════════════════');
      this.logger('📊 Before soft reset:');
      this.logger(`   C:          ${oldModel.C.toFixed(1)} kWh/°C`);
      this.logger(`   τ:          ${oldModel.tau.toFixed(1)} hours`);
      this.logger(`   Confidence: ${oldModel.confidence.toFixed(0)}%`);
      this.logger(`   Samples:    ${oldState.sampleCount}`);

      // Perform soft reset on learner
      this.learner.softReset(newProfile);
      await this._clearMilestone(); // ADR-062 A6
      await this._clearModelHistory(); // G19: the old hours describe the previous profile

      // Log new values after soft reset
      const newModel = this.learner.getModel();
      const newState = this.learner.getState();
      this.logger('📊 After soft reset:');
      this.logger(`   Profile:    ${newProfile}`);
      this.logger(`   C:          ${newModel.C.toFixed(1)} kWh/°C`);
      this.logger(`   τ:          ${newModel.tau.toFixed(1)} hours`);
      this.logger(`   Confidence: ${newModel.confidence.toFixed(0)}%`);
      this.logger(`   Samples:    ${newState.sampleCount}`);
      this.logger('═══════════════════════════════════════');

      // Update capabilities to reflect new model values
      await this.updateModelCapabilities();

      // Persist the soft-reset state
      await this.persistState();

      this.logger(`✅ BuildingModelService: Soft reset complete - profile '${newProfile}', confidence ${newModel.confidence.toFixed(0)}%`);
      this.logger('🔄 RLS learning will continue from halved sample count');

    } catch (error) {
      this.logger('BuildingModelService: Failed to soft reset:', error);
      throw error;
    }
  }

  /**
   * Reset building model - reinitialize learner with building profile defaults
   * Clears all learned parameters and restarts learning from scratch
   */
  public async reset(overrides: {
    buildingProfile?: BuildingProfileType;
    enableDynamicPInt?: boolean;
    forgettingFactor?: number;
  } = {}): Promise<void> {
    this.logger('BuildingModelService: Resetting to building profile defaults...');

    try {
      // Log old learned values before reset
      const oldModel = this.learner.getModel();
      this.logger('═══════════════════════════════════════');
      this.logger('📊 Old Learned Values (being cleared):');
      this.logger(`   C (Thermal Mass):       ${oldModel.C.toFixed(1)} kWh/°C`);
      this.logger(`   UA (Heat Loss):         ${oldModel.UA.toFixed(2)} kW/°C`);
      this.logger(`   τ (Time Constant):      ${oldModel.tau.toFixed(1)} hours`);
      this.logger(`   g (Solar Gain):         ${oldModel.g.toFixed(3)} kW/(W/m²)`);
      this.logger(`   P_int (Internal Gains): ${oldModel.pInt.toFixed(2)} kW`);
      this.logger(`   Confidence:             ${oldModel.confidence.toFixed(0)}%`);
      this.logger('═══════════════════════════════════════');

      // Get current settings for building profile and features
      // ADR-062 A5: values from the settings being saved win over the stored ones
      const buildingProfile = overrides.buildingProfile ?? this.device.getSetting('building_profile') ?? 'average';
      const enableDynamicPInt = overrides.enableDynamicPInt ?? this.device.getSetting('enable_dynamic_pint') ?? true;
      const forgettingFactor = overrides.forgettingFactor ?? this.device.getSetting('building_model_forgetting_factor') ?? 0.999;

      // ADR-066 D8: the learned emitter delay belongs to the model that is being reset
      await this.emitterDelay.reset();

      // Create new learner instance with building profile defaults (no restored state)
      const learnerConfig: BuildingModelConfig = {
        forgettingFactor,
        initialCovariance: 100, // High initial uncertainty
        minSamplesForConfidence: 288, // 24 hours @ 5min intervals
        buildingProfile, // Will use profile defaults
        enableDynamicPInt,
        timeZone: resolveHomeyTimezone(this.device.homey), // ADR-062 F2
        emitterDelayMinutes: this.emitterDelay.getDelayMinutes(), // ADR-066: the start value after a reset
        logger: this.logger,
      };

      this.learner = new BuildingModelLearner(learnerConfig);
      await this._clearMilestone(); // ADR-062 A6
      await this._clearModelHistory(); // G19: the old hours describe the model that was reset

      // Log new default values
      const newModel = this.learner.getModel();
      this.logger('📊 New Default Values (from building profile):');
      this.logger(`   Building Profile:       ${buildingProfile}`);
      this.logger(`   C (Thermal Mass):       ${newModel.C.toFixed(1)} kWh/°C`);
      this.logger(`   UA (Heat Loss):         ${newModel.UA.toFixed(2)} kW/°C`);
      this.logger(`   τ (Time Constant):      ${newModel.tau.toFixed(1)} hours`);
      this.logger(`   g (Solar Gain):         ${newModel.g.toFixed(3)} kW/(W/m²)`);
      this.logger(`   P_int (Internal Gains): ${newModel.pInt.toFixed(2)} kW`);
      this.logger(`   Forgetting Factor:      ${forgettingFactor}`);
      this.logger('═══════════════════════════════════════');

      // Update capabilities to show default values from building profile
      await this.updateModelCapabilities();

      // Persist the reset state (empty state with profile defaults)
      await this.persistState();

      this.logger(`✅ BuildingModelService: Reset complete - using ${buildingProfile} building profile`);
      this.logger('🔄 RLS learning will restart from scratch (sample count: 0)');
      this.logger('⏱️  Expected timeline: T+50min first update → T+24h confidence builds');

    } catch (error) {
      this.logger('BuildingModelService: Failed to reset:', error);
      throw error;
    }
  }

  /**
   * Destroy service - persist final state and cleanup timers
   */
  public async destroy(): Promise<void> {
    // Persist final state before destruction to prevent data loss on app restart/update
    try {
      await this.persistState();
      this.logger('BuildingModelService: Final state persisted before destruction');
    } catch (error) {
      this.logger('BuildingModelService: Failed to persist final state:', error);
    }
    await this.persistPowerHistory();
    await this.persistModelHistory();
    await this.emitterDelay.persist(); // ADR-066

    // Cleanup timers (ADR-056: via Homey-timerbeheer, conform conventie)
    if (this.updateInterval) {
      this.device.homey.clearInterval(this.updateInterval);
      this.updateInterval = null;
      this.logger('BuildingModelService: ⚠️ Timer STOPPED (clearInterval called)');
    }
    this.logger('BuildingModelService: Destroyed');
  }
}
