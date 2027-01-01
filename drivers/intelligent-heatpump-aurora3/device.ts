/* eslint-disable import/no-unresolved */
/* eslint-disable node/no-missing-import */
/* eslint-disable import/extensions */
import os from 'os';
import { DataSnapshot } from '../../lib/aurora3/protocol/adlar3-modbus-service';
import { Logger, LogLevel } from '../../lib/shared/logger';
import { BufferedStoreDevice } from '../../lib/shared/buffered-store-device';
import { BuildingModelLearner } from '../../lib/shared/adaptive/building-model-learner';
import { ServiceCoordinator } from '../../lib/aurora3/services/service-coordinator';
import { ModbusCOPService } from '../../lib/aurora3/services/modbus-cop-service';
import { RollingCOPCalculator } from '../../lib/shared/services/rolling-cop-calculator';
import { DeviceConstants } from '../../lib/aurora3/constants';
import { isSetpointRangeValid, resolveMaxSetpoint, SETPOINT_RANGE_MIN_GAP } from '../../lib/shared/adaptive/setpoint-range';
import { migratePriceThresholdMode, useAutoThresholdsForNewDevice } from '../../lib/shared/adaptive/price-threshold-mode-migration';
import {
  ACCESS_CODE_RENEW_SETTING, ACCESS_CODE_SETTING, ensureAccessCode,
} from '../../lib/shared/dashboard-access';
import { COMPRESSOR_COUNTER_CAPABILITIES, CompressorTracker } from '../../lib/shared/compressor-tracker';
import { HISTORY_SETTING, MeasurementHistory } from '../../lib/shared/measurement-history';
import { SettingsHistory } from '../../lib/shared/settings-history';
import { describeSettings } from '../../lib/aurora3/protocol/recorded-settings';
import { withDefaultWriteOrigin, withWriteOrigin } from '../../lib/modbus/protocol/write-origin';
import { resolveHomeyTimezone } from '../../lib/shared/utils/time-format';
import { THERMAL_POWER } from '../../lib/shared/water-heat';
import { OIL_RETURN_STATE, OilReturnTracker } from '../../lib/shared/oil-return-tracker';
import { DEFAULT_MAX_GAP_MS } from '../../lib/shared/compressor-counters';
import { updateLiveMonitoringAddress } from '../../lib/shared/live-monitoring-address';
import { Aurora3AppHost } from '../../lib/aurora3/types/app-host';
import {
  LiveOperationWidgetState,
  buildLiveOperationWidgetState,
} from '../../lib/aurora3/services/widget-state-service';

// ============================================================================
// CONSTANTS
// ============================================================================

const DRIVER_COMPOSE_CAPABILITIES = [
  'target_temperature',
  'target_temperature.cooling',
  'target_temperature.dhw',
  'target_temperature.floor',
  'onoff',
  'measure_temperature.outlet',
  'measure_temperature.inlet',
  'measure_temperature.ambient',
  'measure_temperature.outer_coil',
  'measure_temperature.suction',
  'measure_temperature.exhaust',
  'measure_temperature.dhw',
  'measure_temperature.buffer_tank',
  'measure_temperature.total_outlet',
  'measure_temperature.zone2',
  'adlar_high_pressure',
  'adlar_low_pressure',
  'adlar_running',
  'adlar_compressor_on',
  'adlar_mode_aurora3',
  'adlar_state_compressor_state',
  ...COMPRESSOR_COUNTER_CAPABILITIES, // 3.18.0, 3.19.0
  THERMAL_POWER, // 3.19.0
  OIL_RETURN_STATE, // 3.19.0
  'adlar_state_defrost_state',
  'adlar_antifreeze',
  'adlar_sterilization',
  'adlar_dhw_enabled',
  'adlar_dhw_active',
  'adlar_silent_mode',
  'adlar_backup_heater_forced',
  'adlar_disinfection_enabled',
  'measure_frequency.compressor_freq',
  'measure_frequency.comp_target_freq',
  'adlar_fan_speed',
  'adlar_eev_step',
  'adlar_evi_step',
  'adlar_pump_pwm',
  'measure_water',
  'adlar_defrosting',
  'adlar_defrost_count_24h',
  'adlar_defrost_minutes_24h',
  'defrost_active_power',
  'alarm_generic',
  'adlar_fault',
  'adlar_fault_shutdown',
  'adlar_fault_active',
  'adlar_cop',
  'adlar_cop_method',
  'adlar_cop_daily',
  'adlar_cop_weekly',
  'adlar_cop_monthly',
  'adlar_cop_trend',
  'adlar_scop',
  'adlar_scop_quality',
  'measure_temperature.indoor',
  'target_temperature.indoor',
  'adlar_external_power',
  'adlar_external_flow',
  'adlar_external_ambient',
  'adlar_external_solar_power',
  'adlar_external_solar_radiation',
  'adlar_external_wind_speed',
  'adlar_external_indoor_temperature',
  'adlar_last_indoor_temp_received',
  'adlar_last_outdoor_temp_received',
  'adlar_last_solar_power_received',
  'adlar_last_solar_radiation_received',
  'adlar_last_wind_received',
  'adlar_energy_price_current',
  'adlar_energy_price_next',
  'adlar_energy_price_category',
  'adlar_price_forecast_4h',
  'adlar_price_forecast_24h',
  'energy_prices_data',
  'adlar_cheapest_block_start',
  'adlar_price_savings_potential',
  'adlar_energy_cost_daily',
  'adlar_energy_cost_hourly',
  'adlar_external_energy_daily',
  'adlar_external_energy_total',
  'adlar_simulated_target',
  'adaptive_control_diagnostics',
  'cop_optimizer_diagnostics',
  'adlar_optimal_delay',
  'adlar_building_ua',
  'adlar_building_tau',
  'adlar_building_g',
  'adlar_building_c',
  'adlar_building_pint',
  'adlar_building_emitter_delay', // ADR-066 (3.7.0)
  'building_model_diagnostics',
  'building_insight_insulation',
  'building_insight_preheating',
  'building_insight_profile',
  'building_insight_thermal_storage',
  'building_insights_diagnostics',
  'adlar_forecast_advice',
  'adlar_forecast_cop_correction',
  'adlar_performance_report',
  'adlar_performance_score',
  'adlar_connection_status',
  'adlar_connection_active',
  'adlar_daily_disconnect_count',
  'adlar_openmeteo_last_fetch',
] as const;

