/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import { DeviceConstants } from '../constants';

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * Minimal Homey interface for logging functionality
 */
interface HomeyLogger {
  log: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

/**
 * Temperature bin data structure for SCOP calculation
 */
interface TemperatureBin {
  temp: number; // matches usage in line 287
  hours: number;
  weightedCOP: number; // matches usage in line 290
  binName: string; // based on error message
}

/**
 * Quality metrics for SCOP calculation confidence assessment
 */
interface QualityMetrics {
  highQualityHours: number; // matches usage in error
  method3Contribution: number;
  overallQualityScore: number; // matches usage in error
}

/**
 * Individual COP measurement with metadata
 */
export interface COPMeasurement {
  cop: number;
  method: 'direct_thermal' | 'power_module' | 'power_estimation' | 'refrigerant_circuit' | 'carnot_estimation' | 'valve_correlation' | 'temperature_difference';
  timestamp: number;
  ambientTemperature: number;
  loadRatio: number;
  confidence: 'high' | 'medium' | 'low';
  /** Compressor time behind the COP of this hour; 0: average not known yet, so it does not count. Missing before v3.19.2. */
  runtimeHours?: number;
}

/**
 * Daily COP summary for SCOP calculation
 */
export interface DailyCOPSummary {
  date: string; // YYYY-MM-DD format
  dayOfYear: number;
  weightedCOP: number;
  totalHours: number;
  methodBreakdown: Record<string, number>; // method -> hours
  qualityScore: number; // 0-1, higher is better
  ambientTempAverage: number;
  measurements: COPMeasurement[];
}

/**
 * SCOP calculation result
 */
export interface SCOPResult {
  scop: number;
  confidence: 'high' | 'medium' | 'low';
  dataQuality: string; // Human readable quality description
  seasonalCoverage: number; // 0-1, percentage of heating season covered
  totalHours: number;
  methodContribution: Record<string, number>; // method -> percentage
  temperatureBins: Array<{
    temp: number;
    hours: number;
    weightedCOP: number;
    binName: string;
  }>;
  qualityMetrics: {
    highQualityHours: number;
    method3Contribution: number;
    overallQualityScore: number;
  };
}

/**
 * SCOP Calculator - implements EN 14825 compliant seasonal calculation
 * with quality weighting to mitigate Method 3 accuracy issues
 */
export class SCOPCalculator {
  private homey: HomeyLogger;
  private dailyData: Map<string, DailyCOPSummary> = new Map();
  private currentSeasonStart: number = 0;
  /** Last logged data sufficiency, so the warning is logged on a change only */
  private lastInsufficientData: boolean | null = null;

  constructor(homey: HomeyLogger) {
    this.homey = homey;
    this.initializeCurrentSeason();
  }

  /**
   * Initialize current heating season boundaries
   */
  private initializeCurrentSeason(): void {
    const now = new Date();
    const currentYear = now.getFullYear();
    const dayOfYear = this.getDayOfYear(now);

    // Heating season spans Oct 1 - May 15 (crosses year boundary)
    if (dayOfYear >= DeviceConstants.SCOP_SEASON_START_DAY) {
      // Oct-Dec: season starts this year
      this.currentSeasonStart = currentYear;
    } else {
      // Jan-May: season started last year
      this.currentSeasonStart = currentYear - 1;
    }
  }

  /**
   * Add a COP measurement to the seasonal data.
   * Only the first measurement of each UTC hour is kept, so every hour with data counts once,
   * whatever the measuring interval of the driver. That is often the start of the compressor, so
   * applyHourlyCOP() replaces its COP by the average over the hour.
   * @returns true if the measurement was added, false if it was ignored
   */
  public addCOPMeasurement(measurement: COPMeasurement): boolean {
    if (!this.isInHeatingSeason(measurement.timestamp)) {
      return false; // Ignore measurements outside heating season
    }

    const date = this.getDateString(measurement.timestamp);
    let dailySummary = this.dailyData.get(date);

    if (!dailySummary) {
      dailySummary = this.createEmptyDailySummary(date, measurement.timestamp);
      this.dailyData.set(date, dailySummary);
    }

    const hourKey = this.getHourKey(measurement.timestamp);
    if (dailySummary.measurements.some((m) => this.getHourKey(m.timestamp) === hourKey)) {
      return false; // This UTC hour already has a measurement
    }

    // Add measurement to daily summary
    dailySummary.measurements.push(measurement);
    this.updateDailySummary(dailySummary);

    // Cleanup old data if needed
    this.cleanupOldSeasonalData();
    return true;
  }

