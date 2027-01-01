/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
/**
 * Changed settings of the heat pump in the last 31 days, for the charts in live monitoring (v3.20.0, ADR-073)
 *
 * Keeps the current value of every setting and a list of changes: the time, the old and the new value and who changed
 * it. The value at an earlier moment follows from the change after it, so no separate snapshots are needed.
 *
 * - The time is the moment at which the app saw the change. With the app switched off, that is the first reading after.
 * - The file is next to the file with measured values, with a random name as well that must never be logged. A change is
 *   written at once, because Homey does not call onUninit for an update or a restart, but the file no more than once a
 *   minute: it is written as a whole.
 * - A file that can not be read is left alone. The app tries again every minute and then adds what happened meanwhile.
 * - Values are stored as the heat pump gives them.
 *
 * @module lib/shared/settings-history
 */
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { HISTORY_DIRECTORY, HISTORY_INTERVAL_MS, HistoryDevice } from './measurement-history';

export const SETTINGS_FILE_STORE_KEY = 'history_settings_file';
export const MAX_SETTING_CHANGES = 5000;
const KEEP_MS = 31 * 24 * 60 * 60 * 1000;
/** A setting that keeps changing gets no more than this number of lines per 5 minutes */
const MAX_PER_INTERVAL = 3;
const SAVE_INTERVAL_MS = 60_000;
const FORMAT_VERSION = 1;
/** Right after a start the clock of Homey may not be set yet */
const FIRST_VALID_TIME = Date.UTC(2026, 0, 1);
const FILE_NAME = /^[0-9a-f-]{36}\.json$/;

export interface SettingChange {
  time: number;
  address: number;
  /** Null: not known, because the app had not read this setting before it wrote it */
  from: number | null;
  to: number;
  origin: string;
}

export interface SettingValue {
  value: number;
  /** From this time on the changes are complete */
  since: number;
}

export interface SettingsRecord {
  values: Map<number, SettingValue>;
  /** In the order of time */
  changes: SettingChange[];
}

export interface SettingsDevice extends HistoryDevice {
  homey: {
    setInterval(callback: () => void, ms: number): NodeJS.Timeout;
    clearInterval(timer: NodeJS.Timeout): void;
  };
}

/** A value that was seen while the file could not be read yet */
interface Observation {
  time: number;
  address: number;
  value: number;
  origin: string;
  previous?: number;
}

type StoredChange = [time: number, address: number, from: number | null, to: number, origin: string];

interface StoredSettings {
  version: number;
  values: Array<[address: number, value: number, since: number]>;
  changes: StoredChange[];
}

const areNumbers = (...values: unknown[]): boolean => values.every((value) => Number.isFinite(value));

function decode(content: string): SettingsRecord | null {
  const stored = JSON.parse(content) as Partial<StoredSettings> | null;
  if (stored?.version !== FORMAT_VERSION || !Array.isArray(stored.values) || !Array.isArray(stored.changes)) return null;
  const valid = stored.values.every((item) => Array.isArray(item) && areNumbers(...item))
    && stored.changes.every((item) => Array.isArray(item) && areNumbers(item[0], item[1], item[2] ?? 0, item[3])
      && typeof item[4] === 'string');
  if (!valid) return null;
  return {
    values: new Map(stored.values.map(([address, value, since]) => [address, { value, since }])),
    changes: stored.changes.map(([time, address, from, to, origin]) => ({
      time, address, from, to, origin,
    })),
  };
}

export class SettingsHistory {
  private readonly device: SettingsDevice;
  private readonly warn: (message: string) => void;
  private active = false;
  /** Null until the file has been read, or turned out not to exist yet */
  private fileName: string | null = null;
  private waiting: Observation[] = [];
  private values: SettingsRecord['values'] = new Map();
  private changes: SettingChange[] = [];
  /** Actions on the file, one after the other */
  private queue: Promise<void> = Promise.resolve();
  private isSaving = false;
  private savedAt = 0;
  /** There is something that is not in the file yet */
  private changed = false;
  private saveInterval: NodeJS.Timeout | null = null;
  private failing = false;

