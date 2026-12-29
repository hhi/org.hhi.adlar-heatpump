/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import Homey from 'homey';
import { HeatingController, SensorData, type ControllerAction } from '../adaptive/heating-controller';
import { ExternalTemperatureService } from './external-temperature-service';
import { BuildingModelService } from './building-model-service';
import { BUILDING_PROFILES, type BuildingProfileType } from '../../shared/adaptive/building-model-learner';
import { EMITTER_DELAY_SETTING_KEYS } from '../../shared/adaptive/emitter-delay-tracker';
import { EnergyPriceOptimizer, type PriceTrend } from '../adaptive/energy-price-optimizer';
import { COPOptimizer } from '../adaptive/cop-optimizer';
import {
  resolveCopMinAcceptable,
  resolveCopOptimizerSettings,
  resolveCopStrategy,
  resolveCopTarget,
  resolveMaxPreHeatOffset,
} from '../../shared/adaptive/optimizer-settings';
import { EnergyLast24h } from '../../shared/energy-last-24h';
import { resolvePiControllerSettings } from '../../shared/adaptive/pi-controller-settings';
import { DefrostLearner } from '../../shared/adaptive/defrost-learner';
import {
  APP_CURVE_DEFAULTS,
  POSITIONAL_DEFAULTS,
  PositionalPIController,
  resolveBasis,
  curvePresetFor,
  fixedCurveFor,
  basisFeedforward,
  roomTargetShift,
  limitTargetShift,
  resolveControlParams,
  roundRecommendation,
  type ControlMode,
  type ControlParams,
  type CurveBasis,
  type IntegralPauseReason,
  type PositionalPIStep,
} from '../../shared/adaptive/positional-pi-controller';
import {
  INDOOR_UNCHANGED_STALE_HOURS, SKIP_REASON_INDOOR_UNCHANGED, type IndoorStaleness,
} from '../../shared/adaptive/indoor-staleness';
import {
  resolveEffectiveRange,
  resolveMaxSetpoint,
  type EffectiveSetpointRange,
  type WaterTempLimits,
} from '../../shared/adaptive/setpoint-range';
import {
  WeightedDecisionMaker, type ConfidenceMetrics, type CoastAction, type CombinedAction,
} from '../adaptive/weighted-decision-maker';
import { WindCorrectionService } from './wind-correction-service';
import { WeatherForecastService, type ForecastAdvice } from '../../shared/services/weather-forecast-service';
import { formatHourMinute, resolveHomeyTimezone } from '../../shared/utils/time-format';
import { DeviceConstants } from '../constants';
import { withWriteOrigin } from '../protocol/write-origin';

/**
 * AdaptiveControlService - Main Orchestrator for Adaptive Temperature Control
 *
 * Manages PI-based temperature control using external room temperature sensor.
 * Integrates with ServiceCoordinator following existing patterns.
 *
 * Architecture:
 * - External pattern: zero modifications to device class
 * - Reads device capabilities, adjusts target_temperature
 * - 5-minute control loop (configurable)
 * - Persistent PI controller history
 * - Flow card triggers for transparency
 *
 * Control Flow:
 * 1. Read external indoor temperature (via ExternalTemperatureService)
 * 2. Read target temperature from device
 * 3. Calculate adjustment (HeatingController PI algorithm)
 * 4. Apply adjustment to target_temperature capability
 * 5. Emit flow card triggers
 * 6. Save state to device store
 *
 * @version 1.0.0 (Fase 1 MVP)
 */

/**
 * Water setpoint the heat pump currently regulates on. Supplied per model by the
 * owner of this service, so the service itself contains no mode or register knowledge.
 */
export interface ActiveSetpoint {
  capability: string; // Capability holding the setpoint, e.g. 'target_temperature'
  min: number; // °C, lower bound accepted by the setpoint
  max: number; // °C, upper bound accepted by the setpoint
  label: string; // For logging, e.g. 'heating setpoint 0x0301'
  heatPumpLimits?: WaterTempLimits | null; // Heating limits read from the heat pump, null when unknown
}

/**
 * Returns the active water setpoint, or null when the current mode has no
 * space-heating setpoint (e.g. hot water only, cooling) or the mode is unknown.
 */
export type ActiveSetpointResolver = () => ActiveSetpoint | null;

/**
 * ADR-065: the heat pump's own heating curve at the given outdoor temperature (°C), null when not usable,
 * 'pending' while its registers have not been read yet after a (re)start.
 */
export type HeatPumpCurveResolver = (outdoorTemp: number | null) => number | null | 'pending';

/** G16: the heat pump's DIY curve as app-curve values; null when not usable, 'pending' before it was read. */
export type DiyAppCurveResolver = () => { atMinus15: number; atPlus15: number } | null | 'pending';

export interface AdaptiveControlServiceConfig {
  device: Homey.Device;
  logger?: (message: string, ...args: unknown[]) => void;
  resolveActiveSetpoint?: ActiveSetpointResolver; // Default: always target_temperature
  resolveHeatPumpCurve?: HeatPumpCurveResolver; // ADR-065: default none (basis falls back to the app curve or flat)
  resolvePauseReason?: () => IntegralPauseReason | null; // ADR-065: defrost / hot water pause the integral
  resolveDiyAppCurve?: DiyAppCurveResolver; // G16: default none (the DIY choice then changes nothing)
}

export interface AdaptiveControlStatus {
  enabled: boolean;
  lastControlCycle: number | null;
  controlIntervalMinutes: number;
  hasExternalTemperature: boolean;
  currentIndoorTemp: number | null;
  currentTargetTemp: number | null;
  piControllerStatus: {
    Kp: number;
    Ki: number;
    deadband: number;
    historySize: number;
    currentError: number;
    averageError: number;
  };
}

/** Skipped-cycle reasons that the user can solve, with the text that says how. */
const MISSING_INPUT_MESSAGES: Record<string, string> = {
  no_indoor_temperature: 'adaptive_control.no_advice_no_indoor',
  no_desired_indoor_temperature: 'adaptive_control.no_advice_no_target',
};

export class AdaptiveControlService {
  private device: Homey.Device;
  private logger: (message: string, ...args: unknown[]) => void;

  // Sub-services (Component 1: Heating Controller)
  private heatingController: HeatingController;
  private externalTemperature: ExternalTemperatureService;

  // Component 2: Building Model Learner
  private buildingModel: BuildingModelService;

  // Component 3: Energy Price Optimizer
  private energyOptimizer: EnergyPriceOptimizer;

  // Component 4: COP Optimizer
  private copOptimizer: COPOptimizer;
  private readonly energyLast24h = new EnergyLast24h(); // v3.19.2: use of the past day, for the savings potential

  // Integration: Weighted Decision Maker
  private decisionMaker: WeightedDecisionMaker;

  // Component 5: Wind Correction Service (v2.7.0+)
  private windCorrection: WindCorrectionService;

  // Component 6: Weather Forecast Service (v2.8.0+)
  private weatherForecast: WeatherForecastService;
  private lastForecastAdviceSignature: string | null = null;

  // Component 7: Defrost Learner (v2.9.0+)
  private defrostLearner: DefrostLearner;
  // True between restoring and destroying: only then may the learned data replace what is stored
  private learnedStateRestored = false;

  // Component 8: Passive Cooldown / Coast (v2.10.0 ADR-024, ADR-047b)
  private _coastActive = false;
  private _cooldownCycleCount = 0;
  private _coastCycleCount = 0; // ADR-047b: watchdog-teller (cycli dat coast actief is)
  private _consecutiveWatchdogExits = 0; // ADR-058 R1 (referentieproject): herhaalde watchdog-exits duiden op externe warmtebron
  private _indoorTempHistory: number[] = [];
  private static readonly TREND_WINDOW_SIZE = 3; // 3 measurements × 5 min = 15 min window
  private _outletTempHistory: number[] = [];
  private static readonly OUTLET_TREND_WINDOW_SIZE = 4; // 4 measurements × 5 min = 20 min window
  private static readonly COAST_MAX_CYCLES = 24; // ADR-047b: watchdog grens (24 × 5 min = 2 uur)
  private static readonly COAST_STEP_LIMIT = -1.5; // ADR-047b: maximale coast-delta per cyclus (°C)
  private static readonly STALE_COAST_ADJ_THRESHOLD = 0.5; // ADR-047b: zachte exit drempel (°C)

  // Control loop state
  private controlLoopInterval: NodeJS.Timeout | null = null;
  private isEnabled = false;
  private simulatedTargetTemp: number | null = null; // Simulated target temp (tracked for Insights)
  private lastControlCycleTime: number = 0;
  private controlIntervalMs: number = 5 * 60 * 1000; // 5 minutes default
  private accumulatedAdjustment: number = 0; // ADR-059 W1 (referentieproject): accumulates fractional adjustments across cycles (settled when user flow applies)
  private lastObservedSetpoint: number | null = null; // ADR-059 W1: setpoint-register 0x0301 at previous cycle, for settlement-on-observation
  private lastSkipReason: string | null = null; // v3.7.1 (R24): last reported reason for a skipped cycle
  private lastIndoorStaleness: IndoorStaleness | null = null; // ADR-067 D2: last reported state; null until read from the store
  private readonly STORE_KEY_INDOOR_STALENESS = 'adaptive_indoor_staleness'; // ADR-067 D2
  private readonly STORE_KEY_MISSING_NOTIFIED = 'adaptive_missing_input_notified'; // the missing input the user was already told about
  private static readonly ACCUMULATOR_CLAMP = 2.0; // ±°C
  private lastRecommendedTemp: number | undefined = undefined; // Change detection for temperature_adjustment_recommended
  private resolveActiveSetpoint: ActiveSetpointResolver;
  private activeSetpoint: ActiveSetpoint | null = null; // Setpoint used in the current control cycle
  private lastSetpointCapability: string | null = null; // Detects a switch between setpoints (e.g. heating ↔ floor heating)

  // ADR-065: positional PI on top of the heating curve
  private readonly resolveHeatPumpCurve: HeatPumpCurveResolver;
  private readonly resolvePauseReason: () => IntegralPauseReason | null;
  private readonly resolveDiyAppCurve: DiyAppCurveResolver;
  private positionalPI = new PositionalPIController(POSITIONAL_DEFAULTS);
  private lastRawRecommendation: number | null = null; // Before rounding/clamping, for the at-limit anti-windup rule
  private lastPositionalStep: PositionalPIStep | null = null;
  private lastBasis: CurveBasis | null = null;
  private lastTargetShift = 0; // ADR-065 O14: room-target shift from price and COP in the last cycle (°C)
  private lastFeedforward = 0; // ADR-065 O16: the basis following that shift (°C)
  private flatBasis: number | null = null; // Setpoint when the positional mode started (basis fallback)
  private lastControlMode: ControlMode | null = null;

  // Energy price tracking (for change detection and flow card triggers)
  private lastPriceCategory: string | null = null; // Track category changes

  // Block detection state (v2.5.0+)
  private lastCheapestBlockStart: number = 0; // Timestamp of last cheapest block start
  private lastExpensiveBlockWarning: number = 0; // Timestamp of last expensive block warning
  private lastPriceTrend: PriceTrend | null = null; // Last known price trend

  // Persistence keys
  private readonly STORE_KEY_PI_HISTORY = 'adaptive_pi_history';
  private readonly STORE_KEY_ENABLED = 'adaptive_control_enabled';
  private readonly STORE_KEY_ACCUMULATED_ADJUSTMENT = 'adaptive_accumulated_adjustment';
  private readonly STORE_KEY_POSITIONAL_INTEGRAL = 'adaptive_positional_integral'; // ADR-065
  private readonly STORE_KEY_FLAT_BASIS = 'adaptive_positional_flat_basis'; // ADR-065
  private readonly STORE_KEY_CONTROL_MODE = 'adaptive_control_mode_last'; // ADR-065: detects a mode switch across restarts
  private readonly STORE_KEY_CURVE_USER_SET = 'adaptive_curve_user_set'; // ADR-065: the user set the app curve himself

  /**
   * @param config.device - Owning Homey device
   * @param config.logger - Logger callback
   */
  constructor(config: AdaptiveControlServiceConfig) {
    this.device = config.device;
    this.logger = config.logger || (() => { });
    this.resolveActiveSetpoint = config.resolveActiveSetpoint ?? (() => ({
      capability: 'target_temperature',
      min: 15,
      max: DeviceConstants.ADAPTIVE_MAX_SETPOINT,
      label: 'setpoint (target_temperature)',
    }));
    this.resolveHeatPumpCurve = config.resolveHeatPumpCurve ?? (() => null);
    this.resolvePauseReason = config.resolvePauseReason ?? (() => null);
    this.resolveDiyAppCurve = config.resolveDiyAppCurve ?? (() => null);

    // Initialize Component 1: Heating Controller (PI control)
    // R31: Kp, Ki and the dead zone from the settings at construction, so they survive a restart
    this.heatingController = new HeatingController({
      logger: this.logger,
      ...resolvePiControllerSettings((key) => this.device.getSetting(key)),
    });

    this.externalTemperature = new ExternalTemperatureService({
      device: this.device,
      logger: this.logger,
    });

    // Initialize Component 2: Building Model Learner
    this.buildingModel = new BuildingModelService({
      device: this.device,
      buildingProfile: this.device.getSetting('building_profile') || 'average',
      forgettingFactor: this.device.getSetting('building_model_forgetting_factor') ?? 0.999,
      enableDynamicPInt: this.device.getSetting('enable_dynamic_pint') ?? true,
      logger: this.logger,
    });

    // Initialize Component 3: Energy Price Optimizer
    // Note: thresholds here are defaults, will be overwritten by loadPriceSettings()
    this.energyOptimizer = new EnergyPriceOptimizer({
      thresholds: {
        veryLow: 0.04, // P10 percentile (2024 NL EPEX)
        low: 0.06, // P30 percentile
        normal: 0.10, // P70 percentile
        high: 0.12, // P90 percentile
      },
      maxPreHeatOffset: resolveMaxPreHeatOffset(this.device.getSetting('price_max_preheat_offset')),
      maxReduceOffset: -1.0,
      lookAheadHours: 4,
      logger: this.logger,
    });

    // Initialize Component 4: COP Optimizer
    this.copOptimizer = new COPOptimizer({
      // ADR-067 D1: the stored settings, so a changed value survives a restart
      ...resolveCopOptimizerSettings((key) => this.device.getSetting(key)),
      minSupplyTemp: this._getMinSetpoint(),
      maxSupplyTemp: Math.min(55, this._getMaxSetpoint()),
      historySize: 500,
      logger: this.logger,
      // v2.6.1: Callback to update cop_optimizer_diagnostics capability
      onDiagnosticsUpdate: async (diagnosticsJson: string) => {
        if (this.device.hasCapability('cop_optimizer_diagnostics')) {
          await this.device.setCapabilityValue('cop_optimizer_diagnostics', diagnosticsJson);
        }
      },
    });

    // Initialize Integration: Weighted Decision Maker
    this.decisionMaker = new WeightedDecisionMaker({
      comfort: 0.60,
      efficiency: 0.25,
      cost: 0.15,
      thermal: 0.20,
    });

    // Initialize Component 5: Wind Correction Service (v2.7.0+)
    this.windCorrection = new WindCorrectionService({
      device: this.device,
      logger: this.logger,
    });

    // Initialize Component 7: Defrost Learner (v2.9.0+)
    this.defrostLearner = new DefrostLearner({
      logger: this.logger,
    });

    // Initialize Component 6: Weather Forecast Service (v2.8.0+)
    this.weatherForecast = new WeatherForecastService({
      device: this.device,
      logger: this.logger,
      defrostLearner: this.defrostLearner,
    });

    // Wire WeatherForecastService to BuildingModelService and WindCorrectionService
    // for Open Meteo solar radiation and wind speed fallbacks
    this.buildingModel.setWeatherForecastService(this.weatherForecast);
    this.windCorrection.setWeatherForecastService(this.weatherForecast);

    this.logger('AdaptiveControlService: Initialized with all 7 components');
  }

  /**
   * Get the EnergyPriceOptimizer instance for dependency injection
   * Used by EnergyTrackingService for cost accumulation
   */
  public getEnergyOptimizer(): EnergyPriceOptimizer {
    return this.energyOptimizer;
  }

  /**
   * Check if dynamic pricing data is available (for insights and recommendations)
   */
  public hasDynamicPricing(): boolean {
    const priceOptimizerEnabled = this.device.getSetting('price_optimizer_enabled');
    if (priceOptimizerEnabled === false) {
      return false;
    }

    return this.energyOptimizer.getPriceData().length > 0;
  }

