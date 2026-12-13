/**
 * Which indoor temperature capabilities the Tuya device keeps.
 *
 * The heat pump has no indoor sensor of its own. The indoor temperature arrives from an
 * external sensor through the flow card `receive_external_indoor_temperature` and lands
 * in `measure_temperature.indoor` (and the legacy `adlar_external_indoor_temperature`).
 * Adaptive control, the building model and building insights all read it from there, so
 * the capability may only be removed when none of them is on and no value was ever received.
 *
 * A new feature that reads the indoor temperature must be added to these conditions.
 */

/** Capabilities that hold the indoor temperature received from the flow card. */
export const INDOOR_MEASUREMENT_CAPABILITIES = ['measure_temperature.indoor', 'adlar_external_indoor_temperature'];

/** Capability with the desired indoor temperature (read by adaptive control and building insights). */
export const INDOOR_TARGET_CAPABILITIES = ['target_temperature.indoor'];

/** Store key where every received indoor temperature is kept (written by ExternalTemperatureService). */
export const STORE_KEY_EXTERNAL_INDOOR_TEMP = 'external_indoor_temp';

export interface IndoorCapabilityState {
  adaptiveControl: boolean;
  buildingModel: boolean;
  buildingInsights: boolean;
  /** True when an indoor temperature was ever received through the flow card. */
  indoorTemperatureReceived: boolean;
}

/**
 * @param state - Feature settings and whether an indoor temperature was received
 * @returns true when the measured indoor temperature capabilities must stay on the device
 */
export function keepIndoorMeasurement(state: IndoorCapabilityState): boolean {
  return state.adaptiveControl
    || state.buildingModel
    || state.buildingInsights
    || state.indoorTemperatureReceived;
}

/**
 * @param state - Feature settings
 * @returns true when the desired indoor temperature capability must stay on the device
 */
export function keepIndoorTarget(state: IndoorCapabilityState): boolean {
  return state.adaptiveControl || state.buildingInsights;
}

/**
 * @param stored - Value under STORE_KEY_EXTERNAL_INDOOR_TEMP
 * @returns true when it is a received temperature
 */
export function isReceivedIndoorTemperature(stored: unknown): boolean {
  return typeof stored === 'number' && Number.isFinite(stored);
}
