/**
 * Write origin — which route in this app started a Modbus write.
 *
 * The route travels with the call chain (AsyncLocalStorage), so only the
 * entry points (flow run listener, capability listener, control cycle,
 * dashboard callback, settings) set it. ModbusTcpService reads it when it
 * writes a register.
 */

import { AsyncLocalStorage } from 'async_hooks';

export type WriteOrigin = 'flow' | 'capability' | 'adaptive' | 'dashboard' | 'settings' | 'app';

const storage = new AsyncLocalStorage<WriteOrigin>();

/** Run fn with this origin; replaces an origin set further up the chain. */
export function withWriteOrigin<T>(origin: WriteOrigin, fn: () => T): T {
  return storage.run(origin, fn);
}

/**
 * Run fn with this origin only if no origin is set yet.
 * Used for capability listeners: a flow that writes through a capability stays 'flow'.
 */
export function withDefaultWriteOrigin<T>(origin: WriteOrigin, fn: () => T): T {
  if (storage.getStore() !== undefined) return fn();
  return storage.run(origin, fn);
}

/**
 * Run fn without an origin. Used for timers of the transport itself (polling,
 * reconnect), so they do not inherit the origin of the call that connected.
 */
export function withoutWriteOrigin<T>(fn: () => T): T {
  return storage.exit(fn);
}

/** Origin of the current call chain; 'app' for a write from an unmarked route. */
export function currentWriteOrigin(): WriteOrigin {
  return storage.getStore() ?? 'app';
}
