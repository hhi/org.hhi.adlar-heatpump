/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import type Homey from 'homey';

const HYSTERESIS = 0.05;
const COOLDOWN_MS = 5 * 60 * 1000;

interface ThresholdArguments {
  threshold?: unknown;
}

interface ThresholdState {
  above: boolean;
  lastTriggeredAt: number | null;
}

interface RegisteredTrigger {
  card: Homey.FlowCardTriggerDevice;
  revision: number;
}

type FlowManager = Homey.Device['homey']['flow'];

const triggers = new WeakMap<FlowManager, RegisteredTrigger>();

function readThreshold(args: ThresholdArguments | undefined): number | undefined {
  const value = args?.threshold;
  const threshold = typeof value === 'string' ? Number(value) : value;
  return typeof threshold === 'number' && Number.isFinite(threshold) && threshold > 0 ? threshold : undefined;
}

export function registerPowerThresholdTrigger(flow: FlowManager): void {
  const card = flow.getDeviceTriggerCard('power_threshold_exceeded');
  const trigger = { card, revision: 0 };

  card.on('update', () => {
    trigger.revision += 1;
  });
  card.registerRunListener(async (args: ThresholdArguments, state?: { threshold: number }) => {
    const threshold = readThreshold(args);
    return threshold !== undefined && threshold === state?.threshold;
  });

  triggers.set(flow, trigger);
}

export class PowerThresholdMonitor {
  private thresholds = new Map<number, ThresholdState>();
  private revision = -1;
  private generation = 0;

  private readonly device: Homey.Device;
  private readonly logger: (message: string, ...args: unknown[]) => void;

  constructor(device: Homey.Device, logger: (message: string, ...args: unknown[]) => void) {
    this.device = device;
    this.logger = logger;
  }

  async check(power: number, now: number): Promise<void> {
    const trigger = triggers.get(this.device.homey.flow);
    if (!trigger) return;

    const { generation } = this;
    const { revision } = trigger;
    if (this.revision !== revision) {
      try {
        const argumentsPerFlow: ThresholdArguments[] = await trigger.card.getArgumentValues(this.device);
        if (this.generation !== generation || trigger.revision !== revision) return;

        const activeThresholds = new Map<number, ThresholdState>();
        for (const args of argumentsPerFlow) {
          const threshold = readThreshold(args);
          if (threshold !== undefined) {
            activeThresholds.set(threshold, this.thresholds.get(threshold) ?? { above: false, lastTriggeredAt: null });
          }
        }
        this.thresholds = activeThresholds;
        this.revision = revision;
      } catch (error) {
        this.logger('PowerThresholdMonitor: Could not read Flow thresholds:', error);
        return;
      }
    }

    for (const [threshold, state] of this.thresholds) {
      if (this.generation !== generation || trigger.revision !== revision) return;

      if (power < threshold * (1 - HYSTERESIS)) {
        state.above = false;
      } else if (power > threshold && !state.above) {
        if (state.lastTriggeredAt !== null && now - state.lastTriggeredAt < COOLDOWN_MS) {
          state.above = true;
          continue;
        }

        try {
          await trigger.card.trigger(this.device, {
            current_power: Math.round(power),
            threshold_power: threshold,
          }, { threshold });

          state.above = true;
          state.lastTriggeredAt = now;
        } catch (error) {
          this.logger('PowerThresholdMonitor: Could not trigger Flow:', error);
        }
      }
    }
  }

  reset(): void {
    this.generation += 1;
    this.revision = -1;
    this.thresholds.clear();
  }
}
