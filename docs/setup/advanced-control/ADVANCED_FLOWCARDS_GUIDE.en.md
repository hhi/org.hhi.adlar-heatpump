# 🔧 Flow Cards Documentation: Advanced Features

> **Version**: 2.7.x  
> **Purpose**: Flow cards for adaptive control, building model, energy optimizer, COP optimizer, building insights, and wind/solar radiation data

---

## 📊 Overview per Module

| Module | Triggers | Conditions | Actions | Total |
|--------|----------|------------|---------|-------|
| Adaptive Control | 3 | 2 | 2 | **7** |
| Building Model | 1 | 1 | 0 | **2** |
| Energy/Price Optimizer | 2 | 3 | 1 | **6** |
| COP Optimizer | 5 | 5 | 0 | **10** |
| Building Insights | 2 | 1 | 2 | **5** |
| Wind & Solar Radiation (v2.7.0) | 0 | 0 | 3 | **3** |

---

## 1️⃣ Adaptive Temperature Control

### 🔵 TRIGGERS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `adaptive_simulation_update` ⭐ | Simulated temperature updated | Central trigger (every 5 min) with full breakdown |
| `temperature_adjustment_recommended` ⭐ | Recommended temperature adjustment | Trigger for flow-assisted mode with recommendation |
| `adaptive_status_change` | Adaptive control status changed | Status change (on/off/error) |

#### `temperature_adjustment_recommended` - Tokens
| Token | Type | Description |
|-------|------|-------------|
| `current_temperature` | number | Current target temperature (°C) |
| `recommended_temperature` | number | Recommended target temperature (°C) |
| `adjustment` | number | Temperature adjustment (°C) |
| `reason` | string | Adjustment reason |
| `controller` | string | Controller type (weighted) |
| `building_model_confidence` | number | Building model confidence (%) |

#### `adaptive_simulation_update` - Tokens
| Token | Type | Description |
|-------|------|-------------|
| `simulated_target` | number | Simulated target temperature (°C) |
| `actual_target` | number | Actual target (°C) |
| `delta` | number | Difference (°C) |
| `adjustment` | number | Proposed adjustment (°C) |
| `comfort_component` | number | Comfort contribution (°C) |
| `efficiency_component` | number | COP contribution (°C) |
| `cost_component` | number | Cost contribution (°C) |
| `thermal_component` | number | Thermal model contribution (°C) |
| `building_model_confidence` | number | Building model confidence (%) |
| `cop_confidence` | number | COP confidence (%) |
| `reasoning` | string | Calculation explanation |

---

### 🟢 ACTIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `receive_external_indoor_temperature` ⭐ | Send indoor temperature to heat pump | **ESSENTIAL** - Connect external sensor |
| `receive_external_ambient_data` | Send outdoor temperature | External outdoor temperature |

#### `receive_external_indoor_temperature` - Parameters
| Parameter | Type | Description |
|-----------|------|-------------|
| `temperature_value` | text | Temperature in °C |

---

### 🟡 CONDITIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `confidence_above` | Model confidence above threshold | Quality gate |

---

## 2️⃣ Building Model Learning

> **Note**: Building model diagnostics are automatically updated to the `building_model_diagnostics` capability.

---

### 🟡 CONDITIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `confidence_above` | Model confidence above threshold | Check confidence level |

---

## 3️⃣ Energy/Price Optimizer

### 🔵 TRIGGERS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `price_trend_changed` ⭐ | Price trend changed | rising → falling → stable |
| `price_threshold_crossed` | Price threshold crossed | Category changed |

#### `price_trend_changed` - Tokens
| Token | Type | Description |
|-------|------|-------------|
| `old_trend` | string | Previous trend |
| `new_trend` | string | New trend |
| `hours_analyzed` | number | Hours in analysis |

---

### 🟢 ACTIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `receive_external_energy_prices` ⭐ | Send energy prices to heat pump | JSON format `{"0":0.11,...}` |

---

### 🟡 CONDITIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `price_in_cheapest_hours` | Price in cheapest hours | Check if current hour is in cheapest X hours |
| `price_vs_daily_average` | Price vs daily average | Above/below X% of average |
| `price_trend_is` | Price trend is | rising/falling/stable |

---

## 4️⃣ COP Optimizer

### 🔵 TRIGGERS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `cop_efficiency_changed` | COP efficiency changed | Current COP changed |
| `cop_outlier_detected` | COP outlier detected | Value < 0.5 or > 8.0 |
| `cop_trend_detected` | COP trend detected | Trend classification |
| `daily_cop_efficiency_changed` | Daily COP changed | 24-hour average |
| `monthly_cop_efficiency_changed` | Monthly COP changed | 30-day average |

---

> **Note**: COP optimizer diagnostics are automatically updated to the `cop_optimizer_diagnostics` capability.

---

### 🟡 CONDITIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `cop_efficiency_check` | COP above/below threshold | Threshold check |
| `cop_calculation_method_is` | COP method is | auto, direct_thermal, etc. |
| `cop_trend_analysis` | COP trend is | Trend classification |
| `daily_cop_above_threshold` | Daily COP above threshold | 24-hour check |
| `monthly_cop_above_threshold` | Monthly COP above threshold | 30-day check |

---

## 5️⃣ Building Insights

### 🔵 TRIGGERS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `building_insight_detected` ⭐ | New building insight | Triggers at ≥70% confidence |
| `pre_heat_recommendation` ⭐ | Pre-heat recommendation | Triggers when ΔT > 1.5°C (v2.6.0) |

