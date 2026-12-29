/**
 * Highest solar radiation that is possible at a place and moment, with a clear sky.
 *
 * Used to limit radiation from other sources. A Flow can deliver a wrong or old value, such as
 * 500 W/m² at sunrise, and the building model would learn a wrong solar gain from it.
 *
 * @module lib/shared/utils/clear-sky
 */

const RAD = Math.PI / 180;
/** Location of the settings as long as the user has not set one (Amsterdam) */
const DEFAULT_LAT = 52.37;
const DEFAULT_LON = 4.90;
/** The house can then be further south, where the sun is stronger; this is the south of France */
const SOUTHERNMOST_LAT = 43;
/** Bright clouds beside the sun reflect extra light; measurements exceed the clear sky by up to a quarter */
const CLOUD_MARGIN = 1.25;
/** Light of the sky around sunrise and sunset (W/m²) */
const TWILIGHT_MARGIN = 25;
/** Below this height of the sun it is dark */
const DARK_ELEVATION_SIN = Math.sin(-6 * RAD);
/** The sun runs up to 16 minutes ahead of or behind the clock; 5 degrees is 20 minutes */
const HOUR_ANGLE_MARGIN = 5;

/** Sine of the height of the sun, at its highest within 20 minutes of the given moment */
function sinElevation(date: Date, latitude: number, longitude: number): number {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = (date.getTime() - startOfYear) / 86400000;
  const declination = 23.45 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81)) * RAD;
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const solarHour = (((utcHours + longitude / 15) % 24) + 24) % 24;
  const hourAngle = Math.max(0, Math.abs(solarHour - 12) * 15 - HOUR_ANGLE_MARGIN) * RAD;
  return Math.sin(latitude * RAD) * Math.sin(declination)
    + Math.cos(latitude * RAD) * Math.cos(declination) * Math.cos(hourAngle);
}

/** Highest radiation on a horizontal surface, as weather services report it (W/m²) */
export function maxHorizontalRadiation(date: Date, latitude: number, longitude: number): number {
  const sin = sinElevation(date, latitude, longitude);
  if (sin <= DARK_ELEVATION_SIN) return 0;
  // Haurwitz clear sky model
  const clearSky = sin > 0 ? 1098 * sin * Math.exp(-0.057 / sin) : 0;
  return clearSky * CLOUD_MARGIN + TWILIGHT_MARGIN;
}

/**
 * Highest radiation on a surface that faces the sun (W/m²). Sloping solar panels catch more than a
 * horizontal surface, in winter up to three times as much.
 */
export function maxTiltedRadiation(date: Date, latitude: number, longitude: number): number {
  const sin = sinElevation(date, latitude, longitude);
  const horizontal = maxHorizontalRadiation(date, latitude, longitude);
  if (sin <= 0) return horizontal;
  // Meinel: direct sunlight after the path through the atmosphere, plus the light of the sky
  const direct = 1353 * 0.7 ** ((1 / Math.max(sin, 0.03)) ** 0.678);
  return Math.max(horizontal, direct * CLOUD_MARGIN + 0.15 * horizontal + TWILIGHT_MARGIN);
}

/**
 * Limit radiation (W/m²) to what a clear sky gives at this place and moment.
 *
 * @param surface - 'horizontal' for weather services, 'tilted' for radiation derived from solar panels
 */
export function limitToClearSky(
  radiation: number,
  surface: 'horizontal' | 'tilted',
  date: Date,
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): number {
  let lat = latitude ?? DEFAULT_LAT;
  const lon = longitude ?? DEFAULT_LON;
  if (Math.abs(lat - DEFAULT_LAT) <= 0.005 && Math.abs(lon - DEFAULT_LON) <= 0.005) lat = SOUTHERNMOST_LAT;
  const max = surface === 'tilted' ? maxTiltedRadiation(date, lat, lon) : maxHorizontalRadiation(date, lat, lon);
  return Math.min(radiation, max);
}
