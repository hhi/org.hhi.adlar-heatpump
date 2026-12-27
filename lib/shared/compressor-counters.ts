/**
 * Compressor starts, running time (v3.18.0) and delivered heat (v3.19.0)
 *
 * The heat pump does not report these counters, so they follow from the compressor state at every
 * measurement. The rules:
 * - a start counts only if the compressor stood still for at least MIN_STOP_MS, so one wrong measurement
 *   does not count;
 * - a short stop during defrosting (switching the four-way valve) does not end the run;
 * - a gap in the measurements (no connection, restart) does not count as running time. When the compressor
 *   runs before and after the gap, that is not a new start.
 *
 * The totals are plain data, so the device store can persist them across restarts.
 *
 * @module lib/shared/compressor-counters
 */

/* eslint-disable camelcase */
/** Stored form; the Python version of this app and the Home Assistant integration use the same names. */
export interface CompressorCountersData {
  version: 1;
  starts: number;
  runtime_ms: number;
  /** Starts in the last 24 hours */
  start_times: number[];
  /** Net heat to the water, defrosting is deducted; null: never measured */
  heat_wh: number | null;
  /** null: no measurement yet */
  running: boolean | null;
  /** Standstill that may not be the end of the run yet */
  stopped_at: number | null;
  defrost_at: number | null;
  seen_at: number | null;
}
/* eslint-enable camelcase */

export const MIN_STOP_MS = 60 * 1000;
/** The compressor does not stand still longer than this for defrosting */
export const MAX_DEFROST_STOP_MS = 10 * 60 * 1000;
export const DEFAULT_MAX_GAP_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const emptyData = (): CompressorCountersData => ({
  version: 1,
  starts: 0,
  runtime_ms: 0,
  start_times: [],
  heat_wh: null,
  running: null,
  stopped_at: null,
  defrost_at: null,
  seen_at: null,
});

const numberOrNull = (value: unknown): number | null => (
  typeof value === 'number' && Number.isFinite(value) ? value : null
);

export class CompressorCounters {
  private data: CompressorCountersData = emptyData();

  /** Restore from a stored value; invalid parts are dropped, the rest is kept. */
  static restore(raw: unknown): CompressorCounters {
    const counters = new CompressorCounters();
    if (typeof raw !== 'object' || raw === null) return counters;
    const stored = raw as Partial<Record<keyof CompressorCountersData, unknown>>;
    if (stored.version !== 1) return counters;

    counters.data.starts = Math.max(0, Math.trunc(numberOrNull(stored.starts) ?? 0));
    counters.data.runtime_ms = Math.max(0, numberOrNull(stored.runtime_ms) ?? 0);
    if (Array.isArray(stored.start_times)) {
      counters.data.start_times = stored.start_times.filter((time) => numberOrNull(time) !== null);
    }
    // The Home Assistant integration stores 0 as long as nothing was measured
    counters.data.heat_wh = numberOrNull(stored.heat_wh) || null;
    const seenAt = numberOrNull(stored.seen_at);
    if (typeof stored.running === 'boolean' && seenAt !== null) {
      counters.data.running = stored.running;
      counters.data.seen_at = seenAt;
      counters.data.stopped_at = numberOrNull(stored.stopped_at);
      counters.data.defrost_at = numberOrNull(stored.defrost_at);
    }
    return counters;
  }

  get starts(): number {
    return this.data.starts;
  }

  get runtimeHours(): number {
    return this.data.runtime_ms / 3_600_000;
  }

  /** Net delivered heat, or null when it was never measured. */
  get heatKwh(): number | null {
    return this.data.heat_wh === null ? null : this.data.heat_wh / 1000;
  }

  starts24h(now: number = Date.now()): number {
    return this.data.start_times.filter((time) => time > now - DAY_MS).length;
  }

  /** Heat to the water; negative while defrosting. */
  addHeat(heatWh: number): void {
    if (Number.isFinite(heatWh)) this.data.heat_wh = (this.data.heat_wh ?? 0) + heatWh;
  }

  /** Runs, or stands still too briefly to be sure that the run has ended. */
  get running(): boolean {
    return this.data.running === true;
  }

  /**
   * Process a measurement. The previous state applied until now, unless there is a gap of more than maxGapMs.
   */
  observe(compressorOn: boolean, defrosting: boolean, now: number = Date.now(), maxGapMs: number = DEFAULT_MAX_GAP_MS): void {
    const { data } = this;
    const elapsed = data.seen_at === null ? -1 : now - data.seen_at;
    data.seen_at = now;
    if (data.running && data.stopped_at === null && elapsed >= 0 && elapsed <= maxGapMs) {
      data.runtime_ms += elapsed;
    }
    if (defrosting) data.defrost_at = now;
    if (this.stopIsFinal(now)) {
      data.running = false;
      data.stopped_at = null;
    }

    if (!compressorOn) {
      if (data.running) data.stopped_at ??= now;
      else data.running = false;
      return;
    }
    // At the first measurement it is unknown when the compressor started, so that is not a start
    if (data.running === false) {
      data.starts += 1;
      data.start_times = [...data.start_times.filter((time) => time > now - DAY_MS), now];
    }
    data.running = true;
    data.stopped_at = null;
  }

  /** Data for persistence */
  export(): CompressorCountersData {
    return { ...this.data, start_times: [...this.data.start_times] };
  }

  private stopIsFinal(now: number): boolean {
    const { running, stopped_at: stoppedAt, defrost_at: defrostAt } = this.data;
    if (!running || stoppedAt === null) return false;
    if (now - stoppedAt >= MAX_DEFROST_STOP_MS) return true;
    return now - Math.max(stoppedAt, defrostAt ?? 0) >= MIN_STOP_MS;
  }
}