  /**
   * Initialize adaptive control service
   * Called after ServiceCoordinator initialization
   */
  async initialize(): Promise<void> {
    this.logger('AdaptiveControlService: Starting initialization');

    try {
      // Nothing calculated yet: show the current setpoint, never a stored one that may be outdated
      await this._dropAdvice();

      // Restore enabled state from device store
      const savedEnabled = await this.device.getStoreValue(this.STORE_KEY_ENABLED);
      if (typeof savedEnabled === 'boolean') {
        this.isEnabled = savedEnabled;
        this.logger('AdaptiveControlService: Restored enabled state', { enabled: this.isEnabled });
      } else {
        // Fallback: Sync from device setting if store value is missing (v2.4.11: settings/store sync fix)
        // This handles cases where the setting was enabled but store was never written (e.g., old version, failed start)
        const settingEnabled = this.device.getSetting('adaptive_control_enabled');
        if (settingEnabled === true) {
          this.isEnabled = true;
          this.logger('AdaptiveControlService: Enabled state synced from device setting (store was missing)', { enabled: true });
        }
      }

      // ADR-059 W1 (referentieproject): One-time migration — before harmonisation the
      // accumulator was restored but never settled (the decrement lived in dead code),
      // so a stale persisted value permanently biased every recommendation.
      // Reset once, then restore normally.
      const accumulatorMigrated = await this.device.getStoreValue('adaptive_accumulator_v213_reset');
      if (!accumulatorMigrated) {
        this.accumulatedAdjustment = 0;
        await this.device.setStoreValue(this.STORE_KEY_ACCUMULATED_ADJUSTMENT, 0);
        await this.device.setStoreValue('adaptive_accumulator_v213_reset', true);
        this.logger('AdaptiveControlService: Accumulator reset (one-time v2.13.0 migration, clears pre-existing bias)');
      } else {
        // Restore accumulated adjustment (continuity across restarts)
        const savedAccumulated = await this.device.getStoreValue(this.STORE_KEY_ACCUMULATED_ADJUSTMENT);
        if (typeof savedAccumulated === 'number') {
          this.accumulatedAdjustment = savedAccumulated;
          this.logger('AdaptiveControlService: Restored accumulated adjustment', {
            accumulated: this.accumulatedAdjustment.toFixed(2),
          });
        }
      }

      // Restore PI controller history from device store
      await this.restorePIHistory();
      await this._restorePositionalState();

      // Always start weather forecast — used as TTL fallback for wind/temp/solar even without forecast sensors
      this.weatherForecast.startUpdates();

      // Initialize Component 2: Building Model Service
      await this.buildingModel.initialize();

      // Load price settings from device settings BEFORE restoring optimizer state
      // This ensures priceMode is set correctly when the optimizer processes prices
      await this.loadPriceSettings();

      // Restore Component 3: Energy Price Optimizer state
      this.energyLast24h.restoreState(await this.device.getStoreValue('energy_last_24h'));
      const energyState = await this.device.getStoreValue('energy_optimizer_state');
      if (energyState) {
        this.energyOptimizer.restoreState(energyState);

        // v2.5.1 Fix: Wrap price capability update in try-catch to prevent initialization failure
        // If no price data available yet, this would previously stop the entire initialization
        // Now it fails gracefully and will update when prices become available
        try {
          await this.updateEnergyPriceCapabilities();
        } catch (error) {
          this.logger('AdaptiveControlService: Price capabilities update failed (will retry when prices available)', {
            error: (error as Error).message,
          });
        }

        // v2.4.8 Fix: Also sync cost capabilities with restored optimizer values
        if (this.device.hasCapability('adlar_energy_cost_daily')) {
          const dailyCost = this.energyOptimizer.getAccumulatedDailyCost();
          await this.device.setCapabilityValue('adlar_energy_cost_daily',
            Math.round(dailyCost * 100) / 100);
          this.logger('AdaptiveControlService: Restored daily cost capability', {
            dailyCost: `€${dailyCost.toFixed(2)}`,
          });
        }
        if (this.device.hasCapability('adlar_energy_cost_hourly')) {
          const hourlyCost = this.energyOptimizer.getAccumulatedHourlyCost();
          await this.device.setCapabilityValue('adlar_energy_cost_hourly',
            Math.round(hourlyCost * 100) / 100);
          this.logger('AdaptiveControlService: Restored hourly cost capability', {
            hourlyCost: `€${hourlyCost.toFixed(2)}`,
          });
        }
      }

      // Restore raw External Energy Prices (v1.1.2 - Persistence Fix)
      // If optimizer state was lost/stale, we rebuild it from the raw prices
      const storedPrices = await this.device.getStoreValue('external_energy_prices');
      if (storedPrices && typeof storedPrices === 'object') {
        try {
          // v3.4.1: the offsets are relative to the moment of receipt, not to this restart
          const receivedAt = await this.device.getStoreValue('external_energy_prices_timestamp');
          if (typeof receivedAt === 'number' && Number.isFinite(receivedAt)) {
            this.energyOptimizer.setExternalPrices(storedPrices, receivedAt);
          } else {
            this.logger('AdaptiveControlService: Stored energy prices have no receipt time - restoring relative to now');
            this.energyOptimizer.setExternalPrices(storedPrices);
          }

          // Also update capabilities immediately based on these restored prices
          await this.updateEnergyPriceCapabilities();

          this.logger(`AdaptiveControlService: Restored ${Object.keys(storedPrices).length} external energy prices from store`);
        } catch (error) {
          this.logger('AdaptiveControlService: Failed to restore external energy prices', { error: (error as Error).message });
        }
      }

      // Restore Component 4: COP Optimizer state
      const copState = await this.device.getStoreValue('cop_optimizer_state');
      if (copState) {
        this.copOptimizer.restoreState(copState);
      }

      // Restore Component 7: Defrost Learner state (v2.9.0+)
      const defrostState = await this.device.getStoreValue('defrost_learning_state');
      if (defrostState) {
        this.defrostLearner.restoreState(defrostState);
      }
      this.learnedStateRestored = true;

      // Load priority settings from device settings (v2.4.1: bug fix - settings were defined but not used)
      await this.loadPrioritySettings();

      // v2.5.1: Removed late sync code - now done EARLY at start of initialize() (before any failing operations)

      // Restore external temperature capability from store
      await this.externalTemperature.initialize();

      // Start control loop if enabled
      if (this.isEnabled) {
        await this.start(true);
      }

      this.logger('AdaptiveControlService: Initialization complete (all 4 components ready)');

    } catch (error) {
      this.logger('AdaptiveControlService: Initialization error', {
        error: (error as Error).message,
      });
      throw error;
    }
  }

  /**
   * Start adaptive control (enable control loop)
   *
   * @param afterRestart - The user switched control on earlier. It then starts without the checks below: the cycles
   *   wait for what is still missing and tell the user (_reportMissingInput).
   */
  async start(afterRestart = false): Promise<void> {
    if (this.controlLoopInterval !== null) {
      this.logger('AdaptiveControlService: Already running, skipping start');
      return;
    }

    const setpoint = this.resolveActiveSetpoint();
    if (!afterRestart) {
      if (!this.externalTemperature.isConfigured()) {
        await this._notifyUser('adaptive_control.not_started_no_indoor');
        throw new Error('Cannot start adaptive control: no external indoor temperature configured. Please send temperature via flow card first.');
      }
      if (setpoint && this.device.getCapabilityValue(setpoint.capability) === null) {
        await this._notifyUser('adaptive_control.not_started_no_setpoint');
        throw new Error(`Cannot start adaptive control: ${setpoint.capability} (${setpoint.label}) is not available. Device may not be connected.`);
      }
      await this.device.setStoreValue(this.STORE_KEY_MISSING_NOTIFIED, null);
    }
    if (!setpoint) {
      // No heating setpoint in the current mode: control cycles pause until a heating mode is active
      this.logger('AdaptiveControlService: No active heating setpoint in current mode — control cycles wait for a heating mode');
    }

    this.isEnabled = true;
    await this.device.setStoreValue(this.STORE_KEY_ENABLED, true);

    // No advice until the first control cycle
    await this._dropAdvice();

    // Start control loop using Homey timer management
    this.controlLoopInterval = this.device.homey.setInterval(
      async () => {
        await this.executeControlCycle();
      },
      this.controlIntervalMs,
    );

    // Execute first cycle shortly after start — non-blocking to prevent onSettings timeout (v2.10.0)
    // Homey enforces a 10s timeout on onSettings; running the full cycle inline risks exceeding it.
    this.device.homey.setTimeout(() => {
      this.executeControlCycle().catch((err) => {
        this.device.error('AdaptiveControlService: Initial cycle failed:', err);
      });
    }, 1000);

    // Emit status change trigger
    await this.triggerStatusChange(
      'simulate',
      'Adaptive control started in SIMULATION mode (implicit)',
    );

    this.logger('AdaptiveControlService: Started', {
      mode: 'SIMULATE (implicit)',
      intervalMinutes: this.controlIntervalMs / 60000,
    });
  }

  /**
   * Stop adaptive control (disable control loop)
   */
  async stop(): Promise<void> {
    if (this.controlLoopInterval !== null) {
      clearInterval(this.controlLoopInterval);
      this.controlLoopInterval = null;
    }

    // Log final simulated state (v2.5.0: no commit option, always simulate mode)
    if (this.simulatedTargetTemp !== null) {
      const setpoint = this.resolveActiveSetpoint();
      const actualTemp = setpoint ? this.device.getCapabilityValue(setpoint.capability) as number : null;
      this.logger('AdaptiveControlService: Final simulated state', {
        simulatedTemp: this.simulatedTargetTemp.toFixed(1),
        actualTemp: actualTemp?.toFixed(1) || 'unknown',
        delta: (this.simulatedTargetTemp - (actualTemp || 0)).toFixed(1),
      });
    }

    // Clear simulated target and recommendation state (will be reinitialized on next start)
    await this._dropAdvice();
    this.lastRecommendedTemp = undefined;
    this.activeSetpoint = null;
    this.lastSetpointCapability = null;

    // ADR-024/ADR-047b: Reset coast state — prevents stale state from prior session carrying over
    this._coastActive = false;
    this._cooldownCycleCount = 0;
    this._coastCycleCount = 0; // ADR-047b: reset watchdog-teller
    this._consecutiveWatchdogExits = 0; // ADR-058 R1
    this._indoorTempHistory = [];
    this._outletTempHistory = [];
    this.logger('AdaptiveControlService: Coast-state gereset bij stop (incl. ADR-047b watchdog-teller)');

    this.isEnabled = false;
    await this.device.setStoreValue(this.STORE_KEY_ENABLED, false);

    // A later start begins with an empty PI history: the stored errors would be from before this pause
    this.heatingController.resetHistory();
    await this.device.setStoreValue(this.STORE_KEY_PI_HISTORY, null);

    // Emit status change trigger
    await this.triggerStatusChange('disabled', 'Adaptive temperature control disabled');

    this.logger('AdaptiveControlService: Stopped');
  }

  /**
   * Get effective target temperature for calculations
   *
   * CASCADE CONTROL: Returns the current warmtepomp setpoint (setpoint-register 0x0301) that will be adjusted
   * with the delta calculated by the PI controller based on indoor temperature error.
   *
   * IMPORTANT: Always returns the REAL setpoint-register 0x0301 value, even in simulate mode.
   * This prevents the simulation from diverging from reality.
   * The difference between simulate and active mode is only WHERE the result is applied:
   * - Active mode: writes to actual setpoint-register 0x0301
   * - Simulate mode: writes to simulatedTargetTemp (shows what WOULD happen)
   *
   * @returns Current warmtepomp setpoint (setpoint-register 0x0301)
   */
  private _getMinSetpoint(): number {
    return (this.device.getSetting('adaptive_min_setpoint') as number | null) ?? 18;
  }

  /** Maximum water temperature setting, never above DeviceConstants.ADAPTIVE_MAX_SETPOINT. */
  private _getMaxSetpoint(): number {
    return resolveMaxSetpoint(
      this.device.getSetting('adaptive_max_setpoint') as number | null,
      DeviceConstants.ADAPTIVE_MAX_SETPOINT,
    );
  }

  /**
   * Effective recommendation range: the range accepted by the active setpoint (e.g. floor heating 20–60°C),
   * the heat pump's own heating limits and the minimum/maximum water temperature settings.
   */
  private _effectiveRange(): EffectiveSetpointRange {
    return resolveEffectiveRange(
      { min: this.activeSetpoint?.min ?? -Infinity, max: this.activeSetpoint?.max ?? Infinity },
      this.activeSetpoint?.heatPumpLimits ?? null,
      { min: this._getMinSetpoint(), max: this._getMaxSetpoint() },
    );
  }

  /** Clamp a recommendation to the effective range. */
  private _clampRecommendation(value: number): number {
    const { min, max } = this._effectiveRange();
    return Math.max(min, Math.min(max, value));
  }

  // =========================================================================
  // ADR-065: Positional PI helpers
  // =========================================================================

  /** Control mode, emitter preset and the effective Kp, Ti and coast switch (ADR-065 D8). */
  private _getControlParams(): ControlParams {
    return resolveControlParams({
      adaptive_control_mode: this.device.getSetting('adaptive_control_mode'),
      adaptive_pos_kp: this.device.getSetting('adaptive_pos_kp'),
      adaptive_pos_ti: this.device.getSetting('adaptive_pos_ti'),
      adaptive_coast_enabled: this.device.getSetting('adaptive_coast_enabled'),
    });
  }

  /** Restores the integral, the flat basis and the last control mode after a restart. */
  private async _restorePositionalState(): Promise<void> {
    const integral = await this.device.getStoreValue(this.STORE_KEY_POSITIONAL_INTEGRAL);
    if (typeof integral === 'number') this.positionalPI.restoreIntegral(integral);
    const flat = await this.device.getStoreValue(this.STORE_KEY_FLAT_BASIS);
    this.flatBasis = typeof flat === 'number' ? flat : null;
    const mode = await this.device.getStoreValue(this.STORE_KEY_CONTROL_MODE);
    this.lastControlMode = mode === 'positional' || mode === 'classic' ? mode : null;
  }

  /**
   * ADR-065 O5: a switch between classic and positional starts clean — accumulator and integral at 0,
   * change detection restarted; entering positional stores the current setpoint as flat basis.
   */
  private async _handleControlMode(mode: ControlMode, currentSetpoint: number): Promise<void> {
    if (mode === 'positional' && this.flatBasis === null) {
      this.flatBasis = currentSetpoint;
      await this.device.setStoreValue(this.STORE_KEY_FLAT_BASIS, currentSetpoint);
    }
    if (this.lastControlMode === mode) return;
    if (this.lastControlMode !== null) {
      this.accumulatedAdjustment = 0;
      await this.device.setStoreValue(this.STORE_KEY_ACCUMULATED_ADJUSTMENT, 0);
      this.positionalPI.reset();
      await this.device.setStoreValue(this.STORE_KEY_POSITIONAL_INTEGRAL, 0);
      this.lastRawRecommendation = null;
      this.lastRecommendedTemp = undefined;
      if (mode === 'positional') {
        this.flatBasis = currentSetpoint;
        await this.device.setStoreValue(this.STORE_KEY_FLAT_BASIS, currentSetpoint);
      }
      this.logger(`AdaptiveControlService: control mode ${this.lastControlMode} → ${mode} — accumulator and integral reset`);
    }
    this.lastControlMode = mode;
    await this.device.setStoreValue(this.STORE_KEY_CONTROL_MODE, mode);
  }

  /** App-curve values for the fixed-curve list: a fixed curve (G15) or the heat pump's DIY curve (G16). */
  private _fixedCurveFrom(curveId: unknown): { atMinus15: number; atPlus15: number } | null {
    if (curveId !== 'diy') return fixedCurveFor(curveId);
    const diyCurve = this.resolveDiyAppCurve();
    return diyCurve === 'pending' ? null : diyCurve;
  }

  /**
   * Basis of the positional advice: heat pump curve, app curve or flat (ADR-065 D1/O2).
   * Null while the heat pump curve is chosen but not read yet: the cycle waits instead of falling back.
   */
  private async _resolvePositionalBasis(currentSetpoint: number): Promise<CurveBasis | null> {
    const outdoorTemp = await this.getEffectiveOutdoorTemp();
    const curveSource = this.device.getSetting('adaptive_curve_source') === 'auto' ? 'auto' : 'app';
    const heatPumpCurve = curveSource === 'auto' ? this.resolveHeatPumpCurve(outdoorTemp) : null;
    if (heatPumpCurve === 'pending') return null;
    const basis = resolveBasis({
      curveSource,
      heatPumpCurve,
      appCurve: this._appCurve(),
      outdoorTemp,
      flatBasis: this.flatBasis,
    }) ?? { value: currentSetpoint, source: 'flat' };
    this.lastBasis = basis;
    return basis;
  }

