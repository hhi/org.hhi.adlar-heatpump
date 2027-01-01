/* eslint-disable import/prefer-default-export */
/* eslint-disable max-classes-per-file */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/**
 * Measured values of the last 31 days, for the charts in live monitoring (v3.20.0)
 *
 * One file per heat pump with a fixed size: a header and one record per 5 minutes. The oldest record is overwritten.
 * Of every measured value a record has the lowest, the average over time and the highest; energy, heat, costs, starts
 * and running time are totals.
 *
 * - The file is not in the store of the device: every setStoreValue costs processor time for the complete store.
 * - Homey serves /userdata without a login, also through the internet. Files in a folder that starts with a dot are not
 *   served. The file name is random as well, and is only in the store of the device; it must never be logged.
 * - The current record is written every minute. Homey does not call onUninit for an update or a restart, so then at most
 *   one minute is lost.
 * - Recording must never get in the way of the heat pump: every error of the file ends here, with one warning.
 *
 * @module lib/shared/measurement-history
 */
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';

export const HISTORY_SETTING = 'record_history';
export const HISTORY_FILE_STORE_KEY = 'history_file';
export const HISTORY_DIRECTORY = '/userdata/.history';

export const HISTORY_INTERVAL_MS = 5 * 60 * 1000;
export const HISTORY_RECORDS = 31 * 24 * 12;
const SAVE_INTERVAL_MS = 60 * 1000;

/**
 * Measured values: position in the record and factor. The positions are part of the file, so they never change; a new
 * value gets a free position. Aurora III and Tuya use the same positions.
 */
export const HISTORY_VALUES = {
  outdoor: [0, 100],
  supply: [1, 100],
  return: [2, 100],
  dhw: [3, 100],
  indoor: [4, 100],
  indoorTarget: [5, 100],
  compressor: [6, 10], // Hz
  compressorTarget: [7, 10], // Hz
  fan: [8, 10], // Hz; Aurora III: rpm
  flow: [9, 100], // L/min
  pumpPwm: [10, 10], // %
  power: [11, 1], // W
  heatPower: [12, 100], // kW
  discharge: [13, 100],
  suction: [14, 100],
  condensation: [15, 100], // saturation temperature at the high-pressure side
  evaporation: [16, 100], // saturation temperature at the low-pressure side
  eev: [17, 1], // steps
  evi: [18, 1], // steps
  outerCoil: [19, 100],
  advice: [20, 100],
  curve: [21, 100],
  proportional: [22, 100],
  integral: [23, 100],
  correction: [24, 100],
  price: [25, 1000], // per kWh
  highPressure: [26, 1], // kPa, Aurora III
  lowPressure: [27, 1], // kPa, Aurora III
  defrosting: [28, 1000], // 0 or 1, so the average is the part of the time
} as const;

/** Totals per 5 minutes: position in the record and factor */
export const HISTORY_TOTALS = {
  energy: [30, 1000], // Wh
  heat: [31, 1000], // Wh, negative while defrosting
  cost: [32, 1_000_000],
  starts: [33, 1],
  runtime: [34, 1000], // seconds
} as const;

export type HistoryValue = keyof typeof HISTORY_VALUES;
export type HistoryTotal = keyof typeof HISTORY_TOTALS;

const MAGIC = 'ADLH';
const FORMAT_VERSION = 1;
const HEADER_BYTES = 64;
const COLUMNS = 40;
const COLUMN_BYTES = 6;
const RECORD_HEAD_BYTES = 16;
export const HISTORY_RECORD_BYTES = RECORD_HEAD_BYTES + COLUMNS * COLUMN_BYTES;
export const HISTORY_FILE_BYTES = HEADER_BYTES + HISTORY_RECORDS * HISTORY_RECORD_BYTES;

const NO_VALUE = -0x8000;
const NO_TOTAL = -0x80000000;
/** Right after a start the clock of Homey may not be set yet */
const FIRST_VALID_TIME = Date.UTC(2026, 0, 1);
const FILE_NAME = /^[0-9a-f-]{36}\.bin$/;

