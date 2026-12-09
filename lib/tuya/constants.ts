/* eslint-disable import/prefer-default-export */
/**
 * Device constants for the Adlar Heat Pump Homey app
 *
 * Centralized location for all magic numbers and configuration values
 * to improve maintainability and reduce code duplication.
 */

export class DeviceConstants {
  // Timing intervals (in milliseconds)
  /** Notification throttling - prevent spam notifications for 30 minutes */
  static readonly NOTIFICATION_THROTTLE_MS = 30 * 60 * 1000; // 30 minutes

  /** Notify the user only after an outage has remained unresolved for this duration */
  static readonly OUTAGE_NOTIFICATION_DELAY_MS = 15 * 60 * 1000; // 15 minutes

  /** Minimum connection attempts before an unresolved outage becomes user-visible */
  static readonly OUTAGE_MIN_RECOVERY_ATTEMPTS = 3;

  /** Tuya device reconnection attempt interval */
  static readonly RECONNECTION_INTERVAL_MS = 20 * 1000; // 20 seconds

  /** Deadline for discovery, TCP and Tuya session negotiation together. */
  static readonly CONNECTION_ATTEMPT_TIMEOUT_MS = 20 * 1000;

  /** Capability health check interval */
  static readonly HEALTH_CHECK_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes

  /** Connection heartbeat interval - proactive connection health check (v0.99.98, v1.0.25→10min, v1.0.32→5min for TCP resilience) */
  static readonly CONNECTION_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

  /** Heartbeat timeout - consider connection dead if no response within this time (v0.99.98, v1.3.11→20s for poor WiFi) */
  static readonly HEARTBEAT_TIMEOUT_MS = 20 * 1000; // 20 seconds (increased for poor signal conditions)

  /** Stale connection threshold - force reconnect if no data received for this period (v0.99.98, v1.0.25→30min, v1.0.32→15min for TCP resilience) */
  static readonly STALE_CONNECTION_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutes

  /** Heartbeat data event timeout - max wait for data event after heartbeat probes (v1.0.23 fix) */
  static readonly HEARTBEAT_DATA_EVENT_TIMEOUT_MS = 10 * 1000; // 10 seconds (was hardcoded 5s - too aggressive for high latency)

  /** Wake-up attempt threshold - try active wake-up after this many failed passive reconnections (v1.0.12) */
  static readonly WAKE_UP_ATTEMPT_THRESHOLD = 5; // attempts

  /** Wake-up command timeout - consider wake-up failed if no response within this time (v1.0.12) */
  static readonly WAKE_UP_TIMEOUT_MS = 10 * 1000; // 10 seconds

  /** Heartbeat disconnected delay - start wake-up probes after this period of disconnection (v1.0.12) */
  static readonly HEARTBEAT_DISCONNECTED_DELAY_MS = 15 * 60 * 1000; // 15 minutes

  /** Periodic DPS refresh interval - prevent NAT timeouts during idle periods (v1.0.3→3min, v1.0.25→15min, v1.0.32→5min for TCP resilience, v1.2.1→15min redundant with Layer 0 heartbeat) */
  static readonly DPS_REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

  /** DPS Refresh data event timeout - max wait for data event after query (v1.0.22 fix) */
  static readonly DPS_REFRESH_DATA_EVENT_TIMEOUT_MS = 10 * 1000; // 10 seconds (was hardcoded 2s - too aggressive for high latency)

  /** Energy tracking update interval - frequent updates for accurate energy accumulation */
  static readonly ENERGY_TRACKING_INTERVAL_MS = 10 * 1000; // 10 seconds

  /** Allow notification key change if longer than this threshold */
  static readonly NOTIFICATION_KEY_CHANGE_THRESHOLD_MS = 5 * 1000; // 5 seconds

  /** Capability timeout - consider unhealthy after this period without data */
  static readonly CAPABILITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

  /** Capability timeouts by type (v1.2.1 - differentiated timeouts) */
  static readonly CAPABILITY_TIMEOUTS = {
    SENSOR: 5 * 60 * 1000, // 5 minutes - measure_*, meter_* capabilities
    STATUS: 15 * 60 * 1000, // 15 minutes - adlar_connection_status, adlar_fault, etc.
    CALCULATED: 10 * 60 * 1000, // 10 minutes - adlar_cop, adlar_scop, etc.
    CONTROL: Infinity, // Never timeout - target_temperature, onoff, adlar_enum_*, etc.
  };

  // Power thresholds (in watts)
  /** High power consumption alert threshold */
  static readonly HIGH_POWER_ALERT_THRESHOLD_W = 5000; // watts