  /**
   * One positional PI cycle (ADR-065 D2/D3). The output is divided by the comfort anchor so that the
   * decision maker's comfort share equals the PI output; coast and the optimizers keep their weighting.
   */
  private async _positionalHeatingAction(error: number, currentSetpoint: number): Promise<ControllerAction> {
    const pause: IntegralPauseReason | null = this._coastActive ? 'coast' : this.resolvePauseReason();
    const step = this.positionalPI.step({
      error,
      currentSetpoint,
      lastRecommendation: this.lastRecommendedTemp ?? null,
      lastRawRecommendation: this.lastRawRecommendation,
      range: this._effectiveRange(),
      pause,
    });
    this.lastPositionalStep = step;
    await this.device.setStoreValue(this.STORE_KEY_POSITIONAL_INTEGRAL, step.i);
    return {
      temperatureAdjustment: step.u / this.decisionMaker.getComfortAnchor(),
      reason: `Positional PI: P ${step.p.toFixed(2)} + I ${step.i.toFixed(2)} = ${step.u.toFixed(2)}°C`
        + `${step.holdReason ? ` (integral held: ${step.holdReason})` : ''}`,
      priority: 'medium',
      controller: 'heating',
    };
  }

  /** The app curve from the settings (°C at −15 °C and +15 °C outdoor). */
  private _appCurve(): { atMinus15: number; atPlus15: number } {
    return {
      atMinus15: (this.device.getSetting('adaptive_curve_at_minus15') as number | null) ?? APP_CURVE_DEFAULTS.atMinus15,
      atPlus15: (this.device.getSetting('adaptive_curve_at_plus15') as number | null) ?? APP_CURVE_DEFAULTS.atPlus15,
    };
  }

  /**
   * Positional recommendation: basis + correction, rounded with hysteresis against the previous
   * recommendation (ADR-067 D3) and clamped to the effective range.
   */
  private _positionalRecommendation(basis: CurveBasis, correction: number): number {
    this.lastRawRecommendation = basis.value + correction;
    return this._clampRecommendation(roundRecommendation(this.lastRawRecommendation, this.lastRecommendedTemp));
  }

  /** Control mode, emitter, parameters and the positional terms for adaptive_control_diagnostics (ADR-065 O8). */
  private _getControlDiagnostics(): Record<string, unknown> {
    const control = this._getControlParams();
    const step = this.lastPositionalStep;
    return {
      mode: control.mode,
      emitter: control.emitter,
      source: control.source,
      coastEnabled: control.coastEnabled,
      ...(control.mode === 'positional' ? {
        kp: control.kp,
        tiHours: control.tiHours,
        basis: this.lastBasis ? { value: Number(this.lastBasis.value.toFixed(1)), source: this.lastBasis.source } : null,
        p: step ? Number(step.p.toFixed(2)) : null,
        i: step ? Number(step.i.toFixed(2)) : null,
        u: step ? Number(step.u.toFixed(2)) : null,
        integralHold: step?.holdReason ?? null,
        targetShift: Number(this.lastTargetShift.toFixed(2)),
        feedforward: Number(this.lastFeedforward.toFixed(2)),
      } : {}),
    };
  }

  // =========================================================================
  // ADR-024: Passive Cooldown / Coast helpers (v2.10.0)
  // =========================================================================

  /** Returns the configured cooldown hysteresis (°C above setpoint required to activate). */
  private _getEffectiveHysteresis(): number {
    return (this.device.getSetting('adaptive_cooldown_hysteresis') as number | null) ?? 0.3;
  }

  /** Records current indoor temperature into the sliding window (always, not just in cooldown). */
  private _recordIndoorTemp(indoorTemp: number): void {
    this._indoorTempHistory.push(indoorTemp);
    if (this._indoorTempHistory.length > AdaptiveControlService.TREND_WINDOW_SIZE) {
      this._indoorTempHistory.shift();
    }
  }

  /**
   * True if indoor temperature is rising or stable over the sliding window.
   * Fail-safe: returns true when insufficient data (activates coast earlier → safe).
   */
  private _isTemperatureRising(): boolean {
    if (this._indoorTempHistory.length < AdaptiveControlService.TREND_WINDOW_SIZE) {
      return true;
    }
    const oldest = this._indoorTempHistory[0];
    const newest = this._indoorTempHistory[this._indoorTempHistory.length - 1];
    return newest >= oldest;
  }

  /**
   * True when all three activation criteria are met (magnitude + duration + trend).
   * Also updates the duration counter.
   */
  private _isCooldownConfirmed(indoorTemp: number, targetTemp: number): boolean {
    const hysteresis = this._getEffectiveHysteresis();
    const magnitudeOk = indoorTemp > targetTemp + hysteresis;
    const trendOk = this._isTemperatureRising();

    if (magnitudeOk && trendOk) {
      this._cooldownCycleCount++;
    } else {
      this._cooldownCycleCount = 0;
    }

    return this._cooldownCycleCount >= 2;
  }

  /**
   * True when the room has cooled sufficiently to exit coast mode.
   * Lower threshold than activation to prevent flip-flop.
   */
  private _isCooldownExitCondition(indoorTemp: number, targetTemp: number): boolean {
    const hysteresis = this._getEffectiveHysteresis();
    return indoorTemp < targetTemp + hysteresis / 2;
  }

  /**
   * Builds a CoastAction from the current outlet temperature and setpoint.
   * Returns null when coast is inactive or outlet temperature is unavailable.
   */
  private _recordOutletTemp(outletTemp: number): void {
    this._outletTempHistory.push(outletTemp);
    if (this._outletTempHistory.length > AdaptiveControlService.OUTLET_TREND_WINDOW_SIZE) {
      this._outletTempHistory.shift();
    }
  }

  private _calculateOutletDropRate(): number {
    if (this._outletTempHistory.length < AdaptiveControlService.OUTLET_TREND_WINDOW_SIZE) {
      return 0;
    }
    const oldest = this._outletTempHistory[0];
    const newest = this._outletTempHistory[this._outletTempHistory.length - 1];
    return (newest - oldest) / AdaptiveControlService.OUTLET_TREND_WINDOW_SIZE;
  }

  /**
   * ADR-047b: Berekent coastAdj vóór exit-checks (zachte exit heeft adj nodig als invoer).
   * Null-contract: outletTemp === null → adj = 0, outletTemp = null.
   * ADR-057: Retourneert ook dropRate en dropRateMultiplier zodat _buildCoastAction()
   * gegarandeerd dezelfde waarden toont als hier gebruikt zijn.
   */
  private _computeCoastAdjustment(reference: number, applyStepLimit = true): {
    adj: number; outletTemp: number | null; dropRate: number; dropRateMultiplier: number;
  } {
    const outletTemp = this.device.getCapabilityValue('measure_temperature.outlet') as number | null;

    if (outletTemp === null) {
      this.logger('AdaptiveControlService: Geen uitlaattemperatuur — coastAdj = 0 (null-contract ADR-047b)');
      return {
        adj: 0, outletTemp: null, dropRate: 0, dropRateMultiplier: 1.0,
      };
    }

    // ADR-040B: Record outlet temp voor leading indicator berekening (altijd, ook buiten coast-actief)
    this._recordOutletTemp(outletTemp);

    const offset = (this.device.getSetting('adaptive_cooldown_offset') as number | null) ?? 1.0;
    const rawAdjustment = (outletTemp - offset) - reference;

    // Guard: coast delta must always be negative.
    const baseAdjustment = Math.min(0, rawAdjustment);

    // ADR-047b: Stap-limiet — voorkomt agressieve eerste aanpassing.
    // ADR-065 D6: the positional advice is absolute, so no step limit there
    const clampedAdjustment = applyStepLimit
      ? Math.max(AdaptiveControlService.COAST_STEP_LIMIT, baseAdjustment)
      : baseAdjustment;

    // ADR-040B: Schaal coast-correctie op basis van outlet-dalingsnelheid (leading indicator).
    // Snel dalend (outletDropRate << 0): installatie reageert goed → verminder coast druk.
    // Traag dalend / stabiel (outletDropRate ≈ 0): installatie reageert traag → volledige correctie.
    const outletDropRate = this._calculateOutletDropRate(); // °C/cyclus, negatief = dalend
    const dropRateMultiplier = outletDropRate < 0
      ? Math.max(0.3, 1.0 + outletDropRate * 0.5)
      : 1.0;

    return {
      adj: clampedAdjustment * dropRateMultiplier,
      outletTemp,
      dropRate: outletDropRate,
      dropRateMultiplier,
    };
  }

  /**
   * ADR-047b: Zachte exit — retourneert true als de kamer een negatieve trend vertoont
   * (eindwaarde < beginwaarde over het 15-minuten window) én de coast-aanpassing verwaarloosbaar is.
   */
  private _isStaleCoast(coastAdj: number): boolean {
    const isFalling = this._indoorTempHistory.length >= AdaptiveControlService.TREND_WINDOW_SIZE
      && this._indoorTempHistory[this._indoorTempHistory.length - 1] < this._indoorTempHistory[0];
    const isNegligible = Math.abs(coastAdj) < AdaptiveControlService.STALE_COAST_ADJ_THRESHOLD;
    return isFalling && isNegligible;
  }

  /**
   * Builds a CoastAction from a pre-computed adjustment (ADR-047b: computed before exit checks).
   * ADR-057: dropRate en multiplier komen uit _computeCoastAdjustment() zodat de reason-string
   * exact de waarden toont die in de berekening zijn gebruikt.
   */
  private _buildCoastAction(
    coastAdj: number,
    outletTemp: number,
    outletDropRate: number,
    dropRateMultiplier: number,
  ): CoastAction {
    const offset = (this.device.getSetting('adaptive_cooldown_offset') as number | null) ?? 1.0;
    const strength = (this.device.getSetting('adaptive_cooldown_strength') as number | null) ?? 0.80;

    return {
      adjustment: coastAdj,
      reason: `Coast: uitlaattemp ${outletTemp.toFixed(1)}°C − offset ${offset}°C → delta ${coastAdj.toFixed(1)}°C `
        + `(dropRate: ${outletDropRate.toFixed(2)}°C/cyclus, multiplier: ${dropRateMultiplier.toFixed(2)}, `
        + `staplimiet: ${AdaptiveControlService.COAST_STEP_LIMIT}°C)`,
      priority: 'high',
      strength,
    };
  }

  private getEffectiveTargetTemp(): number | null {
    // Always read the active warmtepomp setpoint (per mode, via resolver) - this is the base for all adjustments
    // In simulate mode, we still need the real value to calculate "what would happen"
    const setpoint = this.resolveActiveSetpoint();
    this.activeSetpoint = setpoint;
    if (!setpoint) {
      this.logger('AdaptiveControlService: No active heating setpoint in current mode');
      return null;
    }

    // Switching setpoint (e.g. heating ↔ floor heating) changes the absolute baseline: restart
    // change detection so the jump is not seen as a setpoint change. The accumulator is relative
    // and stays valid.
    if (this.lastSetpointCapability !== null && this.lastSetpointCapability !== setpoint.capability) {
      this.lastObservedSetpoint = null;
      this.lastRecommendedTemp = undefined;
      this.logger(`AdaptiveControlService: Active setpoint switched to ${setpoint.label} — change detection restarted`, {
        from: this.lastSetpointCapability,
        to: setpoint.capability,
      });
    }
    this.lastSetpointCapability = setpoint.capability;

    if (!this.device.hasCapability(setpoint.capability)) {
      this.logger(`AdaptiveControlService: ${setpoint.capability} capability not available`);
      return null;
    }

    const currentSetpoint = this.device.getCapabilityValue(setpoint.capability) as number | null;

    if (currentSetpoint === null || currentSetpoint === undefined) {
      this.logger(`AdaptiveControlService: No current ${setpoint.label} available`);
      return null;
    }

    return currentSetpoint;
  }

  /**
   * Execute one control cycle
   * Called every 5 minutes (or configured interval)
   *
   * Enhanced with all 4 components + weighted decision making
   */
  private async executeControlCycle(): Promise<void> {
    // Writes of the control cycle are 'adaptive', also when the loop was started from onSettings.
    return withWriteOrigin('adaptive', () => this.runControlCycle());
  }

