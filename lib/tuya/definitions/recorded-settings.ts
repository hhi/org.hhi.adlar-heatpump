/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
/**
 * Settings of Aurora I/II through Tuya of which live monitoring keeps the changes (v3.20.0, ADR-073)
 *
 * The eight settings that the app can change. The heat pump reports a change by itself, and all values at every
 * connection and every 15 minutes. Some values are texts; the history keeps numbers, so these get a fixed number.
 *
 * @module lib/tuya/definitions/recorded-settings
 */
import { SettingsRecord } from '../../shared/settings-history';
import type { SettingsOverview } from '../../shared/history-routes';
import type { RegisterOrigin } from '../../modbus/protocol/modbus-tcp-service';
import type { WriteOrigin } from '../../modbus/protocol/write-origin';

interface Definition {
  unit: string;
  /** The texts for the values, in charts.settings.options */
  options: string | null;
  /** The texts of the heat pump; their position is the number in the history, so add new ones at the end */
  values?: readonly string[];
}

const HEATING_CURVE = 13;
const TARGET_TEMPERATURE = 4;
const CURVES = ['OFF', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8'];

const SETTINGS = new Map<number, Definition>([
  [1, { unit: '', options: 'offOn' }],
  [2, {
    unit: '',
    options: 'tuyaMode',
    // "heatign" is how the heat pump spells it
    values: ['cold', 'heating', 'floor_heating', 'hot_water', 'cold_and_hotwater', 'heating_and_hot_water', 'floor_heatign_and_hot_water'],
  }],
  [TARGET_TEMPERATURE, { unit: '°C', options: null }],
  [5, { unit: '', options: 'tuyaOperation', values: ['ECO', 'Normal', 'Boost'] }],
  [10, { unit: '', options: null }],
  [11, { unit: '', options: 'tuyaCurve', values: CURVES }],
  [HEATING_CURVE, { unit: '', options: 'tuyaCurve', values: CURVES }],
  [101, { unit: '°C', options: null }],
]);

export const TUYA_RECORDED_SETTINGS: ReadonlySet<number> = new Set(SETTINGS.keys());

/** The number for the history; null for a value that the app does not know. */
export function settingNumber(dps: number, raw: unknown): number | null {
  const values = SETTINGS.get(dps)?.values;
  if (values) return typeof raw === 'string' && values.includes(raw) ? values.indexOf(raw) : null;
  const value = typeof raw === 'boolean' ? Number(raw) : raw;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The recorded settings in the units that the user knows */
export function describeSettings(record: SettingsRecord): SettingsOverview {
  const code = (dps: number) => `DPS ${dps}`;
  const hasCurve = (record.values.get(HEATING_CURVE)?.value ?? 0) !== 0;
  return {
    settings: [...SETTINGS].filter(([dps]) => record.values.has(dps)).map(([dps, { unit, options, values }]) => ({
      code: code(dps),
      address: code(dps),
      unit,
      options,
      isText: values !== undefined,
      followsCurve: dps === TARGET_TEMPERATURE && hasCurve,
      value: record.values.get(dps)!.value,
      since: record.values.get(dps)!.since,
    })),
    changes: record.changes.filter(({ address }) => SETTINGS.has(address)).map(({
      time, address, from, to, origin,
    }) => ({
      time, code: code(address), from, to, origin,
    })),
  };
}

/** After this time a reported value is no longer seen as the answer to what the app sent */
const ANSWER_MS = 10 * 60 * 1000;

/**
 * Who changed a setting. Tuya reports only values, so the app compares them with what it sent itself.
 *
 * What the app sent counts once the heat pump reports it, not before: a command can get lost, or the heat pump can
 * choose another value. A command that seems to fail may have arrived, so it also counts.
 */
export class SettingOrigins {
  private readonly sent = new Map<number, { value: number; origin: WriteOrigin; at: number; isInterrupted?: boolean }>();
  private readonly reported = new Map<number, number>();
  private readonly seen = new Set<number>();

  /** Call this before sending: the answer may come before the call returns. */
  send(dps: number, raw: unknown, origin: WriteOrigin): void {
    const value = settingNumber(dps, raw);
    if (value === null) return;
    if (value === this.reported.get(dps)) this.sent.delete(dps); // nothing will change
    else this.sent.set(dps, { value, origin, at: Date.now() });
  }

  /** From now on the first report of a setting may be a change during the interruption. */
  connected(): void {
    this.seen.clear();
    for (const command of this.sent.values()) command.isInterrupted = true;
  }

  /** Who changed the setting to this value, if it is a change */
  report(dps: number, value: number): RegisterOrigin {
    const isFirst = !this.seen.has(dps);
    this.seen.add(dps);
    const sent = this.sent.get(dps);
    // Still the previous value: the heat pump has not processed the command yet, or it got lost with the connection
    if (sent && value !== sent.value && value === this.reported.get(dps)) {
      if (sent.isInterrupted) this.sent.delete(dps);
      return 'external';
    }
    this.reported.set(dps, value);
    this.sent.delete(dps);
    if (sent && Date.now() - sent.at <= ANSWER_MS) return value === sent.value ? sent.origin : 'pump-adjusted';
    return isFirst ? 'external-offline' : 'external';
  }
}
