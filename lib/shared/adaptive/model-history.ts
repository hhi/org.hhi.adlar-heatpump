/**
 * Model History (G19)
 *
 * Keeps the mean of the learned building model (C, UA, g, P_int) per clock hour for the past week.
 * The learned values follow a daily pattern, and they sway for days when something unknown heats or
 * cools the house: the heat loss of the same house can differ by a factor of three within a week.
 * The median over the week stays close to the real value, and is what the app shows and uses.
 * The learner itself continues with its own momentary values.
 *
 * @module lib/shared/adaptive/model-history
 */

export interface ModelParameters {
  /** Thermal mass (kWh/°C) */
  C: number;
  /** Heat loss coefficient (kW/°C) */
  UA: number;
  /** Internal heat gains (kW) */
  pInt: number;
  /** Solar gain factor; missing in hours that were stored before 3.19.2 */
  g?: number;
}

export interface HourlyModelEntry extends ModelParameters {
  /** Hour index: Math.floor(timestamp / 3 600 000) */
  hour: number;
}

export interface ModelHistoryState {
  hours: HourlyModelEntry[];
  current: (ModelParameters & { hour: number; count: number }) | null;
}

export interface MedianModel extends ModelParameters {
  /** Uncertainty of UA as a fraction: how much the values differ, relative to the number of days */
  uncertainty: number;
}

const MS_PER_HOUR = 3600 * 1000;

function isValidModel(m: unknown): m is ModelParameters {
  if (!m || typeof m !== 'object') return false;
  const { C, UA, pInt } = m as ModelParameters;
  return Number.isFinite(C) && C > 0 && Number.isFinite(UA) && UA > 0 && Number.isFinite(pInt);
}

function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

/** Value at the given fraction (0–1) of a sorted list, interpolated between two entries */
function quantile(sorted: number[], fraction: number): number {
  const position = (sorted.length - 1) * fraction;
  const below = Math.floor(position);
  const above = Math.min(below + 1, sorted.length - 1);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

export class ModelHistory {
  /** One week of hours */
  static readonly MAX_HOURS = 7 * 24;
  /** An hour counts with at least half of its twelve 5-minute samples */
  static readonly MIN_SAMPLES_PER_HOUR = 6;
  /** With fewer hours the median leans on one part of the day; the caller keeps the momentary model */
  static readonly MIN_HOURS = 18;

  private hours: HourlyModelEntry[] = [];
  private current: (ModelParameters & { hour: number; count: number }) | null = null;

  /**
   * Add the model after one accepted sample. Returns true when an hour was completed, so the
   * caller knows to persist. An invalid model is ignored.
   */
  addSample(timestampMs: number, model: ModelParameters): boolean {
    if (!Number.isFinite(timestampMs) || !isValidModel(model)) return false;
    const hour = Math.floor(timestampMs / MS_PER_HOUR);
    let completed = false;

    if (this.current && this.current.hour !== hour) {
      completed = this.closeCurrentHour();
    }
    if (!this.current) {
      this.current = {
        hour, C: 0, UA: 0, pInt: 0, g: 0, count: 0,
      };
    }
    this.current.C += model.C;
    this.current.UA += model.UA;
    this.current.pInt += model.pInt;
    this.current.g = this.current.g === undefined || !Number.isFinite(model.g)
      ? undefined : this.current.g + (model.g as number);
    this.current.count++;

    this.prune(hour);
    return completed;
  }

  /**
   * Median model over the completed hours of the past week, or null with fewer than MIN_HOURS hours.
   * The median of each parameter separately: one disturbed day hardly moves it.
   */
  getMedian(nowMs: number): MedianModel | null {
    const nowHour = Math.floor(nowMs / MS_PER_HOUR);
    const recent = this.hours.filter((h) => h.hour >= nowHour - ModelHistory.MAX_HOURS && h.hour <= nowHour);
    if (recent.length < ModelHistory.MIN_HOURS) return null;
    const sorted = (pick: (h: HourlyModelEntry) => number | undefined) => recent
      .map(pick)
      .filter((v): v is number => typeof v === 'number')
      .sort((a, b) => a - b);

    const heatLoss = sorted((h) => h.UA);
    const UA = quantile(heatLoss, 0.5);
    // Hours of the same day resemble each other, so the number of days counts and not the number of hours
    const days = recent.length / 24;
    const spread = (quantile(heatLoss, 0.9) - quantile(heatLoss, 0.1)) / 2 / UA;
    const solarGain = sorted((h) => h.g);
    return {
      C: quantile(sorted((h) => h.C), 0.5),
      UA,
      pInt: quantile(sorted((h) => h.pInt), 0.5),
      ...(solarGain.length >= ModelHistory.MIN_HOURS ? { g: quantile(solarGain, 0.5) } : {}),
      uncertainty: Math.min(1, spread / Math.sqrt(Math.max(1, days))),
    };
  }

  getHourCount(): number {
    return this.hours.length;
  }

  /** Forget everything: after a model reset the old hours describe another model */
  clear(): void {
    this.hours = [];
    this.current = null;
  }

  getState(): ModelHistoryState {
    return {
      hours: this.hours.map((h) => ({ ...h })),
      current: this.current ? { ...this.current } : null,
    };
  }

  /**
   * Restore persisted state. Invalid entries are dropped; returns false when nothing usable was found.
   */
  restoreState(raw: unknown): boolean {
    if (!raw || typeof raw !== 'object') return false;
    const state = raw as Partial<ModelHistoryState>;
    this.hours = Array.isArray(state.hours)
      ? state.hours
        .filter((h): h is HourlyModelEntry => isValidModel(h) && Number.isFinite((h as HourlyModelEntry).hour))
        .map((h) => ({
          hour: h.hour, C: h.C, UA: h.UA, pInt: h.pInt, ...(Number.isFinite(h.g) ? { g: h.g } : {}),
        }))
      : [];
    this.hours.sort((a, b) => a.hour - b.hour);
    const c = state.current;
    // The running hour holds sums; they are valid when their mean is a valid model
    this.current = c && Number.isFinite(c.hour) && Number.isFinite(c.count) && c.count > 0
      && isValidModel({ C: c.C / c.count, UA: c.UA / c.count, pInt: c.pInt / c.count })
      ? {
        hour: c.hour, C: c.C, UA: c.UA, pInt: c.pInt, g: Number.isFinite(c.g) ? c.g : undefined, count: c.count,
      }
      : null;
    return this.hours.length > 0 || this.current !== null;
  }

  private closeCurrentHour(): boolean {
    const c = this.current;
    this.current = null;
    if (!c || c.count < ModelHistory.MIN_SAMPLES_PER_HOUR) return false;
    // Rounded: a week of hours is written to the store every hour
    this.hours.push({
      hour: c.hour,
      C: round(c.C / c.count, 2),
      UA: round(c.UA / c.count, 4),
      pInt: round(c.pInt / c.count, 3),
      ...(c.g === undefined ? {} : { g: round(c.g / c.count, 3) }),
    });
    return true;
  }

  private prune(nowHour: number): void {
    const oldest = nowHour - ModelHistory.MAX_HOURS;
    if (this.hours.length > 0 && this.hours[0].hour < oldest) {
      this.hours = this.hours.filter((h) => h.hour >= oldest);
    }
  }
}
