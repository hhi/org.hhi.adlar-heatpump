/**
 * COP Optimizer - Component 4 of Adaptive Control System
 *
 * Optimizes Coefficient of Performance (COP) by learning the relationship
 * between outdoor temperature, supply temperature, and actual COP achieved.
 *
 * Strategy:
 * - Combine the measurements of one compressor run into one COP (heat divided by electricity)
 * - Group the runs by outdoor temperature and by the set water temperature
 * - Find the set temperature with the best COP for each outdoor temperature
 * - Recommend a lower set temperature when that was more efficient, never a higher one
 *
 * v3.19.2: whole runs instead of single measurements. The COP is low during the first minutes of a
 * run, when the water is still cool, so single measurements made a high temperature look efficient.
 * The runs are grouped by the set temperature, because that is what the advice changes; the measured
 * supply temperature rises several degrees above it.
 *
 * Uses existing Adlar capabilities:
 * - adlar_cop (real-time COP)
 * - adlar_cop_daily (24-hour average)
 * - adlar_cop_weekly (7-day average)
 * - adlar_cop_monthly (30-day average)
 * - adlar_scop (seasonal COP per EN 14825)
 *
 * @version 1.4.0
 * @since 1.4.0
 */

export interface COPDataPoint {
  timestamp: number;
  outdoorTemp: number;
  setpoint: number; // Set water temperature, the value the advice changes
  supplyTemp?: number | null; // Measured; recognizes a hot water run
  cop: number;
  electricPower?: number | null; // W; weighs the measurement within the run
}

/** One compressor run, or a part of a run that lasts longer than MAX_RUN_MINUTES */
export interface COPRun {
  timestamp: number; // End of the run
  outdoorTemp: number;
  setpoint: number;
  cop: number;
  minutes: number;
}

interface OpenRun {
  start: number;
  last: number;
  count: number;
  outdoorSum: number;
  setpointSum: number;
  supplySum: number;
  supplyCount: number;
  heat: number;
  electricity: number;
  weighed: boolean; // Every measurement so far had an electric power
  copSum: number;
  complete: boolean; // The start was seen: standstill, or the end of the previous part, just before it
}

export interface COPOptimizerConfig {
  minAcceptableCOP: number; // 2.5
  targetCOP: number; // 3.5
  strategy: 'conservative' | 'balanced' | 'aggressive';
  minSupplyTemp: number; // 25°C
  maxSupplyTemp: number; // 55°C
  historySize: number; // Number of runs
  logger?: (msg: string, ...args: unknown[]) => void;
  onDiagnosticsUpdate?: (diagnosticsJson: string) => Promise<void>; // v2.6.1: callback for diagnostics capability
}

export interface COPAction {
  action: 'increase' | 'decrease' | 'maintain';
  magnitude: number; // °C adjustment to supply temp
  priority: 'low' | 'medium-low' | 'medium' | 'medium-high' | 'high';
  reason: string;
  currentCOP: number;
  targetCOP: number;
}

/**
 * COP Optimizer
 *
 * Learns optimal supply temperature settings for different outdoor temperatures
 * to maximize heat pump efficiency.
 */
export class COPOptimizer {
  private config: COPOptimizerConfig;
  /** Shorter runs say little: the start weighs too heavily */
  static readonly MIN_RUN_MINUTES = 20;
  /** A longer run counts as several, so continuous operation is learned from as well */
  static readonly MAX_RUN_MINUTES = 4 * 60;
  /** With a longer gap between two measurements the run is incomplete and does not count */
  static readonly MAX_GAP_MINUTES = 16;
  /** Water this far above the set temperature is hot water, not heating */
  static readonly HOT_WATER_MARGIN = 10;
  /** Runs needed per outdoor temperature, and per set temperature, before they count */
  static readonly MIN_RUNS = 5;
  static readonly MEDIUM_CONFIDENCE_RUNS = 10;
  static readonly HIGH_CONFIDENCE_RUNS = 20;

  private history: COPRun[] = [];
  private openRun: OpenRun | null = null;
  /** Last moment at which the compressor was seen, running or standing still */
  private lastSeen: number | null = null;
  private logger: (msg: string, ...args: unknown[]) => void;

  // Optimal settings lookup: outdoor temp → optimal supply temp
  private optimalSettings: Map<number, number> = new Map();

  constructor(config: COPOptimizerConfig) {
    this.config = config;
    this.logger = config.logger || (() => { });
  }

