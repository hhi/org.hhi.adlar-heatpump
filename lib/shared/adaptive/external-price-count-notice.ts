/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import type { NoticeTarget } from '../deprecated-card-notice';
import type { PriceInputInterval } from './external-price-input';

/**
 * v3.18.0: tells the user when the number of energy prices does not match the setting price_input_interval.
 * The prices are used as they are: the number is a strong hint, not proof (at 16:00, 32 prices are the hours
 * until the end of tomorrow or the quarters until the end of today).
 */

/** Store: the setting that was reported and when the last unexpected list came in. */
export const PRICE_COUNT_NOTICE_STORE_KEY = 'external_price_count_notice';

/** Day-ahead prices reach at most until the end of tomorrow: 49 hours on the day the clock goes back. */
const MAX_HOURLY_PRICES = 50;
const QUARTERS_PER_HOUR = 4;

/** Two days without an unexpected list: a flow that sends a wrong list every day reports it once. */
const REPEAT_AFTER_MS = 48 * 60 * 60 * 1000;

/** The number of hours or quarters in the list as sent, empty places included. */
export function countSentPrices(pricesJson: string): number {
  const prices: unknown = JSON.parse(pricesJson);
  if (Array.isArray(prices)) return prices.length;
  const offsets = Object.keys(prices as object).map((key) => parseInt(key, 10)).filter((offset) => offset >= 0);
  return offsets.length > 0 ? Math.max(...offsets) + 1 : 0;
}

/**
 * Per hour: more prices than day-ahead prices can have. Per quarter: no whole number of hours, so the
 * prices are per hour or the list does not start at the beginning of the hour.
 */
export function isUnexpectedPriceCount(count: number, interval: PriceInputInterval): boolean {
  return interval === 'quarter' ? count % QUARTERS_PER_HOUR !== 0 : count > MAX_HOURLY_PRICES;
}

/** Shows one notice for an unexpected number of prices. Never throws: the prices have already been accepted. */
export async function reportUnexpectedPriceCount(
  target: NoticeTarget,
  pricesJson: string,
  interval: PriceInputInterval,
  logger: (message: string, ...args: unknown[]) => void,
): Promise<void> {
  try {
    const count = countSentPrices(pricesJson);
    if (!isUnexpectedPriceCount(count, interval)) return;
    logger(`Energy prices: ${count} prices do not match the setting 'per ${interval}'`);

    const now = Date.now();
    const last = target.getStoreValue(PRICE_COUNT_NOTICE_STORE_KEY) as { interval?: unknown; at?: unknown } | null;
    const reported = last?.interval === interval && typeof last.at === 'number' && now - last.at < REPEAT_AFTER_MS;
    if (!reported) {
      await target.homey.notifications.createNotification({
        excerpt: `${target.getName()}: ${target.homey.__(`flow_notices.price_count_per_${interval}`, { count })}`,
      });
    }
    await target.setStoreValue(PRICE_COUNT_NOTICE_STORE_KEY, { interval, at: now });
  } catch (error) {
    logger('Energy prices: failed to report the number of prices', { error: (error as Error).message });
  }
}
