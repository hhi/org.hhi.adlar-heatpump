/**
 * Decides from the measurements when an oil return starts and stops (v3.19.0)
 *
 * - The state changes only after two equal measurements in a row: the heat pump sometimes answers a different
 *   request, and one wrong answer must not start a Flow. Pass new measurements only, no cached values.
 * - The first state after a start or a gap in the measurements only sets the sensor: it is unknown when that
 *   state began, so it starts no Flow.
 *
 * @module lib/shared/oil-return-tracker
 */

export const OIL_RETURN_STATE = 'adlar_state_oil_return';
export const OIL_RETURN_STARTED = 'oil_return_started';
export const OIL_RETURN_STOPPED = 'oil_return_stopped';

export interface OilReturnOutput {
  /** Set the sensor. */
  show: (active: boolean) => void;
  /** Start the Flow card with this ID. */
  trigger: (cardId: string) => void;
}

export class OilReturnTracker {
  private readonly output: OilReturnOutput;
  private active: boolean | null = null; // null: not known (yet)
  private previous: boolean | null = null;
  private seenAt: number | null = null;

  constructor(output: OilReturnOutput) {
    this.output = output;
  }

  observe(measured: boolean, maxGapMs: number, now: number = Date.now()): void {
    const elapsed = this.seenAt === null ? -1 : now - this.seenAt;
    if (elapsed < 0 || elapsed > maxGapMs) {
      this.active = null;
      this.previous = null;
    }
    const confirmed = measured === this.previous;
    this.previous = measured;
    this.seenAt = now;
    if (!confirmed || measured === this.active) return;

    const isFirst = this.active === null;
    this.active = measured;
    this.output.show(measured);
    if (!isFirst) this.output.trigger(measured ? OIL_RETURN_STARTED : OIL_RETURN_STOPPED);
  }
}