  /**
   * Add a measurement of a running compressor to the current run.
   * @returns true when this completed a run (a part of a long run), so the caller knows to store the state
   */
  public addMeasurement(dataPoint: COPDataPoint): boolean {
    const {
      timestamp, outdoorTemp, setpoint, cop,
    } = dataPoint;
    if (![timestamp, outdoorTemp, setpoint, cop].every(Number.isFinite) || cop <= 0) return false;

    let run = this.openRun;
    if (run && (timestamp <= run.last || timestamp - run.last > COPOptimizer.MAX_GAP_MINUTES * 60000)) {
      this.logger('COPOptimizer: Gap in the measurements — run not used');
      run = null;
    }
    const complete = this.lastSeen !== null && timestamp > this.lastSeen
      && timestamp - this.lastSeen <= COPOptimizer.MAX_GAP_MINUTES * 60000;
    this.lastSeen = timestamp;
    if (!run) {
      run = {
        start: timestamp,
        last: timestamp,
        count: 0,
        outdoorSum: 0,
        setpointSum: 0,
        supplySum: 0,
        supplyCount: 0,
        heat: 0,
        electricity: 0,
        weighed: true,
        copSum: 0,
        complete,
      };
      this.openRun = run;
    }

    const power = dataPoint.electricPower;
    if (typeof power === 'number' && Number.isFinite(power) && power > 0) {
      run.heat += cop * power;
      run.electricity += power;
    } else {
      run.weighed = false;
    }
    run.copSum += cop;
    run.outdoorSum += outdoorTemp;
    run.setpointSum += setpoint;
    if (typeof dataPoint.supplyTemp === 'number' && Number.isFinite(dataPoint.supplyTemp)) {
      run.supplySum += dataPoint.supplyTemp;
      run.supplyCount++;
    }
    run.count++;
    run.last = timestamp;

    return timestamp - run.start >= COPOptimizer.MAX_RUN_MINUTES * 60000 ? this.closeRun() : false;
  }

  /**
   * The compressor stands still: the current run is complete.
   * @returns true when the run counts, so the caller knows to store the state
   */
  public compressorStopped(timestamp: number): boolean {
    this.lastSeen = timestamp;
    const run = this.openRun;
    if (!run) return false;
    if (timestamp - run.last > COPOptimizer.MAX_GAP_MINUTES * 60000) {
      this.logger('COPOptimizer: Gap in the measurements — run not used');
      this.openRun = null;
      return false;
    }
    return this.closeRun();
  }

  private closeRun(): boolean {
    const run = this.openRun;
    this.openRun = null;
    if (!run || !run.complete) return false;
    const minutes = (run.last - run.start) / 60000;
    if (minutes < COPOptimizer.MIN_RUN_MINUTES) return false;
    if (run.supplyCount > 0
      && run.supplySum / run.supplyCount - run.setpointSum / run.count > COPOptimizer.HOT_WATER_MARGIN) {
      this.logger('COPOptimizer: Hot water run — not used');
      return false;
    }

    const round = (value: number, factor: number) => Math.round(value * factor) / factor;
    this.history.push({
      timestamp: run.last,
      outdoorTemp: round(run.outdoorSum / run.count, 10),
      setpoint: round(run.setpointSum / run.count, 10),
      cop: round(run.weighed ? run.heat / run.electricity : run.copSum / run.count, 1000),
      minutes: Math.round(minutes),
    });
    while (this.history.length > this.config.historySize) this.history.shift();

    this.updateOptimalSettings();
    this.logger(`COPOptimizer: Run ${this.history.length} added`, this.history[this.history.length - 1]);

    // v2.6.1: show the learning status in the diagnostics capability
    this.updateDiagnosticsCapability().catch((error) => {
      this.logger(`COPOptimizer: Failed to update diagnostics capability: ${error}`);
    });
    return true;
  }

  /**
   * Update cop_optimizer_diagnostics capability with current diagnostic data (v2.6.1)
   */
  private async updateDiagnosticsCapability(): Promise<void> {
    if (!this.config.onDiagnosticsUpdate) {
      return;
    }

    const diagnostics = this.getDiagnostics();
    const diagnosticsJson = JSON.stringify({
      samples: diagnostics.samplesCollected,
      capacity: diagnostics.historyCapacity,
      fillPercent: diagnostics.fillPercentage,
      bucketsLearned: diagnostics.bucketsLearned,
      buckets: diagnostics.bucketDetails.map((b) => ({
        temp: b.outdoorTemp,
        optimal: b.optimalSupplyTemp,
        count: b.sampleCount,
        conf: b.confidence,
      })),
      config: diagnostics.configuration,
      timestamp: new Date().toISOString(),
    });

    await this.config.onDiagnosticsUpdate(diagnosticsJson);
    this.logger('COPOptimizer: 📊 Diagnostics capability updated');
  }

