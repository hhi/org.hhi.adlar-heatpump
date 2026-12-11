/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
/**
 * Aurora II instelregisters waarvan de app de herkomst van een wijziging bepaalt.
 *
 * Alleen instelregisters (schrijfbaar, geen meetwaarde, niet door de pomp berekend)
 * zonder Tuya-DPS-tegenhanger, die periodiek gepolld worden (MEDIUM of SLOW).
 * Een wijziging die niet van de app zelf komt, komt dan van een andere
 * Modbus-master of het bedieningspaneel.
 *
 * Bewust uitgesloten:
 *   - DPS-gerelateerd: 0x0301 (DPS 4), 0x0302 (DPS 101), 0x0304 (DPS 2), 0x0305 (DPS 1),
 *     0x0307 (DPS 5), 0x0314 (DPS 13), 0x0315 (DPS 11), 0x030C/0x030D (oude curveregisters).
 *     Tuya, het paneel of de pomp zelf kunnen ze wijzigen; 0x0301 volgt de stooklijn.
 *   - Twijfel: 0x0300 en 0x0303 (Tuya temp_set schrijft mogelijk het setpoint van de actieve
 *     modus), 0x0306 (binnentemperatuur-setpoint), 0x0174 P116 (mogelijk DPS 10 water_mode),
 *     0x0813 L30 (mogelijk een teller).
 *   - Meetwaarden en berekende registers: 0x00FA–0x00FF actieve limieten, 0x0317/0x0319 zones.
 *   - Onbekende adressen in gepolde blokken: 0x0308–0x030B, 0x0318.
 *   - Niet gepolld: 0x0204/0x0205 P260/P261 en de ONCE-groep (P00–P253).
 *
 * Plan: plans/active/2026-12-modbus-externe-wijzigingen.md
 */

import {
  CONTROL_REGISTERS,
  L_PARAMETERS,
  P_PARAMETERS,
  P_PARAMETERS_EXTRA,
  USER_COMMANDS_REGISTERS,
} from './adlar-modbus-registers';

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

export const ADLAR2_WATCHED_SETTING_REGISTERS: ReadonlySet<number> = new Set<number>([
  // MEDIUM (30 s)
  0x0313, // koelcurve
  0x0316, // vloerverwarmingscurve
  0x01FF, // P255 Smart Grid-opties
  0x0200, // P256 peak grid-looptijd
  ...range(0x080B, 0x080F), // L22–L26 retourwatercirculatie
  ...range(0x0810, 0x0812), // L27–L29 DIY-stooklijn
  // SLOW (5 min)
  0x011A, // P26 hysterese verwarmen/koelen
  0x011B, // P27 hysterese vloerverwarming
  0x011E, // P30 ontdooimodus
  ...range(0x0132, 0x013B), // P50–P59 frequentiegrenzen koelen/verwarmen
  ...range(0x013C, 0x0141), // P60–P65 frequentiegrenzen tapwater
  0x0158, // P88 stille modus compressor
  0x0159, // P89 stille modus ventilator
  0x0160, // P96 hysterese tapwater
  0x0165, // P101 pompregeling
  ...range(0x0175, 0x0178), // P117–P120 vorstbeveiliging, koudemiddel, anticondensatie
  0x01A4, // P164 energieniveauregeling
  ...range(0x0814, 0x0819), // L31–L36 pompdebiet, vermogens elektrische elementen
]);

/**
 * Beschrijfbare holdingregisters waarvan een gepolde wijziging, en de eerste lezing na een
 * start, pas telt als het direct herlezen van het blok dezelfde waarde geeft. Een verwisseld antwoord met hetzelfde aantal
 * registers komt door de lengtecontrole; deze registers sturen capabilities, flows en de
 * herkomstmelding aan.
 *
 * Bron: de beschrijfbare registerdefinities (zoals het dashboard ze toont), zonder coils.
 * Uitgezonderd zijn registers die vanzelf veranderen: 0x0317/0x0319 (gemeten zonetemperaturen)
 * en 0x0813 L30 (mogelijk een teller). Die zouden vaak een extra leesactie kosten.
 */
const SELF_CHANGING_WRITABLE_REGISTERS: ReadonlySet<number> = new Set<number>([0x0317, 0x0319, 0x0813]);

export const ADLAR2_CONFIRMED_REGISTERS: ReadonlySet<number> = new Set<number>(
  [CONTROL_REGISTERS, P_PARAMETERS, P_PARAMETERS_EXTRA, L_PARAMETERS, USER_COMMANDS_REGISTERS]
    .flatMap((map) => Object.values(map).map((def) => (def as { address: number }).address))
    .filter((address) => !SELF_CHANGING_WRITABLE_REGISTERS.has(address)),
);

/** Device-store-sleutel voor de laatst geziene waarden van de bewaakte registers. */
export const ADLAR2_WATCHED_BASELINE_STORE_KEY = 'modbus_watched_registers';
