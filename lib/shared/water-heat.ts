/**
 * Heat output on the water side (v3.19.0), for the sensor, live monitoring and the widget of all drivers, and the
 * meter that adds it up to the total delivered heat.
 *
 * @module lib/shared/water-heat
 */

/** Water: 4.186 kJ/(kg·K), 1 kg per litre, per minute */
const THERMAL_POWER_FACTOR_KW_PER_LPM_PER_C = 0.0698;

/** No supported heat pump exchanges this much heat: a larger value is a misread sensor. */
export const MAX_PLAUSIBLE_THERMAL_KW = 40;

export const THERMAL_POWER = 'adlar_thermal_power';

/** Whether the heat pump may be cooling, going by its mode; an unknown mode may be. */
export function mayBeCooling(systemMode: string | undefined): boolean {
  return systemMode === undefined || /cool|cold|auto/i.test(systemMode);
}

/**
 * Heat output in kW, also while cooling; null without a flow or temperature difference, or when the value is
 * impossibly high. Water that comes back colder in a mode that cannot cool, as just after a start, is not heat: 0.
 *
 * @param exchanging compressor on and not defrosting; otherwise ΔT does not represent delivered heat
 * @param systemMode name or ID of the mode
 */
export function thermalPowerKw(
  flowLpm: number | null, deltaTC: number | null, exchanging: boolean, systemMode: string | undefined,
): number | null {
  if (flowLpm === null || deltaTC === null) return null;
  if (!exchanging) return 0;
  const power = Math.abs(flowLpm * deltaTC * THERMAL_POWER_FACTOR_KW_PER_LPM_PER_C);
  if (!(power <= MAX_PLAUSIBLE_THERMAL_KW)) return null;
  return deltaTC < 0 && !mayBeCooling(systemMode) ? 0 : power;
}

/** Value of the sensor: a heat pump that stands still delivers no heat, whatever is measured. */
export function thermalPowerSensorValue(
  data: { waterFlowRate?: number; inletTemperature?: number; outletTemperature?: number; systemMode?: string },
  exchanging: boolean,
): number | null {
  if (!exchanging) return 0;
  const { waterFlowRate: flow, inletTemperature: inlet, outletTemperature: outlet } = data;
  const deltaT = inlet === undefined || outlet === undefined ? null : outlet - inlet;
  const power = thermalPowerKw(flow ?? null, deltaT, true, data.systemMode);
  return power === null ? null : Math.round(power * 10) / 10;
}

/**
 * Heat to the water in W for the total delivered heat; negative while defrosting and just after a start, when the
 * water gives off heat. Null when nothing must count: standstill, cooling, or a missing or impossible value.
 *
 * Needs no electricity measurement and does not depend on the COP or its settings.
 */
export function heatToWaterW(
  data: {
    waterFlowRate?: number; inletTemperature?: number; outletTemperature?: number;
    isDefrosting?: boolean; systemMode?: string;
  },
  compressorOn: boolean,
): number | null {
  const { waterFlowRate: flow, inletTemperature: inlet, outletTemperature: outlet } = data;
  if (!compressorOn || flow === undefined || inlet === undefined || outlet === undefined) return null;
  const power = flow * (outlet - inlet) * THERMAL_POWER_FACTOR_KW_PER_LPM_PER_C;
  if (!(Math.abs(power) <= MAX_PLAUSIBLE_THERMAL_KW)) return null;
  if (power < 0 && !data.isDefrosting && mayBeCooling(data.systemMode)) return null;
  return power * 1000;
}

const MS_PER_HOUR = 60 * 60 * 1000;
const DEFAULT_MAX_GAP_MS = 60 * 1000;

/** Adds up heat output over time. */
export class HeatMeter {
  private previous: { timestamp: number; heatW: number } | null = null;
  private readonly onHeat: (heatWh: number) => void;

  /** @param onHeat heat since the previous measurement in Wh; negative while defrosting */
  constructor(onHeat: (heatWh: number) => void) {
    this.onHeat = onHeat;
  }

  /** The previous measurement counts for the time since then, up to maxGapMs. Null: nothing counts from now on. */
  measure(heatW: number | null, maxGapMs: number = DEFAULT_MAX_GAP_MS): void {
    const now = Date.now();
    const { previous } = this;
    this.previous = heatW === null ? null : { timestamp: now, heatW };
    if (!previous) return;
    const elapsed = Math.min(now - previous.timestamp, maxGapMs);
    if (elapsed > 0) this.onHeat((previous.heatW * elapsed) / MS_PER_HOUR);
  }
}
