/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
/**
 * Settings of Aurora I/II of which live monitoring keeps the changes (v3.20.0, ADR-073)
 *
 * The watched registers, plus the settings that Tuya, the control panel or the heat pump itself may change as well:
 * the set temperatures, the mode, the curves and P116. All are read every 30 seconds or every 5 minutes; parameters
 * that are only read when connecting are left out, because a change would only show up much later.
 *
 * @module lib/modbus/protocol/recorded-settings
 */
import { SettingsRecord } from '../../shared/settings-history';
import type { SettingsOverview } from '../../shared/history-routes';
import {
  CONTROL_REGISTERS, L_PARAMETERS, P_PARAMETERS, P_PARAMETERS_EXTRA, USER_COMMANDS_REGISTERS,
} from './adlar-modbus-registers';
import { ADLAR2_WATCHED_SETTING_REGISTERS } from './watched-registers';

interface Definition {
  address: number;
  unit?: string;
  min?: number;
}

/** Set temperatures: whole degrees or tenths, depending on the model. Above this value it can only be tenths. */
const HIGHEST_WHOLE_DEGREES = new Map([[0x0300, 45], [0x0301, 90], [0x0302, 90], [0x0303, 90], [0x0306, 45]]);
/** The heat pump adjusts these itself when it follows a curve */
const FOLLOWS_CURVE = new Set([0x0300, 0x0301, 0x0303]);
const HEATING_CURVE_K = 0x0811; // in tenths
const HEATING_CURVE_B = 0x0812; // the definition has no unit

/** Settings with a meaning per value; the texts are in charts.settings.options */
const OPTIONS = new Map([
  [0x0304, 'mode'], [0x0305, 'offOn'], [0x0307, 'operation'],
  [0x0313, 'curve'], [0x0314, 'curve'], [0x0315, 'curve'], [0x0316, 'curve'],
  [0x011E, 'defrost'], [0x0165, 'pump'], [0x0174, 'waterControl'], [0x0177, 'refrigerant'], [0x0178, 'onOff'],
  [0x01A4, 'energyLevel'], [0x01FF, 'onOff'], [0x080B, 'circulation'], [0x0810, 'onOff'],
]);

const definitions = new Map<number, [key: string, definition: Definition]>(
  [CONTROL_REGISTERS, P_PARAMETERS, P_PARAMETERS_EXTRA, L_PARAMETERS, USER_COMMANDS_REGISTERS]
    .flatMap((map) => Object.entries(map) as Array<[string, Definition]>)
    .map(([key, definition]) => [definition.address, [key, definition]]),
);

export const ADLAR2_RECORDED_SETTINGS: ReadonlySet<number> = new Set(
  [...HIGHEST_WHOLE_DEGREES.keys(), 0x0304, 0x0305, 0x0307, 0x0314, 0x0315, 0x0174, ...ADLAR2_WATCHED_SETTING_REGISTERS],
);

const hex = (address: number): string => `0x${address.toString(16).toUpperCase().padStart(4, '0')}`;

/** P57 or L29; the control registers have no number, so they get their address */
function settingCode(address: number): string {
  return /^[PL]\d+(?=_)/.exec(definitions.get(address)?.[0] ?? '')?.[0] ?? hex(address);
}

function settingValue(address: number, raw: number): number {
  const highest = HIGHEST_WHOLE_DEGREES.get(address);
  if (highest !== undefined) return raw > highest ? raw / 10 : raw;
  const signed = (definitions.get(address)?.[1].min ?? 0) < 0 && raw > 0x7FFF ? raw - 0x10000 : raw;
  return address === HEATING_CURVE_K ? signed / 10 : signed;
}

/** The recorded settings in the units that the user knows */
export function describeSettings(record: SettingsRecord): SettingsOverview {
  const recorded = [...ADLAR2_RECORDED_SETTINGS].filter((address) => record.values.has(address));
  const known = new Set(recorded);
  return {
    settings: recorded.map((address) => ({
      code: settingCode(address),
      address: hex(address),
      unit: address === HEATING_CURVE_B ? '°C' : definitions.get(address)?.[1].unit ?? '',
      options: OPTIONS.get(address) ?? null,
      followsCurve: FOLLOWS_CURVE.has(address),
      value: settingValue(address, record.values.get(address)!.value),
      since: record.values.get(address)!.since,
    })),
    changes: record.changes.filter(({ address }) => known.has(address)).map(({
      time, address, from, to, origin,
    }) => ({
      time,
      code: settingCode(address),
      from: from === null ? null : settingValue(address, from),
      to: settingValue(address, to),
      origin,
    })),
  };
}