#### `building_insight_detected` - Tokens
| Token | Type | Description |
|-------|------|-------------|
| `category` | string | Category (thermal_storage, etc.) |
| `insight` | string | Insight description |
| `recommendation` | string | Recommendation |
| `priority` | number | Priority (0-100) |
| `confidence` | number | Confidence (%) |
| `estimated_savings_eur_month` | number | No longer calculated (always 0, since 3.4.2) |

#### `pre_heat_recommendation` - Tokens (v2.6.0)
| Token | Type | Description |
|-------|------|-------------|
| `duration_hours` | number | Pre-heat duration in hours |
| `temp_rise` | number | Required temperature rise (°C) |
| `current_temp` | number | Current indoor temperature (°C) |
| `target_temp` | number | Target temperature (°C) |
| `confidence` | number | Model confidence (%) |

**Trigger conditions:**
- ΔT (target - indoor) > 1.5°C
- Model confidence ≥ 70%
- Max 1x per 4 hours (fatigue prevention)

---

### 🟢 ACTIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `force_insight_analysis` | Force insight analysis | Evaluate immediately (tokens: insights_detected, confidence) |
| `calculate_preheat_time` ⭐ | Calculate pre-heat start time | Calculates when to start heating to reach an indoor temperature at a given time (v2.6.0); from 3.6.0 with outdoor temperature and measured power |

#### `calculate_preheat_time` - Parameters & Returns
| Parameter | Type | Description |
|-----------|------|-------------|
| `target_indoor_temp` | number | Target indoor temperature in °C (16–28, step 0.5) |
| `target_clock_time` | text | Ready at, as HH:MM (e.g. 07:00); a time already passed today means tomorrow |

| Return Token | Type | Description |
|--------------|------|-------------|
| `start_time` | string | Start time as HH:MM, or `Now` when the temperature is already reached |
| `duration_hours` | number | Pre-heat duration in hours (at most 48) |
| `suggested_setpoint_boost` | number | Suggested setpoint boost (1–3 °C) |
| `confidence` | number | Model confidence (%) |

**Example flow:**
```
WHEN Time is 21:00
THEN
  1. Calculate pre-heat start time (21 °C, ready at 07:00)
  2. Notification: "Start at {{start_time}} ({{duration_hours}} h)"
```

---

### 🟡 CONDITIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `insight_is_active` | Insight is active | Check if category is active |

---

## 6️⃣ Wind & Solar Radiation Data (v2.7.0)

> **New in v2.7.0**: External wind and solar radiation data for more accurate building model and wind correction.

### 🟢 ACTIONS

| Flow ID | Title | Description |
|---------|-------|-------------|
| `receive_external_wind_data` ⭐ | Send wind speed to heat pump | Wind data for heat loss correction |
| `receive_external_solar_power` ⭐ | Send solar power to heat pump | Solar panel output (W) |
| `receive_external_solar_radiation` | Send solar radiation to heat pump | Direct radiation (W/m²) |

#### `receive_external_wind_data` - Parameters
| Parameter | Type | Range | Description |
|-----------|------|-------|-------------|
| `wind_speed` | number | 0-200 km/h | Wind speed in kilometers per hour |

**Wind correction (v3.16.0):** only in the positional control mode with a
heating curve. Wind makes it seem colder outside; the heating curve then gives a
higher supply temperature:
```
T_eff      = T_outdoor − β × (wind − average wind) × (T_target − T_outdoor)
correction = curve slope × (T_outdoor − T_eff)
           limited to ± maximum correction
```

* `average wind` = average of the last 7 days (15 km/h while less than 24 hours
  are known). With less wind than average the correction is negative.
* `β` = setting **Wind sensitivity of the house**:

| Level | β per km/h | Extra heat loss at 30 km/h above average | Typical house |
|-------|-----------|-------------------------------------------|---------------|
| Sheltered | 0.002 | ≈ 6 % | Terraced, airtight, new build |
| Average | 0.004 | ≈ 12 % | Ordinary house |
| Exposed | 0.01 | ≈ 30 % | Detached, open surroundings, draughty |

In the classic mode the wind correction does nothing.

**Example flow:**
```
WHEN Wind speed changed (weather app)
THEN Send wind speed to heat pump ({{wind_speed}})
```

---

#### `receive_external_solar_power` - Parameters
| Parameter | Type | Range | Description |
|-----------|------|-------|-------------|
| `power_value` | number | 0-50000 W | Current solar panel output in Watts |

**Conversion to radiation:**
```
radiation = P_panel / Wp × 1000 W/m²
```
* `Wp` = Peak solar panel capacity (setting: solar_panel_wp)

**Example flow:**
```
WHEN Solar panel power changed (SolarEdge/Enphase app)
THEN Send solar power to heat pump ({{current_power}})
```

> [!TIP]
> Configure `solar_panel_wp` in device settings for accurate conversion.

---

#### `receive_external_solar_radiation` - Parameters
| Parameter | Type | Range | Description |
|-----------|------|-------|-------------|
| `radiation_value` | number | 0-1500 W/m² | Direct solar radiation in W/m² |

**Example flow:**
```
WHEN Solar radiation changed (weather station/KNMI app)
THEN Send solar radiation to heat pump ({{radiation}})
```

**Priority cascade:** When both solar power and radiation are received, solar power takes priority (more accurate).

---

*See: [Configuration Guide](../advanced-settings/CONFIGURATION_GUIDE.en.md) for all settings*