const columnOffset = (position: number): number => RECORD_HEAD_BYTES + position * COLUMN_BYTES;
const recordOffset = (start: number): number => (
  HEADER_BYTES + (Math.floor(start / HISTORY_INTERVAL_MS) % HISTORY_RECORDS) * HISTORY_RECORD_BYTES
);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Lowest, average over time and highest of one value */
interface Summary {
  time: number;
  sum: number;
  min: number;
  max: number;
}

/** One record in the making */
class HistoryRecord {
  coveredMs = 0;
  readonly values = new Map<HistoryValue, Summary>();
  readonly totals = new Map<HistoryTotal, number>();

  // TypeScript assigns the parameter property
  // eslint-disable-next-line no-useless-constructor, no-empty-function
  constructor(readonly start: number) {}

  get isEmpty(): boolean {
    return this.values.size === 0 && this.totals.size === 0;
  }

  include(id: HistoryValue, value: number, time: number, min = value, max = value): void {
    const summary = this.values.get(id);
    if (!summary) {
      this.values.set(id, {
        time, sum: value * time, min, max,
      });
      return;
    }
    summary.time += time;
    summary.sum += value * time;
    summary.min = Math.min(summary.min, min);
    summary.max = Math.max(summary.max, max);
  }

  add(id: HistoryTotal, amount: number): void {
    this.totals.set(id, (this.totals.get(id) ?? 0) + amount);
  }

  encode(): Buffer {
    const buffer = Buffer.alloc(HISTORY_RECORD_BYTES);
    buffer.writeUInt32LE(this.start / 1000, 0);
    buffer.writeUInt16LE(Math.round(this.coveredMs / 1000), 4);
    for (const [id, [position, factor]] of Object.entries(HISTORY_VALUES)) {
      const summary = this.values.get(id as HistoryValue);
      const stored = summary
        ? [summary.min, summary.sum / summary.time, summary.max].map((value) => Math.round(value * factor))
        : [];
      // A value that does not fit is a misread sensor
      const valid = stored.length > 0 && stored.every((value) => value > NO_VALUE && value < -NO_VALUE);
      [0, 1, 2].forEach((part) => buffer.writeInt16LE(valid ? stored[part] : NO_VALUE, columnOffset(position) + part * 2));
    }
    for (const [id, [position, factor]] of Object.entries(HISTORY_TOTALS)) {
      const total = this.totals.get(id as HistoryTotal);
      const stored = total === undefined ? NO_TOTAL : Math.round(total * factor);
      buffer.writeInt32LE(stored > NO_TOTAL && stored < -NO_TOTAL ? stored : NO_TOTAL, columnOffset(position));
    }
    return buffer;
  }

  /** The record that started at this time, or null when the file has another one in its place */
  static decode(buffer: Buffer, start: number): HistoryRecord | null {
    if (buffer.length !== HISTORY_RECORD_BYTES || buffer.readUInt32LE(0) !== start / 1000) return null;
    const record = new HistoryRecord(start);
    record.coveredMs = Math.min(buffer.readUInt16LE(4) * 1000, HISTORY_INTERVAL_MS);
    for (const [id, [position, factor]] of Object.entries(HISTORY_VALUES)) {
      const [min, average, max] = [0, 1, 2].map((part) => buffer.readInt16LE(columnOffset(position) + part * 2));
      if (average === NO_VALUE || record.coveredMs === 0) continue;
      record.include(id as HistoryValue, average / factor, record.coveredMs, min / factor, max / factor);
    }
    for (const [id, [position, factor]] of Object.entries(HISTORY_TOTALS)) {
      const stored = buffer.readInt32LE(columnOffset(position));
      if (stored !== NO_TOTAL) record.add(id as HistoryTotal, stored / factor);
    }
    return record;
  }
}

function createHeader(): Buffer {
  const header = Buffer.alloc(HEADER_BYTES);
  header.write(MAGIC, 0, 'latin1');
  header.writeUInt16LE(FORMAT_VERSION, 4);
  header.writeUInt16LE(HISTORY_RECORD_BYTES, 6);
  header.writeUInt32LE(HISTORY_RECORDS, 8);
  header.writeUInt32LE(HISTORY_INTERVAL_MS / 1000, 12);
  return header;
}