  /**
   * Give the stored hours the average COP over that hour (v3.19.2).
   * @param averages per hour since the Unix epoch, from RollingCOPCalculator.getHourlyCOP()
   */
  public applyHourlyCOP(averages: Map<number, { averageCOP: number; runtimeHours: number }>): void {
    for (const daily of this.dailyData.values()) {
      let changed = false;
      for (const measurement of daily.measurements) {
        const average = averages.get(Math.floor(measurement.timestamp / MS_PER_HOUR));
        if (average && (measurement.cop !== average.averageCOP || measurement.runtimeHours !== average.runtimeHours)) {
          measurement.cop = average.averageCOP;
          measurement.runtimeHours = average.runtimeHours;
          changed = true;
        }
      }
      if (changed) this.updateDailySummary(daily);
    }
  }

  /**
   * Calculate current SCOP based on accumulated data
   */
  public calculateSCOP(): SCOPResult | null {
    const seasonalData = this.getCurrentSeasonData();

    if (seasonalData.length === 0) {
      return null; // No data available
    }

    // Check minimum data requirements
    const totalHours = seasonalData.reduce((sum, day) => sum + day.totalHours, 0);
    const minHours = DeviceConstants.SCOP_QUALITY_REQUIREMENTS.HIGH_QUALITY_HOURS_MIN;
    const insufficientData = totalHours < minHours;
    if (insufficientData !== this.lastInsufficientData) {
      this.lastInsufficientData = insufficientData;
      if (insufficientData) {
        this.homey.log(`⚠️ SCOP: Insufficient data (${totalHours} hours with measurements < ${minHours} required)`);
      } else {
        this.homey.log(`SCOP: Enough data (${totalHours} hours with measurements)`);
      }
    }

    // Map daily data to temperature bins
    const temperatureBins = this.mapToTemperatureBins(seasonalData);

    // Calculate quality metrics
    const qualityMetrics = this.calculateQualityMetrics(seasonalData);

    // Calculate weighted SCOP using EN 14825 method
    const scop = this.calculateWeightedSCOP(temperatureBins);

    // Determine confidence level
    const confidence = this.determineConfidence(qualityMetrics, totalHours);

    // Calculate method contribution percentages
    const methodContribution = this.calculateMethodContribution(seasonalData);

    // Calculate seasonal coverage
    const seasonalCoverage = this.calculateSeasonalCoverage(seasonalData);

    return {
      scop,
      confidence,
      dataQuality: this.formatDataQualityDescription(qualityMetrics, totalHours),
      seasonalCoverage,
      totalHours,
      methodContribution,
      temperatureBins,
      qualityMetrics,
    };
  }

  /**
   * Create empty daily summary structure
   */
  private createEmptyDailySummary(date: string, timestamp: number): DailyCOPSummary {
    return {
      date,
      dayOfYear: this.getDayOfYear(new Date(timestamp)),
      weightedCOP: 0,
      totalHours: 0,
      methodBreakdown: {},
      qualityScore: 0,
      ambientTempAverage: 0,
      measurements: [],
    };
  }

  /**
   * Update daily summary with weighted calculations
   */
  private updateDailySummary(daily: DailyCOPSummary): void {
    const measurements = daily.measurements.filter((m) => m.runtimeHours !== 0);
    daily.totalHours = measurements.length; // One measurement per UTC hour
    daily.methodBreakdown = {};
    for (const { method } of measurements) {
      daily.methodBreakdown[method] = (daily.methodBreakdown[method] || 0) + 1;
    }
    if (measurements.length === 0) {
      daily.weightedCOP = 0;
      daily.qualityScore = 0;
      return;
    }

    // Weighted by quality and compressor time, as an hour can hold only the end of a run
    let totalWeightedCOP = 0;
    let totalWeight = 0;

    for (const measurement of measurements) {
      const weight = (DeviceConstants.SCOP_METHOD_WEIGHTS[measurement.method] || 0.1) * (measurement.runtimeHours ?? 1);
      totalWeightedCOP += measurement.cop * weight;
      totalWeight += weight;
    }

    daily.weightedCOP = totalWeight > 0 ? totalWeightedCOP / totalWeight : 0;

    // Calculate quality score (0-1)
    const highQualityMethods = ['direct_thermal', 'power_module', 'refrigerant_circuit', 'carnot_estimation'];
    const highQualityHours = measurements.filter((m) => highQualityMethods.includes(m.method)).length;
    daily.qualityScore = highQualityHours / daily.totalHours;

    // Calculate average ambient temperature
    daily.ambientTempAverage = measurements.reduce((sum, m) => sum + m.ambientTemperature, 0) / measurements.length;
  }

