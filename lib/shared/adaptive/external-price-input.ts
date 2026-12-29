/**
 * v3.18.0: converts the energy prices a user sends to what the EnergyPriceOptimizer works with:
 * one bare market price (€/kWh excl. VAT, supplier fee and energy tax) per hour.
 *
 * The device settings tell what is sent:
 * - price_input_interval: 'hour' (default) or 'quarter' (the app averages the quarters per hour)
 * - price_input_type: 'market' (default) or 'all_in' (VAT, supplier fee and energy tax are taken off
 *   first, so calculateEffectivePrice() does not count them twice)
 *
 * With the defaults the prices pass unchanged.
 */

export type PriceInputInterval = 'hour' | 'quarter';
export type PriceInputType = 'market' | 'all_in';

export interface PriceInputOptions {
  interval: PriceInputInterval;
  type: PriceInputType;
  /** The surcharges of the optimizer, so that adding them again gives the price that was sent */
  surcharges: { storageFee: number; energyTax: number; vatPercentage: number };
  /** Bare market prices outside this range (€/kWh) are left out of the average of an hour */
  range: { MIN: number; MAX: number };
}

const QUARTERS_PER_HOUR = 4;

/** Missing or unknown values (devices added before v3.18.0) give the defaults. */
export function resolvePriceInput(
  getSetting: (key: string) => unknown,
): { interval: PriceInputInterval; type: PriceInputType } {
  return {
    interval: getSetting('price_input_interval') === 'quarter' ? 'quarter' : 'hour',
    type: getSetting('price_input_type') === 'all_in' ? 'all_in' : 'market',
  };
}

/** Rounded to 6 decimals: a price of exactly a threshold must not end up just below it. */
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

type Convert = (price: number) => number;

/** Average of the bare prices per hour; the first price belongs to the first quarter of the current hour. */
function averagePerHour(
  prices: Record<string, number>, toMarketPrice: Convert, range: { MIN: number; MAX: number },
): Record<string, number> {
  const hours = new Map<number, number[]>();
  for (const [key, price] of Object.entries(prices)) {
    const quarter = parseInt(key, 10);
    const marketPrice = typeof price === 'number' && Number.isFinite(price) ? toMarketPrice(price) : NaN;
    // Rounded as the optimizer sees it, so the limit is the same as for a price per hour
    const valid = round6(marketPrice) >= range.MIN && round6(marketPrice) <= range.MAX;
    if (!Number.isNaN(quarter) && quarter >= 0 && valid) {
      const hour = Math.floor(quarter / QUARTERS_PER_HOUR);
      hours.set(hour, [...(hours.get(hour) ?? []), marketPrice]);
    }
  }
  return Object.fromEntries(
    [...hours.entries()].map(([hour, values]) => [
      String(hour),
      round6(values.reduce((sum, value) => sum + value, 0) / values.length),
    ]),
  );
}

/**
 * @param prices - Prices as sent, with the hour or quarter offset as key (0 = start of the current hour)
 * @returns Bare market prices with the hour offset as key
 */
export function toHourlyMarketPrices(
  prices: Record<string, number>,
  options: PriceInputOptions,
): Record<string, number> {
  const { storageFee, energyTax, vatPercentage } = options.surcharges;
  const allIn = options.type === 'all_in';
  const toMarketPrice: Convert = (price) => (allIn ? (price - storageFee - energyTax) / (1 + vatPercentage / 100) : price);

  if (options.interval === 'quarter') return averagePerHour(prices, toMarketPrice, options.range);
  if (!allIn) return prices;
  return Object.fromEntries(
    Object.entries(prices).map(([hour, price]) => [
      hour,
      // Values that are not a number stay as they are; the optimizer skips and reports them
      typeof price === 'number' && Number.isFinite(price) ? round6(toMarketPrice(price)) : price,
    ]),
  );
}