/** Consecutive fast polls with compressor on and V or I = 0 before logging (≈5 min at 10 s). */
const INTERNAL_POWER_ZERO_SAMPLES = 30;

const INTERNAL_POWER_CAPABILITIES = [
  'measure_power',
  'meter_power',
  'measure_voltage',
  'measure_current',
  'measure_current.comp_phase',
  'measure_current.b_phase',
  'measure_current.c_phase',
] as const;

// ============================================================================
// DEVICE SETTINGS
// ============================================================================

/* eslint-disable camelcase */
interface DeviceSettings {
  modbus_host: string;
  modbus_port: number;
  modbus_unit_id: number;
  modbus_timeout_s: number;
  poll_superfast_s: number;
  poll_superfast_adaptive: boolean;
  poll_fast_s: number;
  poll_medium_s: number;
  poll_slow_s: number;
  dashboard_port: number;
  dashboard_access_code_renew: boolean;
  log_level: string;
  enable_power_measurements: boolean;
  adaptive_min_setpoint: number;
  adaptive_max_setpoint: number;
  experimental_zone_onoff: boolean;
  record_history: boolean;
}
/* eslint-enable camelcase */

// ============================================================================
// DEVICE CLASS
// ============================================================================

class Aurora3ModbusDevice extends BufferedStoreDevice {

  private coordinator: ServiceCoordinator | null = null;
  // Exposed as serviceCoordinator for shared services (e.g. FlowCardManagerService) that access it via duck-typing
  get serviceCoordinator(): ServiceCoordinator | null {
    return this.coordinator;
  }

  private logger!: Logger;
  private copService: ModbusCOPService | null = null;
  private readonly compressorTracker = new CompressorTracker(this, (message, error) => this.logger.warn(message, error));
  private readonly oilReturnTracker = new OilReturnTracker({
    show: (active) => {
      if (!this.hasCapability(OIL_RETURN_STATE)) return;
      this.setCapabilityValue(OIL_RETURN_STATE, active)
        .catch((error: unknown) => this.logger.warn(`Failed to update ${OIL_RETURN_STATE}:`, error));
    },
    trigger: (cardId) => {
      this.triggerFlowCard(cardId, {}).catch(() => {});
    },
  });

  private readonly history = new MeasurementHistory(this, (message) => this.logger.warn(message));
  private readonly settingsHistory = new SettingsHistory(this, (message) => this.logger.warn(message));

  private readonly externalDataTimestamps = new Map<string, number>();
  private internalPowerZeroSamples = 0;
  private internalPowerZeroLogged = false;

  /**
   * Tijdstempel van de laatste flowwaarde voor externalCap. Na een herstart is de map leeg; voor de
   * buitentemperatuur staat het tijdstempel dan nog in de store, zodat de TTL doortelt over de herstart.
   */
  private getExternalDataTimestamp(externalCap: string): number {
    const ts = this.externalDataTimestamps.get(externalCap);
    if (ts !== undefined) return ts;
    if (externalCap === 'adlar_external_ambient') {
      const stored = this.getStoreValue('external_outdoor_temp_timestamp');
      if (typeof stored === 'number' && Number.isFinite(stored)) return stored;
    }
    return 0;
  }

  public registerExternalDataReceived(cap: string): void {
    this.externalDataTimestamps.set(cap, Date.now());
  }