  private async runControlCycle(): Promise<void> {
    if (!this.isEnabled) {
      return;
    }

    this.logger('=== Adaptive Control Cycle (All Components) ===');

    try {
      // Step 1: Read external indoor temperature
      const indoorTemp = this.externalTemperature.getIndoorTemperature();
      if (indoorTemp === null) {
        this.logger('AdaptiveControlService: No external temperature available, skipping cycle');
        await this._skipCycle('no_indoor_temperature');
        return;
      }

      // Step 3: Read current active warmtepomp setpoint (resolved per mode by the model's resolver)
      const currentSetpoint = this.getEffectiveTargetTemp();
      if (currentSetpoint === null) {
        this.logger('AdaptiveControlService: No warmtepomp setpoint available, skipping cycle');
        await this._skipCycle('no_heat_pump_setpoint');
        return;
      }

      // Step 3b: Read desired indoor temperature for PI calculation
      const desiredIndoorTemp = this.device.getCapabilityValue('target_temperature.indoor') as number | null;
      if (desiredIndoorTemp === null) {
        this.logger('AdaptiveControlService: No desired indoor temperature set, skipping cycle');
        await this._skipCycle('no_desired_indoor_temperature');
        return;
      }
      if (await this.device.getStoreValue(this.STORE_KEY_MISSING_NOTIFIED)) {
        await this.device.setStoreValue(this.STORE_KEY_MISSING_NOTIFIED, null);
      }

      // ADR-065: control mode (classic / positional) and emitter preset
      const control = this._getControlParams();
      const positional = control.mode === 'positional';
      await this._handleControlMode(control.mode, currentSetpoint);
      this.positionalPI.setParams({ kp: control.kp, tiHours: control.tiHours });
      const basis = positional ? await this._resolvePositionalBasis(currentSetpoint) : null;
      if (positional && basis === null) {
        this.logger('AdaptiveControlService: heat pump curve not read yet after start, skipping cycle');
        await this._skipCycle('heat_pump_curve_not_read');
        return;
      }

      // ADR-067 D2 (R27): an indoor temperature that stays the same value is reported after 12 h;
      // after 24 h the control stops correcting on it (positional: bare curve, classic: no change)
      const indoorStaleness = this.externalTemperature.getIndoorStaleness();
      await this._trackIndoorStaleness(indoorStaleness);
      if (indoorStaleness === 'stale') {
        this.logger('AdaptiveControlService: Indoor temperature unchanged for 24 h, not correcting on it');
        await this._indoorUnchangedFallback(basis, currentSetpoint);
        return;
      }

      // ADR-059 W1 (referentieproject): Settlement-on-observation — when setpoint-register 0x0301 moved towards
      // our last recommendation since the previous cycle, the user flow has applied it and
      // the applied delta is settled against the accumulator. Changes that do NOT
      // land near the recommendation (within 1°C) are treated as manual and left alone.
      if (!positional && this.lastObservedSetpoint !== null && currentSetpoint !== this.lastObservedSetpoint) {
        const appliedDelta = currentSetpoint - this.lastObservedSetpoint;
        const matchesRecommendation = this.lastRecommendedTemp !== undefined
          && Math.abs(currentSetpoint - this.lastRecommendedTemp) <= 1.0;
        if (matchesRecommendation) {
          this.accumulatedAdjustment -= appliedDelta;
          await this.device.setStoreValue(this.STORE_KEY_ACCUMULATED_ADJUSTMENT, this.accumulatedAdjustment);
          this.logger('AdaptiveControlService: Recommendation applied — accumulator settled', {
            appliedDelta,
            remainingAccumulated: this.accumulatedAdjustment.toFixed(2),
          });
        } else {
          this.logger('AdaptiveControlService: Manual setpoint change detected — accumulator untouched', {
            from: this.lastObservedSetpoint,
            to: currentSetpoint,
          });
        }
      }
      this.lastObservedSetpoint = currentSetpoint;

      // ADR-024: Record indoor temp in sliding window (always, not just in cooldown)
      this._recordIndoorTemp(indoorTemp);

      // ADR-047b: Stap 2 — Compute coastAdj vóór exit-checks (zachte exit heeft coastAdj nodig)
      // ADR-065 D6: in the positional mode coast is relative to basis + PI output, without step limit
      const coastReference = basis
        ? basis.value + this.lastFeedforward + this.positionalPI.output(desiredIndoorTemp + this.lastTargetShift - indoorTemp)
        : currentSetpoint;
      const {
        adj: coastAdj, outletTemp: outletTempForCoast, dropRate: coastDropRate, dropRateMultiplier: coastDropRateMultiplier,
      } = this._computeCoastAdjustment(coastReference, !positional);

      // ADR-065 D8: coast switched off (radiator preset or adaptive_coast_enabled) ends an active coast
      if (!control.coastEnabled && this._coastActive) {
        this._coastActive = false;
        this._cooldownCycleCount = 0;
        this._coastCycleCount = 0;
        this.logger('AdaptiveControl: coast disabled for this control setting — coast ended');
      }

      // ADR-047b: Stap 3 — Harde exit (bestaand)
      if (this._coastActive && this._isCooldownExitCondition(indoorTemp, desiredIndoorTemp)) {
        this.heatingController.resetHistory();
        this._coastActive = false;
        this._cooldownCycleCount = 0;
        this._coastCycleCount = 0;
        this._consecutiveWatchdogExits = 0; // ADR-058 R1: reguliere exit doorbreekt het watchdog-patroon
        this.logger(
          `AdaptiveControl: 🌡️ EXIT-hard — Tist ${indoorTemp.toFixed(1)}°C onder drempel, PI-integraalterm gereset`,
        );
      }

      // ADR-047b: Stap 4 — Zachte exit (stale-coast: kamer daalt én coastAdj verwaarloosbaar)
      if (this._coastActive && this._isStaleCoast(coastAdj)) {
        this.heatingController.resetHistory();
        this._coastActive = false;
        this._cooldownCycleCount = 0;
        this._coastCycleCount = 0;
        this._consecutiveWatchdogExits = 0; // ADR-058 R1: reguliere exit doorbreekt het watchdog-patroon
        this.logger(
          `AdaptiveControl: 🌿 EXIT-zacht — kamer daalt, coastAdj=${coastAdj.toFixed(2)}°C verwaarloosbaar, PI hervat`,
        );
      }

      // ADR-047b: Stap 5 — Watchdog (backstop bij aanhoudende stale coast)
      const maxCycles = (this.device.getSetting('adaptive_cooldown_max_cycles') as number | null) ?? AdaptiveControlService.COAST_MAX_CYCLES;
      if (this._coastActive && this._coastCycleCount >= maxCycles) {
        this.heatingController.resetHistory();
        this._coastActive = false;
        this._cooldownCycleCount = 0;
        this._coastCycleCount = 0;
        this._consecutiveWatchdogExits++;
        this.logger(
          `AdaptiveControl: ⏱️ EXIT-watchdog — coast actief voor ${maxCycles} cycli `
          + `(${maxCycles * 5} min), PI hervat`,
        );
        // ADR-058 R1 (referentieproject): herhaalde watchdog-exits = coast kan de warmte
        // niet wegwerken; duidt op een externe warmtebron (zon, houtkachel) — geen coast-bug
        if (this._consecutiveWatchdogExits >= 2) {
          this.logger(
            `AdaptiveControl: ⚠️ WARN — ${this._consecutiveWatchdogExits} opeenvolgende watchdog-exits; `
            + 'vermoedelijk externe warmtebron (zon/houtkachel), coast kan dit niet compenseren',
          );
        }
      }

      // ADR-047b: Stap 6 — Activatie NA alle exits (exit in deze cyclus blokkeert heractivatie)
      if (!this._coastActive && control.coastEnabled) {
        this._coastActive = this._isCooldownConfirmed(indoorTemp, desiredIndoorTemp);
        if (this._coastActive) {
          this._coastCycleCount = 0; // herstart watchdog-teller bij nieuwe activatie
          this.logger(
            `AdaptiveControl: 🌊 afkoelmodus geactiveerd (cycle ${this._cooldownCycleCount}) — `
            + `Tist ${indoorTemp.toFixed(1)}°C > Tsoll ${desiredIndoorTemp.toFixed(1)}°C`,
          );
        }
      }

      // ADR-047b: Stap 7 — Increment watchdog-teller
      if (this._coastActive) {
        this._coastCycleCount++;
      }

      this.logger(
        `Indoor: ${indoorTemp.toFixed(1)}°C, Desired: ${desiredIndoorTemp.toFixed(1)}°C, `
        + `Setpoint: ${currentSetpoint.toFixed(1)}°C [setpoint-register 0x0301]${this._coastActive ? ' 🌊 COAST' : ''}`,
      );

      // Step 4A: Component 1 - Heating Controller (PI control)
      // PI controller calculates delta based on indoor temp error
      const sensorData: SensorData = {
        indoorTemp,
        targetTemp: desiredIndoorTemp, // Use desired indoor temp for error calculation
        timestamp: Date.now(),
      };

      // ADR-065: the positional PI replaces the incremental PI and its dead zone (D2–D4). It runs after
      // the optimizers, which shift its room target (O14).
      let heatingAction: ControllerAction | null = positional ? null : await this.heatingController.calculateAction(sensorData);
      // Homey can stop the app without onUninit: store the errors of every classic cycle, with the time
      if (!positional) await this.savePIHistory();

      // Step 4B: Component 3 - Energy Price Optimizer (if enabled)
      let priceAction = null;
      const priceOptimizerEnabled = await this.device.getSetting('price_optimizer_enabled');
      if (priceOptimizerEnabled) {
        try {
          priceAction = this.energyOptimizer.calculateAction(indoorTemp, desiredIndoorTemp);

          // Update energy price/cost capabilities
          await this.updateEnergyPriceCapabilities();

          // Check and trigger flow cards
          await this.checkPriceThresholdCrossed();

          // Step 4D: Price Block Detection (v2.5.0+)
          await this.detectPriceBlocks();
        } catch (err) {
          this.device.error('Energy optimizer failed:', err);
        }
      }

      // Step 4C: Component 4 - COP Optimizer (if enabled AND cop_calculation is enabled)
      let copAction = null;
      const copOptimizerEnabled = await this.device.getSetting('cop_optimizer_enabled');
      const copCalculationEnabled = this.device.getSetting('cop_calculation_enabled') !== false; // default true
      if (copOptimizerEnabled && copCalculationEnabled) {
        try {
          const currentCOP = (this.device.getCapabilityValue('adlar_cop') as number) || 0;
          const dailyCOP = (this.device.getCapabilityValue('adlar_cop_daily') as number) || 0;
          // Get outdoor temperature with TTL-based source priority (v2.10.0): flow card → Open-Meteo → heat pump sensor
          const outdoorTemp = await this.getEffectiveOutdoorTemp();

          // Standstill ends the run from which the optimizer learns (v3.19.2)
          const compressorFreq = this.device.getCapabilityValue('measure_frequency.compressor_freq') as number | null;
          if (compressorFreq === 0 && this.copOptimizer.compressorStopped(Date.now())) {
            await this.saveLearnedState('cop_optimizer_state');
          }

          // ADR-058: null-contract — geen buitentemperatuur betekent COP-stap overslaan,
          // niet rekenen met een fictieve 0°C
          if (outdoorTemp === null) {
            this.logger('AdaptiveControlService: No outdoor temperature available — skipping COP optimizer this cycle');
          } else {
            // v3.5.1: adlar_cop 0 means no valid measurement (compressor off, outlier, not calculated yet),
            // not a very low COP — skip the advice; an unknown daily COP falls back to the current COP
            if (currentCOP > 0) {
              // COP optimizer uses current warmtepomp setpoint for efficiency calculation
              copAction = this.copOptimizer.calculateAction(currentCOP, dailyCOP > 0 ? dailyCOP : currentCOP, outdoorTemp, currentSetpoint);
            } else {
              this.logger('AdaptiveControlService: No valid COP measurement — skipping COP optimizer this cycle');
            }

            // Collect COP measurement for learning, on the setpoint: that is what the advice changes (v3.19.2)
            if (currentCOP > 0 && compressorFreq !== null && compressorFreq > 0) {
              const runAdded = this.copOptimizer.addMeasurement({
                timestamp: Date.now(),
                outdoorTemp,
                setpoint: currentSetpoint,
                supplyTemp: this.device.getCapabilityValue('measure_temperature.outlet') as number | null,
                cop: currentCOP,
                electricPower: this.device.getCapabilityValue('measure_power') as number | null,
              });
              if (runAdded) await this.saveLearnedState('cop_optimizer_state');
            }
          }
        } catch (err) {
          this.device.error('COP optimizer failed:', err);
        }
      } else if (copOptimizerEnabled && !copCalculationEnabled) {
        // Log warning: optimizer enabled but calculation disabled - misconfiguration
        this.logger('⚠️ COP optimizer skipped: cop_calculation_enabled is off (required dependency)');
      }

      // Step 5-5D: Building model integration + thermal/wind (fail-safe, ADR-027)
      // If any sub-step fails, the cycle continues with safe defaults
      // so the PI + COP + price components still produce a recommendation
      const confidenceMetrics: ConfidenceMetrics = {
        copConfidence: this.calculateCOPConfidence(),
        buildingModelConfidence: 0,
        priceDataAvailable: this.energyOptimizer.getPriceData().length > 0,
      };
      let thermalAction: { adjustment: number; reason: string; priority: 'low' | 'medium' | 'high' } = {
        adjustment: 0,
        reason: 'Building model unavailable',
        priority: 'low',
      };
      let windCorrectionValue = 0;

      try {
        // Step 5: Collect confidence metrics
        const buildingDiagnostics = await this.buildingModel.getDiagnosticStatus();
        confidenceMetrics.buildingModelConfidence = buildingDiagnostics.confidence / 100;

        this.logger(
          `📊 Confidence: COP=${(confidenceMetrics.copConfidence * 100).toFixed(0)}%, `
          + `Building=${(confidenceMetrics.buildingModelConfidence * 100).toFixed(0)}%, `
          + `Price=${confidenceMetrics.priceDataAvailable ? 'Yes' : 'No'}`,
        );

        // Step 5B: Building Model Integration
        // ADR-062 A4: the learned parameters only from 50% confidence, below that the profile values
        const learned = this.buildingModel.getStableModel();
        const profileKey = (this.device.getSetting('building_profile') || 'average') as BuildingProfileType;
        const buildingModel = buildingDiagnostics.confidence >= 50
          ? learned
          : (BUILDING_PROFILES[profileKey] ?? BUILDING_PROFILES.average);
        const tau = buildingModel.UA > 0 ? buildingModel.C / buildingModel.UA : 0;

        this.heatingController.setThermalInertia(tau);
        // R30: with the building model switched off the dead zone setting counts; otherwise the UA decides
        this.heatingController.setDynamicDeadbandUA(buildingDiagnostics.enabled ? buildingModel.UA : 0);
        this.energyOptimizer.setThermalCapacity(buildingModel.C);

        // Get outdoor temperature for thermal calculation with TTL-based source priority (v2.10.0)
        // ADR-058: null-contract — zonder buitentemperatuur geen thermal/wind/forecast-stap
        const outdoorTempForThermal = await this.getEffectiveOutdoorTemp();
        if (outdoorTempForThermal === null) {
          this.logger('AdaptiveControlService: No outdoor temperature available — skipping thermal/wind/forecast step this cycle');
        } else {
          // Step 5B.5: Update weather forecast advice (v2.8.0+)
          await this.updateWeatherForecastAdvice(outdoorTempForThermal);

          // Step 5C: Calculate thermal action (4th component)
          thermalAction = this.buildingModel.calculateThermalAdjustment({
            indoorTemp,
            targetIndoorTemp: desiredIndoorTemp,
            outdoorTemp: outdoorTempForThermal,
          });

          // Step 5D: Wind correction (ADR-070): only in the positional mode, as the basis at an
          // effective outdoor temperature relative to the average wind. ADR-058: applied after
          // the weighting as its own term, independent of building model confidence.
          if (this.device.getSetting('wind_correction_enabled')) {
            const windResult = this.windCorrection.calculateCorrection({
              roomTarget: desiredIndoorTemp,
              outdoorTemp: outdoorTempForThermal,
              basis,
              appCurve: this._appCurve(),
            });
            windCorrectionValue = windResult.correction;

            if (windCorrectionValue !== 0) {
              this.logger(
                `💨 Wind correction: ${windCorrectionValue >= 0 ? '+' : ''}${windCorrectionValue.toFixed(2)}°C `
                + `(wind: ${windResult.windSpeed?.toFixed(1)} km/h, reference: ${windResult.referenceWind.toFixed(1)} km/h `
                + `[${windResult.referenceSource}], β: ${windResult.beta} [${windResult.sensitivity}], `
                + `effective outdoor ${(-windResult.outdoorShift).toFixed(2)} K${windResult.capped ? ', CAPPED' : ''})`,
              );
            }
          }
        }
      } catch (error) {
        this.logger('AdaptiveControlService: Building model/thermal step failed, using defaults', {
          error: (error as Error).message,
        });
      }

      // ADR-047b: Stap 8 — Build CoastAction (alleen als coast actief, gebruikt pre-computed adj)
      const coastAction = (this._coastActive && outletTempForCoast !== null)
        ? this._buildCoastAction(coastAdj, outletTempForCoast, coastDropRate, coastDropRateMultiplier)
        : null;
      if (coastAction) {
        this.logger(
          `🌊 Coast: ${coastAction.adjustment.toFixed(2)}°C (sterkte: ${(coastAction.strength * 100).toFixed(0)}%, watchdog: ${this._coastCycleCount}/${AdaptiveControlService.COAST_MAX_CYCLES})`,
        );
      }

      // Step 6: Combine actions using Weighted Decision Maker with 5-way weighting (v2.10.0: coast added)
      // ADR-065 O14/O16 (3.6.0): in the positional mode price and COP shift the room target instead of the
      // recommendation, so the integral does not work them away, and the basis follows that shift. The
      // thermal component does not take part; its weight goes to price and COP.
      const decisionMetrics: ConfidenceMetrics = positional ? { ...confidenceMetrics, thermalExcluded: true } : confidenceMetrics;
      if (positional && basis) {
        const optimizers = this.decisionMaker.combineActionsWithThermal(null, copAction, priceAction, null, decisionMetrics, coastAction);
        // ADR-067 D10: the shift moves at most 0.24 °C per hour, so a price change does not jump the recommendation
        this.lastTargetShift = limitTargetShift(roomTargetShift(optimizers.breakdown), this.lastTargetShift, this.controlIntervalMs);
        this.lastFeedforward = basisFeedforward(this.lastTargetShift, basis, this._appCurve());
        heatingAction = await this._positionalHeatingAction(desiredIndoorTemp + this.lastTargetShift - indoorTemp, currentSetpoint);
      }
      const combinedAction = this.decisionMaker.combineActionsWithThermal(
        heatingAction,
        copAction,
        priceAction,
        positional ? null : thermalAction,
        decisionMetrics,
        coastAction,
      );
      if (positional) {
        // The optimizers act through the room target: replace their share by the basis feed-forward
        combinedAction.finalAdjustment += this.lastFeedforward - combinedAction.breakdown.efficiency - combinedAction.breakdown.cost;
        combinedAction.reasoning.push(
          `Room target shift (price/COP): ${this.lastTargetShift.toFixed(2)}°C, basis follows ${this.lastFeedforward.toFixed(2)}°C`,
        );
      }

      // ADR-059 W3 (referentieproject): Wind correction as unweighted additive term —
      // independent of building model confidence and the weight normalization above
      if (windCorrectionValue !== 0) {
        combinedAction.finalAdjustment += windCorrectionValue;
        combinedAction.breakdown.wind = windCorrectionValue;
        combinedAction.reasoning.push(
          `Wind (additive): ${windCorrectionValue >= 0 ? '+' : ''}${windCorrectionValue.toFixed(2)}°C relative to the average wind`,
        );
      }

      // Log effective weights (confidence-adjusted)
      if (combinedAction.effectiveWeights) {
        this.logger(
          `⚖️ Effective Weights: Comfort=${(combinedAction.effectiveWeights.comfort * 100).toFixed(1)}%, `
          + `Efficiency=${(combinedAction.effectiveWeights.efficiency * 100).toFixed(1)}%, `
          + `Cost=${(combinedAction.effectiveWeights.cost * 100).toFixed(1)}%, `
          + `Thermal=${((combinedAction.effectiveWeights.thermal || 0) * 100).toFixed(1)}%, `
          + `Coast=${((combinedAction.effectiveWeights.coast || 0) * 100).toFixed(1)}%`,
        );
      }

      // Step 7: Log combined decision
      this.logger(
        `Breakdown: Comfort=${combinedAction.breakdown.comfort.toFixed(2)}°C, `
        + `Efficiency=${combinedAction.breakdown.efficiency.toFixed(2)}°C, `
        + `Cost=${combinedAction.breakdown.cost.toFixed(2)}°C, `
        + `Thermal=${(combinedAction.breakdown.thermal || 0).toFixed(2)}°C, `
        + `Coast=${(combinedAction.breakdown.coast || 0).toFixed(2)}°C, `
        + `Wind=${(combinedAction.breakdown.wind || 0).toFixed(2)}°C`,
      );
      this.logger(`Final Adjustment: ${combinedAction.finalAdjustment.toFixed(2)}°C (${combinedAction.priority} priority)`);
      combinedAction.reasoning.forEach((reason) => this.logger(`  - ${reason}`));

      // ADR-059 W1 (referentieproject): Accrue this cycle's fractional adjustment into
      // the accumulator. Small contributions (COP/price/thermal at ~±0.1°C) now build up
      // across cycles instead of vanishing in per-cycle rounding. Clamped so ignored
      // recommendations cannot cause unbounded build-up.
      // ADR-065 D5: the positional mode does not use the accumulator
      if (!positional) {
        this.accumulatedAdjustment += combinedAction.finalAdjustment;
        this.accumulatedAdjustment = Math.max(
          -AdaptiveControlService.ACCUMULATOR_CLAMP,
          Math.min(AdaptiveControlService.ACCUMULATOR_CLAMP, this.accumulatedAdjustment),
        );
        await this.device.setStoreValue(this.STORE_KEY_ACCUMULATED_ADJUSTMENT, this.accumulatedAdjustment);
        this.logger('AdaptiveControlService: Accumulator updated', {
          cycleAdjustment: combinedAction.finalAdjustment.toFixed(2),
          accumulated: this.accumulatedAdjustment.toFixed(2),
        });
      }

      // Step 6.4: Recommendation. Classic (ADR-059 W1): setpoint + round(accumulator).
      // Positional (ADR-065 D1): basis + correction, rounded and clamped.
      const recommendedTemp = basis
        ? this._positionalRecommendation(basis, combinedAction.finalAdjustment)
        : this._clampRecommendation(currentSetpoint + Math.round(this.accumulatedAdjustment));

      // Step 6.5: Update diagnostic capability with weighted decision breakdown
      await this.updateDiagnosticsCapability(combinedAction);

      // Step 6.6: Trigger simulation update flow card (v2.6.0: revived for monitoring)
      // This fires EVERY cycle with full breakdown for monitoring/logging purposes
      await this.triggerSimulationUpdate(
        currentSetpoint,
        recommendedTemp,
        combinedAction,
        confidenceMetrics,
      );

      // Step 7: Change detection — trigger only when recommendation changes or PI sees comfort deviation

      // Initialize on current setpoint so first run only triggers on real deviation (ADR-020)
      if (this.lastRecommendedTemp === undefined) {
        this.lastRecommendedTemp = currentSetpoint;
      }

      const recommendationChanged = recommendedTemp !== this.lastRecommendedTemp;
      // ADR-065: the positional advice is a position — re-trigger only when it changes
      const significantAction = !positional && heatingAction !== null;

      this.logger(
        'AdaptiveControlService: Recommendation check — '
        + `changed: ${recommendationChanged} (prev: ${this.lastRecommendedTemp}°C, `
        + `new: ${recommendedTemp}°C), significant: ${significantAction}`,
      );

      if (!recommendationChanged && !significantAction) {
        this.logger('AdaptiveControlService: No significant action needed and recommendation unchanged');

        // v2.5.1 Fix: Always update adlar_simulated_target to current setpoint to prevent stale values
        // Without this, the capability could retain an old value from a previous session
        this.simulatedTargetTemp = positional ? recommendedTemp : currentSetpoint;
        if (this.device.hasCapability('adlar_simulated_target')) {
          await this.device.setCapabilityValue('adlar_simulated_target', this.simulatedTargetTemp);
        }

        this.lastControlCycleTime = Date.now();
        return;
      }

      // Update last recommended temp for next cycle comparison
      this.lastRecommendedTemp = recommendedTemp;

      // Step 9: Flow-assisted mode (v2.5.0: automatic mode removed)
      // Trigger recommendation flow card - user controls execution via flows
      this.logger('⚙️ FLOW-ASSISTED MODE: Triggering recommendation for user flow execution');

      // Trigger recommendation flow card (with confidence for user filtering)
      await this.triggerTemperatureRecommendation(
        currentSetpoint,
        recommendedTemp,
        combinedAction,
        confidenceMetrics.buildingModelConfidence,
        this._coastActive ? 'cooldown' : 'heating',
      );

      // Always update recommended temp for Insights tracking (v2.5.0: simulate mode implicit)
      this.simulatedTargetTemp = recommendedTemp;
      if (this.device.hasCapability('adlar_simulated_target')) {
        await this.device.setCapabilityValue('adlar_simulated_target', this.simulatedTargetTemp);
      }

      this.lastControlCycleTime = Date.now();

    } catch (error) {
      this.logger('AdaptiveControlService: Control cycle error', {
        error: (error as Error).message,
      });
      await this._dropAdvice();
    }
  }

