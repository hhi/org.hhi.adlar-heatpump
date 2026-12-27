/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/**
 * Device whose frequently changing counters are written to the Homey store at most once a minute.
 *
 * Every setStoreValue costs processor time in proportion to the complete store of the device, not to the
 * value itself. The energy counters change with every power reading (nine values, at least every 10 seconds).
 * Together with the learned data in the same store that brought the app above the processor limit of Homey,
 * which then stops the app.
 *
 * Reading always gives the newest value. When Homey stops the app without calling onUninit, at most one
 * minute of these counters is lost.
 *
 * @module lib/shared/buffered-store-device
 */
import Homey from 'homey';

export const STORE_FLUSH_INTERVAL_MS = 60 * 1000;

/** Keys that change with every reading. All other keys are written immediately. */
export const BUFFERED_STORE_KEYS: ReadonlySet<string> = new Set([
  'cumulative_energy_kwh',
  'daily_consumption_kwh',
  'daily_cost_cache',
  'hourly_cost_cache',
  'energy_optimizer_state',
  'external_cumulative_energy_kwh',
  'external_daily_consumption_kwh',
  'last_energy_update',
  'last_external_energy_update',
  // Belongs to the daily counters: stored separately, a stop just after midnight would keep yesterday's total
  'energy_tracking_day',
  'external_solar_power',
  'external_solar_power_timestamp',
]);

type StoreValue = ReturnType<Homey.Device['getStoreValue']>;

export class BufferedStoreDevice extends Homey.Device {
  private readonly pendingStore = new Map<string, StoreValue>();
  private storeFlushTimer: NodeJS.Timeout | null = null;
  private storeFlush: Promise<void> | null = null;
  private storeClosed = false;

  getStoreValue(key: string): StoreValue {
    return this.pendingStore?.has(key) ? this.pendingStore.get(key) : super.getStoreValue(key);
  }

  async setStoreValue(key: string, value: StoreValue): Promise<void> {
    if (this.storeClosed || !BUFFERED_STORE_KEYS.has(key)) {
      await super.setStoreValue(key, value);
      return;
    }
    // Last in line, so the values are written in the order in which they were set
    this.pendingStore.delete(key);
    this.pendingStore.set(key, structuredClone(value));
    this.scheduleStoreFlush();
  }

  async unsetStoreValue(key: string): Promise<void> {
    this.pendingStore.delete(key);
    await super.unsetStoreValue(key);
  }

  /** Write what is waiting and write directly from now on; call this last in onUninit. */
  protected async closeStore(): Promise<void> {
    this.storeClosed = true;
    this.clearStoreFlushTimer();
    await this.storeFlush;
    await this.writePendingStore();
  }

  /** The device is deleted: nothing can be stored any more. */
  protected discardStore(): void {
    this.storeClosed = true;
    this.clearStoreFlushTimer();
    this.pendingStore.clear();
  }

  private clearStoreFlushTimer(): void {
    if (this.storeFlushTimer) this.homey.clearTimeout(this.storeFlushTimer);
    this.storeFlushTimer = null;
  }

  private scheduleStoreFlush(): void {
    if (this.storeClosed || this.storeFlushTimer || this.storeFlush) return;
    this.storeFlushTimer = this.homey.setTimeout(() => {
      this.storeFlushTimer = null;
      this.storeFlush = this.writePendingStore().finally(() => {
        this.storeFlush = null;
        // Values that arrived meanwhile, or could not be written
        if (this.pendingStore.size > 0) this.scheduleStoreFlush();
      });
    }, STORE_FLUSH_INTERVAL_MS);
  }

  private async writePendingStore(): Promise<void> {
    for (const [key, value] of [...this.pendingStore]) {
      try {
        await super.setStoreValue(key, value);
        // Keep a newer value that arrived while writing
        if (this.pendingStore.get(key) === value) this.pendingStore.delete(key);
      } catch (error) {
        this.error(`Failed to store ${key}:`, error);
      }
    }
  }
}