  public getLiveOperationWidgetState(): LiveOperationWidgetState {
    const state = buildLiveOperationWidgetState({
      device: this,
      snapshot: this.coordinator?.getCurrentSnapshot() ?? null,
      isExternalCapabilityFresh: (capabilityId) => {
        const timestamp = this.getExternalDataTimestamp(capabilityId);
        return timestamp > 0 && Date.now() - timestamp <= DeviceConstants.EXTERNAL_DATA_TTL_MS;
      },
    });
    const measurement = this.coordinator?.getEnergyTracking()?.getCurrentPowerMeasurement() ?? null;
    let powerSource: LiveOperationWidgetState['process']['powerSource'] = 'none';
    if (measurement) powerSource = measurement.source === 'external' ? 'external' : 'capability';
    return {
      ...state,
      process: {
        ...state.process,
        electricalPowerKw: measurement ? measurement.value / 1000 : null,
        powerSource,
      },
    };
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async onInit() {
    const settings = this.getSettings() as DeviceSettings;

    const logLevelMap: Record<string, LogLevel> = {
      error: LogLevel.ERROR,
      warn: LogLevel.WARN,
      info: LogLevel.INFO,
      debug: LogLevel.DEBUG,
    };
    this.logger = new Logger(
      this.log.bind(this),
      this.error.bind(this),
      logLevelMap[settings.log_level] ?? LogLevel.ERROR,
    );

    this.logger.info('Device initializing:', this.getName());

    // Migration v3.6.2 (R25): before the services start, so the learner gets the new value
    await this._migrateForgettingFactor();

    // Migration v3.11.0: existing devices keep the fixed price thresholds (before the services start)
    await this._migratePriceThresholdMode();

    await this._applyDashboardPort(settings.dashboard_port ?? 8091);
    await this.showLiveMonitoringAddress();
    await this._ensureAccessCode();
    await this._ensureCapabilities();
    await this._applyPowerCapabilities(settings.enable_power_measurements ?? true);

    await this._logRestoreDiagnostics();

    this._initCOPCalculators();
    await this._restoreCOPData();
    this.compressorTracker.start();
    if (settings.record_history ?? true) await this._startHistory();

    this.coordinator = new ServiceCoordinator({
      device: this,
      logger: (msg, ...args) => this.logger.debug(msg, ...args),
      warn: (msg, ...args) => this.logger.warn(msg, ...args),
      onSnapshot: (snapshot) => {
        this._appHost.aurora3Dashboard?.setSnapshot(snapshot);
      },
      onEnergy: (energyKwh, cost) => this._addEnergyToHistory(energyKwh, cost),
      onSettingValue: (address, value, origin, previous) => this.settingsHistory.observe(address, value, origin, previous),
    });

    this._registerCapabilityListeners();

    await this.coordinator.initialize({
      host: settings.modbus_host,
      port: settings.modbus_port ?? 502,
      unitId: settings.modbus_unit_id ?? 1,
      timeoutMs: (settings.modbus_timeout_s ?? 10) * 1000,
      pollSuperfastMs: (settings.poll_superfast_s ?? 5) * 1000,
      pollSuperfastAdaptive: settings.poll_superfast_adaptive ?? true,
      pollSuperfastAdaptiveMs: 2_000,
      pollFastMs: (settings.poll_fast_s ?? 10) * 1000,
      pollMediumMs: (settings.poll_medium_s ?? 30) * 1000,
      pollSlowMs: (settings.poll_slow_s ?? 300) * 1000,
    });

    this._registerDashboardCallbacks();

    // Populate read-only info settings with runtime values
    try {
      const uptimeSec = os.uptime();
      const manifestName = this.homey.manifest.name as { en?: string } | string;
      await this.setSettings({
        info_app_version: String(this.homey.manifest.version ?? ''),
        info_app_id: String(this.homey.manifest.id ?? ''),
        info_app_name: String(
          (manifestName as { en?: string })?.en ?? manifestName ?? '',
        ),
        info_homey_version: String(this.homey.version ?? ''),
        info_homey_platform: String(this.homey.platform ?? 'local'),
        info_homey_platform_version: String(this.homey.platformVersion ?? ''),
        info_node_version: process.version,
        info_platform: os.platform(),
        info_arch: os.arch(),
        info_uptime: `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m`,
      });
      this.logger.info('Info settings populated');
    } catch (error) {
      this.logger.warn('Failed to populate info settings:', error);
    }
  }

  async onSettings({ newSettings, changedKeys }: { newSettings: Partial<DeviceSettings>; changedKeys: string[] }) {
    this.logger.info('Settings changed:', changedKeys);

    // Reject a maximum water temperature that is not at least SETPOINT_RANGE_MIN_GAP above the minimum
    if (changedKeys.includes('adaptive_min_setpoint') || changedKeys.includes('adaptive_max_setpoint')) {
      const minSetpoint = (newSettings.adaptive_min_setpoint as number | null | undefined) ?? 18;
      const maxSetpoint = resolveMaxSetpoint(
        newSettings.adaptive_max_setpoint as number | null | undefined,
        DeviceConstants.ADAPTIVE_MAX_SETPOINT,
      );
      if (!isSetpointRangeValid(minSetpoint, maxSetpoint)) {
        throw new Error(this.homey.__('errors.adaptive_setpoint_range', { gap: SETPOINT_RANGE_MIN_GAP }));
      }
    }

    if (changedKeys.includes('log_level')) {
      const logLevelMap: Record<string, LogLevel> = {
        error: LogLevel.ERROR,
        warn: LogLevel.WARN,
        info: LogLevel.INFO,
        debug: LogLevel.DEBUG,
      };
      this.logger.setLevel(logLevelMap[(newSettings.log_level as string) ?? 'error'] ?? LogLevel.ERROR);
    }

    // Restart connection if connection settings changed. Before the services handle the other changes: the new
    // coordinator starts with the saved settings, and Homey saves these only after onSettings returns.
    const connectionKeys = [
      'modbus_host',
      'modbus_port',
      'modbus_unit_id',
      'modbus_timeout_s',
      'poll_superfast_s',
      'poll_superfast_adaptive',
      'poll_fast_s',
      'poll_medium_s',
      'poll_slow_s',
    ];
    if (changedKeys.some((k) => connectionKeys.includes(k))) {
      this.logger.info('Connection settings changed — restarting coordinator');
      await this._restartCoordinator(newSettings as DeviceSettings);
    }

    if (this.coordinator) {
      await this.coordinator.onSettings({}, newSettings as Record<string, unknown>, changedKeys);
    }

    if (changedKeys.includes('enable_power_measurements')) {
      await this._applyPowerCapabilities((newSettings.enable_power_measurements ?? true) as boolean);
    }

    if (changedKeys.includes('dashboard_port')) {
      await this._applyDashboardPort((newSettings.dashboard_port ?? 8091) as number);
      this._registerDashboardCallbacks();
      this._scheduleLiveMonitoringAddressRefresh();
    }

    if (changedKeys.includes(ACCESS_CODE_RENEW_SETTING) && newSettings.dashboard_access_code_renew === true) {
      // Homey saves the settings only after onSettings returns and would undo a setSettings() made now
      this.homey.setTimeout(() => {
        this._ensureAccessCode(true).catch(() => {});
      }, DeviceConstants.SETTINGS_DEFER_DELAY_MS);
    }

    this.compressorTracker.settingsChanged(changedKeys);

    if (changedKeys.includes(HISTORY_SETTING)) {
      if (newSettings.record_history ?? true) await this._startHistory();
      else await this._removeHistory();
    }
  }

  private async _startHistory(): Promise<void> {
    await this.history.start();
    await this.settingsHistory.start();
  }

  private async _removeHistory(): Promise<void> {
    await this.history.remove();
    await this.settingsHistory.remove();
  }

  async onUninit() {
    this.logger.info('Device uninitializing');
    try {
      await this.compressorTracker.stop();
      await this._saveCOPData();
      await this._destroyCoordinator();
      this._destroyCOPCalculators();
      await this.history.stop();
      await this.settingsHistory.stop();
    } finally {
      await this.closeStore();
    }
  }

  async onDeleted() {
    this.logger.info('Device deleted');
    try {
      await this.compressorTracker.stop();
      await this._destroyCoordinator();
      this._destroyCOPCalculators();
    } finally {
      this.discardStore();
      await this._removeHistory();
    }
  }

  private async _applyPowerCapabilities(enabled: boolean): Promise<void> {
    for (const cap of INTERNAL_POWER_CAPABILITIES) {
      if (enabled && !this.hasCapability(cap)) {
        await this.addCapability(cap);
        this.logger.info(`Added capability: ${cap}`);
      } else if (!enabled && this.hasCapability(cap)) {
        await this.removeCapability(cap);
        this.logger.info(`Removed capability: ${cap}`);
      }
    }
  }

  /** De app als Aurora III-host: eigen dashboardinstantie op een eigen poort (ADR-004 §5). */
  private get _appHost(): Aurora3AppHost {
    return this.homey.app as unknown as Aurora3AppHost;
  }

  private async _applyDashboardPort(port: number): Promise<void> {
    const host = this._appHost;
    if (typeof host.setAurora3DashboardPort !== 'function') return;
    await host.setAurora3DashboardPort(port);
  }

  /** Gives this device an access code for changes through live monitoring, or a new one. */
  private async _ensureAccessCode(renew = false): Promise<void> {
    try {
      await ensureAccessCode(this, renew);
    } catch (error) {
      this.logger.warn('Live monitoring access code not saved:', error);
    }
  }

  /** v3.13.0: shows the live monitoring address in the read-only device setting. */
  async showLiveMonitoringAddress(): Promise<void> {
    try {
      const dashboard = this._appHost.aurora3Dashboard;
      await updateLiveMonitoringAddress(
        this,
        dashboard?.listeningPort ?? null,
        (this.getSetting('dashboard_port') as number | null) ?? 8091,
      );
    } catch (error) {
      this.logger.warn('Live monitoring address not shown:', error);
    }
  }

  /**
   * After a port change every device of this driver shows the new address: they share one
   * dashboard. Deferred, because Homey saves the settings only after onSettings returns and
   * would undo a setSettings() made now.
   */
  private _scheduleLiveMonitoringAddressRefresh(): void {
    this.homey.setTimeout(() => {
      for (const device of this.driver.getDevices()) {
        if (device instanceof Aurora3ModbusDevice) {
          device.showLiveMonitoringAddress().catch(() => {});
        }
      }
    }, DeviceConstants.SETTINGS_DEFER_DELAY_MS);
  }

  /** Called by Homey after pairing, after onInit. */
  async onAdded(): Promise<void> {
    await this._useAutoPriceThresholds();
  }

  /** Migration v3.11.0: existing devices keep the fixed price thresholds; new devices get 'auto' in onAdded. */
  private async _migratePriceThresholdMode(): Promise<void> {
    try {
      if (await migratePriceThresholdMode(this)) {
        this.logger.info('Migration v3.11.0: price thresholds set to fixed');
      }
    } catch (error) {
      this.logger.warn('Migration v3.11.0: failed to set the price threshold mode:', error);
    }
  }

  /** v3.11.0: a newly paired device uses the automatic price thresholds (onInit has already run). */
  private async _useAutoPriceThresholds(): Promise<void> {
    try {
      await useAutoThresholdsForNewDevice(this);
      this.coordinator?.getAdaptiveControl().getEnergyOptimizer().setThresholdMode('auto');
      this.logger.info('New device: automatic price thresholds');
    } catch (error) {
      this.logger.warn('Failed to set automatic price thresholds:', error);
    }
  }

  /** Migration v3.6.2 (R25): a forgetting factor outside 0.9985–0.9995 (minimum raised in 3.4.2) blocks every settings save. */
  private async _migrateForgettingFactor(): Promise<void> {
    const stored: unknown = this.getSetting('building_model_forgetting_factor');
    const replacement = BuildingModelLearner.forgettingFactorMigration(stored);
    if (replacement === null) return;
    try {
      await this.setSettings({ building_model_forgetting_factor: replacement });
      this.logger.info(`Migration v3.6.2: forgetting factor ${String(stored)} set to ${replacement}`);
    } catch (error) {
      this.logger.warn('Migration v3.6.2: failed to update the forgetting factor:', error);
    }
  }

  private async _ensureCapabilities(): Promise<void> {
    for (const capability of DRIVER_COMPOSE_CAPABILITIES) {
      if (!this.hasCapability(capability)) {
        try {
          await this.addCapability(capability);
          this.logger.info(`Migration: added missing capability ${capability}`);
        } catch (error) {
          this.logger.warn(`Migration: failed to add missing capability ${capability}:`, error);
        }
      }
    }

    // T7 is now modeled explicitly as measure_temperature.outlet.
    // Migrate older devices that still carry the generic measure_temperature capability.
    if (this.hasCapability('measure_temperature.outlet') && this.hasCapability('measure_temperature')) {
      try {
        await this.removeCapability('measure_temperature');
        this.logger.info('Removed legacy capability: measure_temperature');
      } catch (error) {
        this.logger.warn('Failed to remove legacy capability measure_temperature:', error);
      }
    }

    // adlar_water_flow replaced by system capability measure_water.
    if (this.hasCapability('adlar_water_flow')) {
      try {
        await this.removeCapability('adlar_water_flow');
        this.logger.info('Removed legacy capability: adlar_water_flow');
      } catch (error) {
        this.logger.warn('Failed to remove legacy capability adlar_water_flow:', error);
      }
    }
  }

  // ── Coordinator lifecycle ──────────────────────────────────────────────────

  private async _destroyCoordinator(): Promise<void> {
    if (this.coordinator) {
      await this.coordinator.destroy();
      this.coordinator = null;
    }
  }

  private async _restartCoordinator(settings: DeviceSettings): Promise<void> {
    await this._destroyCoordinator();

    this.coordinator = new ServiceCoordinator({
      device: this,
      logger: (msg, ...args) => this.logger.debug(msg, ...args),
      warn: (msg, ...args) => this.logger.warn(msg, ...args),
      onSnapshot: (snapshot) => {
        this._appHost.aurora3Dashboard?.setSnapshot(snapshot);
      },
      onEnergy: (energyKwh, cost) => this._addEnergyToHistory(energyKwh, cost),
      onSettingValue: (address, value, origin, previous) => this.settingsHistory.observe(address, value, origin, previous),
    });

    this._registerCapabilityListeners();

    await this.coordinator.initialize({
      host: settings.modbus_host,
      port: settings.modbus_port ?? 502,
      unitId: settings.modbus_unit_id ?? 1,
      timeoutMs: (settings.modbus_timeout_s ?? 10) * 1000,
      pollSuperfastMs: (settings.poll_superfast_s ?? 5) * 1000,
      pollSuperfastAdaptive: settings.poll_superfast_adaptive ?? true,
      pollSuperfastAdaptiveMs: 2_000,
      pollFastMs: (settings.poll_fast_s ?? 10) * 1000,
      pollMediumMs: (settings.poll_medium_s ?? 30) * 1000,
      pollSlowMs: (settings.poll_slow_s ?? 300) * 1000,
    });

    this._registerDashboardCallbacks();
  }

  /** Bindt lees/schrijf-callbacks op het dashboard zodat HTTP-requests naar Modbus worden doorgestuurd. */
  private _registerDashboardCallbacks(): void {
    const dashboard = this._appHost.aurora3Dashboard;
    if (!dashboard || !this.coordinator) return;

    dashboard.setAccessCodeCallback(() => this.getSetting(ACCESS_CODE_SETTING));
    dashboard.setWriteRegisterCallback(async (addr, rawValue) => {
      await withWriteOrigin('dashboard', () => this.coordinator!.writeRaw(addr, rawValue, false));
    });

    dashboard.setCapabilityWriteCallback(async (capability, value) => {
      if (this.hasCapability(capability)) {
        await this.setCapabilityValue(capability, value);
      }
    });

    // Dashboard controls run through the capability listeners (RMW on 4-2103, on/off gate).
    dashboard.setCapabilityTriggerCallback(async (capability, value) => {
      if (!this.hasCapability(capability)) {
        throw new Error(`Capability ${capability} is not available on this device`);
      }
      await withWriteOrigin('dashboard', () => this.triggerCapabilityListener(capability, value));
      await this.setCapabilityValue(capability, value);
    });

    dashboard.setReadRegisterCallback(async (addr, isCoil, isInput) => {
      if (isCoil) return this.coordinator!.readCoil(addr);
      if (isInput) return this.coordinator!.readInputRegister(addr);
      return this.coordinator!.readRegister(addr);
    });

    dashboard.setWriteExpertCallback(async (addr, rawValue, isCoil) => {
      await withWriteOrigin('dashboard', () => this.coordinator!.writeRaw(addr, rawValue, isCoil));
    });

    dashboard.setGetTemperatureScaleCallback(() => this.coordinator!.getTemperatureScale());
    dashboard.setGetChangeLogCallback((mode) => this.coordinator!.getChangeLog(mode));
    dashboard.setGetResponseStatsCallback(() => this.coordinator!.getResponseStats());
    dashboard.setGetSnapshotCallback(() => this.coordinator!.getCurrentSnapshot());
    dashboard.setGetRegisterCacheCallback(() => this.coordinator!.getRegisterCache());
    dashboard.setGetLiveOperationStateCallback(() => ({
      ...this.getLiveOperationWidgetState(),
      copDiagnostic: this.copService?.getCOPDiagnostic() ?? null,
    }));
    dashboard.setGetCapabilityValuesCallback(() => {
      const result: Record<string, unknown> = {};
      for (const id of this.getCapabilities()) {
        result[id] = this.getCapabilityValue(id);
      }
      return result;
    });
    dashboard.setHistorySource({
      name: () => this.getName(),
      timeZone: () => resolveHomeyTimezone(this.homey),
      isRecording: () => this.history.isActive,
      read: () => this.history.read(),
      settings: () => {
        const record = this.settingsHistory.read();
        return record && describeSettings(record);
      },
    });
  }

  /** A slower poll interval than usual is not a gap in the measurements. */
  private _maxCompressorGapMs(): number {
    const { poll_superfast_s: superfast, poll_fast_s: fast } = this.getSettings() as DeviceSettings;
    return Math.max(DEFAULT_MAX_GAP_MS, 3 * 1000 * Math.min(superfast ?? 5, fast ?? 10));
  }

  // ── Snapshot → Capabilities (called by ServiceCoordinator) ────────────────

  /**
   * Called by ServiceCoordinator._handleModbusData() when new data arrives.
   */
  applyModbusSnapshot(snap: DataSnapshot): void {
    const source = snap.sourcePollGroup;
    const syncAll = source === undefined || source === 'manual';
    const from = (...groups: Array<NonNullable<DataSnapshot['sourcePollGroup']>>) => (
      syncAll || (source !== undefined && groups.includes(source))
    );

    const updates: Promise<void>[] = [];
    const set = (cap: string, val: unknown) => {
      if (this.hasCapability(cap)) {
        updates.push(this.setCapabilityValue(cap, val)
          .catch((e: Error) => this.logger.debug(`setCapabilityValue(${cap}) failed:`, e.message)));
      }
    };
    const flowLitersPerMinute = (flow: { value?: number; unit?: string } | undefined): number | undefined => {
      if (flow?.value === undefined) return undefined;
      return flow.unit === 'm³/h' ? (flow.value * 1000) / 60 : flow.value;
    };

    // Wist externalCap als de TTL verstreken is, zodat de COP-berekening terugvalt op Modbus.
    const clearIfStale = (externalCap: string) => {
      if (!this.hasCapability(externalCap)) return;
      const val = this.getCapabilityValue(externalCap);
      if (val === null || val === undefined) return;
      const ts = this.getExternalDataTimestamp(externalCap);
      if (Date.now() - ts > DeviceConstants.EXTERNAL_DATA_TTL_MS) {
        this.setCapabilityValue(externalCap, null).catch(() => {});
        this.externalDataTimestamps.delete(externalCap);
        this.logger.info(`External value for ${externalCap} expired (TTL 1h)`);
      }
    };

    // Control
    if (from('medium')) {
      set('onoff', snap.control.on);
      set('target_temperature', snap.control.heatingSetpointC);
      set('target_temperature.cooling', snap.control.coolingSetpointC);
      set('target_temperature.dhw', snap.control.dhwSetpointC);
      set('target_temperature.floor', snap.control.floorSetpointC);
      set('adlar_mode_aurora3', String(snap.control.mode));
      Promise.all(updates)
        .then(() => this.coordinator?.getAdaptiveControl().showSetpointWithoutAdvice())
        .catch((e: Error) => this.logger.debug('Showing the setpoint without an advice failed:', e.message));
      set('adlar_dhw_enabled', snap.control.dhwEnabled);
      set('adlar_silent_mode', String(snap.control.silentMode));
      set('adlar_backup_heater_forced', snap.control.backupHeaterForced);
      set('adlar_disinfection_enabled', snap.control.disinfectionEnabled);
      set('adlar_dhw_active', snap.status.dhwActive);
    }

    // Status
    if (from('superfast', 'fast')) {
      set('adlar_defrosting', snap.status.defrosting);
      set('adlar_running', snap.status.running);
      set('adlar_compressor_on', snap.status.compressorOn);
      set('adlar_antifreeze', snap.status.antifreeze);
      set('adlar_sterilization', snap.status.sterilization);
      set('adlar_state_compressor_state', snap.status.compressorOn);
      set('adlar_state_defrost_state', snap.status.defrosting);
    }
    // Only the superfast group reads the status register; another snapshot repeats the previous value
    if (source === 'superfast') {
      const { poll_superfast_s: superfast } = this.getSettings() as DeviceSettings;
      this.oilReturnTracker.observe(snap.status.oilReturn, Math.max(DEFAULT_MAX_GAP_MS, 3 * 1000 * (superfast ?? 5)));
    }

    // adlar_fault_shutdown en alarm_generic zijn gebaseerd op faultregisters (adr. 90-101),
    // die alleen bij de medium-poll worden ingelezen.
    if (from('medium')) {
      set('adlar_fault_shutdown', snap.status.activeFaults.length > 0);
      set('alarm_generic', snap.status.activeFaults.length > 0);
    }

    // Temperatures
    const s = snap.sensors;
    if (from('superfast', 'fast')) {
      set('measure_temperature.outlet', s.aanvoerTA?.value);
      set('measure_temperature.inlet', s.retourTE1?.value);
    }
    if (from('fast')) {
      set('measure_temperature.ambient', s.ambientT4?.value);
      set('measure_temperature.outer_coil', s.outerCoilT3?.value);
      set('measure_temperature.suction', s.suctionTH?.value);
      set('measure_temperature.exhaust', s.dischargeTP?.value);
      set('measure_temperature.dhw', s.dhwTankTemp?.value);
      set('adlar_high_pressure', s.highPressure?.value);
      set('adlar_low_pressure', s.lowPressure?.value);
    }
    if (from('medium')) {
      set('measure_temperature.buffer_tank', s.bufferTankTemp?.value);
      set('measure_temperature.total_outlet', s.totalOutlet?.value);
      set('measure_temperature.zone2', s.zone2Temp?.value);
    }

    // Power — selected by EnergyTrackingService; raw voltage/current remain available.
    // EnergyTrackingService owns measure_power and selects the external/internal source.
    if (from('fast')) {
      this._checkInternalPowerRegisters(snap);
    }
    // meter_power is written exclusively by EnergyTrackingService (ETS).
    if (from('fast')) {
      set('measure_voltage', snap.power.inputVoltageV);
      set('measure_current', snap.power.inputCurrentA);
    }

    // COP
    if (from('superfast', 'fast')) {
      this.copService?.processSnapshot(snap, set);
      this.compressorTracker.observe(snap.status.compressorOn, snap.status.defrosting, this._maxCompressorGapMs());
    }
    if (from('fast')) {
      clearIfStale('adlar_external_ambient');
    }

    // Mechanical sensors
    if (from('superfast', 'fast')) {
      set('measure_frequency.compressor_freq', s.compRunningFreq?.value);
      set('measure_frequency.comp_target_freq', s.compTargetFreq?.value);
      set('adlar_pump_pwm', s.pumpPwm?.value);
      set('measure_water', flowLitersPerMinute(s.waterFlow));
    }
    if (from('fast')) {
      set('adlar_fan_speed', s.fanSpeed?.value);
      set('adlar_eev_step', s.eevStep?.value);
      set('adlar_evi_step', s.eviStep?.value);
    }
    if (from('superfast', 'fast')) {
      clearIfStale('adlar_external_flow');
    }

    // Additional currents
    if (from('fast')) {
      set('measure_current.comp_phase', s.compPhaseI?.value);
    }
    if (from('medium')) {
      set('measure_current.b_phase', s.bPhaseCurrent?.value);
      set('measure_current.c_phase', s.cPhaseCurrent?.value);
    }

    // Fault register aggregation
    if (from('medium')) {
      const faults = snap.status.activeFaults;
      set('adlar_fault', faults.length);
      set(
        'adlar_fault_active',
        faults.length > 0 ? faults.join('; ') : '',
      );
    }

    if (from('superfast', 'fast')) this._recordHistory(snap, from('fast'), flowLitersPerMinute(s.waterFlow));
  }

  private _addEnergyToHistory(energyKwh: number, cost: number | null): void {
    this.history.add('energy', energyKwh * 1000);
    if (cost !== null) this.history.add('cost', cost);
  }

  /** v3.20.0: values for the charts. The superfast group reads only the first ones. */
  private _recordHistory(snap: DataSnapshot, all: boolean, flow: number | undefined): void {
    if (!this.history.isActive) return;
    const { sensors: s, status } = snap;
    const maxGapMs = Math.max(DEFAULT_MAX_GAP_MS, 3 * 1000 * ((this.getSetting('poll_fast_s') as number | null) ?? 10));
    this.history.observe({
      supply: s.aanvoerTA?.value,
      return: s.retourTE1?.value,
      compressor: s.compRunningFreq?.value,
      compressorTarget: s.compTargetFreq?.value,
      flow,
      pumpPwm: s.pumpPwm?.value,
      defrosting: status.defrosting,
    }, maxGapMs);
    const { starts, runtimeHours } = this.compressorTracker.counts;
    this.history.addCounter('starts', starts);
    this.history.addCounter('runtime', runtimeHours * 3600);
    if (!all) return;

    const value = (cap: string) => (this.hasCapability(cap) ? this.getCapabilityValue(cap) as number | null : null);
    // Homey keeps the last value when the sensor or the Flow stops. Same limit as the control: 24 hours unchanged
    const indoor = value('measure_temperature.indoor');
    const indoorMeasured = Boolean(indoor)
      && this.coordinator?.getAdaptiveControl().getExternalTemperatureService().getIndoorStaleness() !== 'stale';
    const power = this.coordinator?.getEnergyTracking().getCurrentPowerMeasurement()?.value;
    const prices = this.coordinator?.getAdaptiveControl().getEnergyOptimizer();
    const price = prices?.getCurrentPrice(Date.now()) ? prices.getEffectivePrice() : null;
    this.history.observe({
      outdoor: s.ambientT4?.value,
      dhw: s.dhwTankTemp?.value,
      indoor: indoorMeasured ? indoor : null,
      indoorTarget: value('target_temperature.indoor'),
      fan: s.fanSpeed?.value,
      power,
      heatPower: value(THERMAL_POWER),
      discharge: s.dischargeTP?.value,
      suction: s.suctionTH?.value,
      highPressure: s.highPressure?.value,
      lowPressure: s.lowPressure?.value,
      eev: s.eevStep?.value,
      evi: s.eviStep?.value,
      outerCoil: s.outerCoilT3?.value,
      ...this.coordinator?.getAdaptiveControl().getControlTrace(),
      price,
    }, maxGapMs);
    // Measured, also when nothing is used or delivered: 0 instead of a gap
    if (typeof power === 'number') this.history.add('energy', 0);
    if (typeof power === 'number' && price !== null) this.history.add('cost', 0);
    if ([s.aanvoerTA, s.retourTE1, s.waterFlow].every((sensor) => sensor !== undefined)) this.history.add('heat', 0);
  }

  /**
   * Some firmware reports 0 in registers 74/75 (AC voltage/current), which leaves measure_power
   * at 0 W. Log this once per run so the user can switch to an external power measurement.
   */
  private _checkInternalPowerRegisters(snap: DataSnapshot): void {
    if (this.internalPowerZeroLogged || !snap.status.compressorOn) return;
    if (snap.power.inputVoltageV > 0 && snap.power.inputCurrentA > 0) {
      this.internalPowerZeroSamples = 0;
      return;
    }
    this.internalPowerZeroSamples += 1;
    if (this.internalPowerZeroSamples >= INTERNAL_POWER_ZERO_SAMPLES) {
      this.internalPowerZeroLogged = true;
      this.logger.warn(
        `Registers 74/75 report ${snap.power.inputVoltageV} V / ${snap.power.inputCurrentA} A while the compressor runs. `
        + 'This firmware does not report input power; use the "Send power data to heat pump" flow card for COP and energy.',
      );
    }
  }

  // ── COP Calculators ────────────────────────────────────────────────────────

  private async _logRestoreDiagnostics(): Promise<void> {
    const storeKeys: Record<string, string> = {
      cumulative_energy_kwh: 'meter_power (ETS cumulative)',
      daily_consumption_kwh: 'daily consumption (ETS)',
      external_cumulative_energy_kwh: 'adlar_external_energy_total',
      external_indoor_temp: 'adlar_external_indoor_temperature (no restore yet)',
      external_outdoor_temp: 'outdoor temp fallback (no restore yet)',
      external_wind_speed: 'wind speed (no restore yet)',
      external_solar_power: 'solar power (no restore yet)',
      external_solar_radiation: 'solar radiation (no restore yet)',
      rolling_cop_data: 'RollingCOPCalculator state',
      scop_data: 'SCOPCalculator state',
      adaptive_control_enabled: 'AdaptiveControlService enabled flag',
      building_model_state: 'BuildingModelLearner state',
      building_insights_state: 'BuildingInsightsService state',
      energy_optimizer_state: 'EnergyPriceOptimizer state',
      cop_optimizer_state: 'COPOptimizer state',
      defrost_learning_state: 'DefrostLearner state',
    };

    const lines: string[] = ['[RestoreDiagnostics] Store state at startup:'];
    for (const [key, description] of Object.entries(storeKeys)) {
      const value = await this.getStoreValue(key);
      const present = value !== null && value !== undefined;
      let summary = 'absent';
      if (present) {
        summary = typeof value === 'object'
          ? `{present, ${JSON.stringify(value).length} chars}`
          : String(value);
      }
      lines.push(`  ${present ? '✓' : '○'} ${key} → ${summary} (${description})`);
    }
    this.logger.info(lines.join('\n'));
  }

  private _initCOPCalculators(): void {
    this.copService = new ModbusCOPService({
      onHeat: (heatWh) => {
        this.compressorTracker.addHeat(heatWh);
        this.history.add('heat', heatWh);
      },
      isExternalCapabilityFresh: (cap) => {
        const timestamp = this.getExternalDataTimestamp(cap);
        return timestamp > 0 && Date.now() - timestamp <= DeviceConstants.EXTERNAL_DATA_TTL_MS;
      },
      logger: (msg, ...args) => this.logger.debug(msg, ...args),
      device: this,
    });
    this.logger.debug('COP service initialized');
  }

  private _destroyCOPCalculators(): void {
    if (this.copService) {
      this.copService.destroy();
      this.copService = null;
    }
  }

  private async _restoreCOPData(): Promise<void> {
    await this.copService?.restore();
  }

  private async _saveCOPData(): Promise<void> {
    await this.copService?.save();
  }

  public getRollingCOPCalculator(): RollingCOPCalculator | null {
    return this.copService?.getRollingCOPCalculator() ?? null;
  }

  // ── Capability listeners ───────────────────────────────────────────────────

  private _registerCapabilityListeners(): void {
    // A Flow or live monitoring that operates the capability stays the origin of the write
    const onChange = <T>(capability: string, listener: (value: T) => Promise<void>) => {
      this.registerCapabilityListener(capability, (value: T) => withDefaultWriteOrigin('capability', () => listener(value)));
    };

    onChange('onoff', async (value: boolean) => {
      this.logger.debug('Set onoff:', value);
      // Writing zone control register 2101 is pending hardware verification by testers.
      if (this.getSetting('experimental_zone_onoff') !== true) {
        throw new Error(this.homey.__('errors.zone_onoff_disabled'));
      }
      if (!this.coordinator) return;
      await this.coordinator.setMainSwitch(value);
    });

    onChange('adlar_dhw_enabled', async (value: boolean) => {
      this.logger.debug('Set DHW function:', value);
      if (!this.coordinator) return;
      await this.coordinator.setFeature('dhw_enabled', value ? 1 : 0);
    });

    onChange('adlar_silent_mode', async (value: string) => {
      this.logger.debug('Set silent mode:', value);
      if (!this.coordinator) return;
      // Official register map: silent level 2 only for R290 heat pumps (Reg 7).
      if (value === '2' && this.coordinator.getCurrentSnapshot()?.control.silentLevel2Allowed !== true) {
        throw new Error(this.homey.__('errors.silent_level2_r290_only'));
      }
      await this.coordinator.setFeature('silent_mode', parseInt(value, 10));
    });

    onChange('adlar_backup_heater_forced', async (value: boolean) => {
      this.logger.debug('Set forced backup heater:', value);
      if (!this.coordinator) return;
      await this.coordinator.setFeature('backup_heater_forced', value ? 1 : 0);
    });

    onChange('target_temperature', async (value: number) => {
      this.logger.debug('Set heating setpoint:', value);
      if (value < 15 || value > 60) {
        throw new Error(`Heating setpoint ${value}°C outside supported range 15-60°C`);
      }
      if (!this.coordinator) return;
      await this.coordinator.setTemperature('heating', value);
    });

    onChange('target_temperature.indoor', async (value: number) => {
      this.logger.debug('Set desired indoor temperature for adaptive control:', value);
      if (value < 15 || value > 25) {
        throw new Error(`Desired indoor temperature ${value}°C outside supported range 15-25°C`);
      }
    });

    onChange('target_temperature.cooling', async (value: number) => {
      this.logger.debug('Set cooling setpoint:', value);
      if (value < 7 || value > 25) {
        throw new Error(`Cooling setpoint ${value}°C outside supported range 7-25°C`);
      }
      if (!this.coordinator) return;
      await this.coordinator.setTemperature('cooling', value);
    });

    onChange('target_temperature.dhw', async (value: number) => {
      this.logger.debug('Set DHW setpoint:', value);
      if (value < 20 || value > 75) {
        throw new Error(`DHW setpoint ${value}°C outside supported range 20-75°C`);
      }
      if (!this.coordinator) return;
      await this.coordinator.setTemperature('dhw', value);
    });

    onChange('target_temperature.floor', async (value: number) => {
      this.logger.debug('Set floor heating setpoint:', value);
      if (value < 20 || value > 60) {
        throw new Error(`Floor heating setpoint ${value}°C outside supported range 20-60°C`);
      }
      if (!this.coordinator) return;
      await this.coordinator.setTemperature('floor', value);
    });

    onChange('adlar_mode_aurora3', async (value: string) => {
      this.logger.debug('Set mode:', value);
      if (!this.coordinator) return;
      await this.coordinator.setMode(parseInt(value, 10));
    });
  }

  // ── Device helper methods (used by services via duck-typing) ─────────────────

  /**
   * Returns the best available outdoor temperature.
   * Priority 1: External ambient sensor (flow card)
   * Priority 2: Heat pump's own ambient sensor (T1)
   */
  public getOutdoorTemperatureWithFallback(): number | null {
    let temp = this.getCapabilityValue('adlar_external_ambient') as number | null;
    if (temp === null || temp === undefined) {
      temp = this.getCapabilityValue('measure_temperature.ambient') as number | null;
    }
    return (temp !== null && temp !== undefined) ? temp : null;
  }

  // ── Flow card trigger hook ─────────────────────────────────────────────────

  async triggerFlowCard(
    cardId: string,
    tokens: Record<string, unknown>,
    state?: Record<string, unknown>,
  ): Promise<void> {
    try {
      const card = this.homey.flow.getDeviceTriggerCard(cardId);
      await card.trigger(this, tokens, state ?? {});
      this.logger.debug('triggerFlowCard:', cardId, tokens);
    } catch (err) {
      this.logger.warn('triggerFlowCard failed:', cardId, (err as Error).message);
    }
  }

}

module.exports = Aurora3ModbusDevice;
