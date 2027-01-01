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

interface Definition {
  address: number;
  name: string;
  unit?: string;
  min?: number;
  max?: number;
}

/**
 * The recorded settings as the page lists them; the names of the groups are in charts.settings.groups.
 * All settings in ADLAR2_WATCHED_SETTING_REGISTERS belong here as well.
 */
const GROUPS: ReadonlyArray<[group: string, addresses: readonly number[]]> = [
  ['operation', [0x0305, 0x0304, 0x0307, 0x0301, 0x0303, 0x0300, 0x0302, 0x0306]],
  ['curves', [0x0314, 0x0316, 0x0313, 0x0315, 0x0810, 0x0811, 0x0812]], // and L27-L29
  ['hysteresis', [0x011A, 0x011B, 0x0160, 0x011E]], // P26, P27, P96, P30
  ['heatingCompressor', [0x0136, 0x0137, 0x0138, 0x0139, 0x013A, 0x013B]], // P54-P59
  ['coolingCompressor', [0x0132, 0x0133, 0x0134, 0x0135]], // P50-P53
  ['dhwCompressor', [0x013C, 0x013D, 0x013E, 0x013F, 0x0140, 0x0141]], // P60-P65
  ['silent', [0x0158, 0x0159]], // P88, P89
  ['water', [0x0174, 0x0165, 0x0814, 0x0819]], // P116, P101, L31, L36
  ['circulation', [0x080B, 0x080C, 0x080D, 0x080E, 0x080F]], // L22-L26
  ['protection', [0x0175, 0x0176, 0x0178, 0x0177]], // P117, P118, P120, P119
  ['energy', [0x01A4, 0x01FF, 0x0200, 0x0815, 0x0816, 0x0817, 0x0818]], // P164, P255, P256, L32-L35
];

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

export const ADLAR2_RECORDED_SETTINGS: ReadonlySet<number> = new Set(GROUPS.flatMap(([, addresses]) => addresses));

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

/** In the unit of settingValue. Not for a setting with a meaning per value: its values are not a range. */
function settingRange(address: number): [number, number] | null {
  const { min, max } = definitions.get(address)?.[1] ?? {};
  if (min === undefined || max === undefined || OPTIONS.has(address)) return null;
  return address === HEATING_CURVE_K ? [min / 10, max / 10] : [min, max];
}

/** The recorded settings in the units that the user knows */
export function describeSettings(record: SettingsRecord): SettingsOverview {
  const isKnown = (address: number) => ADLAR2_RECORDED_SETTINGS.has(address) && record.values.has(address);
  return {
    settings: GROUPS.flatMap(([group, addresses]) => addresses.filter(isKnown).map((address) => ({
      code: settingCode(address),
      address: hex(address),
      group,
      factoryName: definitions.get(address)?.[1].name ?? '',
      unit: address === HEATING_CURVE_B ? '°C' : definitions.get(address)?.[1].unit ?? '',
      range: settingRange(address),
      options: OPTIONS.get(address) ?? null,
      followsCurve: FOLLOWS_CURVE.has(address),
      value: settingValue(address, record.values.get(address)!.value),
      since: record.values.get(address)!.since,
    }))),
    changes: record.changes.filter(({ address }) => isKnown(address)).map(({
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
