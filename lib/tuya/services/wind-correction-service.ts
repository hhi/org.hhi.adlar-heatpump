/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import Homey from 'homey';
import { appCurveSlope, type CurveBasis } from '../../shared/adaptive/positional-pi-controller';

/**
 * WindCorrectionService - wind correction on the positional basis (ADR-070)
 *
 * Wind raises the heat loss of a house. The heating curve already includes the average wind,
 * so only the difference from that average counts. The wind makes it feel colder outside:
 *
 *   T_eff      = T_out − β × (wind − reference wind) × (room target − T_out)
 *   correction = slope of the curve × (T_out − T_eff)       limited to ± wind_max_correction
 *
 * - β comes from the setting wind_sensitivity (three levels, per km/h).
 * - The reference wind is the average of the hourly means of the last 7 days; 15 km/h until
 *   24 hours of wind data are known.
 * - Only in the positional mode with a heating curve as basis. In the classic mode the
 *   accumulator turns every fixed term into a rate, so there the correction is 0.
 *
 * Wind speed source: flow card (within 1 hour), else Open-Meteo.
 */

// Minimal interface to avoid circular dependency with WeatherForecastService
interface IWeatherForecastService {
  getCurrentWindSpeed(): number | null;
}

export type WindSensitivity = 'low' | 'medium' | 'high';

/** β per km/h for each wind_sensitivity level (ADR-070 W4). */
export const WIND_SENSITIVITY_BETA: Record<WindSensitivity, number> = {
  low: 0.002,
  medium: 0.004,
  high: 0.01,
};

/** Reference wind (km/h) until enough wind data is known (ADR-070 W1). */
export const WIND_REFERENCE_DEFAULT_KMH = 15;

/** Hourly means kept for the reference wind: 7 days. */
const REFERENCE_WINDOW_HOURS = 168;

/** Hourly means needed before the measured reference replaces the default. */
const REFERENCE_MIN_HOURS = 24;

const HOUR_MS = 3_600_000;

/** Store keys of the former α learning (removed in ADR-070 W5). */
const LEGACY_STORE_KEYS = ['wind_learned_alpha', 'wind_learning_count'];

const STORE_KEY_REFERENCE_HOURS = 'wind_reference_hours';

export interface WindCorrectionServiceConfig {
  device: Homey.Device;
  logger?: (message: string, ...args: unknown[]) => void;
}

export interface WindCorrectionInputs {
  windSpeed: number; // km/h
  referenceWind: number; // km/h
  beta: number; // per km/h
  roomTarget: number; // °C
  outdoorTemp: number; // °C
  curveSlope: number; // °C supply per °C outdoor
  maxCorrection: number; // °C, applied in both directions
}

export interface WindCorrectionOutcome {
  correction: number; // °C on the supply temperature
  outdoorShift: number; // K, how much colder it seems outside
  capped: boolean;
}

/**
 * Wind correction on the heating curve (ADR-070 W2). Negative when the wind is below the
 * reference: the curve already contains the average wind. Zero without a heating demand
 * (outdoor at or above the room target) or without a curve slope.
 */
export function windCorrectionFor(inputs: WindCorrectionInputs): WindCorrectionOutcome {
  const none: WindCorrectionOutcome = { correction: 0, outdoorShift: 0, capped: false };
  const values = Object.values(inputs);
  if (!values.every((value) => Number.isFinite(value))) return none;

  const deltaT = inputs.roomTarget - inputs.outdoorTemp;
  if (deltaT <= 0 || inputs.curveSlope <= 0) return none;

  const outdoorShift = inputs.beta * (inputs.windSpeed - inputs.referenceWind) * deltaT;
  const raw = inputs.curveSlope * outdoorShift;
  const max = Math.abs(inputs.maxCorrection);
  const correction = Math.max(-max, Math.min(max, raw));
  return { correction, outdoorShift, capped: correction !== raw };
}

/** The wind_sensitivity setting, 'medium' when missing or unknown. */
export function windSensitivityFrom(value: unknown): WindSensitivity {
  return value === 'low' || value === 'high' ? value : 'medium';
}

export type WindSkipReason = 'disabled' | 'no_wind_data' | 'classic_mode' | 'flat_basis';

export interface WindCorrectionResult extends WindCorrectionOutcome {
  windSpeed: number | null;
  referenceWind: number;
  referenceSource: 'measured' | 'default';
  sensitivity: WindSensitivity;
  beta: number;
  skipped: WindSkipReason | null;
}

export interface WindCorrectionRequest {
  roomTarget: number;
  outdoorTemp: number;
  basis: CurveBasis | null; // null in the classic mode
  appCurve: { atMinus15: number; atPlus15: number };
}