export interface HistoryDevice {
  getStoreValue(key: string): unknown;
  setStoreValue(key: string, value: unknown): Promise<void>;
  unsetStoreValue(key: string): Promise<void>;
}

export class MeasurementHistory {
  private readonly device: HistoryDevice;
  private readonly warn: (message: string) => void;
  private active = false;
  private fileName: string | null = null;
  private record: HistoryRecord | null = null;
  private savedAt = 0;
  /** Latest measurement of every value: it applies until the next one, or until it expires */
  private readonly held = new Map<HistoryValue, { value: number; since: number; expires: number }>();
  private seen: { since: number; expires: number } | null = null;
  private readonly counters = new Map<HistoryTotal, number>();
  /** Actions on the file, one after the other */
  private queue: Promise<void> = Promise.resolve();
  private failing = false;

  constructor(device: HistoryDevice, warn: (message: string) => void) {
    this.device = device;
    this.warn = warn;
  }

  get isActive(): boolean {
    return this.active;
  }

  async start(): Promise<void> {
    if (this.active) return;
    await this.onFile(async () => {
      const stored = this.device.getStoreValue(HISTORY_FILE_STORE_KEY);
      this.fileName = typeof stored === 'string' && FILE_NAME.test(stored) ? stored : `${randomUUID()}.bin`;
      if (this.fileName !== stored) await this.device.setStoreValue(HISTORY_FILE_STORE_KEY, this.fileName);
      await this.openFile();
      // Continue the 5 minutes in which the app stopped
      const start = this.intervalStart(Date.now());
      this.record = HistoryRecord.decode(await this.readRecord(start), start);
    });
    this.active = true;
  }

  /** Writes the unfinished 5 minutes; call this in onUninit. */
  async stop(): Promise<void> {
    if (!this.active) return this.queue;
    this.advance(Date.now());
    this.writeRecord();
    this.forget();
    return this.queue;
  }

  /** Stops and deletes the file. */
  async remove(): Promise<void> {
    this.forget();
    // A deleted device may not give its store any more
    const stored = this.fileName ?? this.device.getStoreValue(HISTORY_FILE_STORE_KEY);
    if (typeof stored !== 'string' || !FILE_NAME.test(stored)) return;
    await this.onFile(async () => {
      await fs.rm(`${HISTORY_DIRECTORY}/${stored}`, { force: true });
      this.fileName = null;
      await this.device.unsetStoreValue(HISTORY_FILE_STORE_KEY).catch(() => {}); // a deleted device has no store
    });
  }

  /**
   * New measurements. Null or undefined: not measured now. A value that is not passed keeps the previous measurement.
   *
   * @param maxGapMs how long a measurement applies when no new one follows
   */
  observe(values: Partial<Record<HistoryValue, number | boolean | null | undefined>>, maxGapMs: number): void {
    const now = Date.now();
    if (!this.advance(now)) return;
    const expires = now + maxGapMs;
    this.seen = { since: now, expires };
    for (const [id, raw] of Object.entries(values)) {
      const value = typeof raw === 'boolean' ? Number(raw) : raw;
      if (isNumber(value)) this.held.set(id as HistoryValue, { value, since: now, expires });
      else this.held.delete(id as HistoryValue);
    }
  }

  /** Adds an amount to the current 5 minutes; 0 means measured, but nothing used or delivered. */
  add(id: HistoryTotal, amount: number): void {
    if (!isNumber(amount) || !this.advance(Date.now())) return;
    this.record?.add(id, amount);
  }

  /** Adds the increase of a counter since the previous call. */
  addCounter(id: HistoryTotal, count: number): void {
    if (!this.active || !isNumber(count)) return;
    const previous = this.counters.get(id);
    this.counters.set(id, count);
    this.add(id, previous === undefined || count < previous ? 0 : count - previous);
  }

