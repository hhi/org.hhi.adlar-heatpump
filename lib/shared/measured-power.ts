export interface MeasuredPower {
  value: number;
  source: 'external' | 'internal';
  confidence: 'high' | 'medium';
  timestamp: number;
  validUntil: number;
}

export interface InternalPowerReading {
  value: number;
  timestamp: number;
}

/** Select actual non-negative readings; absence never becomes an estimated standby load. */
export function selectMeasuredPower(
  externalValue: unknown,
  externalReceivedAt: number,
  externalTtlMs: number,
  internal: InternalPowerReading | null,
  internalTtlMs: number,
  now: number,
): MeasuredPower | null {
  if (typeof externalValue === 'number' && Number.isFinite(externalValue) && externalValue >= 0
    && externalReceivedAt > 0 && now >= externalReceivedAt && now <= externalReceivedAt + externalTtlMs) {
    return {
      value: externalValue,
      source: 'external',
      confidence: 'high',
      timestamp: now,
      validUntil: externalReceivedAt + externalTtlMs,
    };
  }
  if (internal && Number.isFinite(internal.value) && internal.value >= 0
    && Number.isFinite(internal.timestamp) && internal.timestamp > 0
    && now >= internal.timestamp && now <= internal.timestamp + internalTtlMs) {
    return {
      value: internal.value,
      source: 'internal',
      confidence: 'medium',
      timestamp: now,
      validUntil: internal.timestamp + internalTtlMs,
    };
  }
  return null;
}

/** More than a minute at full power; a larger difference is not a missed save */
const MAX_UNSAVED_KWH = 0.5;

/**
 * Meter reading to continue from after a start. The counters are saved once a minute, so after an
 * unexpected stop the shown reading can be slightly ahead of the stored one. A meter must not run back.
 */
export function resumeMeter(stored: number, shown: unknown): number {
  // Up to 0.01 kWh is the rounding of the shown reading
  return typeof shown === 'number' && shown - stored > 0.01 && shown - stored <= MAX_UNSAVED_KWH ? shown : stored;
}