  /** Default power threshold for flow cards */
  static readonly DEFAULT_POWER_THRESHOLD_W = 1000; // watts

  // Performance thresholds
  /** Low efficiency threshold percentage */
  static readonly LOW_EFFICIENCY_THRESHOLD_PERCENT = 50; // percentage

  // Health monitoring thresholds
  /** Consider capability unhealthy after this many consecutive null values */
  static readonly NULL_THRESHOLD = 10; // consecutive nulls

  /** Maximum consecutive connection failures before extended backoff */
  static readonly MAX_CONSECUTIVE_FAILURES = 5;

  // Time formatting
  /** Milliseconds per second for time calculations */
  static readonly MS_PER_SECOND = 1000;

  /** Seconds per minute for time calculations */
  static readonly SECONDS_PER_MINUTE = 60;

  /** Minutes per hour for time calculations */
  static readonly MINUTES_PER_HOUR = 60;

  // Temperature validation ranges
  /** Minimum target temperature in Celsius */
  static readonly MIN_TARGET_TEMPERATURE = 5;

  /** Maximum target temperature in Celsius */
  static readonly MAX_TARGET_TEMPERATURE = 75;

  /** Minimum hot water temperature in Celsius */
  static readonly MIN_HOTWATER_TEMPERATURE = 35;

  /** Maximum hot water temperature in Celsius */
  static readonly MAX_HOTWATER_TEMPERATURE = 75;

  // Adaptive Temperature Control (v1.4.0 - Fase 1 MVP)
  /** Adaptive control execution mode - always flow-assisted (v2.5.0: automatic mode removed) */
  static readonly ADAPTIVE_MODE_FLOW_ASSISTED = 'flow_assisted';

  /** Adaptive control loop interval - frequency of PI calculations */
  static readonly ADAPTIVE_CONTROL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

  /** Minimum wait time between temperature adjustments (prevent oscillation) */

  /** Maximum temperature adjustment per control cycle (safety limit) */
  static readonly ADAPTIVE_MAX_TEMP_ADJUSTMENT = 3.0; // ±3°C

  /** Absolute minimum target temperature (safety clamp) - legacy indoor temp range */
  static readonly ADAPTIVE_MIN_TARGET_TEMP = 15.0; // °C (legacy indoor temp range)

  /** Absolute maximum target temperature (safety clamp) - legacy indoor temp range */
  static readonly ADAPTIVE_MAX_TARGET_TEMP = 28.0; // °C (legacy indoor temp range)

  /** Maximum warmtepomp setpoint (DPS 4) - cascade control safety clamp */
  static readonly ADAPTIVE_MAX_SETPOINT = 65.0; // °C (realistic radiator maximum)

  /**
   * Building model COP gate (ADR-060 §2.2): with the compressor off, electrical power above this
   * threshold indicates auxiliary (electric) heating → sample skipped. At or below it (standby +
   * circulation pump) the sample is learned with thermal power 0.
   */
  static readonly BUILDING_MODEL_AUX_HEATING_THRESHOLD_W = 300; // watts

  /** External temperature validation - minimum acceptable value */
  static readonly EXTERNAL_TEMP_MIN = -10.0; // °C

  /** External temperature validation - maximum acceptable value */
  static readonly EXTERNAL_TEMP_MAX = 50.0; // °C

  /** Maximum age of temperature data before considering it stale */
  static readonly ADAPTIVE_MAX_TEMP_AGE_MINUTES = 10; // minutes

  /** PI controller default - proportional gain */
  static readonly ADAPTIVE_DEFAULT_KP = 3.0;

  /** PI controller default - integral gain */
  static readonly ADAPTIVE_DEFAULT_KI = 1.5;

  /** PI controller default - deadband tolerance */
  static readonly ADAPTIVE_DEFAULT_DEADBAND = 0.3; // °C

  /** PI error history size - 2 hours at 5-minute intervals */
  static readonly ADAPTIVE_PI_HISTORY_SIZE = 24; // data points

  // Retry delays
  /** Capability retry delay in milliseconds */
  static readonly CAPABILITY_RETRY_DELAY_MS = 1000;

  /** Flow card retry delay in milliseconds */
  static readonly FLOW_CARD_RETRY_DELAY_MS = 5000;

  /** Settings defer delay in milliseconds */
  static readonly SETTINGS_DEFER_DELAY_MS = 100;

  // Consumption tracking
  /** Consumption milestone increment in kWh */
  static readonly CONSUMPTION_MILESTONE_INCREMENT_KWH = 100;

  // Default thresholds
  /** Default temperature threshold in Celsius */
  static readonly DEFAULT_TEMPERATURE_THRESHOLD = 25;

