/* eslint-disable import/prefer-default-export */
/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import Homey from 'homey';
import TuyAPI from 'tuyapi';
import { promises as dnsPromises } from 'dns';
import { DeviceConstants } from '../constants';
import { TuyaErrorCategorizer, CategorizedError } from '../../shared/error-types';
import { getZonedDate } from '../../shared/utils/time-format';

export interface TuyaConnectionOptions {
  device: Homey.Device;
  logger?: (message: string, ...args: unknown[]) => void;
  onData?: (data: { dps: Record<number, unknown> }) => void;
  onDpRefresh?: (data: { dps: Record<number, unknown> }) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
  onError?: (error: CategorizedError) => void;
}

export interface TuyaDeviceConfig {
  id: string;
  key: string;
  ip: string;
  version?: string;
}

export interface ConnectionStatus {
  isConnected: boolean;
  lastConnected: number | null;
  lastDisconnected: number | null;
  consecutiveFailures: number;
  circuitBreakerOpen: boolean;
  backoffMultiplier: number;
  connectionAttempts: number;
}

type TelemetryResponsePath = 'data' | 'dp_refresh' | 'none';
type TelemetryDetector = 'layer0' | 'layer1' | 'layer2' | 'layer3' | 'layer4' | 'clean';

interface TuyaTelemetryDay {
  date: string;
  dataEvents: number;
  dpRefreshEvents: number;
  layer1: Record<TelemetryResponsePath | 'request_failed', number>;
  layer2: Record<TelemetryResponsePath | 'request_failed', number>;
  detectors: Record<TelemetryDetector, number>;
  disconnectsZombie: number;
  reconnectAttempts: number;
  instancesCreated: number;
  instancesReusedOnReconnect: number;
  recoveryCount: number;
  totalRecoveryMs: number;
}

interface TuyaConnectionTelemetry {
  version: 1;
  days: TuyaTelemetryDay[];
}

const createTelemetryDay = (date: string): TuyaTelemetryDay => ({
  date,
  dataEvents: 0,
  dpRefreshEvents: 0,
  layer1: {
    data: 0, dp_refresh: 0, none: 0, request_failed: 0,
  },
  layer2: {
    data: 0, dp_refresh: 0, none: 0, request_failed: 0,
  },
  detectors: {
    layer0: 0, layer1: 0, layer2: 0, layer3: 0, layer4: 0, clean: 0,
  },
  disconnectsZombie: 0,
  reconnectAttempts: 0,
  instancesCreated: 0,
  instancesReusedOnReconnect: 0,
  recoveryCount: 0,
  totalRecoveryMs: 0,
});

export class TuyaConnectionService {
  private device: Homey.Device;
  private logger: (message: string, ...args: unknown[]) => void;
  private tuya: TuyAPI | null = null;
  private isConnected = false;
  private connectionOperation: Promise<void> | null = null;
  private reinitialization: Promise<boolean> | null = null;
  private cancelConnectionWait: ((error: Error) => void) | null = null;

  // Daily disconnect counter tracking (vNext)
  private readonly DAILY_DISCONNECT_COUNT_KEY = 'daily_disconnect_count';
  private readonly DAILY_DISCONNECT_DATE_KEY = 'daily_disconnect_date';
  private readonly CONNECTION_TELEMETRY_KEY = 'tuya_connection_telemetry';
  private readonly CONNECTION_TELEMETRY_RETENTION_DAYS = 14;

  // Connection status tracking (v0.99.47, enhanced v0.99.61 with timestamps, v2.6.1 added 'initializing')
  private currentStatus: 'connected' | 'disconnected' | 'reconnecting' | 'error' | 'initializing' = 'initializing';
  private lastStatusChangeTime: number = Date.now(); // Timestamp of last status change

  // Error recovery state
  private consecutiveFailures = 0;
  private backoffMultiplier = 1;
  private circuitBreakerOpen = false;
  private circuitBreakerOpenTime = 0;
  private circuitBreakerResetTime = 5 * 60 * 1000; // 5 minutes
  private maxBackoffSeconds = 300; // 5 minutes
  private connectionAttempts = 0;
  private passiveReconnectionAttempts = 0; // v1.0.12 - Track passive (find+connect) attempts

  // Persistent outage tracking (v1.0.5 - Proposal 1)
  private outageStartTime = 0; // When current outage began
  private totalOutageDuration = 0; // Cumulative outage duration
  private hasEverConnected = false; // Track if we've successfully connected at least once (v1.0.6 bugfix)

  // Next reconnection tracking (v1.0.6 - UX improvement)
  private nextReconnectionTime = 0; // When next reconnection attempt is scheduled
  private readonly MAX_RECONNECTION_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes guaranteed max (v1.0.6)

  // Circuit breaker cycle limit (v1.0.5 - Proposal 2)
  private circuitBreakerCycles = 0;
  private readonly MAX_CIRCUIT_BREAKER_CYCLES = 3; // 3 cycles = 15 min total

  // User-visible outage tracking: one notification after a sustained outage, then optional recovery.
  private outageId: string | null = null;
  private outageNotificationSent = false;

  // Public status follows confirmed data recovery, independently of transport retries.
  private publicConnected: boolean | null = null;
  private publicAvailabilityApplied = false;
  private publicStatusChangedAt = Date.now();
  private publicOutageStartedAt = 0;
  private publicRecoveryAttempts = 0;
  private publicOutageTimer: NodeJS.Timeout | null = null;
  private publicStatusWrites: Promise<void> = Promise.resolve();
  private publicStatusDestroyed = false;

  // Intervals
  private reconnectInterval: NodeJS.Timeout | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private dpsRefreshInterval: NodeJS.Timeout | null = null; // v1.0.3

  // Data event tracking for zombie detection (v1.0.16)
  private lastDataEventReceived = 0;
  private lastDataEventSource: Exclude<TelemetryResponsePath, 'none'> | null = null;
  private lastSuccessfulRequestAt = 0;

  // Connection health tracking (v0.99.98)
  private lastDataEventTime: number = Date.now();
  private lastHeartbeatTime: number = 0;
  private heartbeatInProgress = false;
  private queryInProgress = false; // v1.3.11 - Prevent concurrent TuyaAPI queries that cause disconnect events

  // Layer 0: Native heartbeat monitoring (v1.1.2)
  private lastNativeHeartbeatTime: number = 0;
  private nativeHeartbeatMonitorInterval: NodeJS.Timeout | null = null;
  private readonly NATIVE_HEARTBEAT_TIMEOUT_MS = 35000; // 35 seconds (TuyaAPI heartbeat is ~10s, allow 3.5x margin)

  // Data event context tracking (v2.0.3 - improved diagnostic logging)
  private dataEventContext: string = 'spontaneous';
  private contextResetTimer: NodeJS.Timeout | null = null;

  // ADR-002 A1 / ADR-003 F1-1: persistent, passive connection instrumentation.
  private connectionTelemetry: TuyaConnectionTelemetry = { version: 1, days: [] };
  private telemetryPersistTimer: NodeJS.Timeout | null = null;
  private telemetryIncidentStartedAt = 0;
  private telemetryIncidentDetector: TelemetryDetector | null = null;

  // Zombie recovery escalation counter (ADR-026)
  private zombieRecoveryAttempts = 0; // Escalating zombie recovery counter (ADR-026)

  // Diagnostic tracking for 06:35 disconnect investigation (v1.0.4)
  private lastDisconnectSource: string | null = null;
  private lastDisconnectTime: number = 0;

  // Device configuration storage for TuyAPI instance recreation (v1.3.8 - critical bugfix)
  // CRITICAL: Store config to allow TuyAPI instance recreation after disconnect() sets tuya=null
  // Without this, reconnection attempts silently fail when tuya is null (v1.0.36 regression)
  private deviceConfig: TuyaDeviceConfig | null = null;

  // Event handlers
  private onDataHandler?: (data: { dps: Record<number, unknown> }) => void;
  private onDpRefreshHandler?: (data: { dps: Record<number, unknown> }) => void;
  private onConnectedHandler?: () => void;
  private onDisconnectedHandler?: () => void;
  private onErrorHandler?: (error: CategorizedError) => void;

  /** Reference to the deep socket error handler for targeted cleanup (v2.9.22) */
  private deepSocketErrorHandler: ((error: Error) => void) | null = null;

  /**
   * Manages a local Tuya device connection with reconnection/backoff, event handling,
   * and safe command dispatch.
   * @param options.device - owning Homey device
   * @param options.logger - optional logger function
   * @param options.onData - callback invoked when `data` events arrive
   * @param options.onDpRefresh - callback for `dp-refresh` events
   * @param options.onConnected/onDisconnected/onError - lifecycle callbacks
   */
  constructor(options: TuyaConnectionOptions) {
    this.device = options.device;
    this.logger = options.logger || (() => { });
    this.onDataHandler = options.onData;
    this.onDpRefreshHandler = options.onDpRefresh;
    this.onConnectedHandler = options.onConnected;
    this.onDisconnectedHandler = options.onDisconnected;
    this.onErrorHandler = options.onError;
  }

  /**
   * Initialize the underlying Tuya/TuyAPI instance using the provided config.
   * - Validates config and creates the `TuyAPI` instance.
   * - Does not necessarily connect immediately (see connectTuya()).
   * @param config - Tuya device config (id, key, ip, version)
   */
  initialize(config: TuyaDeviceConfig): Promise<void> {
    return this.runConnectionOperation(() => this.initializeConnection(config));
  }

  private async initializeConnection(config: TuyaDeviceConfig): Promise<void> {
    this.logger('TuyaConnectionService: Initializing Tuya device connection');

    try {
      // Store config for TuyAPI instance recreation (v1.3.8 - critical bugfix)
      // CRITICAL: Allows reconnection after disconnect() sets tuya=null (v1.0.36 regression fix)
      this.deviceConfig = config;

      // Restore last connection timestamp AND status from store (persists across app updates)
      const storedTimestamp = await this.device.getStoreValue('last_connection_timestamp');
      const storedStatus = await this.device.getStoreValue('last_connection_status');

      if (storedTimestamp && typeof storedTimestamp === 'number') {
        const daysSinceLastConnection = (Date.now() - storedTimestamp) / (1000 * 60 * 60 * 24);
        // Only restore if less than 7 days old (prevent showing very stale timestamps)
        if (daysSinceLastConnection < 7) {
          this.lastStatusChangeTime = storedTimestamp;

          // Restore status if valid (v1.0.6 - prevents showing stale "disconnected" at startup)
          if (storedStatus && typeof storedStatus === 'string'
            && ['connected', 'disconnected', 'reconnecting', 'error'].includes(storedStatus)) {
            this.currentStatus = storedStatus as 'connected' | 'disconnected' | 'reconnecting' | 'error';
            this.logger(`TuyaConnectionService: Restored connection status '${storedStatus}' from ${new Date(storedTimestamp).toISOString()}`);
          } else {
            this.logger(`TuyaConnectionService: Restored timestamp from ${new Date(storedTimestamp).toISOString()}`);
          }
        } else {
          this.logger(`TuyaConnectionService: Stored timestamp too old (${Math.round(daysSinceLastConnection)} days), using current time`);
        }
      }

      const publicStatus = this.device.getCapabilityValue('adlar_connection_active');
      if (typeof publicStatus === 'boolean') {
        this.publicConnected = publicStatus;
        const publicTimestamp = await this.device.getStoreValue('public_connection_timestamp');
        if (typeof publicTimestamp === 'number') this.publicStatusChangedAt = publicTimestamp;
      }

      // Initialize daily disconnect counter from store (vNext)
      await this.initializeDailyDisconnectCounter();
      await this.initializeConnectionTelemetry();
      await this.publishTelemetryCapabilities();
      if (this.publicStatusDestroyed) throw new Error('Tuya connection service has stopped');

      // Create Tuya device instance
      this.tuya = new TuyAPI({
        id: config.id,
        key: config.key,
        ip: config.ip,
        version: config.version || '3.3',
      });
      this.recordConnectionTelemetry((day) => {
        day.instancesCreated += 1;
      });

      this.setupTuyaEventHandlers();

      // Startup delay: allow previous app instance's TCP socket to be released (ADR-026 Optie B)
      // Best-effort: covers fast restarts; persistent zombies handled by Optie A escalation
      await this.waitForConnection(5000);
      this.logger('TuyaConnectionService: Startup delay complete — proceeding with initial connection');

      // Attempt initial connection
      await this.establishConnection();

      // Install deep socket error handler AFTER connection (v0.99.49)
      // CRITICAL: TuyAPI creates the .device object during .connect(), not during constructor
      // We must install the handler AFTER the socket is created
      this.installDeepSocketErrorHandler();

      // Install TCP keep-alive to prevent silent socket closes (v1.0.32)
      // NAT gateways/firewalls close idle TCP connections after 15-30 minutes
      // Keep-alive probes every 5 minutes to keep connection alive
      this.installTCPKeepAlive();

      // Start reconnection monitoring
      this.startReconnectInterval();

      // Start heartbeat monitoring (v0.99.98)
      this.startHeartbeat();

      // Start periodic DPS refresh to prevent idle timeouts (v1.0.3)
      this.startPeriodicDpsRefresh();

      this.logger('TuyaConnectionService: Initialization completed successfully');

    } catch (error) {
      this.logger('TuyaConnectionService: Error during initialization:', error);
      throw error;
    }
  }