  /**
   * Map daily data to EN 14825 temperature bins
   */
  private mapToTemperatureBins(seasonalData: DailyCOPSummary[]) {
    const bins = DeviceConstants.SCOP_TEMPERATURE_BINS.map((bin) => ({
      ...bin,
      hours: 0,
      weightedCOP: 0,
      totalWeight: 0,
    }));

    // Map daily data to closest temperature bins
    for (const daily of seasonalData) {
      const closestBinIndex = this.findClosestTemperatureBin(daily.ambientTempAverage);
      const bin = bins[closestBinIndex];

      bin.hours += daily.totalHours;
      bin.weightedCOP += daily.weightedCOP * daily.totalHours * daily.qualityScore;
      bin.totalWeight += daily.totalHours * daily.qualityScore;
    }

    // Finalize weighted COPs
    for (const bin of bins) {
      if (bin.totalWeight > 0) {
        bin.weightedCOP /= bin.totalWeight;
      } else {
        // Use estimated COP for empty bins
        bin.weightedCOP = this.estimateCOPForTemperature(bin.temp);
      }
    }

    return bins.map((bin) => ({
      temp: bin.temp,
      hours: bin.hours,
      weightedCOP: bin.weightedCOP,
      binName: bin.bin_name,
    }));
  }

  /**
   * Calculate weighted SCOP using EN 14825 methodology
   */
  private calculateWeightedSCOP(temperatureBins: TemperatureBin[]): number {
    let totalWeightedEfficiency = 0;
    let totalHours = 0;

    for (const bin of temperatureBins) {
      // Use EN 14825 load ratios for weighting
      const standardBin = DeviceConstants.SCOP_TEMPERATURE_BINS.find((std) => std.temp === bin.temp);
      const loadRatio = standardBin?.load_ratio || 0.5;

      totalWeightedEfficiency += bin.weightedCOP * bin.hours * loadRatio;
      totalHours += bin.hours * loadRatio;
    }

    return totalHours > 0 ? totalWeightedEfficiency / totalHours : 0;
  }

  /**
   * Calculate quality metrics for confidence determination
   */
  private calculateQualityMetrics(seasonalData: DailyCOPSummary[]) {
    const totalHours = seasonalData.reduce((sum, day) => sum + day.totalHours, 0);
    let highQualityHours = 0;
    let method3Hours = 0;
    let totalQualityScore = 0;

    for (const daily of seasonalData) {
      highQualityHours += daily.totalHours * daily.qualityScore;
      method3Hours += daily.methodBreakdown.temperature_difference || 0;
      totalQualityScore += daily.qualityScore * daily.totalHours;
    }

    const method3Contribution = totalHours > 0 ? method3Hours / totalHours : 0;
    const overallQualityScore = totalHours > 0 ? totalQualityScore / totalHours : 0;

    return {
      highQualityHours,
      method3Contribution,
      overallQualityScore,
    };
  }

  /**
   * Determine confidence level based on data quality
   */
  private determineConfidence(qualityMetrics: QualityMetrics, totalHours: number): 'high' | 'medium' | 'low' {
    const { overallQualityScore, method3Contribution } = qualityMetrics;

    if (totalHours < DeviceConstants.SCOP_QUALITY_REQUIREMENTS.HIGH_QUALITY_HOURS_MIN) {
      return 'low';
    }

    if (method3Contribution > DeviceConstants.SCOP_QUALITY_REQUIREMENTS.METHOD3_MAX_CONTRIBUTION) {
      return 'low'; // Too much reliance on inaccurate Method 3
    }

    if (overallQualityScore >= DeviceConstants.SCOP_QUALITY_REQUIREMENTS.HIGH_CONFIDENCE_THRESHOLD) {
      return 'high';
    }

    if (overallQualityScore >= DeviceConstants.SCOP_QUALITY_REQUIREMENTS.MEDIUM_CONFIDENCE_THRESHOLD) {
      return 'medium';
    }

    return 'low';
  }