  /** The complete file, with the current 5 minutes; null when there is none. */
  async read(): Promise<Buffer | null> {
    if (!this.active) return null;
    this.advance(Date.now());
    let content: Buffer | null = null;
    await this.onFile(async () => {
      content = await fs.readFile(this.path());
    });
    if (content && this.record && !this.record.isEmpty) this.record.encode().copy(content, recordOffset(this.record.start));
    return content;
  }

  private forget(): void {
    this.active = false;
    this.record = null;
    this.seen = null;
    this.held.clear();
    this.counters.clear();
  }

  private intervalStart(time: number): number {
    return Math.floor(time / HISTORY_INTERVAL_MS) * HISTORY_INTERVAL_MS;
  }

  /** Processes the time until now and writes every record that is complete. False: nothing can be recorded. */
  private advance(now: number): boolean {
    if (!this.active || now < FIRST_VALID_TIME) return false;
    if (this.record && now < this.record.start) {
      // The clock was set back: the time in between was not measured
      this.writeRecord();
      this.record = null;
    }
    this.record ??= this.startRecord(now);
    while (now >= this.record.start + HISTORY_INTERVAL_MS) {
      const end: number = this.record.start + HISTORY_INTERVAL_MS;
      this.settle(this.record, end);
      this.writeRecord();
      // Without a measurement that still applies, the time until now is a gap
      this.record = new HistoryRecord(this.seen ? end : this.intervalStart(now));
    }
    this.settle(this.record, now);
    if (Math.abs(now - this.savedAt) >= SAVE_INTERVAL_MS) this.writeRecord();
    return true;
  }

  private startRecord(now: number): HistoryRecord {
    this.held.clear();
    this.seen = null;
    return new HistoryRecord(this.intervalStart(now));
  }

  /** Counts the held measurements until this time. */
  private settle(record: HistoryRecord, until: number): void {
    for (const [id, held] of this.held) {
      const end = Math.min(until, held.expires);
      if (end > held.since) record.include(id, held.value, end - held.since);
      held.since = Math.max(held.since, end);
      if (until >= held.expires) this.held.delete(id);
    }
    if (!this.seen) return;
    const end = Math.min(until, this.seen.expires);
    record.coveredMs += Math.max(0, end - this.seen.since);
    this.seen.since = Math.max(this.seen.since, end);
    if (until >= this.seen.expires) this.seen = null;
  }

  private writeRecord(): void {
    if (!this.record || this.record.isEmpty) return;
    this.savedAt = Date.now();
    const { start } = this.record;
    const content = this.record.encode();
    this.onFile(async () => {
      await this.openFile();
      const file = await fs.open(this.path(), 'r+');
      try {
        await file.write(content, 0, content.length, recordOffset(start));
      } finally {
        await file.close();
      }
    }).catch(() => {}); // onFile never fails
  }

  private async readRecord(start: number): Promise<Buffer> {
    const file = await fs.open(this.path(), 'r');
    try {
      const content = Buffer.alloc(HISTORY_RECORD_BYTES);
      await file.read(content, 0, content.length, recordOffset(start));
      return content;
    } finally {
      await file.close();
    }
  }

  /** Creates the file when it is missing, incomplete or from another format. */
  private async openFile(): Promise<void> {
    if (await this.isUsable()) return;
    await fs.mkdir(HISTORY_DIRECTORY, { recursive: true });
    const content = Buffer.alloc(HISTORY_FILE_BYTES);
    createHeader().copy(content);
    try {
      await fs.writeFile(this.path(), content);
    } catch (error) {
      await fs.rm(this.path(), { force: true }).catch(() => {}); // a part of a file is of no use
      throw error;
    }
  }

  private async isUsable(): Promise<boolean> {
    try {
      const file = await fs.open(this.path(), 'r');
      try {
        if ((await file.stat()).size !== HISTORY_FILE_BYTES) return false;
        const header = Buffer.alloc(HEADER_BYTES);
        await file.read(header, 0, HEADER_BYTES, 0);
        return header.equals(createHeader());
      } finally {
        await file.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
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
      if (!this.failing) this.warn(`Recording the measured values failed: ${error.code ?? error.name}`);
      this.failing = true;
    });
    return this.queue;
  }
}