  /**
   * Save PI controller error history to device store, with the time of this control cycle
   */
  private async savePIHistory(): Promise<void> {
    try {
      await this.device.setStoreValue(this.STORE_KEY_PI_HISTORY, {
        errors: this.heatingController.getErrorHistory(),
        savedAt: Date.now(),
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to save PI history', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Restore PI controller error history from device store. The history covers at most 24 control cycles
   * (2 hours); after a longer stop its errors no longer describe the room. A bare list without a time
   * (stored by older versions when the control was switched off) is not restored either.
   */
  private async restorePIHistory(): Promise<void> {
    try {
      const stored = await this.device.getStoreValue(this.STORE_KEY_PI_HISTORY);
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
        if (Array.isArray(stored) && stored.length > 0) {
          this.logger('AdaptiveControlService: PI history without a time — not restored');
        }
        return;
      }
      const { errors, savedAt } = stored as { errors?: unknown; savedAt?: unknown };
      if (!Array.isArray(errors) || !errors.every((e) => typeof e === 'number' && Number.isFinite(e))
        || typeof savedAt !== 'number' || !Number.isFinite(savedAt)) {
        this.logger('AdaptiveControlService: Invalid PI history — not restored');
        return;
      }
      const ageMs = Date.now() - savedAt;
      const maxAgeMs = DeviceConstants.ADAPTIVE_PI_HISTORY_SIZE * this.controlIntervalMs;
      if (ageMs > maxAgeMs) {
        this.logger('AdaptiveControlService: PI history older than 2 hours — not restored', {
          ageMinutes: Math.round(ageMs / 60000),
        });
        return;
      }
      if (errors.length > 0) {
        this.heatingController.restoreHistory(errors);
        this.logger('AdaptiveControlService: PI history restored', {
          historySize: errors.length,
        });
      }
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to restore PI history', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Trigger: adaptive_status_change
   * Fired when adaptive control is enabled/disabled
   */
  private async triggerStatusChange(status: string, reason: string): Promise<void> {
    try {
      const trigger = this.device.homey.flow.getDeviceTriggerCard('adaptive_status_change');
      await trigger.trigger(this.device, {
        status,
        reason,
      });
      this.logger('AdaptiveControlService: Triggered adaptive_status_change flow card');
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to trigger adaptive_status_change', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Trigger: temperature_adjustment_recommended
   * Fired when adaptive control recommends a temperature adjustment in flow-assisted mode
   * @version 2.6.0 - Added building_model_confidence token for user filtering
   */
  private async triggerTemperatureRecommendation(
    currentTemp: number,
    recommendedTemp: number,
    combinedAction: { finalAdjustment: number; reasoning: string[]; priority: string },
    buildingModelConfidence: number = 0,
    controlMode: 'heating' | 'cooldown' = 'heating',
  ): Promise<void> {
    try {
      const trigger = this.device.homey.flow.getDeviceTriggerCard('temperature_adjustment_recommended');
      await trigger.trigger(this.device, {
        current_temperature: currentTemp,
        recommended_temperature: recommendedTemp,
        adjustment: combinedAction.finalAdjustment,
        reason: combinedAction.reasoning.join('; '),
        controller: 'weighted', // All components combined
        building_model_confidence: Math.round(buildingModelConfidence * 100), // 0-100%
        control_mode: controlMode,
      });
      this.logger('AdaptiveControlService: Triggered temperature_adjustment_recommended flow card', {
        confidence: `${Math.round(buildingModelConfidence * 100)}%`,
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to trigger temperature_adjustment_recommended', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Trigger: adaptive_simulation_update
   * Fired EVERY control cycle with full breakdown for monitoring/logging
   * @version 2.6.0 - Revived from dead code, now fires every cycle with confidence metrics
   */
  private async triggerSimulationUpdate(
    currentSetpoint: number,
    simulatedTarget: number,
    combinedAction: CombinedAction,
    confidenceMetrics: ConfidenceMetrics,
  ): Promise<void> {
    try {
      // simulatedTarget: the recommendation of this cycle (classic or positional, see executeControlCycle)
      const delta = simulatedTarget - currentSetpoint;

      const trigger = this.device.homey.flow.getDeviceTriggerCard('adaptive_simulation_update');
      await trigger.trigger(this.device, {
        simulated_target: simulatedTarget,
        actual_target: currentSetpoint,
        delta,
        adjustment: combinedAction.finalAdjustment,
        comfort_component: combinedAction.breakdown.comfort,
        efficiency_component: combinedAction.breakdown.efficiency,
        cost_component: combinedAction.breakdown.cost,
        coast_component: combinedAction.breakdown.coast ?? 0,
        building_model_confidence: Math.round(confidenceMetrics.buildingModelConfidence * 100), // 0-100%
        cop_confidence: Math.round(confidenceMetrics.copConfidence * 100), // 0-100%
        reasoning: combinedAction.reasoning.join('; '),
      });
      this.logger('AdaptiveControlService: Triggered adaptive_simulation_update flow card', {
        simulated: `${simulatedTarget}°C`,
        delta: `${delta}°C`,
        confidence: `${Math.round(confidenceMetrics.buildingModelConfidence * 100)}%`,
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to trigger adaptive_simulation_update', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Get effective outdoor temperature with TTL-based source priority:
   * 1. Flow card (adlar_external_ambient) — if received within 1 hour
   * 2. Open-Meteo current hour — already fetched, no extra API cost
   * 3. Heat pump internal sensor — last resort
   *
   * ADR-058: retourneert null wanneer geen enkele bron beschikbaar is — aanroepers slaan
   * de betreffende deelberekening over i.p.v. met een fictieve 0°C te rekenen.
   *
   * v3.7.1 (R21): without a user-set forecast location the heat pump sensor goes before Open-Meteo.
   *
   * @version 2.10.0
   */
  private async getEffectiveOutdoorTemp(): Promise<number | null> {
    const TTL_MS = 1 * 60 * 60 * 1000;

    // Priority 1: Flow card — only if timestamp is within TTL
    const storedTs = await this.device.getStoreValue('external_outdoor_temp_timestamp') as number | null;
    if (storedTs !== null && (Date.now() - storedTs) < TTL_MS) {
      const flowTemp = this.device.getCapabilityValue('adlar_external_ambient') as number | null;
      if (flowTemp !== null && flowTemp > -50 && flowTemp < 60) {
        this.logger('AdaptiveControlService: Using flow card outdoor temp', {
          temp: flowTemp.toFixed(1),
          ageMin: Math.round((Date.now() - storedTs) / 60000),
        });
        return flowTemp;
      }
    }

    // v3.7.1 (R21): without a user-set forecast location the forecast is for the default
    // location (Amsterdam); the heat pump's own sensor then goes before Open-Meteo.
    if (this.weatherForecast && !this.weatherForecast.isLocationUserSet()) {
      // @ts-expect-error - Accessing MyDevice.getOutdoorTemperatureWithFallback() (not in Homey.Device base type)
      const sensorTemp = this.device.getOutdoorTemperatureWithFallback() as number | null;
      if (sensorTemp !== null && sensorTemp !== undefined) {
        this.logger('AdaptiveControlService: Using heat pump outdoor temp (forecast location not set)', {
          temp: sensorTemp.toFixed(1),
        });
        return sensorTemp;
      }
    }

    // Priority 2: Open-Meteo current hour
    if (this.weatherForecast) {
      const forecastTemp = this.weatherForecast.getTempAt(0);
      if (forecastTemp !== null) {
        this.logger('AdaptiveControlService: Using Open-Meteo outdoor temp (flow card stale/absent)', {
          temp: forecastTemp.toFixed(1),
        });
        return forecastTemp;
      }
    }

    // Priority 3: Heat pump internal sensor (last resort)
    // @ts-expect-error - Accessing MyDevice.getOutdoorTemperatureWithFallback() (not in Homey.Device base type)
    return this.device.getOutdoorTemperatureWithFallback() ?? null;
  }

  /**
   * Update weather forecast advice capabilities and flow trigger
   * @version 2.8.0
   */
  private async updateWeatherForecastAdvice(currentOutdoorTemp: number): Promise<void> {
    if (this.device.getSetting('enable_weather_forecast') !== true) {
      return;
    }

    try {
      // Refresh forecast if cache is stale
      if (!this.weatherForecast.hasFreshForecast()) {
        await this.weatherForecast.updateForecast();
      }

      const advice = this.weatherForecast.calculateAdvice(currentOutdoorTemp, 6);
      if (!advice) {
        return;
      }

      if (this.device.hasCapability('adlar_forecast_advice')) {
        await this.device.setCapabilityValue('adlar_forecast_advice', advice.adviceText);
      }

      if (this.device.hasCapability('adlar_optimal_delay')) {
        await this.device.setCapabilityValue('adlar_optimal_delay', advice.delayHours);
      }

      // v2.9.0: Update weather correction percentage
      const correctionPct = this.weatherForecast.getCurrentCopCorrectionPct();
      if (correctionPct !== null && this.device.hasCapability('adlar_forecast_cop_correction')) {
        await this.device.setCapabilityValue('adlar_forecast_cop_correction', correctionPct);
      }

      // Trigger flow card only when advice meaningfully changes
      const signature = `${advice.delayHours}|${advice.currentCop.toFixed(2)}|${advice.expectedCop.toFixed(2)}`;
      if (signature !== this.lastForecastAdviceSignature) {
        this.lastForecastAdviceSignature = signature;
        await this.triggerForecastHeatingAdvice(advice);
      }
    } catch (error) {
      this.logger('AdaptiveControlService: Weather forecast advice update failed', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Trigger: forecast_heating_advice
   * Fired when weather forecast advice changes
   * @version 2.8.0
   */
  private async triggerForecastHeatingAdvice(advice: ForecastAdvice): Promise<void> {
    try {
      const trigger = this.device.homey.flow.getDeviceTriggerCard('forecast_heating_advice');
      await trigger.trigger(this.device, {
        delay_hours: advice.delayHours,
        expected_cop: advice.expectedCop,
        current_cop: advice.currentCop,
        advice_text: advice.adviceText,
      });
      this.logger('AdaptiveControlService: Triggered forecast_heating_advice flow card', {
        delayHours: advice.delayHours,
        currentCop: advice.currentCop.toFixed(2),
        expectedCop: advice.expectedCop.toFixed(2),
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to trigger forecast_heating_advice', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Record a completed defrost cycle for the DefrostLearner.
   * Called by ServiceCoordinator when the defrost status bit (register 0x0000, bit 8) transitions true→false.
   * @version 2.9.0
   */
  async onDefrostComplete(outdoorTemp: number, durationSec: number): Promise<void> {
    // Get current humidity from forecast if available
    let humidity: number | null = null;
    const forecast = this.weatherForecast.getForecast();
    if (forecast && forecast.hourly.length > 0) {
      humidity = forecast.hourly[0].humidity ?? null;
    }

    this.defrostLearner.recordEvent(outdoorTemp, durationSec, humidity);
    await this.saveLearnedState('defrost_learning_state');

    this.logger('AdaptiveControlService: Defrost event recorded', {
      outdoorTemp: `${outdoorTemp.toFixed(1)}°C`,
      durationSec: `${durationSec.toFixed(0)}s`,
      humidity: humidity !== null ? `${humidity}%` : 'unknown',
      totalEvents: this.defrostLearner.getEventCount(),
    });
  }

  /**
   * Receive external indoor temperature (called by flow card handler)
   */
  async receiveExternalTemperature(temperature: number): Promise<void> {
    await this.externalTemperature.receiveExternalTemperature(temperature);
  }

  /**
   * Load priority settings from device settings
   * Called during initialization and when settings change
   * @version 2.4.1 - Bug fix: priority settings existed in UI but were not used
   */
  private async loadPrioritySettings(
    getSetting: (key: string) => unknown = (key) => this.device.getSetting(key),
  ): Promise<void> {
    try {
      // Read priority settings (percentages 0-100)
      const comfortPct = (getSetting('priority_comfort') as number | null | undefined) ?? 60;
      const efficiencyPct = (getSetting('priority_efficiency') as number | null | undefined) ?? 25;
      const costPct = (getSetting('priority_cost') as number | null | undefined) ?? 15;
      const thermalPct = (getSetting('priority_thermal') as number | null | undefined) ?? 20;

      // Validate: at least one priority must be > 0
      if (comfortPct === 0 && efficiencyPct === 0 && costPct === 0 && thermalPct === 0) {
        this.logger('AdaptiveControlService: All priorities are 0%, using defaults (60/25/15/20)');
        this.decisionMaker.setPriorities({
          comfort: 0.60,
          efficiency: 0.25,
          cost: 0.15,
          thermal: 0.20,
        });
        return;
      }

      // Convert percentages to 0.0-1.0 range and update decision maker
      // WeightedDecisionMaker automatically normalizes to sum = 1.0
      this.decisionMaker.setPriorities({
        comfort: comfortPct / 100,
        efficiency: efficiencyPct / 100,
        cost: costPct / 100,
        thermal: thermalPct / 100,
      });

      this.logger('AdaptiveControlService: Priorities loaded from settings', {
        comfort: `${comfortPct}%`,
        efficiency: `${efficiencyPct}%`,
        cost: `${costPct}%`,
        thermal: `${thermalPct}%`,
        normalized: this.decisionMaker.getPriorities(),
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to load priority settings, using defaults', {
        error: (error as Error).message,
      });
      // Fallback to defaults
      this.decisionMaker.setPriorities({
        comfort: 0.60,
        efficiency: 0.25,
        cost: 0.15,
        thermal: 0.20,
      });
    }
  }

  /**
   * Load price settings from device settings
   * Called during initialization and when settings change
   * @version 2.4.6 - Bug fix: price settings existed in UI but were not loaded on init
   * @version 2.4.7 - Bug fix: price thresholds were not loaded, always used hardcoded defaults
   */
  private async loadPriceSettings(): Promise<void> {
    try {
      // Read price calculation mode (default: all_in)
      const priceMode = (await this.device.getSetting('price_calculation_mode')) ?? 'all_in';

      // Read financial components (with defaults matching energy-price-optimizer.ts)
      const supplierFee = (await this.device.getSetting('supplier_fee_inc_vat')) ?? 0.0182;
      const energyTax = (await this.device.getSetting('electricity_tax_inc_vat')) ?? 0.11085;
      const vatPercentage = (await this.device.getSetting('vat_percentage')) ?? 21;

      // Read price thresholds (2024 NL spot market defaults based on EPEX data)
      const thresholdVeryLow = (await this.device.getSetting('price_threshold_very_low')) ?? 0.04;
      const thresholdLow = (await this.device.getSetting('price_threshold_low')) ?? 0.06;
      const thresholdNormal = (await this.device.getSetting('price_threshold_normal')) ?? 0.10;
      const thresholdHigh = (await this.device.getSetting('price_threshold_high')) ?? 0.12;

      // Apply price mode to optimizer
      this.energyOptimizer.setPriceMode(priceMode as 'market' | 'market_plus' | 'all_in');

      // v3.11.0: automatic or fixed thresholds (existing devices are migrated to 'fixed')
      const thresholdMode = (await this.device.getSetting('price_threshold_mode')) === 'auto' ? 'auto' : 'fixed';
      this.energyOptimizer.setThresholdMode(thresholdMode);

      // Apply financial components to optimizer
      this.energyOptimizer.setFinancialComponents({
        storageFee: supplierFee,
        energyTax,
        vatPercentage,
      });

      // Apply price thresholds to optimizer (v2.5.0 bug fix)
      this.energyOptimizer.setThresholds({
        veryLow: thresholdVeryLow,
        low: thresholdLow,
        normal: thresholdNormal,
        high: thresholdHigh,
      });

      this.logger('AdaptiveControlService: Price settings loaded from device settings', {
        priceMode,
        thresholdMode,
        supplierFee: `€${supplierFee.toFixed(4)}/kWh`,
        energyTax: `€${energyTax.toFixed(5)}/kWh`,
        vatPercentage: `${vatPercentage}%`,
        thresholds: {
          veryLow: `€${thresholdVeryLow.toFixed(4)}/kWh`,
          low: `€${thresholdLow.toFixed(4)}/kWh`,
          normal: `€${thresholdNormal.toFixed(4)}/kWh`,
          high: `€${thresholdHigh.toFixed(4)}/kWh`,
        },
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to load price settings, using defaults', {
        error: (error as Error).message,
      });
      // Fallback to defaults from settings schema (driver.settings.compose.json)
      this.energyOptimizer.setPriceMode('all_in');
      this.energyOptimizer.setThresholdMode('fixed');
      this.energyOptimizer.setFinancialComponents({
        storageFee: 0.0182,
        energyTax: 0.11085,
        vatPercentage: 21,
      });
      this.energyOptimizer.setThresholds({
        veryLow: 0.04,
        low: 0.06,
        normal: 0.10,
        high: 0.12,
      });
    }
  }

  /**
   * Called by ServiceCoordinator when the Modbus connection is re-established.
   * Schedules an immediate control cycle so the first recommendation after
   * reconnection arrives within seconds instead of waiting for the next
   * scheduled 5-minute interval tick.
   */
  onConnectionRestored(): void {
    if (!this.isEnabled || this.controlLoopInterval === null) return;
    this.logger('AdaptiveControlService: Connection restored — scheduling immediate cycle');
    // Short delay so the register refresh triggered by reconnection can complete first
    this.device.homey.setTimeout(() => {
      this.executeControlCycle().catch((err: Error) => {
        this.device.error('AdaptiveControlService: Post-reconnect cycle failed:', err);
      });
    }, 3000);
  }

  /**
   * Update PI controller parameters (Expert Mode)
   */
  updatePIParameters(Kp: number, Ki: number, deadband: number): void {
    this.heatingController.updateParameters(Kp, Ki, deadband);
    this.logger('AdaptiveControlService: PI parameters updated', { Kp, Ki, deadband });
  }

  /**
   * Reset PI controller history (useful after mode changes)
   */
  async resetPIHistory(): Promise<void> {
    this.heatingController.resetHistory();
    await this.device.setStoreValue(this.STORE_KEY_PI_HISTORY, []);

    // Also reset accumulator when resetting PI history
    this.accumulatedAdjustment = 0;
    await this.device.setStoreValue(this.STORE_KEY_ACCUMULATED_ADJUSTMENT, 0);
    this.positionalPI.reset();
    await this.device.setStoreValue(this.STORE_KEY_POSITIONAL_INTEGRAL, 0);

    this.logger('AdaptiveControlService: PI history and accumulator reset');
  }

  /**
   * Get current adaptive control status
   */
  getStatus(): AdaptiveControlStatus {
    const setpoint = this.resolveActiveSetpoint();
    return {
      enabled: this.isEnabled,
      lastControlCycle: this.lastControlCycleTime > 0 ? this.lastControlCycleTime : null,
      controlIntervalMinutes: this.controlIntervalMs / 60000,
      hasExternalTemperature: this.externalTemperature.isConfigured(),
      currentIndoorTemp: this.externalTemperature.getIndoorTemperature(),
      currentTargetTemp: setpoint ? this.device.getCapabilityValue(setpoint.capability) as number | null : null,
      piControllerStatus: this.heatingController.getStatus(),
    };
  }

  /**
   * Check if adaptive control is enabled
   */
  isAdaptiveControlEnabled(): boolean {
    return this.isEnabled;
  }

  /**
   * Handle settings changes (called by ServiceCoordinator)
   */
  async onSettings(
    oldSettings: Record<string, unknown>,
    newSettings: Record<string, unknown>,
    changedKeys: string[],
  ): Promise<void> {
    this.logger('AdaptiveControlService: Settings changed', { changedKeys });

    // Handle adaptive_control_enabled toggle
    if (changedKeys.includes('adaptive_control_enabled')) {
      const enabled = newSettings.adaptive_control_enabled as boolean;
      if (enabled && !this.isEnabled) {
        try {
          await this.start();
        } catch (error) {
          // v2.6.1: Prevent unhandled exception when starting without required data
          // This can happen if user enables adaptive control before sending indoor temperature via flow card
          this.logger('AdaptiveControlService: Failed to start - resetting setting', {
            error: (error as Error).message,
          });
          // Reset the setting to false since start failed
          // Use setTimeout to avoid race condition with onSettings still pending
          this.device.homey.setTimeout(async () => {
            try {
              await this.device.setSettings({ adaptive_control_enabled: false });
              this.logger('AdaptiveControlService: adaptive_control_enabled reset to false');
            } catch (settingsError) {
              this.logger('AdaptiveControlService: Failed to reset adaptive_control_enabled setting:', settingsError);
            }
          }, 100);
        }
      } else if (!enabled && this.isEnabled) {
        await this.stop();
      }
    }

    // Handle weather forecast sensor visibility toggle (v2.10.0: API always runs, toggle only controls output sensors)
    if (changedKeys.includes('enable_weather_forecast')) {
      const enabled = newSettings.enable_weather_forecast as boolean;
      if (!enabled) {
        this.lastForecastAdviceSignature = null;
      }
      this.logger(`AdaptiveControlService: Weather forecast sensors ${enabled ? 'enabled' : 'disabled'}`);
    }

    // Handle weather forecast location changes — always refresh regardless of sensor toggle
    if (changedKeys.includes('forecast_location_lat') || changedKeys.includes('forecast_location_lon')) {
      await this.weatherForecast.updateForecast(newSettings);
      this.logger('AdaptiveControlService: Weather forecast location updated and forecast refreshed');
    }

    // Handle priority settings changes (v2.4.1: bug fix - settings were defined but not used)
    if (changedKeys.includes('priority_comfort')
      || changedKeys.includes('priority_efficiency')
      || changedKeys.includes('priority_cost')
      || changedKeys.includes('priority_thermal')) {
      await this.loadPrioritySettings((key) => newSettings[key]);

      // Log the change for transparency
      const priorities = this.decisionMaker.getPriorities();
      this.logger('AdaptiveControlService: Priority weights updated', {
        comfort: `${Math.round(priorities.comfort * 100)}%`,
        efficiency: `${Math.round(priorities.efficiency * 100)}%`,
        cost: `${Math.round(priorities.cost * 100)}%`,
        thermal: priorities.thermal ? `${Math.round(priorities.thermal * 100)}%` : 'N/A',
      });
    }

    // Handle PI parameter changes (Expert Mode)
    if (changedKeys.includes('adaptive_pi_kp') || changedKeys.includes('adaptive_pi_ki') || changedKeys.includes('adaptive_pi_deadband')) {
      const { Kp, Ki, deadband } = resolvePiControllerSettings((key) => newSettings[key]);
      this.updatePIParameters(Kp, Ki, deadband);
    }

    // Handle adaptive_min_setpoint changes
    if (changedKeys.includes('adaptive_min_setpoint')) {
      const newMinSetpoint = (newSettings.adaptive_min_setpoint as number | null) ?? 18;
      this.logger('AdaptiveControlService: Min setpoint changed', {
        newValue: `${newMinSetpoint}°C`,
      });
      this.copOptimizer.updateMinSupplyTemp(newMinSetpoint);
    }

    // Handle adaptive_max_setpoint changes (range check against the minimum is done in the device)
    if (changedKeys.includes('adaptive_max_setpoint')) {
      const newMaxSetpoint = resolveMaxSetpoint(
        newSettings.adaptive_max_setpoint as number | null,
        DeviceConstants.ADAPTIVE_MAX_SETPOINT,
      );
      this.logger('AdaptiveControlService: Max setpoint changed', {
        newValue: `${newMaxSetpoint}°C`,
      });
      this.copOptimizer.updateMaxSupplyTemp(Math.min(55, newMaxSetpoint));
    }

    // Handle energy price settings changes
    if (changedKeys.includes('price_calculation_mode')) {
      const mode = newSettings.price_calculation_mode as 'market' | 'market_plus' | 'all_in';
      this.energyOptimizer.setPriceMode(mode);
    }

    // v3.11.0: automatic or fixed thresholds (value from newSettings, not getSetting)
    if (changedKeys.includes('price_threshold_mode')) {
      this.energyOptimizer.setThresholdMode(newSettings.price_threshold_mode === 'auto' ? 'auto' : 'fixed');
    }

    // Handle financial component changes
    if (changedKeys.includes('supplier_fee_inc_vat')
      || changedKeys.includes('electricity_tax_inc_vat')
      || changedKeys.includes('vat_percentage')) {
      this.energyOptimizer.setFinancialComponents({
        storageFee: newSettings.supplier_fee_inc_vat as number,
        energyTax: newSettings.electricity_tax_inc_vat as number,
        vatPercentage: newSettings.vat_percentage as number,
      });
    }

    // v2.5.1 Fix: Handle price threshold settings changes
    // Previously thresholds were only loaded at initialization, changes were ignored
    if (changedKeys.includes('price_threshold_very_low')
      || changedKeys.includes('price_threshold_low')
      || changedKeys.includes('price_threshold_normal')
      || changedKeys.includes('price_threshold_high')) {
      this.energyOptimizer.setThresholds({
        veryLow: newSettings.price_threshold_very_low as number ?? 0.04,
        low: newSettings.price_threshold_low as number ?? 0.06,
        normal: newSettings.price_threshold_normal as number ?? 0.10,
        high: newSettings.price_threshold_high as number ?? 0.12,
      });
      this.logger('AdaptiveControlService: Price thresholds updated from settings', {
        veryLow: `€${(newSettings.price_threshold_very_low as number)?.toFixed(2) || '0.04'}/kWh`,
        low: `€${(newSettings.price_threshold_low as number)?.toFixed(2) || '0.06'}/kWh`,
        normal: `€${(newSettings.price_threshold_normal as number)?.toFixed(2) || '0.10'}/kWh`,
        high: `€${(newSettings.price_threshold_high as number)?.toFixed(2) || '0.12'}/kWh`,
      });
    }

    // Handle COP optimizer parameter changes (ADR-067 D1)
    if (changedKeys.includes('cop_min_acceptable')) {
      this.copOptimizer.updateMinAcceptableCOP(resolveCopMinAcceptable(newSettings.cop_min_acceptable));
    }
    if (changedKeys.includes('cop_target')) {
      this.copOptimizer.updateTargetCOP(resolveCopTarget(newSettings.cop_target));
    }
    if (changedKeys.includes('cop_strategy')) {
      this.copOptimizer.updateStrategy(resolveCopStrategy(newSettings.cop_strategy));
    }

    // ADR-067 D1: highest pre-heat of the price optimizer
    if (changedKeys.includes('price_max_preheat_offset')) {
      this.energyOptimizer.setMaxPreHeatOffset(resolveMaxPreHeatOffset(newSettings.price_max_preheat_offset));
    }

    // ADR-065: prefill the app curve with the starting values of the chosen positional mode, unless the
    // user set the curve himself (store flag). A curve change in the same save counts as his own.
    // G15: a chosen fixed curve fills both fields once and the list returns to "—".
    // G16: the same for the heat pump's DIY curve (L28/L29); the device rejects the save when it is not usable.
    const fixedCurve = changedKeys.includes('adaptive_curve_fixed') ? this._fixedCurveFrom(newSettings.adaptive_curve_fixed) : null;
    if (fixedCurve) {
      await this.device.setStoreValue(this.STORE_KEY_CURVE_USER_SET, true);
      // Defer setSettings to avoid race condition with onSettings() still pending
      this.device.homey.setTimeout(() => {
        this.device.setSettings({
          adaptive_curve_at_minus15: fixedCurve.atMinus15,
          adaptive_curve_at_plus15: fixedCurve.atPlus15,
          adaptive_curve_fixed: 'none',
        })
          .then(() => this.logger(`AdaptiveControlService: app curve set from fixed curve ${String(newSettings.adaptive_curve_fixed)} (${fixedCurve.atMinus15} / ${fixedCurve.atPlus15} °C)`))
          .catch((err: unknown) => this.device.error('Failed to set the app curve from a fixed curve:', err));
      }, DeviceConstants.SETTINGS_DEFER_DELAY_MS);
    } else if (changedKeys.includes('adaptive_curve_at_minus15') || changedKeys.includes('adaptive_curve_at_plus15')) {
      await this.device.setStoreValue(this.STORE_KEY_CURVE_USER_SET, true);
    } else if (changedKeys.includes('adaptive_control_mode') && !this.device.getStoreValue(this.STORE_KEY_CURVE_USER_SET)) {
      const preset = curvePresetFor(newSettings.adaptive_control_mode);
      if (preset) {
        // Defer setSettings to avoid race condition with onSettings() still pending
        this.device.homey.setTimeout(() => {
          this.device.setSettings({ adaptive_curve_at_minus15: preset.atMinus15, adaptive_curve_at_plus15: preset.atPlus15 })
            .then(() => this.logger(`AdaptiveControlService: app curve prefilled (${preset.atMinus15} / ${preset.atPlus15} °C)`))
            .catch((err: unknown) => this.device.error('Failed to prefill the app curve:', err));
        }, DeviceConstants.SETTINGS_DEFER_DELAY_MS);
      }
    }

    // ADR-062 A5: learning settings take effect directly (values from newSettings)
    if (changedKeys.includes('building_model_forgetting_factor') || changedKeys.includes('enable_dynamic_pint')
      || EMITTER_DELAY_SETTING_KEYS.some((key) => changedKeys.includes(key))) { // ADR-066 D5
      await this.buildingModel.applyLearningSettings(newSettings, changedKeys);
    }

    // Handle building model reset toggle
    if (changedKeys.includes('reset_building_model')) {
      const shouldReset = newSettings.reset_building_model as boolean;
      if (shouldReset) {
        this.logger('AdaptiveControlService: Building model reset requested via settings');
        try {
          // Execute reset
          await this.buildingModel.reset({
            buildingProfile: newSettings.building_profile as BuildingProfileType | undefined,
            enableDynamicPInt: newSettings.enable_dynamic_pint as boolean | undefined,
            forgettingFactor: newSettings.building_model_forgetting_factor as number | undefined,
          });
          this.logger('✅ Building model reset complete');
        } catch (error) {
          this.device.error('❌ Building model reset failed:', error);
        } finally {
          // Defer setSettings to avoid race condition with onSettings() still pending
          this.device.homey.setTimeout(() => {
            this.device.setSettings({ reset_building_model: false })
              .then(() => this.logger('🔄 Building model reset toggle automatically disabled'))
              .catch((err: unknown) => this.device.error('Failed to reset building_model toggle:', err));
          }, DeviceConstants.SETTINGS_DEFER_DELAY_MS);
        }
      }
    }
  }

  /**
   * Without a calculated advice, adlar_simulated_target follows the current setpoint ("no change"),
   * so it never keeps an outdated value. Not empty: a null tag gives an error in Advanced Flow.
   * In a mode without a heating setpoint that is the setpoint for heating.
   * Called from device.ts when a setpoint has been read; does nothing while there is an advice.
   */
  public async showSetpointWithoutAdvice(): Promise<void> {
    if (this.simulatedTargetTemp !== null || !this.device.hasCapability('adlar_simulated_target')) return;
    const setpoint = this.device.getCapabilityValue(this.resolveActiveSetpoint()?.capability ?? 'target_temperature');
    if (typeof setpoint !== 'number' || setpoint === this.device.getCapabilityValue('adlar_simulated_target')) return;
    try {
      await this.device.setCapabilityValue('adlar_simulated_target', setpoint);
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to show the setpoint without an advice', {
        error: (error as Error).message,
      });
    }
  }

  /** The previous advice no longer applies and there is no new one. */
  private async _dropAdvice(): Promise<void> {
    this.simulatedTargetTemp = null;
    await this.showSetpointWithoutAdvice();
  }

  /** A Homey notification with a localized text. */
  private async _notifyUser(messageKey: string): Promise<void> {
    try {
      await this.device.homey.notifications.createNotification({
        excerpt: `${this.device.getName()}: ${this.device.homey.__(messageKey)}`,
      });
    } catch (error) {
      this.logger('AdaptiveControlService: Failed to send notification', {
        messageKey,
        error: (error as Error).message,
      });
    }
  }

  /** Tell the user once which input is missing; again only after it has been there or control was switched on again. */
  private async _reportMissingInput(reason: string): Promise<void> {
    const messageKey = MISSING_INPUT_MESSAGES[reason];
    if (!messageKey) return;
    // After a restart the sensor may still have to send its first value: wait one cycle
    if (reason === 'no_indoor_temperature' && this.lastSkipReason !== reason) return;
    if (await this.device.getStoreValue(this.STORE_KEY_MISSING_NOTIFIED) === reason) return;
    await this.device.setStoreValue(this.STORE_KEY_MISSING_NOTIFIED, reason);
    await this._notifyUser(messageKey);
  }

  /** A control cycle without a calculation: the previous advice no longer applies. */
  private async _skipCycle(reason: string): Promise<void> {
    await this._dropAdvice();
    await this._reportMissingInput(reason);
    await this.reportSkippedCycle(reason);
  }

  /**
   * v3.7.1 (R24): make a skipped control cycle visible in adaptive_control_diagnostics.
   * Written once per new reason; the next full cycle replaces it with the normal diagnostics.
   */
  private async reportSkippedCycle(reason: string): Promise<void> {
    if (reason === this.lastSkipReason) return;
    this.lastSkipReason = reason;
    try {
      if (!this.device.hasCapability('adaptive_control_diagnostics')) return;
      await this.device.setCapabilityValue('adaptive_control_diagnostics', JSON.stringify({
        timestamp: new Date().toISOString(),
        cycleSkipped: reason,
      }));
    } catch (error) {
      this.device.error('⚠️ Failed to report skipped control cycle:', error);
    }
  }

  /**
   * ADR-067 D2 (R27): follow how long the indoor temperature has been the same value and tell the
   * user once per transition: after 12 h, after 24 h (control stops correcting) and on recovery.
   */
  private async _trackIndoorStaleness(staleness: IndoorStaleness): Promise<void> {
    if (this.lastIndoorStaleness === null) {
      const stored: unknown = await this.device.getStoreValue(this.STORE_KEY_INDOOR_STALENESS);
      this.lastIndoorStaleness = stored === 'warn' || stored === 'stale' ? stored : 'fresh';
    }
    if (staleness === this.lastIndoorStaleness) return;
    const previous = this.lastIndoorStaleness;
    this.lastIndoorStaleness = staleness;
    await this.device.setStoreValue(this.STORE_KEY_INDOOR_STALENESS, staleness);
    this.logger(`AdaptiveControlService: indoor temperature staleness ${previous} → ${staleness}`);

    let messageKey: string | null = null;
    if (staleness === 'stale') messageKey = 'adaptive_control.indoor_unchanged_stale';
    else if (staleness === 'warn' && previous === 'fresh') messageKey = 'adaptive_control.indoor_unchanged_warn';
    else if (staleness === 'fresh' && previous === 'stale') messageKey = 'adaptive_control.indoor_changed_again';
    if (messageKey !== null) await this._notifyUser(messageKey);
  }

  /**
   * ADR-067 D2 (R27): the indoor temperature has not changed for 24 h, so the control no longer
   * corrects on it. Positional follows the bare curve (no PI, no optimizer shift); classic leaves
   * the setpoint alone. Ends by itself with the first reading that differs.
   */
  private async _indoorUnchangedFallback(basis: CurveBasis | null, currentSetpoint: number): Promise<void> {
    if (basis === null) {
      await this._skipCycle(SKIP_REASON_INDOOR_UNCHANGED);
      return;
    }
    await this.reportSkippedCycle(SKIP_REASON_INDOOR_UNCHANGED);

    this.positionalPI.reset();
    await this.device.setStoreValue(this.STORE_KEY_POSITIONAL_INTEGRAL, 0);
    this.lastTargetShift = 0;

    const recommendedTemp = this._positionalRecommendation(basis, 0);
    this.simulatedTargetTemp = recommendedTemp;
    if (this.device.hasCapability('adlar_simulated_target')) {
      await this.device.setCapabilityValue('adlar_simulated_target', recommendedTemp);
    }
    if (this.lastRecommendedTemp === undefined) {
      this.lastRecommendedTemp = currentSetpoint;
    }
    if (recommendedTemp !== this.lastRecommendedTemp) {
      this.lastRecommendedTemp = recommendedTemp;
      await this.triggerTemperatureRecommendation(
        currentSetpoint,
        recommendedTemp,
        {
          finalAdjustment: 0,
          reasoning: [`Indoor temperature unchanged for ${INDOOR_UNCHANGED_STALE_HOURS} h: following the heating curve`],
          priority: 'medium',
        },
        0,
        'heating',
      );
    }
    this.lastControlCycleTime = Date.now();
  }

  /**
   * Update diagnostic capability with weighted decision breakdown
   *
   * Provides real-time transparency into adaptive control decision-making process
   * by publishing JSON data showing:
   * - Final temperature adjustment
   * - Breakdown per component (comfort/efficiency/cost)
   * - Current priority weights
   * - Reasoning from each controller
   * - PI controller state (error, P-term, I-term)
   *
   * @param combinedAction - Combined action from weighted decision maker
   */
  private async updateDiagnosticsCapability(
    combinedAction: CombinedAction,
  ): Promise<void> {
    this.lastSkipReason = null;
    try {
      // Check if capability exists (should always be true, but defensive)
      if (!this.device.hasCapability('adaptive_control_diagnostics')) {
        return;
      }

      // Get current priorities from decision maker
      const priorities = this.decisionMaker.getPriorities();

      // Get PI controller state
      const piStatus = this.heatingController.getStatus();

      // Get COP optimizer diagnostics
      const copDiag = this.copOptimizer.getDiagnostics();

      // Compile diagnostic data as JSON
      const diagnostics = {
        timestamp: new Date().toISOString(),
        finalAdjustment: Number(combinedAction.finalAdjustment.toFixed(2)),
        breakdown: {
          comfort: Number(combinedAction.breakdown.comfort.toFixed(2)),
          efficiency: Number(combinedAction.breakdown.efficiency.toFixed(2)),
          cost: Number(combinedAction.breakdown.cost.toFixed(2)),
          coast: Number((combinedAction.breakdown.coast ?? 0).toFixed(2)),
        },
        priorities: {
          comfort: Number(priorities.comfort.toFixed(2)),
          efficiency: Number(priorities.efficiency.toFixed(2)),
          cost: Number(priorities.cost.toFixed(2)),
          thermal: Number((priorities.thermal ?? 0).toFixed(2)),
        },
        effectiveWeights: combinedAction.effectiveWeights ? {
          comfort: Number(combinedAction.effectiveWeights.comfort.toFixed(2)),
          efficiency: Number(combinedAction.effectiveWeights.efficiency.toFixed(2)),
          cost: Number(combinedAction.effectiveWeights.cost.toFixed(2)),
          thermal: Number((combinedAction.effectiveWeights.thermal ?? 0).toFixed(2)),
          coast: Number((combinedAction.effectiveWeights.coast ?? 0).toFixed(2)),
        } : undefined,
        reasoning: combinedAction.reasoning,
        priority: combinedAction.priority,
        piController: {
          currentError: Number(piStatus.currentError.toFixed(2)),
          averageError: Number(piStatus.averageError.toFixed(2)),
          historySize: piStatus.historySize,
          maxHistorySize: piStatus.maxHistorySize,
          parameters: {
            Kp: piStatus.Kp,
            Ki: piStatus.Ki,
            deadband: piStatus.deadband,
          },
        },
        copOptimizer: {
          samplesCollected: copDiag.samplesCollected,
          historyCapacity: copDiag.historyCapacity,
          fillPercentage: copDiag.fillPercentage,
          bucketsLearned: copDiag.bucketsLearned,
          confidenceLevels: {
            low: copDiag.bucketDetails.filter((b) => b.confidence === 'low').length,
            medium: copDiag.bucketDetails.filter((b) => b.confidence === 'medium').length,
            high: copDiag.bucketDetails.filter((b) => b.confidence === 'high').length,
          },
          configuration: copDiag.configuration,
        },
        setpointRange: this._getSetpointRangeDiagnostics(),
        control: this._getControlDiagnostics(),
        buildingModel: await this.getBuildingModelDiagnostics(),
      };

      // Update capability with JSON string
      await this.device.setCapabilityValue('adaptive_control_diagnostics', JSON.stringify(diagnostics));

      this.logger('📊 Diagnostic capability updated', {
        adjustment: diagnostics.finalAdjustment,
        priority: diagnostics.priority,
      });
    } catch (error) {
      this.device.error('⚠️ Failed to update diagnostic capability:', error);
      // Non-critical: don't throw, just log warning
    }
  }

  /** Effective recommendation range and the layer that determines each bound, for adaptive_control_diagnostics. */
  private _getSetpointRangeDiagnostics(): EffectiveSetpointRange & { heatPump: WaterTempLimits | null } {
    return {
      ...this._effectiveRange(),
      heatPump: this.activeSetpoint?.heatPumpLimits ?? null,
    };
  }

  /**
   * Get Building Model diagnostics for inclusion in adaptive_control_diagnostics
   * @returns Object with tau, confidence, sampleCount, enabled status
   * @since v2.6.0
   */
  private async getBuildingModelDiagnostics(): Promise<{
    enabled: boolean;
    tau: number;
    confidence: number;
    sampleCount: number;
    thermalMass: number;
    heatLoss: number;
  } | null> {
    try {
      if (!this.buildingModel) {
        return null;
      }
      const status = await this.buildingModel.getDiagnosticStatus();
      const model = this.buildingModel.getStableModel();

      return {
        enabled: status.enabled,
        tau: Number(status.tau.toFixed(1)),
        confidence: Number(status.confidence.toFixed(1)),
        sampleCount: status.sampleCount,
        thermalMass: model ? Number(model.C.toFixed(2)) : 0,
        heatLoss: model ? Number(model.UA.toFixed(3)) : 0,
      };
    } catch (error) {
      this.device.error('⚠️ Failed to get building model diagnostics:', error);
      return null;
    }
  }

  /**
   * Calculate COP optimizer confidence score (0.0-1.0)
   *
   * Confidence based on bucket quality distribution:
   * - High confidence buckets (20+ runs): 1.0 weight
   * - Medium confidence buckets (10-19 runs): 0.5 weight
   * - Low confidence buckets (<10 runs): 0.0 weight
   *
   * Overall confidence = weighted average across all buckets
   *
   * @returns Confidence score 0.0-1.0
   * @version 2.4.14
   * @since 2.4.14
   */
  private calculateCOPConfidence(): number {
    const copDiagnostics = this.copOptimizer.getDiagnostics();

    // No buckets learned yet = zero confidence
    if (copDiagnostics.bucketsLearned === 0) {
      return 0.0;
    }

    // Calculate weighted confidence based on bucket quality
    const { bucketDetails } = copDiagnostics;
    let totalWeight = 0;
    let weightedSum = 0;

    bucketDetails.forEach((bucket) => {
      let weight: number;
      if (bucket.confidence === 'high') {
        weight = 1.0; // 20+ runs = full confidence
      } else if (bucket.confidence === 'medium') {
        weight = 0.5; // 10-19 runs = partial confidence
      } else {
        weight = 0.0; // <10 runs = no confidence
      }

      totalWeight += 1.0;
      weightedSum += weight;
    });

    // Return weighted average
    return totalWeight > 0 ? weightedSum / totalWeight : 0.0;
  }

  /**
   * Store what the COP optimizer or the defrost learner has learned. Homey can stop the app without calling
   * onUninit, so this happens after every new measurement and not only in destroy().
   */
  private async saveLearnedState(key: 'cop_optimizer_state' | 'defrost_learning_state'): Promise<void> {
    if (!this.learnedStateRestored) return;
    const state = key === 'cop_optimizer_state' ? this.copOptimizer.getState() : this.defrostLearner.getState();
    try {
      await this.device.setStoreValue(key, { ...state, history: [...state.history] });
    } catch (error) {
      // The next measurement stores the complete history again
      this.device.error(`AdaptiveControlService: Failed to store ${key}:`, error);
    }
  }

  /**
   * Destroy service and clean up resources
   */
  async destroy(): Promise<void> {
    this.logger('AdaptiveControlService: Destroying service (all components)');

    // Stop control loop
    if (this.controlLoopInterval !== null) {
      clearInterval(this.controlLoopInterval);
      this.controlLoopInterval = null;
    }

    // CRITICAL: Save optimizer states BEFORE destroying (ensures cost persistence across app restarts)
    try {
      await this.device.setStoreValue('energy_optimizer_state', this.energyOptimizer.getState());
      await this.saveLearnedState('cop_optimizer_state');
      await this.saveLearnedState('defrost_learning_state');
      this.logger('AdaptiveControlService: Saved optimizer states before destroy');
    } catch (error) {
      this.device.error('AdaptiveControlService: Error saving optimizer states during destroy:', error);
    }

    // A control cycle that is still running must not store the emptied learners
    this.learnedStateRestored = false;

    // Destroy all sub-services (v2.0.1+: added missing components)
    this.heatingController.destroy();
    this.externalTemperature.destroy();
    await this.buildingModel.destroy(); // Await to persist final building model state
    this.copOptimizer.destroy();
    this.energyOptimizer.destroy();
    this.decisionMaker.destroy();
    await this.windCorrection.destroy(); // ADR-070: persist the reference wind
    this.weatherForecast.destroy(); // v2.8.0+: Stop forecast updates and clear cache
    this.defrostLearner.destroy(); // v2.9.0+: Clear defrost learning history

    this.logger('AdaptiveControlService: Destroyed (all 9 components cleaned up)');
  }

  /**
   * Save energy optimizer state externally (for periodic saves from EnergyTrackingService)
   */
  public async saveEnergyOptimizerState(): Promise<void> {
    await this.device.setStoreValue('energy_optimizer_state', this.energyOptimizer.getState());
  }

  /**
   * Get ExternalTemperatureService instance (for flow card integration)
   */
  public getExternalTemperatureService(): ExternalTemperatureService {
    return this.externalTemperature;
  }

  public getProcessSchemaReadings(): { forecast6h: number | null; modelConfidence: number | null } {
    return {
      forecast6h: this.weatherForecast.hasFreshForecast() ? this.weatherForecast.getTempAt(6) : null,
      modelConfidence: this.device.getSetting('building_model_enabled')
        ? this.buildingModel.getStableModel().confidence
        : null,
    };
  }

  /**
   * Get BuildingModelService instance (for other components)
   */
  public getBuildingModelService(): BuildingModelService {
    return this.buildingModel;
  }

  /**
   * Get EnergyPriceOptimizer instance
   */
  public getEnergyPriceOptimizer(): EnergyPriceOptimizer {
    return this.energyOptimizer;
  }

  /**
   * Get COPOptimizer instance
   */
  public getCOPOptimizer(): COPOptimizer {
    return this.copOptimizer;
  }

  /**
   * Update weighted priorities (Expert Mode / Settings)
   */
  public updatePriorities(priorities: { comfort: number; efficiency: number; cost: number; thermal?: number }): void {
    this.decisionMaker.setPriorities(priorities);
    this.logger('AdaptiveControlService: Updated priorities', priorities);
  }

  /**
   * Set external energy prices from flow card
   *
   * Accepts hourly energy prices from external sources (e.g., dynamic tariff providers)
   * and forwards them to the EnergyPriceOptimizer.
   *
   * @param pricesObject - Object with hour offsets as keys (0 = current hour) and prices (€/kWh) as values
   * @throws Error if prices object is invalid
   */
  public setExternalEnergyPrices(pricesObject: Record<string, number>): void {
    try {
      this.energyOptimizer.setExternalPrices(pricesObject);
      this.logger(
        'AdaptiveControlService: External energy prices received',
        `(${Object.keys(pricesObject).length} hours)`,
      );
    } catch (error) {
      this.device.error('AdaptiveControlService: Failed to set external energy prices:', error);
      throw error;
    }
  }

  /**
   * Receive and persist external energy prices, then update capabilities immediately
   * Called when flow card provides new price data
   * @param pricesObject - Price data by hour offset
   */
  async receiveExternalPricesData(pricesObject: Record<string, number>): Promise<void> {
    try {
      // Store prices for persistence (survives app restarts)
      await this.device.setStoreValue('external_energy_prices', pricesObject);
      await this.device.setStoreValue('external_energy_prices_timestamp', Date.now());

      this.logger(`AdaptiveControlService: Stored ${Object.keys(pricesObject).length} hourly prices for persistence`);

      // Update capabilities immediately
      await this.updateEnergyPriceCapabilities();
    } catch (error) {
      this.device.error('AdaptiveControlService: Error receiving external prices data:', error);
      throw error;
    }
  }

  /**
   * Update energy price/cost capabilities (Component 3)
   * Called during control cycle when price optimizer is enabled, or immediately after receiving new prices
   */
  private async updateEnergyPriceCapabilities(): Promise<void> {
    try {
      const now = Date.now();
      const nextHourTimestamp = now + 3600000;
      const currentPrice = this.energyOptimizer.getCurrentPrice(now);

      if (!currentPrice) {
        // No price data available yet - cannot update capabilities
        return;
      }

      // Get effective prices (respects priceMode setting: market/market_plus/all_in)
      const effectiveCurrentPrice = this.energyOptimizer.getEffectivePrice(now);
      const effectiveNextPrice = this.energyOptimizer.getEffectivePrice(nextHourTimestamp);

      // Update price capabilities with EFFECTIVE price (includes VAT, fees, tax based on mode)
      await this.device.setCapabilityValue('adlar_energy_price_current',
        Math.round(effectiveCurrentPrice * 10000) / 10000);

      // Category always based on RAW market price (for correct threshold detection)
      // v2.7.8: Emoji prefix removed - enum capabilities require exact enum values without modification
      // The Homey SDK validates enum values and rejects any string that doesn't match the defined enum IDs
      await this.device.setCapabilityValue('adlar_energy_price_category', currentPrice.category);

      // Next hour price (effective)
      // Only write when there is a valid price — skip the write when unavailable
      // rather than setting null (null fails Advanced Flow token type validation)
      if (effectiveNextPrice > 0) {
        await this.device.setCapabilityValue('adlar_energy_price_next',
          Math.round(effectiveNextPrice * 10000) / 10000);
      }

      // Update forecast capabilities (v2.5.0+)
      if (this.device.hasCapability('adlar_price_forecast_4h')) {
        const forecast4h = this.energyOptimizer.getAveragePrice(now, 4);
        if (forecast4h) {
          await this.device.setCapabilityValue('adlar_price_forecast_4h',
            Math.round(forecast4h.price * 10000) / 10000);
        }
      }

      if (this.device.hasCapability('adlar_price_forecast_24h')) {
        const forecast24h = this.energyOptimizer.getAveragePrice(now, 24);
        if (forecast24h) {
          await this.device.setCapabilityValue('adlar_price_forecast_24h',
            Math.round(forecast24h.price * 10000) / 10000);
        }
      }

      // Update cheapest block start time
      if (this.device.hasCapability('adlar_cheapest_block_start')) {
        const blockHours = (await this.device.getSetting('adaptive_price_block_hours')) || 4;
        const cheapestBlock = this.energyOptimizer.findCheapestBlock(blockHours);
        if (cheapestBlock) {
          const timeZone = resolveHomeyTimezone(this.device.homey);
          const formatTime = (date: Date) => formatHourMinute(date, timeZone);
          // v2.7.8: Show full block range (e.g., "01:00-05:00") instead of just start time
          await this.device.setCapabilityValue('adlar_cheapest_block_start',
            `${formatTime(cheapestBlock.startTime)}-${formatTime(cheapestBlock.endTime)}`);
        } else {
          await this.device.setCapabilityValue('adlar_cheapest_block_start', 'N/A');
        }
      }

      // Calculate and update daily savings potential
      if (this.device.hasCapability('adlar_price_savings_potential')) {
        const savingsPotential = await this.calculateDailySavingsPotential();
        await this.device.setCapabilityValue('adlar_price_savings_potential',
          Math.round(savingsPotential * 100) / 100);
      }

      this.logger(
        `Energy prices updated: Current €${effectiveCurrentPrice.toFixed(4)}/kWh (${currentPrice.category}), `
        + `Next €${effectiveNextPrice > 0 ? effectiveNextPrice.toFixed(4) : 'N/A'}/kWh, Mode: ${this.energyOptimizer.getPriceMode()}`,
      );
    } catch (err) {
      // Use device.error() for exceptions to show ❌ instead of debug 🔍
      this.device.error('Failed to update energy price capabilities:', err);
    }
  }

  /**
   * Check if price category crossed threshold and trigger flow card
   * Implements change detection to prevent duplicate triggers
   */
  private async checkPriceThresholdCrossed(): Promise<void> {
    try {
      const now = Date.now();
      const currentPrice = this.energyOptimizer.getCurrentPrice(now);

      if (!currentPrice) {
        return;
      }

      // Change detection: only trigger when category changes
      if (this.lastPriceCategory !== null && this.lastPriceCategory !== currentPrice.category) {
        const nextHourPrice = this.energyOptimizer.getCurrentPrice(now + 3600000);

        this.logger(
          `Price threshold crossed: ${this.lastPriceCategory} → ${currentPrice.category} `
          + `(€${currentPrice.price.toFixed(4)}/kWh)`,
        );

        await this.device.homey.flow
          .getDeviceTriggerCard('price_threshold_crossed')
          .trigger(this.device, {
            category: currentPrice.category,
            price: currentPrice.price,
            next_hour_price: nextHourPrice?.price || 0,
          })
          .catch((err) => this.logger('Failed to trigger price_threshold_crossed:', err));
      }

      // Update last known category
      this.lastPriceCategory = currentPrice.category;
    } catch (err) {
      this.logger('Failed to check price threshold:', err);
    }
  }

  /**
   * Savings per day when a fifth of the electricity is used in the cheapest block instead of spread
   * over the day: 20% of the use of the past 24 hours × (average price − price of the cheapest block).
   *
   * v3.19.2: with the real prices instead of a fixed 30%, and over 24 hours instead of since midnight.
   *
   * @returns Estimated savings in € per day
   * @since v2.5.0
   */
  private async calculateDailySavingsPotential(): Promise<number> {
    try {
      const kwh = await this.getEnergyLast24h();

      // Get price statistics (require 6+ hours of data)
      const priceStats = this.energyOptimizer.getPriceStatistics();
      if (!priceStats || priceStats.sampleSize < 6) {
        this.logger('EnergyPriceOptimizer: Insufficient price data for savings calculation');
        return 0;
      }
      const cheapest = this.energyOptimizer.findCheapestBlock(
        ((await this.device.getSetting('adaptive_price_block_hours')) as number | null) || 4,
      );
      if (!cheapest) return 0;

      const SHIFTABLE_SHARE = 0.20; // Conservative: thermal storage and pre-heating
      const savings = Math.max(0, kwh * SHIFTABLE_SHARE * (priceStats.avg - cheapest.avgPrice));
      this.logger(
        `EnergyPriceOptimizer: Daily savings potential: €${savings.toFixed(2)} (${kwh.toFixed(1)} kWh × 20% × `
        + `(€${priceStats.avg.toFixed(3)} − €${cheapest.avgPrice.toFixed(3)}))`,
      );
      return savings;
    } catch (error) {
      this.device.error('EnergyPriceOptimizer: Error calculating savings potential:', error);
      return 0;
    }
  }

  /**
   * Electricity used during the past 24 hours (kWh). The counter of today only while less than
   * six hours are known.
   */
  private async getEnergyLast24h(): Promise<number> {
    const now = Date.now();
    const total = this.device.getCapabilityValue('adlar_external_energy_total') as number | null;
    if (typeof total === 'number') {
      if (this.energyLast24h.add(now, total)) {
        await this.device.setStoreValue('energy_last_24h', this.energyLast24h.getState());
      }
      const kwh = this.energyLast24h.getKwh(now, total);
      if (kwh !== null) return kwh;
    }
    return (this.device.getCapabilityValue('adlar_external_energy_daily') as number | null) ?? 0;
  }

  /**
   * Detect price blocks and trigger flow cards
   * Checks for cheapest block entry, approaching expensive blocks, and trend changes
   *
   * @since v2.5.0
   */
  private async detectPriceBlocks(): Promise<void> {
    try {
      const now = Date.now();

      // Get block settings
      const blockHours = (await this.device.getSetting('adaptive_price_block_hours')) || 4;
      const warningHours = (await this.device.getSetting('adaptive_price_warning_hours')) || 2;
      const trendHours = (await this.device.getSetting('adaptive_price_trend_hours')) || 6;

      // === 1. Cheapest Block Detection ===
      const cheapestBlock = this.energyOptimizer.findCheapestBlock(blockHours);
      if (cheapestBlock) {
        const blockStart = cheapestBlock.startTime.getTime();
        const blockEnd = cheapestBlock.endTime.getTime();

        // Check if we just entered the cheapest block
        const isInBlock = now >= blockStart && now < blockEnd;
        const isNewBlock = this.lastCheapestBlockStart !== blockStart;

        if (isInBlock && isNewBlock) {
          // Format times as HH:MM
          const timeZone = resolveHomeyTimezone(this.device.homey);
          const formatTime = (date: Date) => formatHourMinute(date, timeZone);

          this.logger(
            `💰 Cheapest ${blockHours}-hour block started: ${formatTime(cheapestBlock.startTime)} - ${formatTime(cheapestBlock.endTime)} `
            + `(avg €${cheapestBlock.avgPrice.toFixed(4)}/kWh)`,
          );

          // Trigger flow card
          await this.device.homey.flow
            .getDeviceTriggerCard('cheapest_block_started')
            .trigger(
              this.device,
              {
                block_start: formatTime(cheapestBlock.startTime),
                block_end: formatTime(cheapestBlock.endTime),
                avg_price: cheapestBlock.avgPrice,
                hours: blockHours,
              },
            )
            .catch((err) => this.logger('Failed to trigger cheapest_block_started:', err));

          // Update state to prevent duplicate triggers
          this.lastCheapestBlockStart = blockStart;
        }
      }

      // === 2. Expensive Block Warning ===
      const expensiveBlock = this.energyOptimizer.findMostExpensiveBlock(blockHours);
      if (expensiveBlock) {
        const blockStart = expensiveBlock.startTime.getTime();
        const warningTime = blockStart - (warningHours * 3600000);

        // Check if we're in the warning window
        const isWarningTime = now >= warningTime && now < blockStart;
        const isNewWarning = this.lastExpensiveBlockWarning !== blockStart;

        if (isWarningTime && isNewWarning) {
          const timeZone = resolveHomeyTimezone(this.device.homey);
          const formatTime = (date: Date) => formatHourMinute(date, timeZone);

          this.logger(
            `⚠️ Expensive period approaching: starts at ${formatTime(expensiveBlock.startTime)} `
            + `(avg €${expensiveBlock.avgPrice.toFixed(4)}/kWh)`,
          );

          // Trigger flow card
          await this.device.homey.flow
            .getDeviceTriggerCard('expensive_block_approaching')
            .trigger(
              this.device,
              {
                starts_at: formatTime(expensiveBlock.startTime),
                avg_price: expensiveBlock.avgPrice,
                duration: blockHours,
              },
            )
            .catch((err) => this.logger('Failed to trigger expensive_block_approaching:', err));

          // Update state to prevent duplicate triggers
          this.lastExpensiveBlockWarning = blockStart;
        }
      }

      // === 3. Price Trend Detection ===
      const trendAnalysis = this.energyOptimizer.calculatePriceTrend(trendHours);
      if (trendAnalysis && trendAnalysis.confidence > 0.5) {
        const currentTrend = trendAnalysis.trend;

        // Check if trend changed
        if (this.lastPriceTrend !== null && this.lastPriceTrend !== currentTrend) {
          this.logger(
            `📈 Price trend changed: ${this.lastPriceTrend} → ${currentTrend} `
            + `(confidence: ${(trendAnalysis.confidence * 100).toFixed(0)}%, slope: ${trendAnalysis.slope.toFixed(6)})`,
          );

          // Trigger flow card
          await this.device.homey.flow
            .getDeviceTriggerCard('price_trend_changed')
            .trigger(
              this.device,
              {
                old_trend: this.lastPriceTrend,
                new_trend: currentTrend,
                hours_analyzed: trendHours,
              },
            )
            .catch((err) => this.logger('Failed to trigger price_trend_changed:', err));
        }

        // Update state
        this.lastPriceTrend = currentTrend;
      }
    } catch (error) {
      this.device.error('AdaptiveControlService: Error detecting price blocks:', error);
    }
  }
}
