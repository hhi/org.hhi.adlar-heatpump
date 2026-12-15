/* eslint-disable import/no-unresolved, node/no-missing-import, import/extensions */
import type Homey from 'homey';
import { nextLocalMidnight, resolveHomeyTimezone, startOfLocalDay } from './utils/time-format';

const cards = {
  daily_consumption_threshold: 'threshold',
  daily_cost_threshold: 'threshold',
  total_consumption_milestone: 'milestone',
} as const;

type CardId = keyof typeof cards;

export function registerEnergyFlowThresholds(flow: Homey.Device['homey']['flow']): void {
  for (const [id, argument] of Object.entries(cards)) {
    flow.getDeviceTriggerCard(id).registerRunListener(async (args, state) => (
      Number(args[argument]) === state?.threshold
    ));
  }
}

/** Called serially by the device's energy accumulation loop. */
export class EnergyFlowThresholds {
  private readonly device: Homey.Device;
  private readonly logger: (message: string, ...args: unknown[]) => void;
  private readonly retryFrom = new Map<CardId, { period: string; value: number }>();

  constructor(device: Homey.Device, logger: (message: string, ...args: unknown[]) => void) {
    this.device = device;
    this.logger = logger;
  }

  async checkDailyCost(
    previous: number, current: number, consumption: number, now: number,
    optimizer: { getPriceData(): { timestamp: number; price: number }[] },
  ): Promise<void> {
    await this.check('daily_cost_threshold', previous, current, now, () => {
      const timeZone = resolveHomeyTimezone(this.device.homey);
      const date = new Date(now);
      const start = startOfLocalDay(date, timeZone).getTime();
      const end = nextLocalMidnight(date, timeZone).getTime();
      const prices = optimizer.getPriceData().filter((p) => p.timestamp >= start && p.timestamp < end);
      return {
        daily_cost: current,
        daily_consumption: consumption,
        average_price: prices.length ? prices.reduce((sum, p) => sum + p.price, 0) / prices.length : 0,
      };
    });
  }

  async check(
    id: CardId, previous: number, current: number, now: number,
    tokens: (threshold: number) => Record<string, number>,
  ): Promise<void> {
    const cost = id === 'daily_cost_threshold';
    // Energy inputs accept whole kWh. Costs accept half euros and must strictly exceed the threshold.
    const bucket = cost ? (value: number) => Math.ceil(value * 2) : Math.floor;
    const retry = this.retryFrom.get(id);
    if (!retry && bucket(current) <= bucket(previous)) return;

    const lifetime = id === 'total_consumption_milestone';
    const period = lifetime ? 'lifetime' : new Date(now).toLocaleDateString('en-CA', {
      timeZone: resolveHomeyTimezone(this.device.homey),
    });
    const from = retry?.period === period ? Math.min(retry.value, previous) : previous;
    if (retry && bucket(current) <= bucket(from)) return;

    try {
      const card = this.device.homey.flow.getDeviceTriggerCard(id);
      const args: Record<string, unknown>[] = await card.getArgumentValues(this.device);
      const thresholds = new Set(args.map((a) => Number(a[cards[id]])));
      const key = lifetime ? 'triggered_energy_milestones' : `${id}_history`;
      const history = this.device.getStoreValue(key);
      // Older versions also stored their milestones as a list of kWh values.
      const saved = lifetime ? history : history?.period === period && history.thresholds;
      const fired = new Set<number>(Array.isArray(saved) ? saved : []);
      for (const threshold of thresholds) {
        const crossed = cost ? from <= threshold && current > threshold : from < threshold && current >= threshold;
        if (!Number.isFinite(threshold) || threshold <= 0 || !crossed || fired.has(threshold)) continue;

        fired.add(threshold);
        const save = () => this.device.setStoreValue(key, lifetime ? [...fired] : { period, thresholds: [...fired] });
        // Reserve before dispatch so a restart cannot repeat a delivered milestone.
        await save();
        try {
          await card.trigger(this.device, tokens(threshold), { threshold });
        } catch (error) {
          fired.delete(threshold);
          await save();
          throw error;
        }
      }
      this.retryFrom.delete(id);
    } catch (error) {
      this.retryFrom.set(id, { period, value: from });
      this.logger(`Could not process energy Flow ${id}`, error);
    }
  }
}