export class WindCorrectionService {
  private device: Homey.Device;
  private logger: (message: string, ...args: unknown[]) => void;
  private lastReceivedTimestamp: number = 0;
  private weatherForecast: IWeatherForecastService | null = null;

  // Reference wind: hourly means of the last 7 days, plus the hour being collected
  private referenceHours: number[] = [];
  private currentHourStart: number = 0;
  private currentHourSum: number = 0;
  private currentHourCount: number = 0;

  // Flow card TTL: after 1 hour without a new flow card update, fall back to Open-Meteo
  private static readonly FLOW_CARD_TTL_MS = 1 * 60 * 60 * 1000;

  /**
   * @param config.device - Owning Homey device
   * @param config.logger - Logger callback
   */
  constructor(config: WindCorrectionServiceConfig) {
    this.device = config.device;
    this.logger = config.logger || (() => {});

    this.restoreState();
    this.removeLegacyStoreKeys().catch((error) => {
      this.logger('WindCorrectionService: Error removing old store values', {
        error: (error as Error).message,
      });
    });

    this.logger('WindCorrectionService: Initialized');
  }

  /**
   * Restore the reference wind and the flow card timestamp from the device store
   */
  private restoreState(): void {
    try {
      const storedHours = this.device.getStoreValue(STORE_KEY_REFERENCE_HOURS) as unknown;
      if (Array.isArray(storedHours)) {
        this.referenceHours = storedHours
          .filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 200)
          .slice(-REFERENCE_WINDOW_HOURS);
      }

      // Restore flow card timestamp so TTL check survives app restarts
      const storedTs = this.device.getStoreValue('external_wind_speed_timestamp') as number | null;
      if (storedTs && typeof storedTs === 'number') {
        this.lastReceivedTimestamp = storedTs;
      }

      this.logger('WindCorrectionService: Restored state', {
        referenceHours: this.referenceHours.length,
        flowCardAge: this.lastReceivedTimestamp > 0
          ? `${Math.round((Date.now() - this.lastReceivedTimestamp) / 60000)} min`
          : null,
      });
    } catch (error) {
      this.logger('WindCorrectionService: Error restoring state', {
        error: (error as Error).message,
      });
    }
  }

  /** ADR-070 W5: the α learning is gone; remove its store values once. */
  private async removeLegacyStoreKeys(): Promise<void> {
    for (const key of LEGACY_STORE_KEYS) {
      if (this.device.getStoreValue(key) !== null && this.device.getStoreValue(key) !== undefined) {
        await this.device.unsetStoreValue(key);
        this.logger(`WindCorrectionService: Removed old store value ${key}`);
      }
    }
  }

  private async persistReferenceHours(): Promise<void> {
    try {
      await this.device.setStoreValue(STORE_KEY_REFERENCE_HOURS, this.referenceHours);
    } catch (error) {
      this.logger('WindCorrectionService: Error persisting reference wind', {
        error: (error as Error).message,
      });
    }
  }

  /**
   * Set WeatherForecastService for Open Meteo wind speed fallback.
   * Called by AdaptiveControlService after all services are initialized.
   */
  public setWeatherForecastService(service: IWeatherForecastService): void {
    this.weatherForecast = service;
  }

  /**
   * Get current wind speed with priority cascade:
   * 1. Flow card input (adlar_external_wind_speed) — local sensor, highest accuracy
   * 2. Open Meteo wind_speed_10m — already fetched, no extra API cost
   * 3. null — no correction applied
   *
   * @returns Wind speed in km/h, or null if no data available
   */
  getWindSpeed(): number | null {
    try {
      // Priority 1: Flow card input (local sensor / KNMI / weather app) — only if within TTL
      if (this.device.hasCapability('adlar_external_wind_speed')) {
        const windSpeed = this.device.getCapabilityValue('adlar_external_wind_speed') as number | null;
        const isFlowCardFresh = this.lastReceivedTimestamp > 0
          && (Date.now() - this.lastReceivedTimestamp) < WindCorrectionService.FLOW_CARD_TTL_MS;

        if (windSpeed !== null && windSpeed !== undefined && windSpeed >= 0 && windSpeed <= 200 && isFlowCardFresh) {
          return windSpeed;
        }
      }

      // Priority 2: Open Meteo forecast (current hour, already fetched)
      if (this.weatherForecast) {
        const forecastWind = this.weatherForecast.getCurrentWindSpeed();
        if (forecastWind !== null && forecastWind >= 0 && forecastWind <= 200) {
          return forecastWind;
        }
      }

      return null;

    } catch (error) {
      this.logger('WindCorrectionService: Error reading wind speed', {
        error: (error as Error).message,
      });
      return null;
    }
  }

  /**
   * Receive external wind speed data (called by flow card handler)
   *
   * @param windSpeed - Wind speed in km/h
   */
  async receiveExternalWindSpeed(windSpeed: number): Promise<void> {
    try {
      // Validate wind speed
      if (typeof windSpeed !== 'number' || Number.isNaN(windSpeed)) {
        throw new Error(`Invalid wind speed value: ${windSpeed}`);
      }

      if (windSpeed < 0 || windSpeed > 200) {
        throw new Error(`Wind speed out of valid range: ${windSpeed} km/h (must be 0-200 km/h)`);
      }

      // Update capability
      if (this.device.hasCapability('adlar_external_wind_speed')) {
        await this.device.setCapabilityValue('adlar_external_wind_speed', windSpeed);
      }

      // Store for persistence
      await this.device.setStoreValue('external_wind_speed', windSpeed);

      this.lastReceivedTimestamp = Date.now();

      this.logger('WindCorrectionService: Received external wind speed', {
        windSpeed,
        timestamp: new Date(this.lastReceivedTimestamp).toISOString(),
      });

    } catch (error) {
      this.logger('WindCorrectionService: Error receiving wind speed', {
        windSpeed,
        error: (error as Error).message,
      });
      throw error;
    }
  }

  /**
   * Add a wind sample to the hour being collected. When the hour changes, its mean joins the
   * reference window (7 days) and the window is stored.
   */
  private recordWindSample(windSpeed: number, now: number = Date.now()): void {
    const hourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
    if (this.currentHourCount > 0 && hourStart !== this.currentHourStart) {
      const mean = this.currentHourSum / this.currentHourCount;
      this.referenceHours.push(Math.round(mean * 10) / 10);
      if (this.referenceHours.length > REFERENCE_WINDOW_HOURS) {
        this.referenceHours.splice(0, this.referenceHours.length - REFERENCE_WINDOW_HOURS);
      }
      this.currentHourSum = 0;
      this.currentHourCount = 0;
      this.persistReferenceHours().catch(() => {});
    }
    if (this.currentHourCount === 0) this.currentHourStart = hourStart;
    this.currentHourSum += windSpeed;
    this.currentHourCount += 1;
  }

  /** Reference wind: mean of the stored hourly means, the default until 24 hours are known. */
  getReferenceWind(): { value: number; hours: number; source: 'measured' | 'default' } {
    const hours = this.referenceHours.length;
    if (hours < REFERENCE_MIN_HOURS) {
      return { value: WIND_REFERENCE_DEFAULT_KMH, hours, source: 'default' };
    }
    const sum = this.referenceHours.reduce((total, value) => total + value, 0);
    return { value: sum / hours, hours, source: 'measured' };
  }

  /**
   * Wind correction for this control cycle (ADR-070). Collects the wind for the reference also
   * when no correction applies (classic mode), so the reference is ready when the mode changes.
   */
  calculateCorrection(request: WindCorrectionRequest): WindCorrectionResult {
    const windSpeed = this.getWindSpeed();
    const reference = this.getReferenceWind();
    const sensitivity = windSensitivityFrom(this.device.getSetting('wind_sensitivity'));
    const beta = WIND_SENSITIVITY_BETA[sensitivity];
    const maxCorrection = (this.device.getSetting('wind_max_correction') as number) || 3.0;

    const result = (skipped: WindSkipReason | null, outcome: WindCorrectionOutcome): WindCorrectionResult => ({
      ...outcome,
      windSpeed,
      referenceWind: reference.value,
      referenceSource: reference.source,
      sensitivity,
      beta,
      skipped,
    });
    const none: WindCorrectionOutcome = { correction: 0, outdoorShift: 0, capped: false };

    if (!this.device.getSetting('wind_correction_enabled')) return result('disabled', none);
    if (windSpeed === null) return result('no_wind_data', none);

    this.recordWindSample(windSpeed);

    if (request.basis === null) return result('classic_mode', none);
    if (request.basis.source === 'flat') return result('flat_basis', none);

    const outcome = windCorrectionFor({
      windSpeed,
      referenceWind: reference.value,
      beta,
      roomTarget: request.roomTarget,
      outdoorTemp: request.outdoorTemp,
      curveSlope: appCurveSlope(request.appCurve),
      maxCorrection,
    });
    return result(null, outcome);
  }

  /**
   * Destroy service and clean up resources
   */
  async destroy(): Promise<void> {
    await this.persistReferenceHours();
    this.lastReceivedTimestamp = 0;
    this.logger('WindCorrectionService: Destroyed');
  }
}