  /**
   * Reinitialize TuyaConnectionService with new credentials (for repair mode).
   * - Disconnects and destroys the old Tuya instance
   * - Creates a new TuyAPI instance with updated credentials
   * - Reattaches event handlers and attempts connection
   * @param config - Updated Tuya device config (id, key, ip, version)
   */
  reinitialize(config: TuyaDeviceConfig): Promise<boolean> {
    // Let an active attempt finish, but apply only the newest queued settings.
    const request: Promise<boolean> = Promise.resolve(this.connectionOperation).catch(() => undefined).then(async (): Promise<boolean> => {
      if (this.reinitialization !== request) return false;

      try {
        await this.runConnectionOperation(() => this.reinitializeConnection(config));
      } catch (error) {
        if (this.reinitialization !== request) return false;
        throw error;
      }
      return this.reinitialization === request;
    }).finally(() => {
      if (this.reinitialization === request) this.reinitialization = null;
    });
    this.reinitialization = request;
    return request;
  }

  private async reinitializeConnection(config?: TuyaDeviceConfig): Promise<void> {
    this.logger('TuyaConnectionService: Reinitializing with new credentials (repair mode)');

    try {
      // Step 1: Stop reconnection interval, heartbeat, DPS refresh to prevent interference
      this.stopReconnectInterval();
      this.stopHeartbeat();
      this.stopPeriodicDpsRefresh();

      // Step 2: Disconnect and cleanup old instance
      await this.destroyTuyaInstance();
      await this.updateStatusTimestamp('disconnected');

      // Step 3: Reset error recovery state for fresh start
      this.resetErrorRecoveryState();

      // Automatic recovery uses the current config. A settings change supplies a new one.
      if (config) this.deviceConfig = config;

      this.logger('TuyaConnectionService: Attempting connection with new credentials');
      await this.establishConnection();

      // Step 7: Install deep socket error handler
      this.installDeepSocketErrorHandler();

      // Step 8: Restart reconnection monitoring
      this.startReconnectInterval();

      // Step 9: Restart heartbeat monitoring (v0.99.98)
      this.startHeartbeat();

      // Step 10: Restart periodic DPS refresh (v1.0.3)
      this.startPeriodicDpsRefresh();

      await this.notifyRecoveryAndCompleteOutage();

      this.logger('TuyaConnectionService: Reinitialization completed successfully');

    } catch (error) {
      this.logger('TuyaConnectionService: Error during reinitialization:', error);

      // Even if connection fails, ensure reconnection monitoring is active
      if (!this.publicStatusDestroyed) this.startReconnectInterval();

      throw error;
    }
  }

  /**
   * Connect to the Tuya device and set up event handlers.
   * Uses a circuit breaker/backoff strategy on repeated failures.
   * Enhanced with wake-up mechanism for sleeping devices (v1.0.12).
   * v1.3.8: Recreates TuyAPI instance if null (fixes v1.0.36 regression)
   */
  async connectTuya(): Promise<void> {
    const active = this.reinitialization ?? this.connectionOperation;
    if (active) {
      await this.joinConnection(active);
      return;
    }
    await this.runConnectionOperation(() => this.establishConnection());
  }

  private runConnectionOperation(run: () => Promise<void>): Promise<void> {
    if (this.connectionOperation) return Promise.reject(new Error('A Tuya connection attempt is already running'));

    const operation = Promise.resolve().then(() => {
      if (this.publicStatusDestroyed) throw new Error('Tuya connection service has stopped');
      return run();
    }).finally(() => {
      this.connectionOperation = null;
    });
    this.connectionOperation = operation;
    return operation;
  }

  private async joinConnection(active: Promise<unknown>): Promise<void> {
    let attempt = active;
    for (;;) {
      try {
        await attempt;
      } catch (error) {
        if (!this.reinitialization || this.reinitialization === attempt) throw error;
      }
      const latest = this.reinitialization;
      if (!latest || latest === attempt) break;
      attempt = latest;
    }
    if (!this.isConnected) throw new Error('Tuya connection could not be established');
  }

  private async waitForConnection(timeoutMs: number, work?: () => Promise<void>): Promise<void> {
    if (this.publicStatusDestroyed) throw new Error('Tuya connection service has stopped');

    let timer: NodeJS.Timeout | undefined;
    try {
      const elapsed = new Promise<void>((resolve, reject) => {
        this.cancelConnectionWait = reject;
        timer = this.device.homey.setTimeout(() => {
          if (work) reject(new Error('Tuya connection timed out during discovery or session negotiation'));
          else resolve();
        }, timeoutMs);
      });
      await (work ? Promise.race([elapsed, work()]) : elapsed);
    } finally {
      if (timer) this.device.homey.clearTimeout(timer);
      this.cancelConnectionWait = null;
    }
  }

  private async establishConnection(): Promise<void> {
    if (this.publicStatusDestroyed) throw new Error('Tuya connection service has stopped');
    if (this.isConnected) {
      return;
    }

    this.beginPublicOutage();
    this.publicRecoveryAttempts += 1;

    // v1.3.8 CRITICAL FIX: Recreate TuyAPI instance if null
    // Fixes v1.0.36 regression where disconnect() sets tuya=null but reconnection fails
    // because connectTuya() would return early without recreating the instance
    if (!this.tuya) {
      if (!this.deviceConfig) {
        this.logger('TuyaConnectionService: ❌ Cannot connect - device config not initialized');
        throw new Error('Cannot connect: device config not initialized');
      }

      this.logger('TuyaConnectionService: 🔄 Recreating TuyAPI instance (was null after disconnect)');
      this.tuya = new TuyAPI({
        id: this.deviceConfig.id,
        key: this.deviceConfig.key,
        ip: this.deviceConfig.ip,
        version: this.deviceConfig.version || '3.3',
      });
      this.recordConnectionTelemetry((day) => {
        day.instancesCreated += 1;
      });

      // Reattach event handlers to new instance
      this.setupTuyaEventHandlers();
      this.logger('TuyaConnectionService: ✅ TuyAPI instance recreated, event handlers attached');
    } else if (this.hasEverConnected) {
      // F0-4 invariant: every disconnect releases the instance, so a reconnect should always
      // find `this.tuya === null`. Counted so the assumption stays checkable in the field
      // instead of merely assumed. A non-zero value means a teardown path was missed.
      this.recordConnectionTelemetry((day) => {
        day.instancesReusedOnReconnect += 1;
      });
      this.logger('TuyaConnectionService: ⚠️ Reusing existing TuyAPI instance on reconnect');
    }

    this.connectionAttempts++;
    this.passiveReconnectionAttempts++; // v1.0.12
    const client = this.tuya;

    try {
      this.logger('TuyaConnectionService: Attempting connection...');

      // Install deep socket error handler PROACTIVELY before connection attempt (v1.0.33).
      // NOTE: When this.tuya.client is null (standard pre-connect path), this is a deliberate
      // no-op — the handler will be effectively installed after connect() completes.
      // The pre-connect call is a safeguard for reconnect paths where a previous socket
      // may still exist, preventing the ECONNRESET race condition window on that socket.
      this.installDeepSocketErrorHandler();

      // v1.0.12: Progressive reconnection strategy
      // After WAKE_UP_ATTEMPT_THRESHOLD failed passive attempts, try active wake-up first
      const shouldTryWakeUp = this.passiveReconnectionAttempts >= DeviceConstants.WAKE_UP_ATTEMPT_THRESHOLD;

      if (shouldTryWakeUp) {
        try {
          const currentOnOff = this.device.getCapabilityValue('onoff') || false;
          await this.waitForConnection(DeviceConstants.WAKE_UP_TIMEOUT_MS, async () => {
            await client.set({ dps: 1, set: currentOnOff });
          });
        } catch (error) {
          this.logger('TuyaConnectionService: Wake-up failed, trying passive reconnection:', error);
        }
      }
      if (this.tuya !== client) throw new Error('Tuya connection attempt cancelled');

      await this.waitForConnection(DeviceConstants.CONNECTION_ATTEMPT_TIMEOUT_MS, async () => {
        await client.find();
        if (this.tuya !== client) throw new Error('Tuya connection attempt cancelled');
        await client.connect();
      });
      if (this.tuya !== client) throw new Error('Tuya connection attempt cancelled');

      this.isConnected = true;
      this.hasEverConnected = true;
      this.logger('TuyaConnectionService: Connected to Tuya device successfully');
      await this.updateStatusTimestamp('connected');
      if (this.tuya !== client) throw new Error('Tuya connection attempt cancelled');

      this.installDeepSocketErrorHandler();
      this.installTCPKeepAlive();
      this.lastDataEventTime = Date.now();
    } catch (error) {
      if (this.tuya !== client) throw error;
      await this.destroyTuyaInstance();
      const cause = error instanceof Error ? error : new Error(String(error));
      const categorizedError = this.handleTuyaError(cause, 'Tuya device connection');
      this.onErrorHandler?.(categorizedError);
      throw categorizedError;
    }
  }

  /**
   * Release the current TuyAPI instance. A TuyAPI instance is never reused after a disconnect:
   * its internal ping timeout is not reset by the library when the socket closes.
   */
  private async destroyTuyaInstance(): Promise<void> {
    const { tuya } = this;
    const socketErrorHandler = this.deepSocketErrorHandler;
    this.tuya = null;
    this.isConnected = false;
    this.queryInProgress = false;
    this.heartbeatInProgress = false;
    this.stopNativeHeartbeatMonitoring();
    this.deepSocketErrorHandler = null;

    if (!tuya) {
      return;
    }

    try {
      const retired = new TypeError('Tuya connection attempt cancelled');
      // Requests in TuyAPI's retry queue must not reopen a discarded connection.
      tuya.connect = () => Promise.reject(retired);
      tuya.removeAllListeners();
      tuya.on('error', () => {}); // Late errors from the discarded socket or initial GET.

      // @ts-expect-error - TuyAPI does not expose the socket or cancel an unfinished handshake.
      const socket: import('net').Socket | undefined = tuya.client;
      // @ts-expect-error - Settle the library's pending connect when shutdown interrupts it.
      const pending: { reject: (error: Error) => void } | undefined = tuya.connectPromise;
      try {
        if (socketErrorHandler) socket?.removeListener('error', socketErrorHandler);
        socket?.removeAllListeners('connect');
        socket?.removeAllListeners('data');
        socket?.removeAllListeners('timeout');
        tuya.disconnect();
      } finally {
        socket?.destroy();
        pending?.reject(retired);
      }
      this.logger('TuyaConnectionService: TuyAPI instance destroyed');
    } catch (error) {
      this.logger('TuyaConnectionService: Error destroying TuyAPI instance:', error);
    }
  }

  /**
   * Disconnect from Tuya and cleanup event handlers.
   */
  async disconnect(): Promise<void> {
    this.cancelConnectionWait?.(new Error('Tuya connection attempt cancelled'));
    await this.destroyTuyaInstance();
  }

  /**
   * Verify connection health after reconnection (v1.0.18).
   * Confirms that both the socket is responsive AND data events are actually firing.
   * This prevents zombie connections (open socket but no data flow).
   *
   * @returns true if connection is healthy (data event received), false otherwise
   */
  private async verifyConnectionHealth(): Promise<boolean> {
    const preQueryDataTime = this.lastDataEventReceived;

    try {
      this.logger('TuyaConnectionService: Verifying connection health with DPS query...');
      await this.tuya!.get({ schema: true });

      // Wait for data event to fire (v1.0.24: increased to 10s from 2s to handle high-latency networks)
      const startWait = Date.now();
      while (Date.now() - startWait < DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS) {
        if (this.lastDataEventReceived > preQueryDataTime) {
          this.logger('✅ Connection health verified - data event received');
          return true;
        }

        await new Promise((resolve) => {
          this.device.homey.setTimeout(resolve, 100);
        });
      }

      this.logger(`❌ Connection health check failed - no data event received within ${DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS / 1000}s`);
      return false;
    } catch (error) {
      this.logger('❌ Connection health check error:', error);
      return false;
    }
  }

  /**
   * Force immediate reconnection to the device (v0.99.66).
   * Bypasses automatic reconnection delays, resets error recovery state, and attempts fresh connection.
   * Use this when user manually triggers reconnection from device settings.
   * @returns Promise that resolves on connection, or rejects if the attempt fails
   */
  async forceReconnect(): Promise<void> {
    const active = this.reinitialization ?? this.connectionOperation;
    if (active) {
      await this.joinConnection(active);
      return;
    }
    await this.runConnectionOperation(() => this.forceReconnectImpl());
  }

  private async forceReconnectImpl(): Promise<void> {
    this.logger('TuyaConnectionService: Force reconnect triggered by user');

    // Step 1: Stop any pending reconnection attempts, heartbeat, and DPS refresh
    this.stopReconnectInterval();
    this.stopHeartbeat();
    this.stopPeriodicDpsRefresh();

    // Step 2: Disconnect cleanly from current connection (if any)
    await this.disconnect();

    // Step 2.5: Stabilization delay to allow socket cleanup (v1.0.18)
    // CRITICAL: Prevents reusing corrupted socket state immediately after disconnect
    await this.waitForConnection(2000);
    this.logger('TuyaConnectionService: Socket stabilization delay complete - proceeding with reconnection');

    // Step 3: Reset all error recovery state (bypass backoff/circuit breaker)
    this.resetErrorRecoveryState();
    this.logger('TuyaConnectionService: Error recovery state reset - ready for fresh connection');

    // Step 4: Attempt immediate reconnection
    try {
      await this.establishConnection();
      this.logger('TuyaConnectionService: Force reconnect successful - intervals resumed');
    } catch (error) {
      this.logger('TuyaConnectionService: Force reconnect attempt failed, triggering normal reconnection loop:', error);

      // CRITICAL FIX (v1.0.31): Mark as disconnected and trigger reconnection loop
      // This ensures failures don't silently restart intervals with device still offline
      this.isConnected = false;
      this.consecutiveFailures++;

      // Let the normal reconnection loop handle retry with proper backoff
      this.scheduleNextReconnectionAttempt();
      throw error;
    }

    // Step 5: Resume normal reconnection monitoring, heartbeat, and DPS refresh
    // ONLY if connection was successful
    await this.notifyRecoveryAndCompleteOutage();
    if (!this.publicStatusDestroyed) {
      this.startReconnectInterval();
      this.startHeartbeat();
      this.startPeriodicDpsRefresh();
    }
  }

