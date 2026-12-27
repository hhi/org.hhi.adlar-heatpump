/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
/**
 * Average COP over 24 hours, 7 days and 30 days, plus the trend (ADR-071).
 *
 * The average is total heat divided by total electricity, not an average of COP values. Every
 * measurement counts for the time until the next one, and the totals are kept per hour for 30 days.
 * Only the time the compressor runs counts: defrosting does (it takes heat from the water), cooling
 * and standstill do not.
 */

import { MAX_PLAUSIBLE_THERMAL_KW } from '../water-heat';

const MS_PER_HOUR = 60 * 60 * 1000;
const HOURS_PER_DAY = 24;
const MONTH_HOURS = 30 * HOURS_PER_DAY;
const DEFAULT_MAX_GAP_MS = 60 * 1000;
/** Less compressor time than this gives no average. */
const MIN_RUNTIME_SECONDS = 30 * 60;
/** Recording time needed before the weekly and monthly average mean something. */
const MIN_RECORDED_WEEK_MS = 3 * HOURS_PER_DAY * MS_PER_HOUR;
const MIN_RECORDED_MONTH_MS = 14 * HOURS_PER_DAY * MS_PER_HOUR;
/** Measured totals are used from this share of the compressor time; below it the estimates count. */
const MIN_MEASURED_SHARE = 0.5;
const TREND_SENSITIVITY = 0.15;
const MIN_TREND_HOURS = 3;

export type COPTrend = 'improving' | 'stable' | 'degrading';

/** What one measurement adds: measured heat and electricity, or an estimated COP. */
export type COPSample =
  | { thermalOutput: number; electricalPower: number }
  | { estimatedCOP: number };

/** Totals of one clock hour. Tuple form [hour, heat, electricity, measuredS, estimatedS, estimatedCOP × s] in the store. */
interface HourTotals {
  hour: number; // Hours since the Unix epoch
  heatWh: number;
  electricityWh: number;
  measuredSeconds: number;
  estimatedSeconds: number;
  estimatedCOPSeconds: number;
}

export interface RollingCOPData {
  version: 2;
  recordingSince: number | null;
  hours: number[][];
}

export interface RollingCOPResult {
  averageCOP: number;
  runtimeHours: number; // Compressor time behind the average
  measured: boolean; // false: based on estimated COP values
}

export interface COPTrendAnalysis {
  trend: COPTrend;
  strength: number;
  trendKey: string; // Key under trend_descriptions in the locales
}

export interface RollingCOPConfig {
  logger?: (message: string, ...args: unknown[]) => void;
  device?: {
    triggerFlowCard: (cardId: string, tokens: Record<string, unknown>, state?: Record<string, unknown>) => Promise<void>;
    getCapabilityValue: (capability: string) => unknown;
  };
  /** Measured heat since the previous measurement in Wh; negative while defrosting. */
  onHeat?: (heatWh: number) => void;
}

/** The parts of a COP calculation that decide what it adds to the average. */
interface COPCalculation {
  cop: number;
  method: string;
  isOutlier: boolean;
  calculationDetails?: { thermalOutput?: number; calculatedPower?: number };
}

/**
 * Translate a COP calculation into a sample for the average; null when it must not count.
 *
 * A COP below the valid range is rejected for display, but its heat and electricity are real: during
 * defrosting and just after a start. In a mode that can cool it is taken as cooling and left out.
 */
