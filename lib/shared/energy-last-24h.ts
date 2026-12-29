/**
 * Electricity used during the past 24 hours, from the readings of a running meter.
 *
 * The counter of today starts at zero every midnight, so an amount "per day" that is based on it
 * grows during the day. The past 24 hours always cover a whole day.
 *
 * @module lib/shared/energy-last-24h
 */

const MS_PER_HOUR = 3600 * 1000;

export interface MeterReading {
  at: number;
  kwh: number;
}

export class EnergyLast24h {
  static readonly WINDOW_HOURS = 24;
  /** Below this the known part of the day says too little about the whole day */
  static readonly MIN_HOURS = 6;

  private readings: MeterReading[] = [];

  /** Add a meter reading; one per hour is kept. Returns true when it was kept, so the caller can store the state. */
  add(at: number, kwh: number): boolean {
    if (!Number.isFinite(at) || !Number.isFinite(kwh)) return false;
    const last = this.readings[this.readings.length - 1];
    // A lower reading (meter reset) or a clock that went back: the old readings no longer fit
    if (last && (kwh < last.kwh || at < last.at)) this.readings = [];
    else if (last && at - last.at < MS_PER_HOUR) return false;

    this.readings.push({ at, kwh });
    // Keep one reading from before the window, to know the meter at its start
    const windowStart = at - EnergyLast24h.WINDOW_HOURS * MS_PER_HOUR;
    while (this.readings.length > 1 && this.readings[1].at <= windowStart) this.readings.shift();
    return true;
  }

  /**
   * Use during the 24 hours before now. With 6 to 24 hours of readings the known part is scaled to a
   * whole day; with less the result is null.
   */
  getKwh(now: number, kwhNow: number): number | null {
    const readings = this.readings.filter((r) => r.at < now && r.kwh <= kwhNow);
    if (readings.length === 0 || readings.length < this.readings.filter((r) => r.at < now).length) return null;

    const windowStart = now - EnergyLast24h.WINDOW_HOURS * MS_PER_HOUR;
    const first = readings[0];
    if (first.at > windowStart) {
      const hours = (now - first.at) / MS_PER_HOUR;
      if (hours < EnergyLast24h.MIN_HOURS) return null;
      return ((kwhNow - first.kwh) * EnergyLast24h.WINDOW_HOURS) / hours;
    }

    let before = first;
    let after: MeterReading = { at: now, kwh: kwhNow };
    for (const reading of readings) {
      if (reading.at <= windowStart) {
        before = reading;
      } else {
        after = reading;
        break;
      }
    }
    const atStart = before.kwh + (after.kwh - before.kwh) * ((windowStart - before.at) / (after.at - before.at));
    return kwhNow - atStart;
  }

  getState(): MeterReading[] {
    return this.readings.map((r) => ({ ...r }));
  }

  restoreState(raw: unknown): void {
    this.readings = [];
    if (!Array.isArray(raw)) return;
    this.readings = raw
      .filter((r): r is MeterReading => !!r && Number.isFinite(r.at) && Number.isFinite(r.kwh))
      .map((r) => ({ at: r.at, kwh: r.kwh }))
      .sort((a, b) => a.at - b.at);
  }
}
