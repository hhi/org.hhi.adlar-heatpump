/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
/**
 * Connects CompressorCounters to a device: capabilities, store and starting values (v3.18.0), starts per 24 hours and
 * delivered heat (v3.19.0)
 *
 * All drivers use this class. The Modbus drivers pass the compressor state at every snapshot, Tuya at every
 * change and every 30 seconds.
 *
 * The starting values (what the heat pump had done before the app started counting) are device settings. They
 * are only added to the shown totals; the app's own count in the store stays separate, so a starting value can
 * be corrected at any time.
 *
 * @module lib/shared/compressor-tracker
 */

import { CompressorCounters, DEFAULT_MAX_GAP_MS } from './compressor-counters';

export const COMPRESSOR_STARTS_TOTAL = 'adlar_compressor_starts_total';
export const COMPRESSOR_HOURS_TOTAL = 'adlar_compressor_hours_total';
export const COMPRESSOR_STARTS_24H = 'adlar_compressor_starts_24h';
export const HEAT_TOTAL = 'adlar_heat_total';
export const COMPRESSOR_COUNTER_CAPABILITIES = [
  COMPRESSOR_STARTS_TOTAL, COMPRESSOR_STARTS_24H, COMPRESSOR_HOURS_TOTAL, HEAT_TOTAL,
] as const;

export const COMPRESSOR_STARTS_BEFORE = 'compressor_starts_before';
export const COMPRESSOR_HOURS_BEFORE = 'compressor_hours_before';

export const COMPRESSOR_COUNTERS_STORE_KEY = 'compressor_counters';

/**
 * At most this much running time is lost when Homey restarts without calling onUninit. The starts of the last
 * 24 hours also go down without a measurement, so the values are shown at the same time.
 */
const SAVE_INTERVAL_MS = 5 * 60 * 1000;
/** Homey saves the settings only after onSettings returns */
const SETTINGS_DEFER_DELAY_MS = 100;

export interface CompressorTrackerDevice {
  homey: {
    setInterval(callback: () => void, ms: number): NodeJS.Timeout;
    clearInterval(timer: NodeJS.Timeout): void;
    setTimeout(callback: () => void, ms: number): NodeJS.Timeout;
  };
  hasCapability(capability: string): boolean;
  setCapabilityValue(capability: string, value: unknown): Promise<void>;
  getSetting(key: string): unknown;
  getStoreValue(key: string): unknown;
  setStoreValue(key: string, value: unknown): Promise<void>;
}

export class CompressorTracker {
  private readonly device: CompressorTrackerDevice;
  private readonly onError: (message: string, error: unknown) => void;
  private counters = new CompressorCounters();
  private saveInterval: NodeJS.Timeout | null = null;
  private unsaved = false;
  private readonly shown = new Map<string, number | null>();

  constructor(device: CompressorTrackerDevice, onError: (message: string, error: unknown) => void) {
    this.device = device;
    this.onError = onError;
  }

  start(): void {
    if (this.saveInterval) return;
    this.counters = CompressorCounters.restore(this.device.getStoreValue(COMPRESSOR_COUNTERS_STORE_KEY));
    this.saveInterval = this.device.homey.setInterval(() => {
      this.show();
      this.save().catch(() => {});
    }, SAVE_INTERVAL_MS);
    this.show();
  }

  async stop(): Promise<void> {
    if (!this.saveInterval) return; // not started: do not overwrite the stored count
    this.device.homey.clearInterval(this.saveInterval);
    this.saveInterval = null;
    await this.save();
  }

  observe(compressorOn: boolean, defrosting: boolean, maxGapMs: number = DEFAULT_MAX_GAP_MS): void {
    if (!this.saveInterval) return;
    const { starts, running } = this.counters;
    this.counters.observe(compressorOn, defrosting, Date.now(), maxGapMs);
    // Standing still changes nothing, so then there is nothing to save
    if (running || this.counters.running) this.unsaved = true;
    if (starts !== this.counters.starts || running !== this.counters.running) {
      this.unsaved = true;
      this.save().catch(() => {});
    }
    this.show();
  }

  /** The app's own count, without the starting values */
  get counts(): { starts: number; runtimeHours: number } {
    return { starts: this.counters.starts, runtimeHours: this.counters.runtimeHours };
  }

  /** Heat to the water since the previous measurement; negative while defrosting. */
  addHeat(heatWh: number): void {
    if (!this.saveInterval) return;
    this.counters.addHeat(heatWh);
    this.unsaved = true;
  }

  /** Call from onSettings: shows the new starting values as soon as Homey has saved them. */
  settingsChanged(changedKeys: string[]): void {
    if (!changedKeys.includes(COMPRESSOR_STARTS_BEFORE) && !changedKeys.includes(COMPRESSOR_HOURS_BEFORE)) return;
    this.device.homey.setTimeout(() => this.show(), SETTINGS_DEFER_DELAY_MS);
  }

  private show(): void {
    if (!this.saveInterval) return;
    const hours = this.counters.runtimeHours + this.startingValue(COMPRESSOR_HOURS_BEFORE);
    this.showValue(COMPRESSOR_STARTS_TOTAL, this.counters.starts + Math.trunc(this.startingValue(COMPRESSOR_STARTS_BEFORE)));
    this.showValue(COMPRESSOR_STARTS_24H, this.counters.starts24h());
    this.showValue(COMPRESSOR_HOURS_TOTAL, Math.round(hours * 10) / 10);
    const heat = this.counters.heatKwh;
    this.showValue(HEAT_TOTAL, heat === null ? null : Math.round(heat * 10) / 10);
  }

  private showValue(capability: string, value: number | null): void {
    if (this.shown.get(capability) === value || !this.device.hasCapability(capability)) return;
    this.shown.set(capability, value);
    this.device.setCapabilityValue(capability, value).catch((error: unknown) => {
      this.shown.delete(capability); // try again at the next measurement
      this.onError(`Failed to update ${capability}:`, error);
    });
  }

  private startingValue(setting: string): number {
    const value = this.device.getSetting(setting);
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  }

  private async save(): Promise<void> {
    if (!this.unsaved) return;
    this.unsaved = false;
    try {
      await this.device.setStoreValue(COMPRESSOR_COUNTERS_STORE_KEY, this.counters.export());
    } catch (error) {
      this.unsaved = true;
      this.onError('Failed to save the compressor counters:', error);
    }
  }
}