  /**
   * Send a command to the device in DPS format (map from number to value).
   * Accepts string, number, or boolean values as required by different DPS types.
   * Throws if not connected or on underlying send error.
   */
  async sendCommand(dps: Record<number, string | number | boolean>): Promise<void> {
    const client = this.tuya;
    if (!client || !this.isConnected || this.isConnectionChanging()) {
      throw new Error('Device not connected');
    }

    // v1.3.11: Wait for existing query to complete (max 5 seconds for poor WiFi conditions)
    const maxWaitMs = 5000;
    const startWait = Date.now();
    while (this.queryInProgress && (Date.now() - startWait) < maxWaitMs) {
      await new Promise((resolve) => {
        this.device.homey.setTimeout(resolve, 100); // Wait 100ms between checks
      });
    }

    if (this.queryInProgress) {
      this.logger('TuyaConnectionService: ⚠️ Query still in progress after 3s wait, proceeding anyway');
    }

    if (client !== this.tuya || !this.isConnected || this.isConnectionChanging()) {
      throw new Error('Tuya connection changed before sending command');
    }

    // Set query lock
    this.queryInProgress = true;

    try {
      await client.set({ multiple: true, data: dps });
      this.logger('TuyaConnectionService: Command sent successfully:', dps);
    } catch (error) {
      const categorizedError = this.handleTuyaError(error as Error, 'Send command');
      this.logger('TuyaConnectionService: Error sending command:', categorizedError.userMessage);
      throw categorizedError;
    } finally {
      // v1.3.11: Release query lock
      if (client === this.tuya) this.queryInProgress = false;
    }
  }

  /**
   * Return current connection status information useful for diagnostics.
   */
  getConnectionStatus(): ConnectionStatus {
    return {
      isConnected: this.isConnected,
      lastConnected: null, // Would need to track this
      lastDisconnected: null, // Would need to track this
      consecutiveFailures: this.consecutiveFailures,
      circuitBreakerOpen: this.circuitBreakerOpen,
      backoffMultiplier: this.backoffMultiplier,
      connectionAttempts: this.connectionAttempts,
    };
  }

  /**
   * Get the current connection status enum value for adlar_connection_status capability.
   * @returns One of: 'connected', 'disconnected', 'reconnecting', 'error', 'initializing'
   */
  getCurrentConnectionStatus(): 'connected' | 'disconnected' | 'reconnecting' | 'error' | 'initializing' {
    return this.currentStatus;
  }

  /**
   * Bevestigde verbindingstoestand zoals getoond in adlar_connection_status (v3.3.0).
   * @returns true/false, of null zolang er nog geen toestand is bevestigd
   */
  getPublicConnectionState(): boolean | null {
    return this.publicConnected;
  }

  /**
   * Tijdstip van de laatste ontvangen data-/dp-refresh-event van het apparaat (v3.3.0).
   * @returns epoch-milliseconden, of null als er sinds de start nog niets is ontvangen
   */
  getLastDataReceivedAt(): number | null {
    return this.lastDataEventReceived > 0 ? this.lastDataEventReceived : null;
  }

  /**
   * Format time interval in human-readable format (v1.0.6 - UX improvement).
   * @param seconds - Time interval in seconds
   * @returns Formatted string like "2m 30s" or "45s"
   */
  private formatTimeInterval(seconds: number): string {
    if (seconds < 60) {
      return `${seconds}s`;
    }
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    if (remainingSeconds === 0) {
      return `${minutes}m`;
    }
    return `${minutes}m ${remainingSeconds}s`;
  }

  /**
   * Get formatted connection status with timestamp for display (v0.99.61, localized v0.99.68).
   * Enhanced with outage duration and circuit breaker info (v1.0.5 - Proposal 4).
   * Enhanced to always show next reconnection time (v1.0.6 - UX improvement).
   * Format: "Status (HH:MM:SS)" or "Status (DD-MM HH:MM)" for older timestamps
   * @returns Formatted status string with timestamp in local timezone
   */
  getFormattedConnectionStatus(): string {
    let displayStatus = 'initializing';
    if (this.publicConnected !== null) displayStatus = this.publicConnected ? 'connected' : 'disconnected';
    // Get localized status label
    const statusLabel = this.device.homey.__(`connection_status.${displayStatus}`);

    // Add context for outage duration and next reconnection time (v1.0.5, enhanced v1.0.6)
    let contextInfo = '';
    const now = Date.now();

    // Show outage duration for disconnected/error states
    if (displayStatus === 'disconnected' && this.publicOutageStartedAt > 0) {
      const outageMinutes = Math.floor((now - this.publicOutageStartedAt) / 60000);
      contextInfo = ` [${outageMinutes} min`;

      // Add next reconnection time if scheduled
      if (this.nextReconnectionTime > now) {
        const secondsUntilRetry = Math.ceil((this.nextReconnectionTime - now) / 1000);
        contextInfo += `, retry in ${this.formatTimeInterval(secondsUntilRetry)}`;
      }
      contextInfo += ']';
    }

    // Create timestamp in local timezone (not UTC)
    const timestamp = new Date(this.publicStatusChangedAt);
    const nowDate = new Date();

    // Get Homey's configured timezone (fallback to auto-detection)
    // Homey stores timezone in system settings, prefer this over Node.js process timezone
    const homeyTimezone = this.device.homey.clock.getTimezone() || Intl.DateTimeFormat().resolvedOptions().timeZone;

    // If status changed today, show only time (HH:MM:SS)
    // If status changed on a different day, show date and time (D-MMM HH:MM)
    const changedDate = getZonedDate(timestamp, homeyTimezone);
    const todayDate = getZonedDate(nowDate, homeyTimezone);
    const isSameDay = changedDate.year === todayDate.year
      && changedDate.month === todayDate.month
      && changedDate.day === todayDate.day;

    // Detect language from Homey (support en, nl, de, fr with fallback to 'en')
    const detectedLanguage = this.device.homey.i18n.getLanguage();
    const supportedLanguages = ['en', 'nl', 'de', 'fr'] as const;
    type SupportedLanguage = typeof supportedLanguages[number];
    const language: SupportedLanguage = supportedLanguages.includes(detectedLanguage as SupportedLanguage)
      ? (detectedLanguage as SupportedLanguage)
      : 'en';

    let timeString: string;
    if (isSameDay) {
      // Same day: show only time in Homey's configured timezone
      timeString = timestamp.toLocaleTimeString(language, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone: homeyTimezone, // Use Homey's timezone
      });
    } else {
      // Different day: show date and time with short month abbreviation
      // Format: "3-Oct 14:25" (English), "3-okt 14:25" (Dutch), "3-Okt 14:25" (German), "3-oct 14:25" (French)
      const monthAbbreviations: Record<SupportedLanguage, string[]> = {
        en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
        nl: ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'],
        de: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
        fr: ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'],
      };

      const monthAbbr = monthAbbreviations[language][changedDate.month - 1];
      const { day } = changedDate;
      const time = timestamp.toLocaleTimeString(language, {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: homeyTimezone, // Use Homey's timezone
      });

      timeString = `${day}-${monthAbbr} ${time}`;
    }