  /**
   * Find the set temperature with the best COP for each outdoor temperature (steps of 2 °C).
   *
   * Both the outdoor temperature and the set temperature need MIN_RUNS runs, so one outlier decides nothing.
   */
  private updateOptimalSettings(): void {
    this.optimalSettings.clear();
    this.groupRuns((run) => run.outdoorTemp, this.history).forEach((runs, outdoorTemp) => {
      let bestSetpoint: number | null = null;
      let bestCOP = 0;
      this.groupRuns((run) => run.setpoint, runs).forEach((sameSetpoint, setpoint) => {
        const average = COPOptimizer.averageCop(sameSetpoint);
        if (average > bestCOP) {
          bestCOP = average;
          bestSetpoint = setpoint;
        }
      });
      if (bestSetpoint !== null) this.optimalSettings.set(outdoorTemp, bestSetpoint);
    });
  }

  /** Runs per step of 2 °C of the given temperature; groups with fewer than MIN_RUNS runs are left out */
  private groupRuns(temperature: (run: COPRun) => number, runs: COPRun[]): Map<number, COPRun[]> {
    const groups = new Map<number, COPRun[]>();
    runs.forEach((run) => {
      const bucket = Math.round(temperature(run) / 2) * 2;
      const group = groups.get(bucket);
      if (group) group.push(run);
      else groups.set(bucket, [run]);
    });
    return new Map(Array.from(groups).filter(([, group]) => group.length >= COPOptimizer.MIN_RUNS));
  }

  private static averageCop(runs: COPRun[]): number {
    return runs.reduce((sum, run) => sum + run.cop, 0) / runs.length;
  }

  /**
   * Calculate recommended action based on current COP performance
   */
  public calculateAction(
    currentCOP: number,
    dailyCOP: number,
    outdoorTemp: number,
    currentSupplyTemp: number,
  ): COPAction {
    // Check if COP is below minimum acceptable
    if (currentCOP < this.config.minAcceptableCOP) {
      // COP too low - try to improve
      const optimalSupply = this.getOptimalSupplyTemp(outdoorTemp);

      if (optimalSupply && currentSupplyTemp - optimalSupply > 2) {
        // Earlier runs with a lower temperature were more efficient
        const adjustment = this.calculateAdjustment(currentSupplyTemp, optimalSupply, this.config.strategy);

        return {
          action: 'decrease',
          magnitude: Math.abs(adjustment),
          priority: 'high',
          reason:
            `COP ${currentCOP.toFixed(1)} below minimum ${this.config.minAcceptableCOP}. `
            + `Historical optimal at ${outdoorTemp}°C is ${optimalSupply}°C supply`,
          currentCOP,
          targetCOP: this.config.targetCOP,
        };
      }

      // No historical data, use heuristic: lower supply = higher COP
      const adjustment = this.config.strategy === 'aggressive' ? -3 : -2;

      return {
        action: 'decrease',
        magnitude: Math.abs(adjustment),
        priority: 'high',
        reason: `COP ${currentCOP.toFixed(1)} below minimum. Reducing supply temp to improve efficiency`,
        currentCOP,
        targetCOP: this.config.targetCOP,
      };
    }

    // COP acceptable but check if we can do better
    if (currentCOP < this.config.targetCOP && dailyCOP < this.config.targetCOP) {
      // Calculate normalized position within medium zone (0 = at minimum, 1 = at target)
      const range = this.config.targetCOP - this.config.minAcceptableCOP;
      const position = (currentCOP - this.config.minAcceptableCOP) / range;

      // Determine sub-priority: closer to minimum = higher priority
      let subPriority: 'medium-high' | 'medium' | 'medium-low';
      if (position < 0.33) {
        subPriority = 'medium-high';
      } else if (position < 0.67) {
        subPriority = 'medium';
      } else {
        subPriority = 'medium-low';
      }

      const optimalSupply = this.getOptimalSupplyTemp(outdoorTemp);

      // Lower threshold for higher sub-priority (medium-high: 2°C, medium: 2.5°C, medium-low: 3°C)
      const thresholdMap: Record<'medium-high' | 'medium' | 'medium-low', number> = {
        'medium-high': 2,
        medium: 2.5,
        'medium-low': 3,
      };
      const threshold = thresholdMap[subPriority];

      // v3.19.2: only downwards; a higher temperature costs efficiency and is up to the room control
      if (optimalSupply && currentSupplyTemp - optimalSupply > threshold) {
        const adjustment = this.calculateAdjustment(currentSupplyTemp, optimalSupply, this.config.strategy);

        return {
          action: 'decrease',
          magnitude: Math.abs(adjustment),
          priority: subPriority,
          reason:
            `COP ${currentCOP.toFixed(1)} below target ${this.config.targetCOP} (priority: ${subPriority}). `
            + 'Optimizing toward historical best',
          currentCOP,
          targetCOP: this.config.targetCOP,
        };
      }
    }

    // COP is good - maintain
    return {
      action: 'maintain',
      magnitude: 0,
      priority: 'low',
      reason: `COP ${currentCOP.toFixed(1)} is acceptable (target: ${this.config.targetCOP})`,
      currentCOP,
      targetCOP: this.config.targetCOP,
    };
  }