  /**
   * Calculate method contribution percentages
   */
  private calculateMethodContribution(seasonalData: DailyCOPSummary[]): Record<string, number> {
    const totalHours = seasonalData.reduce((sum, day) => sum + day.totalHours, 0);
    const methodTotals: Record<string, number> = {};

    for (const daily of seasonalData) {
      for (const [method, hours] of Object.entries(daily.methodBreakdown)) {
        methodTotals[method] = (methodTotals[method] || 0) + hours;
      }
    }

    // Convert to percentages
    const contribution: Record<string, number> = {};
    for (const [method, hours] of Object.entries(methodTotals)) {
      contribution[method] = totalHours > 0 ? (hours / totalHours) * 100 : 0;
    }

    return contribution;
  }

  /**
   * Utility methods
   */
  private isInHeatingSeason(timestamp: number): boolean {
    const date = new Date(timestamp);
    const dayOfYear = this.getDayOfYear(date);

    return dayOfYear >= DeviceConstants.SCOP_SEASON_START_DAY
           || dayOfYear <= DeviceConstants.SCOP_SEASON_END_DAY;
  }

  private getDayOfYear(date: Date): number {
    const start = new Date(date.getFullYear(), 0, 0);
    const diff = date.getTime() - start.getTime();
    return Math.floor(diff / (1000 * 60 * 60 * 24));
  }

  private getDateString(timestamp: number): string {
    return new Date(timestamp).toISOString().split('T')[0];
  }

  /** UTC hour of a timestamp, e.g. 2026-12-07T14 */
  private getHourKey(timestamp: number): string {
    return new Date(timestamp).toISOString().slice(0, 13);
  }

  private getCurrentSeasonData(): DailyCOPSummary[] {
    const currentSeason: DailyCOPSummary[] = [];

    for (const [date, daily] of this.dailyData.entries()) {
      if (daily.totalHours === 0) continue;
      const dateObj = new Date(date);
      const year = dateObj.getFullYear();

      // Include data from current heating season
      if (year === this.currentSeasonStart || year === this.currentSeasonStart + 1) {
        currentSeason.push(daily);
      }
    }

    return currentSeason;
  }

  private findClosestTemperatureBin(temperature: number): number {
    let closestIndex = 0;
    let minDiff = Math.abs(DeviceConstants.SCOP_TEMPERATURE_BINS[0].temp - temperature);

    for (let i = 1; i < DeviceConstants.SCOP_TEMPERATURE_BINS.length; i++) {
      const diff = Math.abs(DeviceConstants.SCOP_TEMPERATURE_BINS[i].temp - temperature);
      if (diff < minDiff) {
        minDiff = diff;
        closestIndex = i;
      }
    }

    return closestIndex;
  }

  private estimateCOPForTemperature(ambientTemp: number): number {
    // Simple linear estimation based on ambient temperature
    // Higher ambient temp = higher COP (less temperature lift required)
    if (ambientTemp >= 10) {
      return 4.0; // Good conditions
    } if (ambientTemp >= 0) {
      return 3.0 + (ambientTemp / 10); // 3.0-4.0 range
    } if (ambientTemp >= -10) {
      return 2.5 + ((ambientTemp + 10) / 10) * 0.5; // 2.5-3.0 range
    }
    return 2.0; // Very cold conditions

  }

  private calculateSeasonalCoverage(seasonalData: DailyCOPSummary[]): number {
    if (seasonalData.length === 0) return 0;

    // Heating season is approximately 165 days (Oct 1 - May 15)
    const maxSeasonDays = 165;
    const actualDays = seasonalData.length;

    return Math.min(actualDays / maxSeasonDays, 1.0);
  }

  private formatDataQualityDescription(qualityMetrics: QualityMetrics, totalHours: number): string {
    const { overallQualityScore, method3Contribution } = qualityMetrics;

    const minHours = DeviceConstants.SCOP_QUALITY_REQUIREMENTS.HIGH_QUALITY_HOURS_MIN;
    if (totalHours < minHours) {
      return `Insufficient data - ${totalHours} of ${minHours} hours with measurements`;
    }

    if (method3Contribution > 0.5) {
      return `Low quality - ${Math.round(method3Contribution * 100)}% from inaccurate temperature method`;
    }

    if (overallQualityScore >= 0.8) {
      return `High quality - ${Math.round(overallQualityScore * 100)}% reliable methods`;
    }

    if (overallQualityScore >= 0.5) {
      return `Medium quality - ${Math.round(overallQualityScore * 100)}% reliable methods`;
    }

    return `Low quality - ${Math.round(overallQualityScore * 100)}% reliable methods`;
  }

