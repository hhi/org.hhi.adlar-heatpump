/* eslint-disable import/extensions, import/no-unresolved, node/no-missing-import */
/**
 * How much cheaper one kWh is today in the cheapest block than on average.
 *
 * Only prices are compared: how much electricity the heat pump will use is not known in advance.
 *
 * @module lib/shared/adaptive/price-day-advantage
 */

import { nextLocalMidnight, startOfLocalDay } from '../utils/time-format';

const MS_PER_HOUR = 3600 * 1000;

/** Share of the hours of today that must be known; with fewer the average says too little about the day */
export const MIN_KNOWN_SHARE = 0.75;

export interface HourPrice {
  /** Start of the hour (ms) */
  timestamp: number;
  /** €/kWh */
  price: number;
}

/**
 * Average price of today minus the average price of the cheapest block of consecutive hours today (€/kWh),
 * or null while too few prices are known. Hours that have passed count, so the amount is the same all day.
 */
export function calculateDayAdvantage(
  prices: HourPrice[],
  blockHours: number,
  now: number,
  timeZone: string,
): number | null {
  if (!Number.isInteger(blockHours) || blockHours < 1) return null;
  const dayStart = startOfLocalDay(new Date(now), timeZone).getTime();
  const dayEnd = nextLocalMidnight(new Date(now), timeZone).getTime();

  const byHour = new Map<number, number>();
  prices.forEach((p) => {
    if (p.timestamp >= dayStart && p.timestamp < dayEnd && Number.isFinite(p.price)) byHour.set(p.timestamp, p.price);
  });
  if (byHour.size < ((dayEnd - dayStart) / MS_PER_HOUR) * MIN_KNOWN_SHARE) return null;

  let cheapest = Infinity;
  byHour.forEach((_, start) => {
    let sum = 0;
    for (let i = 0; i < blockHours; i++) {
      const price = byHour.get(start + i * MS_PER_HOUR);
      if (price === undefined) return; // The block runs past midnight or over a gap
      sum += price;
    }
    cheapest = Math.min(cheapest, sum / blockHours);
  });
  if (!Number.isFinite(cheapest)) return null;

  const average = Array.from(byHour.values()).reduce((sum, price) => sum + price, 0) / byHour.size;
  return Math.max(0, average - cheapest);
}