  /**
   * Get optimal supply temperature for given outdoor temperature
   */
  private getOptimalSupplyTemp(outdoorTemp: number): number | null {
    const bucket = Math.round(outdoorTemp / 2) * 2;
    return this.optimalSettings.get(bucket) || null;
  }

  /**
   * Calculate adjustment magnitude based on strategy
   */
  private calculateAdjustment(current: number, optimal: number, strategy: string): number {
    const diff = optimal - current;

    switch (strategy) {
      case 'conservative':
        return Math.sign(diff) * Math.min(Math.abs(diff), 1);
      case 'balanced':
        return Math.sign(diff) * Math.min(Math.abs(diff), 2);
      case 'aggressive':
        return Math.sign(diff) * Math.min(Math.abs(diff), 3);
      default:
        return Math.sign(diff) * Math.min(Math.abs(diff), 2);
    }
  }

  /**
   * Get the learned runs
   */
  public getHistory(): COPRun[] {
    return this.history;
  }

  /**
   * Get optimal settings map
   */
  public getOptimalSettings(): Map<number, number> {
    return this.optimalSettings;
  }

  /**
   * Estimate COP at a given outdoor temperature using learned data.
   *
   * Three-layer lookup strategy:
   * 1. Exact bucket match (2°C buckets, ≥5 runs)
   * 2. Linear interpolation between two nearest known buckets
   * 3. Linear extrapolation from the two nearest edge buckets
   *
   * Returns null if fewer than 2 learned buckets exist (insufficient data).
   *
   * @param outdoorTemp - Outdoor temperature to estimate COP for
   * @returns Estimated COP or null if not enough learned data
   */
  public getEstimatedCopAtTemp(outdoorTemp: number): number | null {
    // Build average COP per bucket from history
    const bucketCop = this.getAverageCopPerBucket();
    if (bucketCop.size === 0) return null;

    const queryBucket = Math.round(outdoorTemp / 2) * 2;

    // Layer 1: Exact bucket match
    if (bucketCop.has(queryBucket)) {
      return bucketCop.get(queryBucket)!;
    }

    // Sort known buckets for interpolation/extrapolation
    const sortedBuckets = Array.from(bucketCop.entries())
      .sort((a, b) => a[0] - b[0]);

    if (sortedBuckets.length < 2) {
      // Only one bucket: return its COP as best guess
      return sortedBuckets[0][1];
    }

    // Layer 2: Interpolation — find two buckets that surround the query
    let lower: [number, number] | null = null;
    let upper: [number, number] | null = null;

    for (const entry of sortedBuckets) {
      if (entry[0] <= queryBucket) lower = entry;
      if (entry[0] >= queryBucket && !upper) upper = entry;
    }

    if (lower && upper && lower[0] !== upper[0]) {
      // Linear interpolation between two surrounding buckets
      const fraction = (outdoorTemp - lower[0]) / (upper[0] - lower[0]);
      return lower[1] + fraction * (upper[1] - lower[1]);
    }

    // Layer 3: Extrapolation — query is outside known range
    if (outdoorTemp < sortedBuckets[0][0]) {
      // Below lowest bucket: extrapolate from two lowest
      const [t1, cop1] = sortedBuckets[0];
      const [t2, cop2] = sortedBuckets[1];
      const slope = (cop2 - cop1) / (t2 - t1);
      return cop1 + slope * (outdoorTemp - t1);
    }

    // Above highest bucket: extrapolate from two highest
    const [tA, copA] = sortedBuckets[sortedBuckets.length - 2];
    const [tB, copB] = sortedBuckets[sortedBuckets.length - 1];
    const slope = (copB - copA) / (tB - tA);
    return copB + slope * (outdoorTemp - tB);
  }