  constructor(device: SettingsDevice, warn: (message: string) => void) {
    this.device = device;
    this.warn = warn;
  }

  async start(): Promise<void> {
    if (this.active) return;
    await this.onFile(() => this.open());
    this.active = true;
    this.saveInterval = this.device.homey.setInterval(() => {
      if (this.changed || this.fileName === null) this.save();
    }, SAVE_INTERVAL_MS);
  }

  /** Finishes writing; call this in onUninit. */
  async stop(): Promise<void> {
    if (this.active && (this.changed || this.waiting.length)) this.save();
    this.deactivate();
    await this.queue;
  }

  /** Stops and deletes the file. */
  async remove(): Promise<void> {
    this.deactivate();
    this.values = new Map();
    this.changes = [];
    this.waiting = [];
    this.changed = false;
    // A deleted device may not give its store any more
    const stored = this.fileName ?? this.device.getStoreValue(SETTINGS_FILE_STORE_KEY);
    if (typeof stored !== 'string' || !FILE_NAME.test(stored)) return;
    await this.onFile(async () => {
      await fs.rm(`${HISTORY_DIRECTORY}/${stored}`, { force: true });
      await fs.rm(`${HISTORY_DIRECTORY}/${stored}.tmp`, { force: true });
      this.fileName = null;
      await this.device.unsetStoreValue(SETTINGS_FILE_STORE_KEY).catch(() => {}); // a deleted device has no store
    });
  }

  /**
   * The value of a setting that was just read or written; only a change is recorded.
   *
   * @param origin who changed it, if it is a change
   * @param previous the value before it, for a setting that this history does not know yet
   */
  observe(address: number, value: number, origin: string, previous?: number): void {
    const now = Date.now();
    if (!this.active || now < FIRST_VALID_TIME) return;
    const observation = {
      time: now, address, value, origin, previous,
    };
    if (this.fileName === null) this.wait(observation);
    else if (this.apply(observation)) {
      this.changed = true;
      if (now - this.savedAt >= SAVE_INTERVAL_MS || now < this.savedAt) this.save();
    }
  }

  /** Null when nothing is recorded, or when the file can not be read yet. */
  read(): SettingsRecord | null {
    if (!this.active || this.fileName === null) return null;
    this.prune(Date.now());
    return {
      values: new Map([...this.values].map(([address, item]) => [address, { ...item }])),
      changes: this.changes.map((change) => ({ ...change })),
    };
  }

  private deactivate(): void {
    this.active = false;
    if (this.saveInterval) this.device.homey.clearInterval(this.saveInterval);
    this.saveInterval = null;
  }

  private wait(observation: Observation): void {
    const last = [...this.waiting].reverse().find(({ address }) => address === observation.address);
    if (last?.value === observation.value) return;
    this.waiting.push(observation);
    if (this.waiting.length > MAX_SETTING_CHANGES) this.waiting.shift();
  }

  /** True when this value was not known yet. */
  private apply({
    time, address, value, origin, previous,
  }: Observation): boolean {
    const known = this.values.get(address);
    if (known?.value === value) return false;
    const from = known?.value ?? previous ?? null;
    if (known) known.value = value;
    else this.values.set(address, { value, since: time });
    // The first reading is a starting point, not a change
    if (known || (previous !== undefined && previous !== value)) {
      this.setBackTo(time);
      this.record({
        time, address, from, to: value, origin,
      });
      this.prune(time);
    }
    return true;
  }

  private record(change: SettingChange): void {
    const recent: number[] = [];
    for (let i = this.changes.length - 1; i >= 0 && this.changes[i].time > change.time - HISTORY_INTERVAL_MS; i--) {
      if (this.changes[i].address === change.address) recent.push(i);
    }
    if (recent.length < MAX_PER_INTERVAL) {
      this.changes.push(change);
      return;
    }
    // It keeps changing: the last line gets the new value
    const last = this.changes[recent[0]];
    if (last.from === change.to) this.changes.splice(recent[0], 1);
    else Object.assign(last, { to: change.to, origin: change.origin });
  }