export function toCOPSample(
  result: COPCalculation,
  inputs: {
    electricalPower?: number; compressorFrequency?: number; isDefrosting?: boolean; systemMode?: string;
  },
): COPSample | null {
  // A fixed calculation method also gives a COP while the compressor is off
  if (inputs.compressorFrequency === 0) return null;
  if (!Number.isFinite(result.cop) || result.method === 'idle_mode' || result.method === 'insufficient_data') return null;

  if (result.method !== 'direct_thermal' && result.method !== 'power_module') {
    return result.cop > 0 && !result.isOutlier ? { estimatedCOP: result.cop } : null;
  }

  const thermalOutput = result.calculationDetails?.thermalOutput;
  const electricalPower = result.method === 'power_module'
    ? result.calculationDetails?.calculatedPower : inputs.electricalPower;
  if (thermalOutput === undefined || electricalPower === undefined || !(electricalPower > 0)
    || !(Math.abs(thermalOutput) <= MAX_PLAUSIBLE_THERMAL_KW * 1000)) return null;

  if (result.isOutlier && result.cop > 1) return null; // Above the maximum: impossible, so a sensor error
  if (result.isOutlier || result.cop < 0) { // Outlier detection can be switched off
    const canCool = inputs.systemMode === undefined || /cool|cold|auto/i.test(inputs.systemMode);
    if (canCool && !inputs.isDefrosting) return null;
  }
  return { thermalOutput, electricalPower };
}

/** COP of a set of hours, or null when the compressor hardly ran. */
function averageOf(hours: HourTotals[], minRuntimeSeconds: number): RollingCOPResult | null {
  const total = (key: keyof HourTotals): number => hours.reduce((sum, hour) => sum + hour[key], 0);
  const measuredSeconds = total('measuredSeconds');
  const estimatedSeconds = total('estimatedSeconds');
  const runtimeSeconds = measuredSeconds + estimatedSeconds;
  if (runtimeSeconds <= 0 || runtimeSeconds < minRuntimeSeconds) return null;

  const measured = measuredSeconds >= runtimeSeconds * MIN_MEASURED_SHARE;
  const cop = measured
    ? total('heatWh') / total('electricityWh')
    : total('estimatedCOPSeconds') / estimatedSeconds;
  if (!Number.isFinite(cop) || cop <= 0) return null;
  return { averageCOP: Number(cop.toFixed(2)), runtimeHours: runtimeSeconds / 3600, measured };
}

export class RollingCOPCalculator {
  /** Oldest hour first; at most 30 days. */
  private hours: HourTotals[] = [];
  private recordingSince: number | null = null;
  private changed = false;
  private previous: { timestamp: number; sample: COPSample } | null = null;
  private readonly config: RollingCOPConfig;
  private readonly logger: (message: string, ...args: unknown[]) => void;

  // State tracking for triggers
  private lastTrend: COPTrend | null = null;
  private lastDailyCOP = 0;
  private lastMonthlyCOP = 0;

  constructor(config: RollingCOPConfig = {}) {
    this.config = config;
    this.logger = config.logger || (() => {});
  }

  /**
   * Add the current measurement. The previous one counts for the time since then, up to maxGapMs, so
   * a lost connection is not filled in. Pass null when nothing should count from now on (compressor
   * off, cooling, no connection).
   */
  public addSample(sample: COPSample | null, maxGapMs: number = DEFAULT_MAX_GAP_MS): void {
    const now = Date.now();
    const { previous } = this;
    this.previous = sample ? { timestamp: now, sample } : null;
    if (sample) this.recordingSince ??= now;
    if (!previous) return;

    const seconds = Math.min(now - previous.timestamp, maxGapMs) / 1000;
    if (!(seconds > 0)) return;
    this.changed = true;
    const totals = this.totalsFor(previous.timestamp);
    if ('estimatedCOP' in previous.sample) {
      totals.estimatedSeconds += seconds;
      totals.estimatedCOPSeconds += previous.sample.estimatedCOP * seconds;
    } else {
      totals.measuredSeconds += seconds;
      const heatWh = (previous.sample.thermalOutput * seconds) / 3600;
      totals.heatWh += heatWh;
      this.config.onHeat?.(heatWh);
      totals.electricityWh += (previous.sample.electricalPower * seconds) / 3600;
    }
  }