  /**
   * Average COP of the runs per outdoor temperature (steps of 2 °C, at least MIN_RUNS runs)
   */
  private getAverageCopPerBucket(): Map<number, number> {
    const result = new Map<number, number>();
    this.groupRuns((run) => run.outdoorTemp, this.history)
      .forEach((runs, bucket) => result.set(bucket, COPOptimizer.averageCop(runs)));
    return result;
  }

  /**
   * Export state for persistence
   */
  public getState() {
    return {
      history: this.history,
      optimalSettings: Array.from(this.optimalSettings.entries()),
    };
  }

  /**
   * Restore state from persistence. Single measurements from before 3.19.2 are dropped: they cannot be
   * combined into runs, and what was learned from them is wrong.
   */
  public restoreState(state: { history?: unknown[]; optimalSettings?: unknown }): void {
    const stored = Array.isArray(state.history) ? state.history : [];
    this.history = stored.filter((entry): entry is COPRun => {
      const run = entry as Partial<COPRun> | null;
      return !!run && [run.timestamp, run.outdoorTemp, run.setpoint, run.cop, run.minutes].every(Number.isFinite)
        && (run.cop as number) > 0;
    }).slice(-this.config.historySize);
    this.openRun = null;
    this.lastSeen = null;
    this.updateOptimalSettings();
    this.logger(`COPOptimizer: Restored ${this.history.length} runs (${stored.length - this.history.length} old entries dropped)`);
  }

  /**
   * Get diagnostic statistics for monitoring and debugging
   *
   * Returns detailed statistics about the optimizer's learning status,
   * including sample counts, bucket distribution, and confidence levels.
   *
   * @returns Diagnostic statistics object
   */
  public getDiagnostics(): {
    samplesCollected: number;
    historyCapacity: number;
    fillPercentage: number;
    bucketsLearned: number;
    bucketDetails: Array<{
      outdoorTemp: number;
      optimalSupplyTemp: number;
      sampleCount: number;
      confidence: 'low' | 'medium' | 'high';
    }>;
    configuration: {
      minAcceptableCOP: number;
      targetCOP: number;
      strategy: string;
      tempRange: string;
    };
    } {
    // Calculate samples per bucket for confidence assessment
    const bucketSamples = new Map<number, number>();
    this.history.forEach((point) => {
      const bucket = Math.round(point.outdoorTemp / 2) * 2;
      bucketSamples.set(bucket, (bucketSamples.get(bucket) || 0) + 1);
    });

    // Build detailed bucket information
    const bucketDetails = Array.from(this.optimalSettings.entries())
      .map(([outdoorTemp, optimalSupply]) => {
        const sampleCount = bucketSamples.get(outdoorTemp) || 0;
        let confidence: 'low' | 'medium' | 'high';

        if (sampleCount < COPOptimizer.MEDIUM_CONFIDENCE_RUNS) {
          confidence = 'low';
        } else if (sampleCount < COPOptimizer.HIGH_CONFIDENCE_RUNS) {
          confidence = 'medium';
        } else {
          confidence = 'high';
        }

        return {
          outdoorTemp,
          optimalSupplyTemp: optimalSupply,
          sampleCount,
          confidence,
        };
      })
      .sort((a, b) => a.outdoorTemp - b.outdoorTemp); // Sort by outdoor temp

    return {
      samplesCollected: this.history.length,
      historyCapacity: this.config.historySize,
      fillPercentage: Math.round((this.history.length / this.config.historySize) * 100),
      bucketsLearned: this.optimalSettings.size,
      bucketDetails,
      configuration: {
        minAcceptableCOP: this.config.minAcceptableCOP,
        targetCOP: this.config.targetCOP,
        strategy: this.config.strategy,
        tempRange: `${this.config.minSupplyTemp}-${this.config.maxSupplyTemp}°C`,
      },
    };
  }