    return `${statusLabel}${contextInfo} (${timeString})`;
  }

  /**
   * Update status change timestamp and persist to device store (v0.99.63).
   * This ensures the timestamp survives app updates and restarts.
   * IMPORTANT: Only updates timestamp if status actually changes (prevents overwriting restored timestamps)
   * @param newStatus - The new connection status
   */
  private async updateStatusTimestamp(newStatus: 'connected' | 'disconnected' | 'reconnecting' | 'error'): Promise<void> {
    if (newStatus !== 'connected') this.beginPublicOutage();

    // Only update timestamp if status actually changed
    if (this.currentStatus === newStatus) {
      // Status unchanged - preserve existing timestamp (important for app updates)
      this.logger(`TuyaConnectionService: Status unchanged (${newStatus}), preserving timestamp`);
      return;
    }

    const previousStatus = this.currentStatus;

    // Status changed - update both status and timestamp
    this.currentStatus = newStatus;
    this.lastStatusChangeTime = Date.now();

    this.logger(`TuyaConnectionService: Status changed to ${newStatus}, updating timestamp`);

    // Update disconnect source capability for timeline visibility (v1.0.37+)
    if (newStatus === 'disconnected' && this.lastDisconnectSource) {
      try {
        // Only update if capability exists (added in v1.0.37+)
        if (this.device.hasCapability('adlar_disconnect_source')) {
          await this.device.setCapabilityValue('adlar_disconnect_source', this.lastDisconnectSource);
          this.logger(`TuyaConnectionService: Disconnect source updated to: ${this.lastDisconnectSource}`);
        }
      } catch (error) {
        this.logger(`TuyaConnectionService: Failed to update disconnect_source capability: ${error}`);
        // Non-critical error, continue operation
      }
    }

    // Count real disconnects (connected -> disconnected) per day (vNext)
    if (previousStatus === 'connected' && newStatus === 'disconnected') {
      this.incrementDailyDisconnectCount().catch((error) => {
        this.logger(`TuyaConnectionService: Failed to increment daily disconnect count: ${error}`);
      });
    }

    // Persist both timestamp AND status to device store (survives app updates) - v1.0.6
    try {
      await this.device.setStoreValue('last_connection_timestamp', this.lastStatusChangeTime);
      await this.device.setStoreValue('last_connection_status', this.currentStatus);
      // Also persist disconnect source for diagnostics
      if (this.lastDisconnectSource) {
        await this.device.setStoreValue('last_disconnect_source', this.lastDisconnectSource);
      }
    } catch (error) {
      this.logger(`TuyaConnectionService: Failed to persist connection state: ${error}`);
      // Non-critical error, continue operation
    }
  }

  /** Keep transient transport failures out of the user timeline and notifications. */
  private beginPublicOutage(): void {
    if (this.publicStatusDestroyed || this.publicOutageStartedAt > 0) return;
    this.publicOutageStartedAt = Date.now();
    this.publicRecoveryAttempts = 0;
    const check = (): void => {
      this.publicOutageTimer = null;
      if (this.publicStatusDestroyed || this.publicOutageStartedAt === 0) return;
      if (Date.now() - this.publicOutageStartedAt >= DeviceConstants.OUTAGE_NOTIFICATION_DELAY_MS
        && this.publicRecoveryAttempts >= DeviceConstants.OUTAGE_MIN_RECOVERY_ATTEMPTS) {
        this.publishPublicConnection(false);
      }
      this.publicOutageTimer = this.device.homey.setTimeout(check, DeviceConstants.RECONNECTION_INTERVAL_MS);
    };
    this.publicOutageTimer = this.device.homey.setTimeout(check, DeviceConstants.RECONNECTION_INTERVAL_MS);
  }

  /** A socket connect or heartbeat alone does not prove measurement exchange works. */
  private confirmPublicRecovery(): void {
    if (this.publicStatusDestroyed) return;
    this.publicOutageStartedAt = 0;
    this.publicRecoveryAttempts = 0;
    if (this.publicOutageTimer) this.device.homey.clearTimeout(this.publicOutageTimer);
    this.publicOutageTimer = null;
    this.publishPublicConnection(true);
  }

  private publishPublicConnection(connected: boolean): void {
    // Serialize writes so a slow outage publication cannot overwrite newer recovery.
    this.publicStatusWrites = this.publicStatusWrites.then(async () => {
      if (this.publicStatusDestroyed) return;
      if (this.publicConnected === connected && this.publicAvailabilityApplied
        && (connected ? !this.outageNotificationSent : this.outageNotificationSent)) return;
      if (!connected && this.publicOutageStartedAt === 0) return;
      if (connected && this.publicOutageStartedAt > 0) return;
      if (this.publicConnected !== connected) {
        await this.device.setCapabilityValue('adlar_connection_active', connected);
        this.publicConnected = connected;
        this.publicStatusChangedAt = Date.now();
        await this.device.setStoreValue('public_connection_timestamp', this.publicStatusChangedAt).catch((error) => {
          this.logger('TuyaConnectionService: Failed to persist public status timestamp:', error);
        });
      }
      this.publicAvailabilityApplied = false;
      if (connected) {
        await this.device.setAvailable();
        if (this.outageNotificationSent) {
          const sent = await this.sendUserNotification('Verbinding Hersteld', 'Warmtepomp wisselt weer gegevens uit.');
          if (sent) this.outageNotificationSent = false;
        }
      } else {
        await this.device.setUnavailable('Heat pump disconnected - attempting reconnection...');
        if (this.publicStatusDestroyed || this.publicOutageStartedAt === 0) return;
        this.outageNotificationSent = await this.sendUserNotification(
          'Extended Device Outage',
          'Heat pump remains offline after repeated recovery attempts.',
        );
      }
      this.publicAvailabilityApplied = true;
    }).catch((error) => {
      this.logger('TuyaConnectionService: Failed to publish confirmed connection status:', error);
    });
  }

  private getTodayKeyInHomeyTimezone(): string {
    const timeZone = this.device.homey.clock.getTimezone() || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const formatter = new Intl.DateTimeFormat('en', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone,
    });

    const parts = formatter.formatToParts(new Date());
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;

    if (!year || !month || !day) {
      // Fallback: local date key (best-effort)
      const now = new Date();
      const y = now.getFullYear();
      const m = (now.getMonth() + 1).toString().padStart(2, '0');
      const d = now.getDate().toString().padStart(2, '0');
      return `${y}-${m}-${d}`;
    }

    return `${year}-${month}-${day}`;
  }

  private async initializeConnectionTelemetry(): Promise<void> {
    try {
      const stored = await this.device.getStoreValue(this.CONNECTION_TELEMETRY_KEY);
      if (typeof stored === 'object' && stored !== null
        && Array.isArray((stored as { days?: unknown }).days)) {
        const days = (stored as { days: unknown[] }).days
          .filter((day): day is TuyaTelemetryDay => typeof day === 'object' && day !== null
            && typeof (day as { date?: unknown }).date === 'string')
          .slice(-this.CONNECTION_TELEMETRY_RETENTION_DAYS);
        this.connectionTelemetry = { version: 1, days };
      }
      this.getTelemetryDay();
    } catch (error) {
      this.logger('TuyaConnectionService: Failed to load connection telemetry:', error);
      this.connectionTelemetry = { version: 1, days: [] };
      this.getTelemetryDay();
    }
  }

  private getTelemetryDay(): TuyaTelemetryDay {
    const today = this.getTodayKeyInHomeyTimezone();
    let day = this.connectionTelemetry.days.find((entry) => entry.date === today);
    if (!day) {
      day = createTelemetryDay(today);
      this.connectionTelemetry.days.push(day);
      this.connectionTelemetry.days = this.connectionTelemetry.days
        .slice(-this.CONNECTION_TELEMETRY_RETENTION_DAYS);
    }
    return day;
  }

  private recordConnectionTelemetry(record: (day: TuyaTelemetryDay) => void): void {
    record(this.getTelemetryDay());
    this.scheduleConnectionTelemetryPersist();
  }

  /**
   * Persist immediately instead of waiting for the 60s debounce. Used for the rare, important
   * events (a detection, a completed recovery) so an app restart cannot lose them; the frequent
   * per-event counters keep using the debounce.
   */
  private flushConnectionTelemetry(): void {
    if (this.telemetryPersistTimer) {
      this.device.homey.clearTimeout(this.telemetryPersistTimer);
      this.telemetryPersistTimer = null;
    }
    this.persistConnectionTelemetry().catch((error) => {
      this.logger('TuyaConnectionService: Failed to flush connection telemetry:', error);
    });
    this.publishTelemetryCapabilities().catch((error) => {
      this.logger('TuyaConnectionService: Failed to publish telemetry capabilities:', error);
    });
  }

  /**
   * Mirror the telemetry into optional capabilities so it is readable without developer tools.
   * Both capabilities are gated by the `show_disconnect_diagnostic` device setting; when the
   * setting is off they simply do not exist and this is a no-op.
   */
  private async publishTelemetryCapabilities(): Promise<void> {
    const day = this.getTelemetryDay();

    if (this.device.hasCapability('adlar_zombie_detections_daily')) {
      const zombieDetections = day.detectors.layer1 + day.detectors.layer2;
      try {
        await this.device.setCapabilityValue('adlar_zombie_detections_daily', zombieDetections);
      } catch (error) {
        this.logger('TuyaConnectionService: Failed to update adlar_zombie_detections_daily:', error);
      }
    }

    if (this.device.hasCapability('adlar_connection_diagnostics')) {
      try {
        await this.device.setCapabilityValue(
          'adlar_connection_diagnostics',
          JSON.stringify(this.connectionTelemetry),
        );
      } catch (error) {
        this.logger('TuyaConnectionService: Failed to update adlar_connection_diagnostics:', error);
      }
    }
  }

  private scheduleConnectionTelemetryPersist(): void {
    if (this.telemetryPersistTimer) return;
    this.telemetryPersistTimer = this.device.homey.setTimeout(() => {
      this.telemetryPersistTimer = null;
      this.persistConnectionTelemetry().catch((error) => {
        this.logger('TuyaConnectionService: Failed to persist connection telemetry:', error);
      });
    }, 60000);
  }

  private async persistConnectionTelemetry(): Promise<void> {
    await this.device.setStoreValue(this.CONNECTION_TELEMETRY_KEY, this.connectionTelemetry);
  }

  private recordDetector(detector: TelemetryDetector, zombie = false): void {
    if (this.telemetryIncidentDetector) return;
    this.telemetryIncidentDetector = detector;
    this.telemetryIncidentStartedAt = Date.now();
    this.recordConnectionTelemetry((day) => {
      day.detectors[detector] += 1;
      if (zombie) day.disconnectsZombie += 1;
    });
    this.flushConnectionTelemetry();
  }

  private async initializeDailyDisconnectCounter(): Promise<void> {
    const todayKey = this.getTodayKeyInHomeyTimezone();
    const storedDate = await this.device.getStoreValue(this.DAILY_DISCONNECT_DATE_KEY);
    const storedCount = await this.device.getStoreValue(this.DAILY_DISCONNECT_COUNT_KEY);

    const isStoredDateValid = typeof storedDate === 'string' && storedDate.length > 0;
    const isStoredCountValid = typeof storedCount === 'number' && Number.isFinite(storedCount);

    let countForToday = isStoredCountValid ? storedCount : 0;

    if (!isStoredDateValid || storedDate !== todayKey) {
      countForToday = 0;
      await this.device.setStoreValue(this.DAILY_DISCONNECT_DATE_KEY, todayKey);
      await this.device.setStoreValue(this.DAILY_DISCONNECT_COUNT_KEY, 0);
    }

    if (this.device.hasCapability('adlar_daily_disconnect_count')) {
      try {
        await this.device.setCapabilityValue('adlar_daily_disconnect_count', countForToday);
      } catch (error) {
        this.logger(`TuyaConnectionService: Failed to initialize adlar_daily_disconnect_count: ${error}`);
      }
    }
  }

  private async incrementDailyDisconnectCount(): Promise<void> {
    const todayKey = this.getTodayKeyInHomeyTimezone();
    const storedDate = await this.device.getStoreValue(this.DAILY_DISCONNECT_DATE_KEY);
    const storedCount = await this.device.getStoreValue(this.DAILY_DISCONNECT_COUNT_KEY);

    const isStoredDateValid = typeof storedDate === 'string' && storedDate.length > 0;
    const isStoredCountValid = typeof storedCount === 'number' && Number.isFinite(storedCount);

    let newCount: number;
    if (!isStoredDateValid || storedDate !== todayKey) {
      newCount = 1;
    } else {
      newCount = (isStoredCountValid ? storedCount : 0) + 1;
    }

    await this.device.setStoreValue(this.DAILY_DISCONNECT_DATE_KEY, todayKey);
    await this.device.setStoreValue(this.DAILY_DISCONNECT_COUNT_KEY, newCount);

    if (this.device.hasCapability('adlar_daily_disconnect_count')) {
      await this.device.setCapabilityValue('adlar_daily_disconnect_count', newCount);
    }
  }

  /**
   * Reset daily disconnect counter to 0 (called at midnight by device.ts).
   * Updates both the store and the capability value.
   */
  async resetDailyDisconnectCounter(): Promise<void> {
    const todayKey = this.getTodayKeyInHomeyTimezone();
    await this.device.setStoreValue(this.DAILY_DISCONNECT_DATE_KEY, todayKey);
    await this.device.setStoreValue(this.DAILY_DISCONNECT_COUNT_KEY, 0);

    if (this.device.hasCapability('adlar_daily_disconnect_count')) {
      try {
        await this.device.setCapabilityValue('adlar_daily_disconnect_count', 0);
      } catch (error) {
        this.logger(`TuyaConnectionService: Failed to reset adlar_daily_disconnect_count: ${error}`);
      }
    }
  }

  /**
   * Return the underlying Tuya/TuyAPI instance if available (nullable).
   */
  getTuyaInstance(): TuyAPI | null {
    return this.tuya;
  }

  isConnectionChanging(): boolean {
    return this.connectionOperation !== null || this.reinitialization !== null;
  }

  /**
   * Whether the service currently considers the device connected.
   */
  isDeviceConnected(): boolean {
    return this.isConnected;
  }

  /**
   * Install deep socket error handler to intercept TuyAPI internal socket errors (v0.99.49)
   *
   * CRITICAL FIX: TuyAPI library's internal socket can throw ECONNRESET errors that bypass
   * our standard .on('error') handler. This method accesses TuyAPI's internal .client property
   * (the raw TCP socket) and attaches error handlers directly to prevent crashes.
   *
   * Error from socket: read ECONNRESET at /app/node_modules/tuyapi/index.js:688:26
   * This error occurs when the Tuya device abruptly closes the TCP connection without
   * proper shutdown, causing Node.js to emit ECONNRESET on the raw socket.
   *
   * TIMING: Must be called AFTER this.tuya.connect() because TuyAPI creates the .client socket
   * during connection (line 619: this.client = new net.Socket()), not during constructor.
   * Should be called after every reconnection.
   */
  private installDeepSocketErrorHandler(): void {
    if (!this.tuya) {
      this.logger('TuyaConnectionService: Cannot install socket error handler - TuyAPI not initialized');
      return;
    }

    try {
      // Access TuyAPI's internal socket object (the raw TCP socket)
      // @ts-expect-error - Accessing private TuyAPI internals for crash prevention
      const tuyaSocket = this.tuya.client;

      if (tuyaSocket) {
        // Remove only our own previous handler (preserves TuyAPI's own socket error listener)
        if (this.deepSocketErrorHandler) {
          tuyaSocket.removeListener('error', this.deepSocketErrorHandler);
        }

        // Create and store new handler reference
        this.deepSocketErrorHandler = (error: Error) => {
          this.logger('TuyaConnectionService: 🛡️ Deep socket error intercepted (crash prevented):', error.message);

          // Categorize the error for proper handling
          const categorizedError = TuyaErrorCategorizer.categorize(error, 'Deep socket error');

          // Mark as disconnected
          this.isConnected = false;
          this.updateStatusTimestamp('disconnected').catch((err) => {
            this.logger('TuyaConnectionService: Failed to update status timestamp:', err);
          });

          // Apply recovery strategy
          if (!categorizedError.recoverable) {
            this.updateStatusTimestamp('error').catch((err) => {
              this.logger('TuyaConnectionService: Failed to update status timestamp:', err);
            });
          }

          // Trigger reconnection via our standard system
          this.scheduleNextReconnectionAttempt();

          this.logger('TuyaConnectionService: Deep socket error handled gracefully - reconnection scheduled');
        };

        // Install handler on TuyAPI's internal socket
        // This catches socket-level errors (ECONNRESET, etc.) BEFORE they bubble up
        tuyaSocket.on('error', this.deepSocketErrorHandler);

        this.logger('TuyaConnectionService: ✅ Deep socket error handler installed successfully on TuyAPI socket');
      } else {
        this.logger('TuyaConnectionService: ⚠️ TuyAPI socket not yet created - handler will be installed after connect()');
      }
    } catch (error) {
      // If we can't install the deep handler, log but don't crash
      this.logger('TuyaConnectionService: ⚠️ Could not install deep socket error handler:', error);
      this.logger('TuyaConnectionService: Falling back to standard error handling');
    }
  }

  /**
   * Install TCP keep-alive on the underlying socket to prevent silent NAT/firewall closes (v1.0.32).
   *
   * PROBLEM: NAT gateways and ISP firewalls silently close idle TCP connections after 15-30 minutes
   * of inactivity. Without keep-alive, the socket appears "connected" but is actually dead.
   *
   * SOLUTION: Enable OS-level TCP keep-alive with 5-minute idle threshold. This sends periodic
   * probe packets to detect and prevent silent closes before app thinks connection is alive.
   *
   * IMPORTANT: Must be called AFTER this.tuya.connect() because the socket is created during
   * connection, not during constructor.
   */
  private installTCPKeepAlive(): void {
    if (!this.tuya) {
      this.logger('TuyaConnectionService: Cannot install TCP keep-alive - TuyAPI not initialized');
      return;
    }

    try {
      // Access TuyAPI's internal TCP socket
      // @ts-expect-error - Accessing private TuyAPI internals for TCP keep-alive
      const tuyaSocket = this.tuya.client;

      if (tuyaSocket) {
        // Enable TCP keep-alive with 5-minute idle threshold
        // This tells the OS to probe the socket if idle for 5 minutes
        // If probe fails, connection is marked dead and reconnection triggered
        tuyaSocket.setKeepAlive(true, 5 * 60 * 1000); // 5 minutes = 300,000 ms

        this.logger('TuyaConnectionService: ✅ TCP keep-alive enabled (5-minute idle probe)');
      } else {
        this.logger('TuyaConnectionService: ⚠️ TuyAPI socket not yet created - keep-alive will be installed after reconnect');
      }
    } catch (error) {
      // If we can't install keep-alive, log but don't crash
      this.logger('TuyaConnectionService: ⚠️ Could not install TCP keep-alive:', error);
      this.logger('TuyaConnectionService: Device may experience disconnections during extended idle periods');
    }
  }

  /**
   * Attach internal event handlers to the underlying Tuya instance:
   * - 'data', 'dp-refresh', 'error', 'connected', 'disconnected'
   */
  private setupTuyaEventHandlers(): void {
    if (!this.tuya) {
      throw new Error('Cannot setup event handlers: Tuya device not initialized');
    }

    // CRITICAL: Remove all existing listeners before adding new ones (v1.0.20)
    // This prevents duplicate listeners that accumulate on reconnect attempts
    // Without this, each reconnect adds another listener, causing conflicts
    this.tuya.removeAllListeners();

    // Error event - handle socket errors to prevent app crashes
    this.tuya.on('error', (error: Error): void => {
      // Enhanced diagnostic logging (v1.0.4)
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
      const errorMsg = error?.message || String(error);

      this.logger(`⚠️ TuyaConnectionService: Socket error at ${timeStr}: ${errorMsg}`);
      this.lastDisconnectSource = `socket_error: ${errorMsg}`;
      this.lastDisconnectTime = Date.now();
      this.recordDetector('clean');

      const cause = error instanceof Error ? error : new Error(errorMsg);
      const categorizedError = this.handleTuyaError(cause, 'TuyAPI socket error');

      // Mark device as disconnected for socket connection errors
      this.isConnected = false;

      this.logger(`TuyaConnectionService: Socket error handled by automatic recovery: ${timeStr}`);

      // Update recovery strategy based on error type
      if (!categorizedError.recoverable) {
        this.backoffMultiplier = Math.min(this.backoffMultiplier * 1.5, 8);
        this.logger(`TuyaConnectionService: Non-recoverable socket error detected, applying immediate backoff: ${this.backoffMultiplier}x`);
      }

      // Notify error handler
      if (this.onErrorHandler) {
        this.onErrorHandler(categorizedError);
      }

      this.logger('TuyaConnectionService: TuyAPI error handled gracefully, enhanced recovery system will manage reconnection');
    });

    // Data event - device data updates
    this.tuya.on('data', (data: { dps: Record<number, unknown> }): void => {
      const dpsFetched = data.dps || {};

      // Context-aware logging (v2.0.3) - show WHY data was received
      const contextLabels: Record<string, string> = {
        spontaneous: '📥 Data received (Spontaneous Update)',
        dps_refresh: '📥 Data received (DPS Refresh Response)',
        heartbeat_probe: '📥 Data received (Heartbeat Probe Response)',
        initial_sync: '📥 Data received (Initial Sync after Connection)',
        command_response: '📥 Data received (Command Response)',
      };
      const logLabel = contextLabels[this.dataEventContext] || `📥 Data received (${this.dataEventContext})`;
      this.logger(`TuyaConnectionService: ${logLabel}:`, dpsFetched);

      // Update last data event timestamp (v0.99.98 - stale connection detection)
      this.lastDataEventTime = Date.now();

      // Track data event reception for zombie detection (v1.0.16)
      this.lastDataEventReceived = Date.now();
      this.lastDataEventSource = 'data';
      if (data.dps && typeof data.dps === 'object' && Object.keys(data.dps).length > 0) {
        this.confirmPublicRecovery();
      }
      this.recordConnectionTelemetry((day) => {
        day.dataEvents += 1;
      });

      // Reset zombie recovery counter on successful data reception (ADR-026)
      if (this.zombieRecoveryAttempts > 0) {
        this.logger(`TuyaConnectionService: Data event received — resetting zombie recovery counter (was ${this.zombieRecoveryAttempts})`);
        this.zombieRecoveryAttempts = 0;
      }

      // Forward to data handler only if dps is valid (v0.99.63 - crash fix)
      if (this.onDataHandler && data.dps && typeof data.dps === 'object') {
        this.onDataHandler(data);
      } else if (this.onDataHandler && !data.dps) {
        this.logger('TuyaConnectionService: Skipping data handler - received event with null/undefined dps');
      }
    });

    // DP-Refresh event - device data refresh
    this.tuya.on('dp-refresh', (data: { dps: Record<number, unknown> }): void => {
      const dpsFetched = data.dps || {};
      this.logger('TuyaConnectionService: DP-Refresh received from Tuya:', dpsFetched);

      // Update last data event timestamp (v0.99.98 - stale connection detection)
      this.lastDataEventTime = Date.now();
      this.lastDataEventReceived = Date.now();
      this.lastDataEventSource = 'dp_refresh';
      if (data.dps && typeof data.dps === 'object' && Object.keys(data.dps).length > 0) {
        this.confirmPublicRecovery();
      }
      this.recordConnectionTelemetry((day) => {
        day.dpRefreshEvents += 1;
      });

      // A partial DPS refresh is valid device traffic and proves the connection recovered.
      if (this.zombieRecoveryAttempts > 0) {
        this.logger(`TuyaConnectionService: DP-refresh received — resetting zombie recovery counter (was ${this.zombieRecoveryAttempts})`);
        this.zombieRecoveryAttempts = 0;
      }

      // Forward to dp-refresh handler only if dps is valid (v0.99.63 - crash fix)
      if (this.onDpRefreshHandler && data.dps && typeof data.dps === 'object') {
        this.onDpRefreshHandler(data);
      } else if (this.onDpRefreshHandler && !data.dps) {
        this.logger('TuyaConnectionService: Skipping dp-refresh handler - received event with null/undefined dps');
      }
    });

    // Connected event
    this.tuya.on('connected', (): void => {
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

      // Enhanced recovery logging with layer detection context
      if (this.lastDisconnectSource) {
        this.logger('╔═══════════════════════════════════════════════════╗');
        this.logger(`║ ✅ [RECOVERY] CONNECTION RESTORED at ${timeStr} ║`);
        this.logger('╠═══════════════════════════════════════════════════╣');
        this.logger(`║  Previous disconnect: ${this.lastDisconnectSource}`);
        if (this.lastDisconnectTime > 0) {
          const outageSeconds = Math.round((Date.now() - this.lastDisconnectTime) / 1000);
          this.logger(`║  Outage duration: ${outageSeconds}s`);
        }
        this.logger('╚═══════════════════════════════════════════════════╝');
      } else {
        this.logger(`TuyaConnectionService: ✅ Device connected at ${timeStr}`);
      }

      this.isConnected = true;
      this.hasEverConnected = true; // Mark that we've successfully connected at least once (v1.0.6 bugfix)
      this.updateStatusTimestamp('connected').catch((err) => {
        this.logger('TuyaConnectionService: Failed to update status timestamp:', err);
      });

      // v2.0.3: Set context for initial data sync after connection
      this.setDataEventContext('initial_sync');

      // Reset error recovery state on successful connection
      this.resetErrorRecoveryState();

      // Start Layer 0 native heartbeat monitoring (v1.1.2)
      this.startNativeHeartbeatMonitoring();

      // Notify connected handler
      if (this.onConnectedHandler) {
        this.onConnectedHandler();
      }
    });

    // Layer 0: Native heartbeat event (v1.1.2)
    // TuyaAPI sends heartbeat every ~10 seconds when connected
    // This is the fastest disconnection detection layer
    this.tuya.on('heartbeat', (): void => {
      this.lastNativeHeartbeatTime = Date.now();
      this.logger('💓 Native heartbeat received');
    });

    // Disconnected event
    this.tuya.on('disconnected', (): void => {
      // Enhanced diagnostic logging (v1.0.4)
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
      const timeSinceLastData = Date.now() - this.lastDataEventTime;

      this.logger(`🔴 TuyaConnectionService: Device disconnected at ${timeStr} (no data for ${Math.round(timeSinceLastData / 1000)}s)`);
      this.lastDisconnectSource = `tuya_disconnected_event (idle: ${Math.round(timeSinceLastData / 1000)}s)`;
      this.lastDisconnectTime = Date.now();
      this.recordDetector('clean');

      this.logger('TuyaConnectionService: TuyAPI disconnect handled by automatic recovery');

      this.isConnected = false;
      this.updateStatusTimestamp('disconnected').catch((err) => {
        this.logger('TuyaConnectionService: Failed to update status timestamp:', err);
      });

      // Apply minimal backoff for clean disconnections
      this.backoffMultiplier = Math.min(this.backoffMultiplier * 1.2, 4);

      // Notify disconnected handler
      if (this.onDisconnectedHandler) {
        this.onDisconnectedHandler();
      }
    });
  }

  /**
   * Start the reconnect loop/interval; uses scheduleNextReconnectionAttempt to adapt.
   */
  private startReconnectInterval(): void {
    // Clear any existing interval
    this.stopReconnectInterval();

    // Start enhanced reconnection with adaptive interval
    this.scheduleNextReconnectionAttempt();
  }

  /**
   * Stop any pending reconnect interval or timer.
   */
  private stopReconnectInterval(): void {
    if (this.reconnectInterval) {
      this.device.homey.clearTimeout(this.reconnectInterval);
      this.reconnectInterval = null;
    }
  }

  /**
   * Start heartbeat monitoring to proactively detect zombie connections (v0.99.98).
   * Uses intelligent skip logic to avoid unnecessary network traffic when device is active.
   */
  private startHeartbeat(): void {
    // Clear any existing heartbeat
    this.stopHeartbeat();

    this.logger(`TuyaConnectionService: Starting heartbeat monitoring (interval: ${DeviceConstants.CONNECTION_HEARTBEAT_INTERVAL_MS / 1000}s)`);

    this.heartbeatInterval = this.device.homey.setInterval(() => {
      this.performHeartbeat().catch((error) => {
        this.logger('TuyaConnectionService: Heartbeat error:', error);
        // Error handling is done within performHeartbeat, this catch prevents unhandled rejection
      });
    }, DeviceConstants.CONNECTION_HEARTBEAT_INTERVAL_MS);
  }

  /**
   * Stop heartbeat monitoring.
   */
  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Start Layer 0 native heartbeat monitoring (v1.1.2).
   * Monitors TuyaAPI's native heartbeat event to detect connection loss within 35 seconds.
   * This is the fastest disconnection detection layer (Layer 0).
   */
  private startNativeHeartbeatMonitoring(): void {
    // Clear any existing monitor
    this.stopNativeHeartbeatMonitoring();

    // Initialize timestamp
    this.lastNativeHeartbeatTime = Date.now();

    this.logger('🔵 TuyaConnectionService: Starting Layer 0 native heartbeat monitoring (timeout: 35s)');

    // Check every 10 seconds if native heartbeats have stopped
    this.nativeHeartbeatMonitorInterval = this.device.homey.setInterval(() => {
      if (!this.isConnected) {
        return; // Skip check if already disconnected
      }

      const timeSinceLastHeartbeat = Date.now() - this.lastNativeHeartbeatTime;
      const timeSinceLastData = Date.now() - this.lastDataEventTime;

      // DIAGNOSTIC: Log health check every interval
      this.logger(`🔍 Layer 0 Health Check: Heartbeat ${Math.round(timeSinceLastHeartbeat / 1000)}s ago, Data ${Math.round(timeSinceLastData / 1000)}s ago`);

      if (timeSinceLastHeartbeat > this.NATIVE_HEARTBEAT_TIMEOUT_MS) {
        // Native heartbeats have stopped - connection is dead
        const now = new Date();
        const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

        this.logger('╔═══════════════════════════════════════════════════╗');
        this.logger(`║ 🔴 [LAYER 0] ZOMBIE DETECTED at ${timeStr}      ║`);
        this.logger('╠═══════════════════════════════════════════════════╣');
        this.logger(`║  Last heartbeat: ${Math.round(timeSinceLastHeartbeat / 1000)}s ago (threshold: 35s)`);
        this.logger(`║  Last data event: ${Math.round(timeSinceLastData / 1000)}s ago`);
        this.logger(`║  Consecutive failures: ${this.consecutiveFailures}`);
        this.logger(`║  Backoff multiplier: ${this.backoffMultiplier}x`);
        this.logger('╠═══════════════════════════════════════════════════╣');
        this.logger('║  🔄 Triggering reconnection attempt...');
        this.logger('╚═══════════════════════════════════════════════════╝');
        this.recordDetector('layer0', true);

        // Mark as disconnected
        this.isConnected = false;
        this.lastDisconnectSource = `layer0_native_heartbeat_timeout (${Math.round(timeSinceLastHeartbeat / 1000)}s)`;
        this.lastDisconnectTime = Date.now();

        // Update status timestamp (fire-and-forget)
        this.updateStatusTimestamp('disconnected').catch((err) => {
          this.logger('Failed to update status timestamp:', err);
        });

        // Trigger reconnection
        this.consecutiveFailures++;
        this.logger(`➡️  Layer 0: Calling scheduleNextReconnectionAttempt() (failures: ${this.consecutiveFailures})`);
        this.scheduleNextReconnectionAttempt();

        // Notify handlers
        if (this.onDisconnectedHandler) {
          this.onDisconnectedHandler();
        }
      }
    }, 10000); // Check every 10 seconds
  }

  /**
   * Stop Layer 0 native heartbeat monitoring.
   */
  private stopNativeHeartbeatMonitoring(): void {
    if (this.nativeHeartbeatMonitorInterval) {
      clearInterval(this.nativeHeartbeatMonitorInterval);
      this.nativeHeartbeatMonitorInterval = null;
    }
  }

  /**
   * Start periodic DPS refresh to prevent heartbeat timeouts during idle periods (v1.0.3).
   * This queries device state every 3 minutes to keep lastDataEventTime current,
   * ensuring heartbeat probes are skipped even when device is idle or externally controlled.
   * Enhanced with zombie detection (v1.0.17) - verifies data events actually fire after query.
   */
  private startPeriodicDpsRefresh(): void {
    // Clear existing interval if any
    this.stopPeriodicDpsRefresh();

    this.logger(`TuyaConnectionService: Starting periodic DPS refresh (interval: ${DeviceConstants.DPS_REFRESH_INTERVAL_MS / 1000}s)`);

    this.dpsRefreshInterval = this.device.homey.setInterval(async () => {
      const client = this.tuya;
      // Only refresh if connected and TuyAPI available
      if (!this.isConnected || !client || this.connectionOperation) {
        return;
      }

      // v1.3.11: Skip if another query is in progress to prevent concurrent TuyaAPI calls
      if (this.queryInProgress) {
        this.logger('TuyaConnectionService: DPS refresh skipped - query already in progress');
        return;
      }

      // Enhanced diagnostic logging (v1.0.4)
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

      // Perform lightweight DPS query (TCP keepalive + diagnostics, v1.0.31)
      // CHANGE (v1.0.31): DPS refresh generates periodic TCP traffic and verifies data-event
      // reception. For LAN communication (Homey ↔ heat pump on same subnet), NAT is not
      // applicable — the value is in preventing idle socket closes and providing diagnostics.
      // Heartbeat handles zombie detection.

      // DIAGNOSTIC TEST (v1.0.37): Track if DPS refresh triggers actual data events
      const preRefreshDataTime = this.lastDataEventReceived;
      const preRefreshTimestamp = Date.now();

      // v1.3.11: Set query lock before TuyaAPI call
      this.queryInProgress = true;

      // v2.0.3: Set context for improved logging
      this.setDataEventContext('dps_refresh');

      client.get({ schema: true })
        .then(async () => {
          if (client !== this.tuya) return;
          // Query succeeded - but did it trigger a data event?
          this.logger(`TuyaConnectionService: ✅ Periodic DPS refresh at ${timeStr} - query succeeded`);

          // Wait 500ms to see if data event arrives
          await new Promise((resolve) => {
            this.device.homey.setTimeout(resolve, 500);
          });
          if (client !== this.tuya) return;

          // Check if data event was received
          const dataEventReceived = this.lastDataEventReceived > preRefreshDataTime;
          const elapsedMs = Date.now() - preRefreshTimestamp;

          if (dataEventReceived) {
            // Data event confirmed - update timestamp
            this.lastDataEventTime = Date.now();
            this.logger(`TuyaConnectionService: ✅ DPS refresh triggered data event (${elapsedMs}ms) - NAT mapping maintained`);
          } else {
            // NO data event - this is critical diagnostic info!
            this.logger(`TuyaConnectionService: ⚠️ DPS refresh did NOT trigger data event after ${elapsedMs}ms`);
            this.logger('TuyaConnectionService: ⚠️ Query succeeded but device sent no response - possible idempotent query issue');
            // Don't update lastDataEventTime - let heartbeat detect this as stale
          }

        })
        .catch((error) => {
          // Query failed - don't mark as disconnected, let heartbeat handle failures
          // This prevents false positives from temporary network hiccups
          this.logger(`TuyaConnectionService: ⚠️ Periodic DPS refresh at ${timeStr} failed:`, error);

        }).finally(() => {
          if (client === this.tuya) this.queryInProgress = false;
        });
    }, DeviceConstants.DPS_REFRESH_INTERVAL_MS);
  }

  /**
   * Stop periodic DPS refresh.
   */
  private stopPeriodicDpsRefresh(): void {
    if (this.dpsRefreshInterval) {
      clearInterval(this.dpsRefreshInterval);
      this.dpsRefreshInterval = null;
    }
  }

  /**
   * Perform heartbeat check to verify TCP keep-alive is working (v1.0.31 - Synergistic Strategy).
   *
   * ARCHITECTURE (v1.0.31 - Option B, v1.2.1 - Layer 0 redundancy):
   * - Layer 0 (10-sec): TuyaAPI native heartbeat - fastest zombie detection
   * - TCP keep-alive (5-min OS-level): Sends packets to detect dead sockets
   * - Heartbeat (5-min app-level): Verifies device responds to keep-alive probes
   * - DPS refresh (15-min): NAT timeout prevention ONLY, redundant with Layer 0 (v1.2.1)
   *
   * Heartbeat runs at same 5-minute interval as TCP keep-alive to complement it:
   * Layer 1: get() query - tests if socket is responsive (confirms keep-alive working)
   * Layer 2: set(dps:1) wake-up - tests if sleeping device responds to commands
   *
   * If both layers fail → device is unresponsive (true disconnect)
   * If either succeeds → device is responsive (keep-alive working)
   *
   * Skips heartbeat if device has sent data recently (avoids unnecessary traffic).
   * Enhanced with hybrid approach (v1.0.9): tries passive get() first, then active set() wake-up.
   * If get() fails, attempts an idempotent set() operation to wake sleeping devices.
   */
  private async performHeartbeat(): Promise<void> {
    const client = this.tuya;
    if (!client || this.connectionOperation || this.reinitialization) return;

    // v1.0.12: Enhanced disconnection handling - allow wake-up probes after extended outage
    if (!this.isConnected) {
      // Check if we should attempt wake-up probe during extended disconnection
      const outageDuration = this.outageStartTime > 0 ? Date.now() - this.outageStartTime : 0;
      const shouldProbeDisconnected = outageDuration >= DeviceConstants.HEARTBEAT_DISCONNECTED_DELAY_MS;

      if (!shouldProbeDisconnected) {
        // Too early - let normal reconnection logic handle it
        this.logger('TuyaConnectionService: Heartbeat skipped - disconnected (normal reconnection active)');
        return;
      }

      // Extended outage (15+ minutes) - attempt wake-up probe
      this.logger(`TuyaConnectionService: 🔍 Heartbeat wake-up probe during extended outage (${Math.round(outageDuration / 60000)} minutes)...`);

      // Attempt wake-up probe (same as reconnection wake-up)
      try {
        const currentOnOff = this.device.getCapabilityValue('onoff') || false;

        let wakeUpTimeoutHandle: NodeJS.Timeout | null = null;
        try {
          await Promise.race([
            client.set({ dps: 1, set: currentOnOff }),
            new Promise((_, reject) => {
              wakeUpTimeoutHandle = this.device.homey.setTimeout(
                () => reject(new Error('Heartbeat wake-up timeout')),
                DeviceConstants.WAKE_UP_TIMEOUT_MS,
              );
            }),
          ]);
          if (client !== this.tuya) return;

          // Wake-up probe successful!
          this.logger('TuyaConnectionService: ✅ Heartbeat wake-up probe successful - device responsive!');
          this.lastDataEventTime = Date.now();

          // Don't change isConnected here - let normal reconnection flow handle it
          // This wake-up just proves device is responsive, triggering faster reconnection

        } finally {
          if (wakeUpTimeoutHandle) {
            clearTimeout(wakeUpTimeoutHandle);
          }
        }

      } catch (error) {
        this.logger(`TuyaConnectionService: ⚠️ Heartbeat wake-up probe failed: ${error}`);
        // Continue with normal reconnection logic
      }

      return; // Exit - don't run normal heartbeat logic when disconnected
    }

    // Skip if heartbeat already in progress (prevent concurrent probes)
    if (this.heartbeatInProgress) {
      this.logger('TuyaConnectionService: Heartbeat skipped - probe already in progress');
      return;
    }

    // v1.3.11: Skip if another query is in progress to prevent concurrent TuyaAPI calls
    if (this.queryInProgress) {
      this.logger('TuyaConnectionService: Heartbeat skipped - query already in progress');
      return;
    }

    // Check if we've received data recently (intelligent skip logic - v1.0.32: 50% for TCP resilience)
    const timeSinceLastData = Date.now() - this.lastDataEventTime;
    const recentDataThreshold = DeviceConstants.CONNECTION_HEARTBEAT_INTERVAL_MS * 0.5; // 50% of heartbeat interval (more aggressive probing with TCP keep-alive)

    // Enhanced diagnostic logging (v1.0.4)
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

    if (timeSinceLastData < recentDataThreshold) {
      this.logger(`TuyaConnectionService: ⏭️ Heartbeat skipped at ${timeStr} - device active (data received ${Math.round(timeSinceLastData / 1000)}s ago)`);
      return;
    }

    // DIAGNOSTIC (v1.0.37): Log when heartbeat runs despite DPS refresh potentially running
    const timeSinceDpsRefresh = Date.now() % DeviceConstants.DPS_REFRESH_INTERVAL_MS;
    if (timeSinceDpsRefresh < 10000) { // Within 10 seconds of DPS refresh cycle
      this.logger(`TuyaConnectionService: ⚠️ Heartbeat running close to DPS refresh cycle (${Math.round(timeSinceDpsRefresh / 1000)}s offset)`);
      this.logger('TuyaConnectionService: ⚠️ This may indicate DPS refresh is not updating lastDataEventTime correctly');
    }

    // Device appears idle - perform proactive health check
    this.logger(`🔍 TuyaConnectionService: Heartbeat probe at ${timeStr} - no data for ${Math.round(timeSinceLastData / 1000)}s, checking connection health...`);
    this.heartbeatInProgress = true;
    this.queryInProgress = true; // v1.3.11: Set query lock before TuyaAPI call
    this.lastHeartbeatTime = Date.now();

    try {
      // LAYER 1: Try passive get() first (network-friendly)
      let timeoutHandle: NodeJS.Timeout | null = null;
      let layer1GetError: Error | null = null;
      const preLayer1DataEventTime = this.lastDataEventReceived;

      // v2.0.3: Set context for improved logging
      this.setDataEventContext('heartbeat_probe');

      try {
        await Promise.race([
          client.get({ schema: true }),
          new Promise((_, reject) => {
            timeoutHandle = this.device.homey.setTimeout(
              () => reject(new Error('Heartbeat get() timeout')),
              DeviceConstants.HEARTBEAT_TIMEOUT_MS,
            );
          }),
        ]);
        if (client !== this.tuya) return;

        // Success with get() - device is responsive
        this.lastSuccessfulRequestAt = Date.now();
        this.logger('TuyaConnectionService: ✅ LAYER 1 (get) successful - verifying data event reception...');

      } catch (getError) {
        // Layer 1 failed
        layer1GetError = getError as Error;
        this.logger(`TuyaConnectionService: ⚠️ LAYER 1 (get) failed: ${layer1GetError.message}`);
      } finally {
        // Clean up get() timeout
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
      }

      if (client !== this.tuya) return;
      // Now check if Layer 1 succeeded in triggering data event
      const layer1DataEventReceived = await this.waitForDataEvent(
        DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS,
        preLayer1DataEventTime,
      );
      if (client !== this.tuya) return;
      this.recordConnectionTelemetry((day) => {
        let outcome: TelemetryResponsePath | 'request_failed' = 'none';
        if (layer1GetError) {
          outcome = 'request_failed';
        } else if (layer1DataEventReceived) {
          outcome = this.lastDataEventSource ?? 'none';
        }
        day.layer1[outcome] += 1;
      });

      if (layer1DataEventReceived) {
        // Layer 1 succeeded - data event confirmed
        this.logger('TuyaConnectionService: ✓ LAYER 1 success - Data event confirmed, connection healthy');
        this.lastDataEventTime = Date.now();
        this.heartbeatInProgress = false;
        return; // Exit early - connection is healthy
      }

      // Layer 1 didn't trigger data event - try Layer 2: active set() wake-up (v1.0.26)
      this.logger('TuyaConnectionService: ⚠️ LAYER 1 no data event - attempting LAYER 2 (wake-up set)...');

      let layer2SetError: Error | null = null;
      const currentOnOff = this.device.getCapabilityValue('onoff') || false;
      const preLayer2DataEventTime = this.lastDataEventReceived;

      try {
        // Attempt idempotent set() operation with timeout
        await Promise.race([
          client.set({ dps: 1, set: currentOnOff }), // Write current value (no side effects)
          new Promise((_, reject) => {
            timeoutHandle = this.device.homey.setTimeout(
              () => reject(new Error('Heartbeat set() timeout')),
              DeviceConstants.HEARTBEAT_TIMEOUT_MS,
            );
          }),
        ]);
        if (client !== this.tuya) return;

        // Success with set() - device was sleeping but responded to command
        this.lastSuccessfulRequestAt = Date.now();
        this.logger('TuyaConnectionService: ✅ LAYER 2 (set) successful - verifying data event reception...');

      } catch (setError) {
        // Layer 2 also failed
        layer2SetError = setError as Error;
        this.logger(`TuyaConnectionService: ⚠️ LAYER 2 (set) also failed: ${layer2SetError.message}`);
      } finally {
        // Clean up set() timeout
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
      }

      if (client !== this.tuya) return;
      // Now check if Layer 2 succeeded in triggering data event
      const layer2DataEventReceived = await this.waitForDataEvent(
        DeviceConstants.HEARTBEAT_DATA_EVENT_TIMEOUT_MS,
        preLayer2DataEventTime,
      );
      if (client !== this.tuya) return;
      this.recordConnectionTelemetry((day) => {
        let outcome: TelemetryResponsePath | 'request_failed' = 'none';
        if (layer2SetError) {
          outcome = 'request_failed';
        } else if (layer2DataEventReceived) {
          outcome = this.lastDataEventSource ?? 'none';
        }
        day.layer2[outcome] += 1;
      });

      if (layer2DataEventReceived) {
        // Layer 2 succeeded - data event confirmed after set()
        this.logger('TuyaConnectionService: ✓ LAYER 2 success - Device woken and responding');
        this.lastDataEventTime = Date.now();
        this.heartbeatInProgress = false;
        return; // Exit - recovery successful!
      }

      // Both layers failed to trigger data event - this is a zombie connection
      this.logger('╔═══════════════════════════════════════════════════╗');
      this.logger(`║ 🧟 [LAYER 1-2] ZOMBIE DETECTED at ${timeStr}    ║`);
      this.logger('╠═══════════════════════════════════════════════════╣');
      this.logger(`║  LAYER 1 (get): ${layer1GetError ? `FAILED - ${layer1GetError.message}` : 'OK but NO data event'}`);
      this.logger(`║  LAYER 2 (set): ${layer2SetError ? `FAILED - ${layer2SetError.message}` : 'OK but NO data event'}`);
      this.logger(`║  Last data event: ${Math.round(timeSinceLastData / 1000)}s ago`);
      this.logger(`║  Consecutive failures: ${this.consecutiveFailures}`);
      this.logger(`║  Backoff multiplier: ${this.backoffMultiplier}x`);
      this.logger('╠═══════════════════════════════════════════════════╣');
      this.logger('║  🔄 Triggering force reconnect...');
      this.logger('╚═══════════════════════════════════════════════════╝');

      // Store detailed disconnect source for diagnostics
      const layer1Status = layer1GetError ? `failed: ${layer1GetError.message}` : 'no data event';
      const layer2Status = layer2SetError ? `failed: ${layer2SetError.message}` : 'no data event';
      this.lastDisconnectSource = `zombie_heartbeat (Layer1=${layer1Status}, Layer2=${layer2Status})`;
      this.lastDisconnectTime = Date.now();
      // Only count this as a zombie when both probes reached the device at protocol level
      // but produced no fresh telemetry. If either request timed out or rejected, the failure
      // was detected by the request itself — that is a clean disconnect, not a silent socket.
      const isZombie = !layer1GetError && !layer2SetError;
      this.recordDetector(layer1GetError ? 'layer1' : 'layer2', isZombie);

      this.logger('TuyaConnectionService: Zombie detection handled by automatic recovery');

      // Escalating zombie recovery (ADR-026)
      this.zombieRecoveryAttempts += 1;

      if (this.zombieRecoveryAttempts <= 1) {
        this.logger(`TuyaConnectionService: Zombie recovery attempt ${this.zombieRecoveryAttempts} — forceReconnect`);
        await this.forceReconnect();
      } else {
        this.logger(`TuyaConnectionService: Zombie recovery attempt ${this.zombieRecoveryAttempts} — escalating to reinitialize (ADR-026)`);
        if (!this.connectionOperation && !this.reinitialization) {
          await this.runConnectionOperation(() => this.reinitializeConnection());
        }
      }

    } catch (error) {
      if (client !== this.tuya) return;
      // Both heartbeat layers failed - mark as disconnected
      const now = new Date();
      const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
      const errorMsg = error instanceof Error ? error.message : String(error);
      this.logger(`❌ TuyaConnectionService: Heartbeat completely failed at ${timeStr} - true disconnect detected: ${errorMsg}`);
      this.lastDisconnectSource = `heartbeat_exception (${errorMsg})`;
      this.lastDisconnectTime = Date.now();

      this.logger('TuyaConnectionService: Heartbeat failure handled by automatic recovery');

      // Mark as disconnected to trigger reconnection
      this.isConnected = false;
      this.updateStatusTimestamp('disconnected').catch((err) => {
        this.logger('TuyaConnectionService: Failed to update status timestamp:', err);
      });

      // Increment failure counter for backoff logic
      this.consecutiveFailures++;

      // Trigger reconnection
      this.scheduleNextReconnectionAttempt();

    } finally {
      if (client === this.tuya) {
        this.heartbeatInProgress = false;
        this.queryInProgress = false;
      }
    }
  }

  /**
   * Wait for a data event to confirm TuyAPI is actually receiving data (v1.0.16).
   * Used for zombie connection detection.
   * @param timeoutMs - Maximum time to wait for data event
   * @returns Promise<boolean> - true if data event received, false if timeout
   */
  private async waitForDataEvent(timeoutMs: number, previousDataEventTime: number): Promise<boolean> {
    const startTime = Date.now();

    return new Promise((resolve) => {
      const checkInterval = this.device.homey.setInterval(() => {
        // Compare timestamps captured before the request so synchronous TuyAPI events count.
        if (this.lastDataEventReceived > previousDataEventTime) {
          this.device.homey.clearInterval(checkInterval);
          resolve(true);
          return;
        }

        // Check for timeout
        if (Date.now() - startTime >= timeoutMs) {
          this.device.homey.clearInterval(checkInterval);
          resolve(false);
        }
      }, 100); // Check every 100ms
    });
  }

  /**
   * Schedule the next reconnection attempt using exponential backoff and circuit breaker.
   * Enhanced with stale connection detection (v0.99.98).
   * Enhanced with persistent outage tracking, circuit breaker limits, heartbeat probing,
   * and time-based notifications (v1.0.5 - Proposals 1-5).
   */
  private scheduleNextReconnectionAttempt(): void {
    if (this.publicStatusDestroyed) return;
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

    this.logger('┌─────────────────────────────────────────────────────┐');
    this.logger(`│ SCHEDULE RECONNECTION CALLED at ${timeStr}        │`);
    this.logger(`│ isConnected: ${this.isConnected ? 'true ' : 'false'}                              │`);
    this.logger(`│ consecutiveFailures: ${this.consecutiveFailures.toString().padEnd(28)}│`);
    this.logger(`│ backoffMultiplier: ${this.backoffMultiplier}x${' '.repeat(28 - this.backoffMultiplier.toString().length - 1)}│`);
    this.logger(`│ circuitBreakerOpen: ${this.circuitBreakerOpen ? 'true ' : 'false'}${' '.repeat(24)}│`);
    this.logger('└─────────────────────────────────────────────────────┘');

    // LAYER 1: Track outage start time (v1.0.5 - Proposal 1, fixed v1.0.6)
    // Only start tracking if we've ever connected successfully before
    if (this.hasEverConnected && !this.isConnected && this.outageStartTime === 0) {
      this.outageStartTime = Date.now();
      this.outageId = `outage-${this.outageStartTime}`;
      this.logger(`📊 Outage tracking started (${this.outageId})`);
    }

    // LAYER 2: Stale Connection Detection (v0.99.98)
    // Check if connection claims to be active but hasn't received data in a long time
    if (this.isConnected) {
      const timeSinceLastData = Date.now() - this.lastDataEventTime;

      // If no data for longer than stale threshold, connection is likely dead
      if (timeSinceLastData > DeviceConstants.STALE_CONNECTION_THRESHOLD_MS) {
        const idleMinutes = Math.round(timeSinceLastData / 60000);
        const now = new Date();
        const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

        this.logger('╔═══════════════════════════════════════════════════╗');
        this.logger(`║ ⏰ [LAYER 3] STALE CONNECTION at ${timeStr}     ║`);
        this.logger('╠═══════════════════════════════════════════════════╣');
        this.logger(`║  Idle time: ${Math.round(timeSinceLastData / 1000)}s (${idleMinutes} min)`);
        this.logger(`║  Threshold: ${DeviceConstants.STALE_CONNECTION_THRESHOLD_MS / 1000}s`);
        this.logger('╠═══════════════════════════════════════════════════╣');
        this.logger('║  🔄 Forcing reconnection for stale connection');
        this.logger('╚═══════════════════════════════════════════════════╝');

        // Store detailed disconnect source
        this.lastDisconnectSource = `stale_connection (idle: ${idleMinutes}min, threshold: ${DeviceConstants.STALE_CONNECTION_THRESHOLD_MS / 60000}min)`;
        this.lastDisconnectTime = Date.now();
        this.recordDetector('layer3', true);

        this.logger('TuyaConnectionService: Stale connection handled by automatic recovery');

        // Force disconnection to trigger reconnection
        this.isConnected = false;
        this.updateStatusTimestamp('error').catch((err) => {
          this.logger('TuyaConnectionService: Failed to update status timestamp:', err);
        });

        // Apply moderate backoff (not as aggressive as failure-based)
        this.backoffMultiplier = Math.min(this.backoffMultiplier * 1.5, 8);

        // Continue to reconnection attempt below
      } else {
        // Connection is healthy and has recent data - reschedule next health check
        // CRITICAL (v1.0.31): MUST always schedule next check to keep monitoring loop alive
        const secondsSinceData = Math.round(timeSinceLastData / 1000);
        const nextCheckIn = Math.round(DeviceConstants.RECONNECTION_INTERVAL_MS / 1000);
        this.logger(`TuyaConnectionService: Connection healthy (data received ${secondsSinceData}s ago), next health check in ${nextCheckIn}s`);

        // Safety net: a connection that is demonstrably healthy has no open incident.
        // Covers recoveries that never pass through attemptReconnectionWithRecovery().
        if (this.outageStartTime > 0 || this.telemetryIncidentStartedAt > 0) {
          this.notifyRecoveryAndCompleteOutage().catch((error) => {
            this.logger('TuyaConnectionService: Failed to complete outage on healthy check:', error);
          });
        }

        // Schedule next health check at normal interval (don't apply backoff for healthy connections)
        this.reconnectInterval = this.device.homey.setTimeout(() => {
          this.scheduleNextReconnectionAttempt();
        }, DeviceConstants.RECONNECTION_INTERVAL_MS);
        return;
      }
    }

    if (this.outageStartTime > 0) {
      const outageDuration = Date.now() - this.outageStartTime;

      // 1-hour diagnostic (logging only, no notification)
      const oneHour = 60 * 60 * 1000;
      if (outageDuration >= oneHour && outageDuration < oneHour + 30000) { // Only log once around 1-hour mark
        this.logger('🔍 1-HOUR OUTAGE - Generating diagnostic report...');
        this.logDiagnosticReport();
      }
    }

    // LAYER 4: Circuit breaker with cycle limit (v1.0.5 - Proposal 2)
    if (this.circuitBreakerOpen) {
      const timeSinceOpen = Date.now() - this.circuitBreakerOpenTime;

      if (timeSinceOpen < this.circuitBreakerResetTime) {
        // Still in cooldown period - check for early internet recovery (Proposal 3)
        this.logger(`TuyaConnectionService: Circuit breaker open, cooling down for ${Math.round((this.circuitBreakerResetTime - timeSinceOpen) / 1000)}s more`);

        // Proposal 3: Lightweight connectivity probe every 30 seconds during cooldown
        if (timeSinceOpen % 30000 < 10000) {
          dnsPromises.resolve('google.com')
            .then(() => {
              this.logger('TuyaConnectionService: ✅ Internet recovered during cooldown - attempting immediate reconnection');
              this.circuitBreakerOpen = false;
              this.circuitBreakerCycles = 0;
              this.consecutiveFailures = 0;
              this.scheduleNextReconnectionAttempt();
            })
            .catch(() => {
              // Still offline, continue cooldown
            });
        }

        this.reconnectInterval = this.device.homey.setTimeout(() => {
          try {
            this.scheduleNextReconnectionAttempt();
          } catch (error) {
            this.logger('TuyaConnectionService: Error during circuit breaker cooldown check:', error);
          }
        }, 10000); // Check every 10 seconds during cooldown
        return;
      }

      // Cooldown period ended - check cycle limit (Proposal 2)
      this.circuitBreakerCycles++;
      this.logger(`TuyaConnectionService: Circuit breaker reset attempt ${this.circuitBreakerCycles}/${this.MAX_CIRCUIT_BREAKER_CYCLES}`);

      if (this.circuitBreakerCycles >= this.MAX_CIRCUIT_BREAKER_CYCLES) {
        // Max cycles reached - switch to continuous slow retry
        this.logger('TuyaConnectionService: ⚠️ Max circuit breaker cycles reached - switching to slow continuous retry');
        this.circuitBreakerOpen = false;
        this.backoffMultiplier = 8; // 2.5 min retry interval (20s * 8 = 160s)
        // Keep trying indefinitely at slower rate
      } else {
        // Reset circuit breaker for another cycle
        this.logger('TuyaConnectionService: Circuit breaker reset - attempting reconnection');
        this.circuitBreakerOpen = false;
        this.consecutiveFailures = 0;
        this.backoffMultiplier = 1; // Reset backoff for fresh cycle
      }
    }

    // Calculate adaptive interval with exponential backoff
    const baseInterval = DeviceConstants.RECONNECTION_INTERVAL_MS;
    let adaptiveInterval = Math.min(
      baseInterval * this.backoffMultiplier,
      this.maxBackoffSeconds * 1000,
    );

    // Enforce 30-minute maximum guarantee (v1.0.6 - user requirement)
    // If it's been longer than 30 minutes since last attempt, force immediate retry
    const timeSinceLastAttempt = this.nextReconnectionTime > 0 ? Date.now() - this.nextReconnectionTime : 0;
    if (timeSinceLastAttempt > this.MAX_RECONNECTION_INTERVAL_MS) {
      this.logger('TuyaConnectionService: ⚠️ 30-minute maximum exceeded - forcing immediate retry');
      adaptiveInterval = 1000; // 1 second
    }

    // Set next reconnection time for status display (v1.0.6)
    this.nextReconnectionTime = Date.now() + adaptiveInterval;

    const nextAttemptTime = new Date(this.nextReconnectionTime);
    const nextTimeStr = [
      nextAttemptTime.getHours().toString().padStart(2, '0'),
      nextAttemptTime.getMinutes().toString().padStart(2, '0'),
      nextAttemptTime.getSeconds().toString().padStart(2, '0'),
    ].join(':');
    const secondsUntilRetry = Math.round(adaptiveInterval / 1000);
    const nextAttemptPadding = Math.max(
      0,
      14 - secondsUntilRetry.toString().length - nextTimeStr.length,
    );
    const nextAttemptLine = [
      `║ Next attempt in: ${secondsUntilRetry}s (at ${nextTimeStr})`,
      `${' '.repeat(nextAttemptPadding)}║`,
    ].join('');

    this.logger('╔═════════════════════════════════════════════════════╗');
    this.logger('║ RECONNECTION SCHEDULED                              ║');
    this.logger(nextAttemptLine);
    this.logger(`║ Backoff multiplier: ${this.backoffMultiplier}x${' '.repeat(29 - this.backoffMultiplier.toString().length)}║`);
    this.logger(`║ Circuit breaker: ${this.circuitBreakerOpen ? 'OPEN' : 'CLOSED'}${' '.repeat(28 - (this.circuitBreakerOpen ? 4 : 6))}║`);
    this.logger('╚═════════════════════════════════════════════════════╝');

    this.reconnectInterval = this.device.homey.setTimeout(() => {
      this.logger('⏰ Reconnection timer FIRED - executing attemptReconnectionWithRecovery()...');
      this.attemptReconnectionWithRecovery().catch((error) => {
        // Prevent unhandled rejection crash
        this.logger('TuyaConnectionService: ❌ Critical error in scheduled reconnection:', error);

        // Apply aggressive backoff and schedule retry
        this.backoffMultiplier = Math.min(this.backoffMultiplier * 2, 32);
        this.consecutiveFailures++;
        this.logger(`➡️  Rescheduling after error (failures: ${this.consecutiveFailures}, backoff: ${this.backoffMultiplier}x)`);
        this.scheduleNextReconnectionAttempt();
      });
    }, adaptiveInterval);
  }

  /**
   * Try a reconnection attempt with recovery logic and update internal failure counters.
   * Enhanced with forced disconnect to fix TuyAPI state desynchronization (v1.0.3).
   */
  private async attemptReconnectionWithRecovery(): Promise<void> {
    if (this.publicStatusDestroyed || this.connectionOperation || this.reinitialization) return;
    await this.runConnectionOperation(() => this.reconnectAutomatically());
  }

  private async reconnectAutomatically(): Promise<void> {
    // CHECK 1: If already connected, reset backoff and exit (v1.0.6 - MUST check BEFORE disconnect)
    if (this.isConnected) {
      this.logger('TuyaConnectionService: Already connected, skipping reconnection attempt');
      this.resetErrorRecoveryState();
      // The connection came back on its own (e.g. TuyAPI reconnected during a heartbeat
      // wake-up probe, which calls connect() internally). Close the incident here too —
      // otherwise telemetryIncidentDetector stays set and recordDetector() silently drops
      // every later detection, and outageStartTime/outageNotificationSent keep suppressing
      // the next outage notification.
      await this.notifyRecoveryAndCompleteOutage();
      return;
    }

    // Always discard the old instance to reset TuyAPI's internal ping timeout state.
    this.recordConnectionTelemetry((day) => {
      day.reconnectAttempts += 1;
    });
    await this.destroyTuyaInstance();
    this.logger('TuyaConnectionService: Previous TuyAPI instance discarded before reconnect');

    // FIX 1.5: Stabilization delay to allow socket cleanup (v1.0.18)
    // CRITICAL: Prevents reusing corrupted socket state immediately after disconnect
    await this.waitForConnection(2000);
    this.logger('TuyaConnectionService: Socket stabilization delay complete');

    this.logger(`TuyaConnectionService: Attempting to reconnect to Tuya device... (attempt ${this.consecutiveFailures + 1})`);
    await this.updateStatusTimestamp('reconnecting');

    try {
      await this.establishConnection();

      // Success! Reset recovery state while retaining the outage until its recovery is reported.
      this.resetErrorRecoveryState();
      this.logger('TuyaConnectionService: Reconnection successful, error recovery state reset');

      await this.notifyRecoveryAndCompleteOutage();

      // CRITICAL FIX (v1.2.1): Restart health check loop after successful reconnection
      // Without this, stale connection detection and periodic health monitoring stops
      // until next disconnect/reconnect cycle
      this.scheduleNextReconnectionAttempt();
      this.logger('TuyaConnectionService: Health check loop restarted after successful reconnection');

    } catch (error) {
      if (this.publicStatusDestroyed) return;
      const categorizedError = error as CategorizedError;
      this.consecutiveFailures++;

      // Determine recovery strategy based on error type
      await this.updateRecoveryStrategy(categorizedError);

      // Send notifications based on failure patterns
      await this.handleReconnectionFailureNotification(categorizedError);

      // Schedule next attempt with updated strategy
      this.scheduleNextReconnectionAttempt();
    }
  }

  /**
   * Adjust internal recovery strategy (backoff, circuit breaker) based on categorized error.
   */
  private async updateRecoveryStrategy(error: CategorizedError): Promise<void> {
    // Set status to 'error' for non-recoverable errors
    if (!error.recoverable) {
      await this.updateStatusTimestamp('error');
    }

    // Exponential backoff for recoverable errors
    if (error.recoverable) {
      this.backoffMultiplier = Math.min(this.backoffMultiplier * 1.5, 16); // Cap at 16x
    } else {
      // For non-recoverable errors, use more aggressive backoff
      this.backoffMultiplier = Math.min(this.backoffMultiplier * 2, 32); // Cap at 32x
    }

    // Activate circuit breaker after severe failure patterns
    if (this.consecutiveFailures >= DeviceConstants.MAX_CONSECUTIVE_FAILURES * 2) {
      this.logger(`TuyaConnectionService: Activating circuit breaker after ${this.consecutiveFailures} consecutive failures`);
      this.circuitBreakerOpen = true;
      this.circuitBreakerOpenTime = Date.now();
    }
  }

  /**
   * Notify users/devices about reconnection failures according to thresholds.
   * Enhanced with time-based notifications (v1.0.5 - notifications moved to scheduleNextReconnectionAttempt).
   */
  private async handleReconnectionFailureNotification(error: CategorizedError): Promise<void> {
    this.logger('TuyaConnectionService: Recovery attempt failed:', error.userMessage);
    this.beginPublicOutage();
  }

  /**
   * Reset internal failure counters and backoff state.
   */
  private resetErrorRecoveryState(): void {
    this.consecutiveFailures = 0;
    this.backoffMultiplier = 1;
    this.circuitBreakerOpen = false;
    this.circuitBreakerOpenTime = 0;

    this.circuitBreakerCycles = 0;

    // Reset next reconnection time (v1.0.6)
    this.nextReconnectionTime = 0;

    // Reset passive reconnection attempts (v1.0.12)
    this.passiveReconnectionAttempts = 0;
  }

  /** Finish transport diagnostics; public recovery requires a valid data event. */
  private async notifyRecoveryAndCompleteOutage(): Promise<void> {
    if (this.telemetryIncidentStartedAt > 0) {
      const recoveryDuration = Date.now() - this.telemetryIncidentStartedAt;
      this.recordConnectionTelemetry((day) => {
        day.recoveryCount += 1;
        day.totalRecoveryMs += recoveryDuration;
      });
      this.telemetryIncidentStartedAt = 0;
      this.telemetryIncidentDetector = null;
      this.flushConnectionTelemetry();
    }

    this.outageStartTime = 0;
    this.totalOutageDuration = 0;
    this.outageId = null;
  }

  /**
   * Set data event context for improved diagnostic logging (v2.0.3).
   * Context automatically resets to 'spontaneous' after 2 seconds.
   * @param context - Context description (e.g., 'dps_refresh', 'heartbeat_probe', 'initial_sync')
   */
  private setDataEventContext(context: string): void {
    this.dataEventContext = context;

    // Clear existing reset timer
    if (this.contextResetTimer) {
      clearTimeout(this.contextResetTimer);
    }

    // Auto-reset to 'spontaneous' after 2 seconds
    this.contextResetTimer = this.device.homey.setTimeout(() => {
      this.dataEventContext = 'spontaneous';
      this.contextResetTimer = null;
    }, 2000);
  }

  /**
   * Convert a raw Error to a CategorizedError with `recoverable` and `userMessage` fields.
   */
  private handleTuyaError(error: Error, context: string): CategorizedError {
    return TuyaErrorCategorizer.categorize(error, context);
  }

  /** Send a user-visible outage or recovery notification without cross-incident throttling. */
  private async sendUserNotification(title: string, message: string): Promise<boolean> {
    try {
      await this.device.homey.notifications.createNotification({
        excerpt: `${this.device.getName()}: ${title}`,
      });
      this.logger(`User notification sent: ${title} — ${message}`);
      return true;
    } catch (error) {
      this.logger(`Failed to send user notification (${title}):`, error);
      return false;
    }
  }

  /**
   * Return diagnostics for the Tuya connection manager.
   */
  getDiagnostics(): Record<string, unknown> {
    return {
      isConnected: this.isConnected,
      consecutiveFailures: this.consecutiveFailures,
      backoffMultiplier: this.backoffMultiplier,
      circuitBreakerOpen: this.circuitBreakerOpen,
      circuitBreakerOpenTime: this.circuitBreakerOpenTime,
      connectionAttempts: this.connectionAttempts,
      hasReconnectInterval: !!this.reconnectInterval,
      tuyaInstanceExists: !!this.tuya,
      queryInProgress: this.queryInProgress, // v1.3.11
      lastSuccessfulRequestAt: this.lastSuccessfulRequestAt,
      outageId: this.outageId,
      outageNotificationSent: this.outageNotificationSent,
      connectionTelemetry: this.connectionTelemetry,
    };
  }

  /**
   * Log comprehensive diagnostic report of all timer states and connection status.
   * Use this when connection is stuck to see what timers are active/inactive.
   */
  logDiagnosticReport(): void {
    const now = Date.now();
    const formatTime = (timestamp: number): string => {
      if (timestamp === 0) return 'NEVER';
      const secondsAgo = Math.round((now - timestamp) / 1000);
      return `${secondsAgo}s ago`;
    };

    this.logger('╔═══════════════════════════════════════════════════════════╗');
    this.logger('║           CONNECTION DIAGNOSTIC REPORT                    ║');
    this.logger('╠═══════════════════════════════════════════════════════════╣');
    this.logger('║ CONNECTION STATE                                          ║');
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger(`║ isConnected: ${(this.isConnected ? 'true ' : 'false').padEnd(46)}║`);
    this.logger(`║ hasEverConnected: ${(this.hasEverConnected ? 'true' : 'false').padEnd(42)}║`);
    this.logger(`║ currentStatus: ${this.currentStatus.padEnd(45)}║`);
    this.logger(`║ lastDisconnectSource: ${(this.lastDisconnectSource || 'N/A').padEnd(36)}║`);
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger('║ TIMESTAMPS                                                ║');
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger(`║ lastDataEventTime: ${formatTime(this.lastDataEventTime).padEnd(39)}║`);
    this.logger(`║ lastHeartbeatTime: ${formatTime(this.lastHeartbeatTime).padEnd(39)}║`);
    this.logger(`║ lastNativeHeartbeatTime: ${formatTime(this.lastNativeHeartbeatTime).padEnd(33)}║`);
    this.logger(`║ lastStatusChangeTime: ${formatTime(this.lastStatusChangeTime).padEnd(38)}║`);
    this.logger(`║ lastDisconnectTime: ${formatTime(this.lastDisconnectTime).padEnd(40)}║`);
    this.logger(`║ outageStartTime: ${formatTime(this.outageStartTime).padEnd(43)}║`);
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger('║ TIMER STATES                                              ║');
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger(`║ reconnectInterval: ${(this.reconnectInterval ? 'ACTIVE' : 'INACTIVE').padEnd(41)}║`);
    this.logger(`║ heartbeatInterval: ${(this.heartbeatInterval ? 'ACTIVE' : 'INACTIVE').padEnd(41)}║`);
    this.logger(`║ nativeHeartbeatMonitorInterval: ${(this.nativeHeartbeatMonitorInterval ? 'ACTIVE' : 'INACTIVE').padEnd(28)}║`);
    this.logger(`║ dpsRefreshInterval: ${(this.dpsRefreshInterval ? 'ACTIVE' : 'INACTIVE').padEnd(40)}║`);
    this.logger(`║ heartbeatInProgress: ${(this.heartbeatInProgress ? 'true' : 'false').padEnd(39)}║`);
    this.logger(`║ queryInProgress (v1.3.11): ${(this.queryInProgress ? 'true' : 'false').padEnd(32)}║`);
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger('║ RECONNECTION STATE                                        ║');
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger(`║ consecutiveFailures: ${this.consecutiveFailures.toString().padEnd(38)}║`);
    this.logger(`║ backoffMultiplier: ${this.backoffMultiplier.toString().padEnd(40)}x║`);
    this.logger(`║ connectionAttempts: ${this.connectionAttempts.toString().padEnd(40)}║`);
    this.logger(`║ passiveReconnectionAttempts: ${this.passiveReconnectionAttempts.toString().padEnd(31)}║`);
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger('║ CIRCUIT BREAKER                                           ║');
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger(`║ circuitBreakerOpen: ${(this.circuitBreakerOpen ? 'OPEN' : 'CLOSED').padEnd(40)}║`);
    this.logger(`║ circuitBreakerCycles: ${this.circuitBreakerCycles.toString().padEnd(38)}║`);
    this.logger(`║ circuitBreakerOpenTime: ${formatTime(this.circuitBreakerOpenTime).padEnd(36)}║`);
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger('║ TUYA INSTANCE                                             ║');
    this.logger('╟───────────────────────────────────────────────────────────╢');
    this.logger(`║ tuyaInstanceExists: ${(this.tuya ? 'true' : 'false').padEnd(40)}║`);
    this.logger('╚═══════════════════════════════════════════════════════════╝');
  }

  /**
   * Cleanup timers, event handlers and release the Tuya instance.
   * Enhanced cleanup for deep socket handlers (v1.0.2)
   */
  destroy(): void {
    this.logger('TuyaConnectionService: Destroying service');
    this.publicStatusDestroyed = true;
    this.cancelConnectionWait?.(new Error('Tuya connection service has stopped'));
    if (this.publicOutageTimer) this.device.homey.clearTimeout(this.publicOutageTimer);
    this.publicOutageTimer = null;

    this.stopReconnectInterval();
    this.stopHeartbeat();
    this.stopNativeHeartbeatMonitoring(); // v1.1.2
    this.stopPeriodicDpsRefresh();

    // v2.0.3: Clean up context reset timer
    if (this.contextResetTimer) {
      clearTimeout(this.contextResetTimer);
      this.contextResetTimer = null;
    }

    if (this.telemetryPersistTimer) {
      this.device.homey.clearTimeout(this.telemetryPersistTimer);
      this.telemetryPersistTimer = null;
    }
    this.persistConnectionTelemetry().catch((error) => {
      this.logger('TuyaConnectionService: Failed to persist telemetry during teardown:', error);
    });

    this.destroyTuyaInstance().catch((error) => {
      this.logger('TuyaConnectionService: Error during teardown:', error);
    });

    this.logger('TuyaConnectionService: Service destroyed');
  }
}