  /** COP over the last 24 hours, or null when the compressor hardly ran. */
  public getDailyCOP(): RollingCOPResult | null {
    return averageOf(this.hoursInWindow(HOURS_PER_DAY), MIN_RUNTIME_SECONDS);
  }

  /** COP over the last 7 days, or null in the first 3 days. */
  public getWeeklyCOP(): RollingCOPResult | null {
    if (this.recordedMs() < MIN_RECORDED_WEEK_MS) return null;
    return averageOf(this.hoursInWindow(7 * HOURS_PER_DAY), MIN_RUNTIME_SECONDS);
  }

  /** COP over the last 30 days, or null in the first 14 days. */
  public getMonthlyCOP(): RollingCOPResult | null {
    if (this.recordedMs() < MIN_RECORDED_MONTH_MS) return null;
    return averageOf(this.hoursInWindow(MONTH_HOURS), MIN_RUNTIME_SECONDS);
  }

  /**
   * Compare the first and last third of the hours with compressor time. The totals are per hour, so
   * a period below 3 hours is read as 3 hours.
   */
  public getTrendAnalysis(hours: number = HOURS_PER_DAY): COPTrendAnalysis | null {
    const window = Math.max(MIN_TREND_HOURS, hours);
    const running = this.hoursInWindow(window)
      .filter((hour) => hour.measuredSeconds + hour.estimatedSeconds > 0);
    // Half a day or more needs six hours of data, as one or two runs say little about a trend
    if (running.length < (window < 12 ? MIN_TREND_HOURS : 6)) return null;

    const third = Math.floor(running.length / 3);
    const first = averageOf(running.slice(0, third), 0);
    const last = averageOf(running.slice(-third), 0);
    if (!first || !last) return null;

    const change = (last.averageCOP - first.averageCOP) / first.averageCOP;
    const strength = Number(Math.abs(change).toFixed(3));
    if (change > TREND_SENSITIVITY) {
      return { trend: 'improving', strength, trendKey: strength > 0.3 ? 'strong_improvement' : 'moderate_improvement' };
    }
    if (change < -TREND_SENSITIVITY) {
      return { trend: 'degrading', strength, trendKey: strength > 0.3 ? 'significant_decline' : 'moderate_decline' };
    }
    return { trend: 'stable', strength, trendKey: 'stable' };
  }

  /** Whether totals were added since the last export; standstill needs no new write. */
  public hasUnsavedData(): boolean {
    return this.changed;
  }

  /** Data for the device store: about 20 kB for 30 full days. */
  public exportData(): RollingCOPData {
    this.changed = false;
    return {
      version: 2,
      recordingSince: this.recordingSince,
      hours: this.hours.map((hour) => [
        hour.hour,
        Number(hour.heatWh.toFixed(1)),
        Number(hour.electricityWh.toFixed(1)),
        Math.round(hour.measuredSeconds),
        Math.round(hour.estimatedSeconds),
        Number(hour.estimatedCOPSeconds.toFixed(1)),
      ]),
    };
  }

  /** Restore stored totals. The separate COP values of versions before 3.18.0 hold no usable totals. */
  public importData(data: unknown): void {
    const stored = data as Partial<RollingCOPData> | null | undefined;
    if (stored?.version !== 2 || !Array.isArray(stored.hours)) return;
    this.hours = stored.hours
      .filter((entry) => Array.isArray(entry) && entry.length === 6 && entry.every((value) => Number.isFinite(value)))
      .map(([hour, heatWh, electricityWh, measuredSeconds, estimatedSeconds, estimatedCOPSeconds]) => ({
        hour, heatWh, electricityWh, measuredSeconds, estimatedSeconds, estimatedCOPSeconds,
      }))
      .sort((a, b) => a.hour - b.hour);
    const since = stored.recordingSince;
    this.recordingSince = typeof since === 'number' && since <= Date.now() ? since : null;
    this.previous = null;
    this.removeOldHours();
  }