  /**
   * Log detailed diagnostic status (for flow action)
   *
   * Outputs comprehensive diagnostic information to logs for troubleshooting
   * and monitoring the COP optimizer's learning progress.
   */
  public logDiagnosticStatus(): void {
    const diag = this.getDiagnostics();

    this.logger('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    this.logger('🔍 COP Optimizer Diagnostic Report');
    this.logger('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    this.logger('');
    this.logger('📊 Data Collection Status:');
    this.logger(`  • Total runs: ${diag.samplesCollected}`);
    this.logger(`  • History capacity: ${diag.historyCapacity} runs`);
    this.logger(`  • Fill level: ${diag.fillPercentage}%`);
    this.logger('');
    this.logger('📈 Learning Status:');
    this.logger(`  • Outdoor temp buckets learned: ${diag.bucketsLearned}`);

    if (diag.bucketDetails.length === 0) {
      this.logger('  • ⚠️ No optimal settings learned yet (need at least 5 runs per outdoor temperature)');
    } else {
      const lowConf = diag.bucketDetails.filter((b) => b.confidence === 'low').length;
      const medConf = diag.bucketDetails.filter((b) => b.confidence === 'medium').length;
      const highConf = diag.bucketDetails.filter((b) => b.confidence === 'high').length;

      this.logger(`  • Low confidence buckets: ${lowConf} (5-9 runs)`);
      this.logger(`  • Medium confidence buckets: ${medConf} (10-19 runs)`);
      this.logger(`  • High confidence buckets: ${highConf} (20+ runs)`);
    }

    this.logger('');
    this.logger('🎯 Optimal Settings Learned:');

    if (diag.bucketDetails.length === 0) {
      this.logger('  • None yet - keep collecting data');
    } else {
      diag.bucketDetails.forEach((bucket) => {
        let confidenceSymbol: string;
        if (bucket.confidence === 'high') {
          confidenceSymbol = '✅';
        } else if (bucket.confidence === 'medium') {
          confidenceSymbol = '⚠️';
        } else {
          confidenceSymbol = '❌';
        }

        this.logger(
          `  • ${bucket.outdoorTemp}°C outdoor → ${bucket.optimalSupplyTemp}°C supply `
          + `(${bucket.sampleCount} runs) ${confidenceSymbol} ${bucket.confidence}`,
        );
      });
    }

    this.logger('');
    this.logger('⚙️ Configuration:');
    this.logger(`  • Min acceptable COP: ${diag.configuration.minAcceptableCOP}`);
    this.logger(`  • Target COP: ${diag.configuration.targetCOP}`);
    this.logger(`  • Strategy: ${diag.configuration.strategy}`);
    this.logger(`  • Temperature range: ${diag.configuration.tempRange}`);
    this.logger('');
    this.logger('💾 Persistence: State is saved after each run');
    this.logger('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  }

  /**
   * Destroy and release all memory (v2.0.1+)
   *
   * Called during device deletion to prevent memory leaks.
   * Clears the history array and optimal settings map.
   */
  public updateMinSupplyTemp(minTemp: number): void {
    this.config.minSupplyTemp = minTemp;
    this.logger(`COPOptimizer: minSupplyTemp updated to ${minTemp}°C`);
  }

  public updateMaxSupplyTemp(maxTemp: number): void {
    this.config.maxSupplyTemp = maxTemp;
    this.logger(`COPOptimizer: maxSupplyTemp updated to ${maxTemp}°C`);
  }

  public updateMinAcceptableCOP(value: number): void {
    this.config.minAcceptableCOP = value;
    this.logger(`COPOptimizer: minAcceptableCOP updated to ${value}`);
  }

  public updateTargetCOP(value: number): void {
    this.config.targetCOP = value;
    this.logger(`COPOptimizer: targetCOP updated to ${value}`);
  }

  public updateStrategy(strategy: COPOptimizerConfig['strategy']): void {
    this.config.strategy = strategy;
    this.logger(`COPOptimizer: strategy updated to ${strategy}`);
  }

  public destroy(): void {
    const historySize = this.history.length;
    const settingsSize = this.optimalSettings.size;

    this.history = [];
    this.openRun = null;
    this.optimalSettings.clear();

    this.logger(`COPOptimizer: Destroyed - released ${historySize} runs, ${settingsSize} optimal settings`);
  }
}