  /** Daily consumption threshold in kWh */
  static readonly DAILY_CONSUMPTION_THRESHOLD_KWH = 20;

  // COP (Coefficient of Performance) calculation constants
  /** COP calculation update interval */
  static readonly COP_CALCULATION_INTERVAL_MS = 30 * 1000; // 30 seconds

  /** TTL for the external outdoor temperature. After this period without a new flow-card update
   *  the value is considered stale and the heat pump's own ambient sensor takes over again. */
  static readonly EXTERNAL_DATA_TTL_MS = 60 * 60 * 1000; // 1 hour

  /** Maximum age of the stored external outdoor temperature to restore it after a restart */
  static readonly EXTERNAL_DATA_RESTORE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

  /** External device query timeout */
  static readonly EXTERNAL_DEVICE_QUERY_TIMEOUT_MS = 5 * 1000; // 5 seconds

  /** Water specific heat capacity in J/(kg·K) */
  static readonly WATER_SPECIFIC_HEAT_CAPACITY = 4186; // J/(kg·K)

  /** Kelvin conversion offset */
  static readonly CELSIUS_TO_KELVIN = 273.15;

  /** Minimum COP value - below this considered an error */
  static readonly MIN_VALID_COP = 0.5;

  /** Maximum COP value - above this considered an error */
  static readonly MAX_VALID_COP = 8.0;

  /** Typical COP ranges for different heat pump types */
  static readonly COP_RANGES = {
    AIR_TO_WATER_MIN: 2.5,
    AIR_TO_WATER_MAX: 4.5,
    GROUND_SOURCE_MIN: 3.5,
    GROUND_SOURCE_MAX: 5.5,
    DURING_DEFROST_MIN: 1.0,
    DURING_DEFROST_MAX: 2.0,
    IDEAL_CONDITIONS_MIN: 4.0,
    IDEAL_CONDITIONS_MAX: 6.0,
  };

  /** Default practical efficiency factors for Carnot calculations */
  static readonly CARNOT_EFFICIENCY = {
    BASE_EFFICIENCY: 0.4, // Base practical efficiency (40% of Carnot)
    FREQUENCY_FACTOR: 0.1, // Additional efficiency per 100Hz
    MIN_EFFICIENCY: 0.3, // Minimum practical efficiency
    MAX_EFFICIENCY: 0.5, // Maximum practical efficiency
  };

  /** Temperature difference thresholds for Method 3 estimation */
  static readonly COP_TEMP_DIFF_THRESHOLDS = {
    LOW_EFFICIENCY_TEMP_DIFF: 5, // °C - below this use low efficiency COP
    MODERATE_EFFICIENCY_TEMP_DIFF: 15, // °C - between low and high efficiency
    LOW_EFFICIENCY_COP: 2.0,
    MODERATE_EFFICIENCY_COP_BASE: 2.5,
    MODERATE_EFFICIENCY_SLOPE: 0.15, // COP increase per °C
    HIGH_EFFICIENCY_COP: 4.0,
  };

  /** Power estimation constants for compressor and fan motors */
  static readonly POWER_ESTIMATION = {
    // Compressor power estimation (typical heat pump compressor characteristics)
    COMPRESSOR_BASE_POWER: 500, // Watts at minimum frequency
    COMPRESSOR_MAX_POWER: 4000, // Watts at maximum frequency
    COMPRESSOR_MIN_FREQUENCY: 20, // Hz minimum operating frequency
    COMPRESSOR_MAX_FREQUENCY: 120, // Hz maximum operating frequency
    COMPRESSOR_POWER_CURVE_EXPONENT: 1.8, // Power scales non-linearly with frequency

    // Fan motor power estimation (outdoor unit fan)
    FAN_BASE_POWER: 50, // Watts at minimum speed
    FAN_MAX_POWER: 300, // Watts at maximum speed
    FAN_MIN_FREQUENCY: 10, // Hz minimum fan speed
    FAN_MAX_FREQUENCY: 100, // Hz maximum fan speed
    FAN_POWER_CURVE_EXPONENT: 2.2, // Fan power follows cube law approximately

    // System auxiliary power (pumps, controls, etc.)
    AUXILIARY_POWER_BASE: 150, // Watts for system electronics and circulation pump
    AUXILIARY_POWER_VARIABLE: 50, // Additional power that varies with system load

    // Defrost cycle power adjustments
    DEFROST_POWER_MULTIPLIER: 1.3, // 30% increase during defrost
  };

  // SCOP (Seasonal Coefficient of Performance) calculation constants
  /** SCOP calculation interval - daily updates during heating season */
  static readonly SCOP_CALCULATION_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

