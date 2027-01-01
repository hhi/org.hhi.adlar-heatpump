/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
/**
 * Settings of Aurora III of which live monitoring keeps the changes (v3.20.0, ADR-073)
 *
 * All control registers 4-2100 to 4-2114, except the reserved 4-2104. They are read every 30 seconds. Register 4-2103
 * holds three settings in its bits; the history keeps the register, and the page shows the settings separately.
 *
 * @module lib/aurora3/protocol/recorded-settings
 */
import { SettingsRecord } from '../../shared/settings-history';
import type { SettingsOverview } from '../../shared/history-routes';
import {
  CONTROL_REGISTERS, FUNCTION_A_BITS, decodeS16, decodeSilentMode, refOf, scaleRegisterValue,
} from './adlar3-modbus-registers';

/** One setting as the user knows it: a register, or some bits of it */
interface Setting {
  address: number;
  code: string;
  /** How the register map refers to it */
  reference: string;
  unit: string;
  /** The texts for the values, in charts.settings.options */
  options: string | null;
  decode(raw: number): number;
}

const OPTIONS = new Map([
  [CONTROL_REGISTERS.hvacMode.address, 'hvacMode'],
  [CONTROL_REGISTERS.hvacZoneControlMode.address, 'zones'],
  [CONTROL_REGISTERS.dhwOnOff.address, 'offOn'],
]);

const functionA = CONTROL_REGISTERS.additionalFunctionA;
const functionSetting = (bit: string, options: string, decode: Setting['decode']): Setting => ({
  address: functionA.address, code: `${refOf(functionA)}.${bit}`, reference: `${refOf(functionA)} bit ${bit}`, unit: '', options, decode,
});

const SETTINGS: readonly Setting[] = Object.values(CONTROL_REGISTERS)
  .filter((register) => register !== CONTROL_REGISTERS.additionalFunctionB)
  .flatMap((register): Setting[] => (register === functionA ? [
    functionSetting('3', 'offOn', (raw) => Number((raw & FUNCTION_A_BITS.FORCED_BACKUP_HEATER) !== 0)),
    functionSetting('4', 'silent', decodeSilentMode),
    functionSetting('6', 'offOn', (raw) => Number((raw & FUNCTION_A_BITS.DISINFECTION_ENABLED) !== 0)),
  ] : [{
    address: register.address,
    code: refOf(register),
    reference: refOf(register),
    unit: register.unit ?? '',
    options: OPTIONS.get(register.address) ?? null,
    decode: (raw) => (register.multiply === undefined ? raw : Number(scaleRegisterValue(decodeS16(raw), register.multiply).toFixed(1))),
  }]));

export const ADLAR3_RECORDED_SETTINGS: ReadonlySet<number> = new Set(SETTINGS.map(({ address }) => address));

/** The recorded settings in the units that the user knows */
export function describeSettings(record: SettingsRecord): SettingsOverview {
  return {
    settings: SETTINGS.filter(({ address }) => record.values.has(address)).map(({
      address, code, reference, unit, options, decode,
    }) => ({
      code,
      address: reference,
      unit,
      options,
      // The result of its own climate curve is in 3-66 to 3-69, not in the set temperatures
      followsCurve: false,
      value: decode(record.values.get(address)!.value),
      since: record.values.get(address)!.since,
    })),
    changes: record.changes.flatMap((change) => SETTINGS.filter(({ address }) => address === change.address)
      .map(({ code, decode }) => ({
        time: change.time,
        code,
        from: change.from === null ? null : decode(change.from),
        to: decode(change.to),
        origin: change.origin,
      }))
      // The register changed, but not every setting in it
      .filter(({ from, to }) => from !== to)),
  };
}
