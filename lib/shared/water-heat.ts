/**
 * Heat output on the water side (v3.19.0), for the sensor, live monitoring and the widget of all drivers.
 *
 * @module lib/shared/water-heat
 */

/** Water: 4.186 kJ/(kg·K), 1 kg per litre, per minute */
const THERMAL_POWER_FACTOR_KW_PER_LPM_PER_C = 0.0698;

/** No supported heat pump exchanges this much heat: a larger value is a misread sensor. */
export const MAX_PLAUSIBLE_THERMAL_KW = 40;

export const THERMAL_POWER = 'adlar_thermal_power';

/**
 * Heat output in kW, also while cooling; null without a flow or temperature difference, or when the value is
 * impossibly high.
 *
 * @param exchanging compressor on and not defrosting; otherwise ΔT does not represent delivered heat
 */
export function thermalPowerKw(flowLpm: number | null, deltaTC: number | null, exchanging: boolean): number | null {
  if (flowLpm === null || deltaTC === null) return null;
  if (!exchanging) return 0;
  const power = Math.abs(flowLpm * deltaTC * THERMAL_POWER_FACTOR_KW_PER_LPM_PER_C);
  return power <= MAX_PLAUSIBLE_THERMAL_KW ? power : null;
}

/** Value of the sensor: a heat pump that stands still delivers no heat, whatever is measured. */
export function thermalPowerSensorValue(
  data: { waterFlowRate?: number; inletTemperature?: number; outletTemperature?: number },
  exchanging: boolean,
): number | null {
  if (!exchanging) return 0;
  const { waterFlowRate: flow, inletTemperature: inlet, outletTemperature: outlet } = data;
  const power = thermalPowerKw(flow ?? null, inlet === undefined || outlet === undefined ? null : outlet - inlet, true);
  return power === null ? null : Math.round(power * 10) / 10;
}