  private cleanupOldSeasonalData(): void {
    const cutoffDate = new Date();
    cutoffDate.setFullYear(cutoffDate.getFullYear() - DeviceConstants.SCOP_DATA_LIMITS.MAX_SEASONAL_HISTORY);

    for (const [date] of this.dailyData.entries()) {
      if (new Date(date) < cutoffDate) {
        this.dailyData.delete(date);
      }
    }
  }

  /**
   * Get current SCOP data for debugging/diagnostics
   */
  public getSeasonalSummary() {
    const currentData = this.getCurrentSeasonData();
    const totalHours = currentData.reduce((sum, day) => sum + day.totalHours, 0);
    const avgQuality = currentData.reduce((sum, day) => sum + day.qualityScore, 0) / currentData.length;

    return {
      seasonStart: this.currentSeasonStart,
      daysWithData: currentData.length,
      totalHours,
      avgQualityScore: avgQuality || 0,
      currentSCOP: this.calculateSCOP(),
    };
  }

  /**
   * Export seasonal data for persistence (v1.0.31+)
   * Converts Map to serializable array format for storage
   */
  public exportData(): {
    dailyData: Array<[string, DailyCOPSummary]>;
    currentSeasonStart: number;
    } {
    return {
      dailyData: Array.from(this.dailyData.entries()),
      currentSeasonStart: this.currentSeasonStart,
    };
  }

  /**
   * Import seasonal data from persistent storage (v1.0.31+)
   * Restores Map from serialized array format
   */
  public importData(data: {
    dailyData?: Array<[string, DailyCOPSummary]>;
    currentSeasonStart?: number;
  }): void {
    if (data.dailyData && Array.isArray(data.dailyData)) {
      this.dailyData = new Map(data.dailyData);
      this.homey.log(`SCOPCalculator: Imported ${this.dailyData.size} daily summaries from storage`);
      this.regroupToHourlyMeasurements();
    }

    if (typeof data.currentSeasonStart === 'number') {
      this.currentSeasonStart = data.currentSeasonStart;
      this.homey.log(`SCOPCalculator: Restored season start year: ${this.currentSeasonStart}`);
    }
  }

  /**
   * Rebuild the stored daily summaries with one measurement per UTC hour (the first one).
   * Older data could count a measurement every 30 seconds as an hour. Running this again on
   * already regrouped data gives the same totals.
   */
  private regroupToHourlyMeasurements(): void {
    let hoursBefore = 0;
    let hoursAfter = 0;

    for (const daily of this.dailyData.values()) {
      if (!Array.isArray(daily.measurements)) continue;
      hoursBefore += daily.totalHours;

      const byHour = new Map<string, COPMeasurement>();
      const sorted = [...daily.measurements].sort((a, b) => a.timestamp - b.timestamp);
      for (const measurement of sorted) {
        const hourKey = this.getHourKey(measurement.timestamp);
        if (!byHour.has(hourKey)) byHour.set(hourKey, measurement);
      }

      daily.measurements = Array.from(byHour.values());
      this.updateDailySummary(daily);
      hoursAfter += daily.totalHours;
    }

    if (hoursBefore !== hoursAfter) {
      this.homey.log(`SCOPCalculator: Regrouped stored data to one measurement per UTC hour (${hoursBefore} → ${hoursAfter} hours)`);
    }
  }

  /**
   * Cleanup method to release memory and prevent leaks
   * Clears all accumulated seasonal data and resets state
   */
  public destroy(): void {
    // Log Map size before clearing (v1.0.2 - diagnostics)
    const mapSize = this.dailyData.size;
    const estimatedMemoryMB = (mapSize * 7.5) / 1024; // ~7.5 KB per daily summary

    this.homey.log(`SCOPCalculator: Destroying service - clearing ${mapSize} daily summaries (~${estimatedMemoryMB.toFixed(1)} MB)`);

    // Clear the Map containing all daily COP summaries
    // This releases ~2.5 MB per device (330 days × 7.5 KB average)
    this.dailyData.clear();

    // Reset season tracking
    this.currentSeasonStart = 0;

    this.homey.log('SCOPCalculator: Service destroyed - memory released');
  }
}