  /** Fire the trend flow card when the 24-hour trend changes direction. */
  public checkAndTriggerTrendChange(analysis: COPTrendAnalysis | null): void {
    if (!analysis) return;
    const { trend, strength } = analysis;
    const changed = this.lastTrend !== null && trend !== this.lastTrend;
    this.lastTrend = trend;
    if (!changed || !this.config.device) return;

    let description = 'Efficiency stable';
    if (trend === 'improving') {
      description = `${strength > 0.3 ? 'Strong' : 'Moderate'} improvement in efficiency`;
    } else if (trend === 'degrading') {
      description = `${strength > 0.3 ? 'Significant' : 'Moderate'} decline in efficiency`;
    }
    const dailyCOP = (this.config.device.getCapabilityValue('adlar_cop_daily') as number) || 0;
    this.trigger('cop_trend_detected', {
      trend_direction: trend,
      trend_strength: Math.round(strength * 100) / 100,
      trend_description: description,
      current_daily_cop: Math.round(dailyCOP * 100) / 100,
    }, { trend });
  }

  /** Fire the daily and monthly flow cards when the average changed by 0.2 or more. */
  public checkAndTriggerCOPChanges(dailyCOP?: number, monthlyCOP?: number): void {
    if (dailyCOP !== undefined && dailyCOP > 0) {
      this.triggerCOPChange('daily', this.lastDailyCOP, dailyCOP);
      this.lastDailyCOP = dailyCOP;
    }
    if (monthlyCOP !== undefined && monthlyCOP > 0) {
      this.triggerCOPChange('monthly', this.lastMonthlyCOP, monthlyCOP);
      this.lastMonthlyCOP = monthlyCOP;
    }
  }

  public destroy(): void {
    this.hours = [];
    this.previous = null;
  }

  private triggerCOPChange(period: 'daily' | 'monthly', previous: number, current: number): void {
    // The calculator reports COP to two decimals. Compare at that precision, including exactly 0.20.
    const change = Math.round((current - previous) * 100) / 100;
    if (previous <= 0 || Math.abs(change) < 0.2) return;
    this.trigger(`${period}_cop_efficiency_changed`, {
      [`current_${period}_cop`]: current,
      [`previous_${period}_cop`]: previous,
      change,
    }, {
      condition: change > 0 ? 'above' : 'below',
      cop_value: current,
    });
  }

  private trigger(card: string, tokens: Record<string, unknown>, state: Record<string, unknown>): void {
    this.config.device?.triggerFlowCard(card, tokens, state)
      .catch((err) => this.logger(`Failed to trigger ${card}:`, err));
  }

  private totalsFor(timestamp: number): HourTotals {
    const hour = Math.floor(timestamp / MS_PER_HOUR);
    const newest = this.hours[this.hours.length - 1];
    if (newest?.hour === hour) return newest;

    const existing = this.hours.find((entry) => entry.hour === hour);
    if (existing) return existing;
    const totals: HourTotals = {
      hour, heatWh: 0, electricityWh: 0, measuredSeconds: 0, estimatedSeconds: 0, estimatedCOPSeconds: 0,
    };
    this.hours.push(totals);
    this.hours.sort((a, b) => a.hour - b.hour); // Only differs after the clock was set back
    this.removeOldHours();
    return totals;
  }

  /** The current clock hour and the ones before it. */
  private hoursInWindow(window: number): HourTotals[] {
    const current = Math.floor(Date.now() / MS_PER_HOUR);
    return this.hours.filter((entry) => entry.hour > current - window && entry.hour <= current);
  }

  private removeOldHours(): void {
    const oldest = Math.floor(Date.now() / MS_PER_HOUR) - MONTH_HOURS;
    this.hours = this.hours.filter((entry) => entry.hour > oldest);
  }

  private recordedMs(): number {
    return this.recordingSince === null ? 0 : Date.now() - this.recordingSince;
  }
}