  /** Nothing can have happened after now: the clock was wrong before. */
  private setBackTo(now: number): void {
    for (const item of this.values.values()) item.since = Math.min(item.since, now);
    for (const change of this.changes) change.time = Math.min(change.time, now);
  }

  private prune(now: number): void {
    while (this.changes.length && this.changes[0].time < now - KEEP_MS) this.drop(0);
    while (this.changes.length > MAX_SETTING_CHANGES) {
      // The setting with the most changes gives way, so it does not push out the changes of the others
      const counts = new Map<number, number>();
      for (const { address } of this.changes) counts.set(address, (counts.get(address) ?? 0) + 1);
      const [busiest] = [...counts].reduce((most, item) => (item[1] > most[1] ? item : most));
      this.drop(this.changes.findIndex(({ address }) => address === busiest));
    }
  }

  /** Without this change, the value before it is no longer known. */
  private drop(index: number): void {
    const [{ address, time }] = this.changes.splice(index, 1);
    const item = this.values.get(address);
    if (item) item.since = Math.max(item.since, time);
  }

  /** Reads the file and adds what was seen meanwhile. Fails without changing anything when that does not work. */
  private async open(): Promise<void> {
    const stored = this.device.getStoreValue(SETTINGS_FILE_STORE_KEY);
    const fileName = typeof stored === 'string' && FILE_NAME.test(stored) ? stored : `${randomUUID()}.json`;
    if (fileName !== stored) await this.device.setStoreValue(SETTINGS_FILE_STORE_KEY, fileName);
    const record = await this.load(fileName);
    this.values = record?.values ?? new Map();
    this.changes = record?.changes ?? [];
    this.fileName = fileName;
    for (const observation of this.waiting) this.changed = this.apply(observation) || this.changed;
    this.waiting = [];
  }

  private async load(fileName: string): Promise<SettingsRecord | null> {
    let content: string;
    try {
      content = await fs.readFile(`${HISTORY_DIRECTORY}/${fileName}`, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      return decode(content);
    } catch {
      return null; // damaged: start again
    }
  }

  /** Changes that follow each other quickly go into the file together. */
  private save(): void {
    if (this.isSaving) return;
    this.isSaving = true;
    this.savedAt = Date.now();
    this.onFile(async () => {
      this.isSaving = false;
      if (this.fileName === null) await this.open();
      if (!this.changed) return;
      this.changed = false;
      try {
        await this.write();
      } catch (error) {
        this.changed = true; // again in a minute
        throw error;
      }
    }).catch(() => {}); // onFile never fails
  }

  private async write(): Promise<void> {
    const stored: StoredSettings = {
      version: FORMAT_VERSION,
      values: [...this.values].map(([address, { value, since }]) => [address, value, since]),
      changes: this.changes.map(({
        time, address, from, to, origin,
      }): StoredChange => [time, address, from, to, origin]),
    };
    await fs.mkdir(HISTORY_DIRECTORY, { recursive: true });
    // Replaced as a whole: when the app stops while writing, the previous file is still there
    await fs.writeFile(`${this.path()}.tmp`, JSON.stringify(stored));
    await fs.rename(`${this.path()}.tmp`, this.path());
  }

  private path(): string {
    return `${HISTORY_DIRECTORY}/${this.fileName}`;
  }

  /** Runs after the previous actions. Never fails; one warning until it works again. */
  private onFile(action: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(action).then(() => {
      this.failing = false;
    }, (error: NodeJS.ErrnoException) => {
      // Only the code: the message has the name of the file
      if (!this.failing) this.warn(`Recording the changed settings failed: ${error.code ?? error.name}`);
      this.failing = true;
    });
    return this.queue;
  }
}