  /** Heating season start day of year (October 1st) */
  static readonly SCOP_SEASON_START_DAY = 274; // Oct 1st

  /** Heating season end day of year (May 15th) */
  static readonly SCOP_SEASON_END_DAY = 135; // May 15th

  /** Minimum valid SCOP value */
  static readonly SCOP_MIN_VALID = 2.0;

  /** Maximum valid SCOP value */
  static readonly SCOP_MAX_VALID = 6.0;

  /** Method quality weighting factors for SCOP calculation */
  static readonly SCOP_METHOD_WEIGHTS = {
    direct_thermal: 1.0, // Full weight - most accurate
    power_module: 0.95, // Slight discount
    refrigerant_circuit: 0.90, // Moderate discount
    carnot_estimation: 0.85, // Higher discount
    valve_correlation: 0.75, // Significant discount
    temperature_difference: 0.60, // Heavy discount due to ±30% accuracy
  };

  /** SCOP quality requirements */
  static readonly SCOP_QUALITY_REQUIREMENTS = {
    HIGH_QUALITY_HOURS_MIN: 400, // Require 400+ hours of quality data
    METHOD3_MAX_CONTRIBUTION: 0.30, // Limit temp-diff method to 30%
    MIN_DATA_COVERAGE: 0.70, // 70% seasonal coverage required
    HIGH_CONFIDENCE_THRESHOLD: 0.80, // 80%+ quality methods = high confidence
    MEDIUM_CONFIDENCE_THRESHOLD: 0.50, // 50-79% quality methods = medium confidence
  };

  /** EN 14825 climate zones */
  static readonly SCOP_CLIMATE_ZONES = {
    AVERAGE: 'strasbourg', // European average climate
    WARMER: 'athens', // Southern European climate
    COLDER: 'helsinki', // Northern European climate
  };

  /** EN 14825 temperature bins for Average climate (Strasbourg) */
  static readonly SCOP_TEMPERATURE_BINS = [
    {
      temp: -10, hours: 1, load_ratio: 0.88, bin_name: 'extreme_cold',
    },
    {
      temp: -7, hours: 25, load_ratio: 0.78, bin_name: 'very_cold',
    },
    {
      temp: 2, hours: 167, load_ratio: 0.55, bin_name: 'cold',
    },
    {
      temp: 7, hours: 250, load_ratio: 0.42, bin_name: 'cool',
    },
    {
      temp: 12, hours: 250, load_ratio: 0.29, bin_name: 'mild',
    },
    {
      temp: 20, hours: 0, load_ratio: 0.10, bin_name: 'bivalent',
    }, // Bivalent temperature
  ];

  // Weather Forecast COP Correction constants (v2.9.0)
  /** Defrost learning model constants for forecast COP correction */
  static readonly FORECAST_DEFROST = {
    /** Lower bound of icing temperature band (°C) — below this, air is too dry for rapid frost */
    TEMP_LOW: -7.0,
    /** Upper bound of icing temperature band (°C) — above this, evaporator stays above 0°C */
    TEMP_HIGH: 7.0,
    /** Humidity threshold below which defrost risk is negligible (%) */
    HUMIDITY_THRESHOLD: 80,
    /** Maximum COP reduction at worst conditions — only used as fallback without learned data */
    FALLBACK_MAX_PENALTY: 0.15,
    /** Temperature bucket size in °C (matches COPOptimizer bucketing) */
    BUCKET_SIZE: 2,
    /** Minimum events per bucket before learned data is used instead of fallback */
    MIN_EVENTS_PER_BUCKET: 3,
    /** Maximum defrost events to keep in rolling FIFO history */
    MAX_HISTORY_SIZE: 500,
  };

  /** Wind-driven evaporator convection correction for forecast COP estimation */
  static readonly FORECAST_WIND_EVAPORATOR = {
    /** Above this outdoor temperature, wind has no meaningful evaporator benefit (°C) */
    TEMP_UPPER_LIMIT: 15.0,
    /** Empirical forced-convection scaling factor (°C gain per sqrt(km/h)) */
    CONVECTION_FACTOR: 0.15,
    /** Maximum effective temperature gain at evaporator (°C) */
    MAX_TEMP_BOOST: 2.0,
  };

  /** SCOP data storage limits */
  static readonly SCOP_DATA_LIMITS = {
    MAX_DAILY_RECORDS: 200, // Maximum daily COP records to store
    MAX_SEASONAL_HISTORY: 5, // Keep 5 years of seasonal data
    DATA_CLEANUP_INTERVAL_MS: 7 * 24 * 60 * 60 * 1000, // Weekly cleanup
  };
}
