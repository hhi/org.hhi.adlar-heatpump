# Homey Flows for your heat pump

Use Homey Flows to get a notification when your heat pump reports a fault or reaches a total energy use you specify. You can also use a reading as a condition, such as checking whether efficiency (COP) is above a value you choose.

## Overview

- **When** decides when the Flow starts. For example, start it when the heat pump reports a fault or power exceeds a threshold you set.
- **And** decides whether the Flow continues. Check the daily or monthly average COP, or the temperature difference between the supply and return.
- **Then** chooses the action. For example, send a notification through Homey. The app also provides cards for calculating values from a schedule or curve.

To start, try **When → Fault detected** on your heat pump and **Then → Send a notification** in Homey. Include the fault code in the notification to see what the heat pump reported.

The [Flow card catalog](FLOW_CARDS_CATALOG.en.md) shows which cards are available for your driver. The [reference](FLOW_CARDS_REFERENCE.en.md) describes each card's inputs and tags. See the [advanced Flow card guide](../advanced-control/ADVANCED_FLOWCARDS_GUIDE.en.md) for adaptive control, energy prices, and weather data.

## Triggers

### 1. Fault detected

Use this **When** card to receive a notification for a particular fault. Copy the code shown on the heat pump display or in its fault information.

| Driver | Code to enter |
| --- | --- |
| Aurora I/II via Tuya | A number between 1 and 100. |
| Aurora I/II via Modbus | The code as text, for example `F1.1`. |
| Aurora III via Modbus | The code as text, for example `E03`. |

1. Under **When**, choose the heat pump and **Fault detected**. Enter the code you want to monitor.
2. Under **Then**, select **Send a notification**. Include the **Fault code** and **Fault description** tags in the message.
3. Test the notification action with a sample message to make sure it arrives.

---

### 2. Power threshold exceeded

Use this **When** card to get a notification when your heat pump’s measured power rises above a limit. Set the threshold in the card, from 100 to 10,000 W in steps of 100 W.

For example, use **When → Power consumption exceeded 3500 W** and **Then → Send a notification**. Include the **Current power consumption** tag. If several Flows use different thresholds, each threshold is tracked independently.

A threshold can trigger again after the power drops more than 5% below it and at least five minutes have passed since the previous notification. For 3500 W, power must first drop below 3325 W.

---

### 3. Total consumption milestone reached

Use this **When** card for a milestone in cumulative energy use. The total carries over from month to month. Choose a value from 100 to 50,000 kWh in steps of 100 kWh.

For example, use **When → Total consumption reached 300 kWh**. Under **And**, add a Logic card that checks whether **Milestone value** is exactly 300. Under **Then**, send a notification with the **Total consumption** tag. The condition selects the desired milestone if several increments are reached together.

The app tracks milestones it has already reported. If the meter already has a total, the app can report earlier milestones.

---

## Conditions

### 4. 🎯 COP Efficiency Check

**ID**: `cop_efficiency_check` **Category**: Performance Monitoring **When it's true**: When current COP exceeds threshold AND compressor is running

#### Configuration

```yaml
IF: COP efficiency is above/below [threshold]
```

**Parameters**:
- `threshold` (1.0-8.0): COP threshold value
  - Default: 2.0
  - Typical range: 2.5-4.5 for heat pumps
  - Excellent: > 4.0, Good: 3.0-4.0, Poor: < 2.5

#### Smart Behavior

**Compressor State Check**:
- **Returns `false` when compressor idle** (even if COP > threshold)
- Why? COP=0 during idle is technical correct but misleading in flows
- Prevents false positives in "IF COP < 2.0" flows

**Real-Time Monitoring**:
- Uses current `adlar_cop` capability (updated every 30 seconds)
- Reflects instantaneous efficiency, not averages

#### Example Flows

**Efficiency Alert**:
```
IF: COP efficiency is below 2.5
  AND Device is on
THEN: Send notification "Low efficiency: COP {{adlar_cop}}"
  AND Check for issues
```

**Optimization Trigger**:
```
IF: COP efficiency is above 4.0
  AND Outdoor temperature < 0°C
THEN: Send notification "Excellent efficiency despite cold weather!"
  AND Log as reference point
```
---

### 5. 📊 Daily COP Above Threshold

**ID**: `daily_cop_above_threshold` **Category**: Performance Monitoring **When it's true**: When 24-hour rolling average COP exceeds threshold

#### Configuration

```yaml
IF: Daily COP is above/below [threshold]
```

**Parameters**:
- `threshold` (1.0-8.0): Daily COP threshold
  - Default: 2.5
  - Recommended: 3.0 for good daily performance

#### Smart Behavior

**Data Availability Check**:
- **Returns `false` if insufficient data** (dailyCOP = 0)
- Requires at least 10 data points (~5 minutes of operation)
- This prevents false positives on startup

**Rolling Average**:
- Calculates COP over last 24 hours
- Weighted by runtime (idle periods excluded)
- More stable than real-time COP

---

### 6. 📈 Monthly COP Above Threshold

**ID**: `monthly_cop_above_threshold` **Category**: Long-Term Performance **When it's true**: When 30-day rolling average COP exceeds threshold

#### Configuration

```yaml
IF: Monthly COP is above/below [threshold]
```

**Parameters**:
- `threshold` (1.0-8.0): Monthly COP threshold
  - Default: 3.0
  - Target: > 3.5 for excellent seasonal performance

#### Example Flows

**Monthly Report**:
```
EVERY 1st day of month at 09:00:
IF: Monthly COP above 3.5
THEN: Send notification "Excellent monthly efficiency: {{adlar_cop_monthly}}"
  AND Calculate estimated costs
  AND Compare to previous months
```

**Predictive Maintenance**:
```
EVERY MONTH:
IF: Monthly COP dropped by > 10% vs last month
THEN: Send alert "Efficiency declining"
  AND Recommend filter check
  AND Schedule professional inspection
```
---

### 7. ✅ Temperature Differential

**ID**: `temperature_differential` **Category**: System Health

#### Configuration

```yaml
IF: Temperature differential is above/below [differential]°C
```

**Parameters**:
- `differential` (1-50°C): Temperature difference threshold
  - Typical: 5-10°C for efficient operation
  - Too low (< 3°C): Poor heat transfer
  - Too high (> 15°C): Possible flow issues

#### Example Flows

**Heat Transfer Efficiency**:
```
IF: Temperature differential below 3°C
  AND Compressor is running
THEN: Send notification "Poor heat transfer detected"
  AND Check water flow rate
  AND Verify pump operation
```

**Flow Problem Detection**:
```
IF: Temperature differential above 15°C
  AND Water flow below 20 L/min
THEN: Send alert "Possible flow restriction"
  AND Recommend filter check
```

---

## Actions

### 8. 🕐 Calculate Value from Time Schedule

**ID**: `calculate_time_based_value` **Category**: Time-Based Automation **Purpose**: Evaluate current time against daily schedules to calculate output values

#### Overview

The time schedule calculator enables **time-of-day programming** for automated temperature schedules, time-of-use optimization, and daily routines.

#### Configuration

```yaml
ACTION: Calculate value from time schedule
  Time Schedule: 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  Returns: {{result_value}}
```

**Parameters**:

- `schedule` (text): Time schedule definition string (comma or newline separated)

**Returns**:

- `result_value` (number): Calculated output value based on current time

#### Schedule Format

**Syntax**: `HH:MM-HH:MM: output_value`

**Features**:
- Supports **overnight ranges** (e.g., `23:00-06:00` spans midnight)
- Maximum **30 time ranges** per schedule
- **Default fallback** support (`default: value`)
- Comma or newline separated entries

#### Example Flows

**Daily Temperature Programming**:
```
EVERY 5 MINUTES:
THEN: Calculate value from time schedule
      Schedule: 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  AND Set target temperature to {{result_value}}
```

**Time-of-Use Optimization**:
```
EVERY HOUR:
THEN: Calculate value from time schedule
      Schedule: 17:00-21:00: 2500, default: 4000
  AND Set maximum power limit to {{result_value}}W
```

---

### 9. 🌡️ Get Seasonal Mode

**ID**: `get_seasonal_mode` **Category**: Seasonal Automation **Purpose**: Automatically detect heating/cooling season based on current date

#### Overview

The seasonal mode calculator provides **automatic season detection** aligned with the EN 14825 SCOP standard. Perfect for switching between winter and summer schedules without manual intervention.

#### Configuration

```yaml
ACTION: Get seasonal mode
  Returns 4 tokens:
    - {{mode}} - "heating" or "cooling"
    - {{is_heating_season}} - true/false
    - {{is_cooling_season}} - true/false
    - {{days_until_season_change}} - number
```

**Parameters**: None (uses current date)

**Returns**:

- `mode` (string): Current seasonal mode ("heating" or "cooling")
- `is_heating_season` (boolean): True if Oct 1 - May 15
- `is_cooling_season` (boolean): True if May 16 - Sep 30
- `days_until_season_change` (number): Days until next season starts

#### Season Definitions

**Heating Season**: October 1 - May 15 (227 days)
- Aligned with **EN 14825 SCOP standard**
- Matches existing SCOP calculation period
- Typical European heating season

**Cooling Season**: May 16 - September 30 (138 days)
- Shoulder season + summer
- Reduced heating demand period

#### Example Flows

**Automatic Schedule Switching**:
```
EVERY DAY at 00:00:
THEN: Get seasonal mode
  AND IF {{is_heating_season}} is true
    THEN: Enable winter schedule (high temperatures)
    ELSE: Enable summer schedule (lower temperatures)
```

**Season Change Notification**:
```
EVERY DAY at 09:00:
THEN: Get seasonal mode
  AND IF {{days_until_season_change}} < 7
    THEN: Send notification "Season changes in {{days_until_season_change}} days"
```
---

### 10. 📊 Calculate Value from Curve

**ID**: `calculate_curve_value` **Category**: Dynamic Optimization **Purpose**: Calculate output values based on input conditions using configurable curves

#### Overview

The curve calculator is a powerful utility for dynamic value calculations. While designed primarily for **weather-compensated heating** (outdoor temperature → heating setpoint), it's versatile enough for any input-output mapping scenarios.

#### Configuration

```yaml
ACTION: Calculate value from curve
  Input Value: {{outdoor_temperature}}
  Curve Definition: < 0 : 55, < 5 : 50, < 10 : 45, default : 35
  Returns: {{result_value}}
```

**Parameters**:

- `input_value` (number or expression): The input value to evaluate
- `curve` (text): Curve definition string (comma or newline separated)

**Returns**:

- `result_value` (number): Calculated output value based on curve

#### Curve Format

**Syntax**: `[operator] threshold : output_value`

**Supported Operators**:

- `>` - Greater than
- `>=` - Greater than or equal
- `<` - Less than
- `<=` - Less than or equal
- `==` - Equal to
- `!=` - Not equal to
- `default` or `*` - Fallback value (always matches, use as last line)

**Evaluation Rules**:

1. Evaluates from **top to bottom**
2. Returns **first matching** condition
3. Falls back to `default` if no match (recommended to always include)
4. Maximum 50 entries per curve

#### Example Flows

**Weather-Compensated Heating** (Primary Use Case):
```
WHEN: Outdoor temperature changed
THEN: Calculate value from curve
      Input: {{outdoor_temperature}}
      Curve: < -5 : 60, < 0 : 55, < 5 : 50, < 10 : 45, < 15 : 40, default : 35
  AND Set target temperature to {{result_value}}
```

**COP-Based Dynamic Adjustment**:
```
WHEN: COP changed
THEN: Calculate value from curve
      Input: {{adlar_cop}}
      Curve: < 2.0 : -5, < 2.5 : -3, >= 3.5 : +2, default : 0
  AND Adjust target temperature by {{result_value}}°C
```

**Multi-Stage Heating Curve**:
```
WHEN: Outdoor temperature changed
THEN: Calculate value from curve
      Input: {{outdoor_temperature}}
      Curve:
        < -10 : 65
        < -5  : 60
        < 0   : 55
        < 5   : 50
        < 10  : 45
        < 15  : 40
        default : 35
  AND Set heating setpoint to {{result_value}}
```

#### Best Practices

**✅ DO**:

- Always add `default : <value>` as last line (prevents errors)
- Use newlines or commas to separate rules (both supported)
- Test your curve with different inputs before deploying
- Keep curves simple (under 20 entries recommended)
- Document your curve logic in flow description

**⚠️ DON'T**:

- Exceed 50 entries (hard limit)
- Forget the default fallback (causes errors on no match)
- Mix heating/cooling logic in same curve (use separate flows)
- Ignore evaluation order (top to bottom matters!)

#### Error Messages

| Error Message | Cause | Solution |
|---------------|-------|----------|
| `"Input value must be a valid number"` | Invalid input tag or null value | Check your input token/variable |
| `"No matching curve condition found"` | No condition matched and no default | Add `default : <value>` as last line |
| `"Invalid curve syntax at line N"` | Malformed condition | Check format: `operator threshold : value` |
| `"Curve exceeds maximum allowed entries (50)"` | Too many lines in curve | Simplify curve or split into multiple flows |

---

## Modbus models: Aurora I/II and Aurora III

The app has a separate Modbus driver per model. Many flow cards exist **once per driver** with the same title: in the Flow editor you see the cards of the driver of the device you selected. A flow built for an Aurora I/II device therefore does not work for an Aurora III device; rebuild it with the card of the Aurora III device.

Cards 11 to 15 below are **Aurora III only**. Card 16 works on Aurora I/II and Aurora III.

### 11. 🔥 Switch Forced Backup Heater (Aurora III)

**ID**: `set_backup_heater` **Type**: Action

```yaml
THEN: Switch forced backup heater [on/off]
```

**Parameters**:

- `state` (on/off): forces the electric backup heater on, or releases it

### 12. 🚿 Switch Hot Water Function (Aurora III)

**ID**: `set_dhw_function` **Type**: Action

```yaml
THEN: Switch hot water function [on/off]
```

**Parameters**:

- `state` (on/off): switches domestic hot water heating on or off

### 13. 🤫 Set Silent Mode (Aurora III)

**ID**: `set_silent_mode` **Type**: Action

```yaml
THEN: Set silent mode to [Off/Level 1/Level 2]
```

**Parameters**:

- `level` (Off, Level 1, Level 2): silent mode level. Level 2 is only available on R290 heat pumps.

### 14. 🚿 Hot Water Is Being Heated (Aurora III)

**ID**: `dhw_heating_active` **Type**: Condition

```yaml
IF: Hot water is (not) being heated
```

### 15. 🤫 Silent Mode Is (Aurora III)

**ID**: `silent_mode_is` **Type**: Condition

```yaml
IF: Silent mode is (not) [Off/Level 1/Level 2]
```

#### Example Flow

**Quiet at night**:

```text
WHEN: The time is 22:00
THEN: Set silent mode to Level 1
WHEN: The time is 07:00
THEN: Set silent mode to Off
```

---

### 16. 🛢️ Oil Return (Aurora I/II and Aurora III)

**ID**: `oil_return_started`, `oil_return_stopped` **Type**: Trigger

**ID**: `oil_return_active_modbus`, `oil_return_active_aurora3` **Type**: Condition

From time to time the heat pump returns oil to the compressor. It can then run hard without the house asking for heat. These cards let a Flow respond to that.

```yaml
WHEN: Oil return started
WHEN: Oil return stopped
IF: Oil return is (not) active
```

#### Example Flow

**Fans off during an oil return**:

```text
WHEN: Oil return started
THEN: Turn off the fans
WHEN: Oil return stopped
THEN: Turn on the fans
```

After a restart of the app or a connection lost for more than a minute, the sensor is updated without starting these Flows. An oil return that ends in the meantime therefore does not trigger *Oil return stopped*.

---

## Troubleshooting Guide

### General Issues

**Flow cards not visible in Homey app**:
1. Check the [Flow card catalog](FLOW_CARDS_CATALOG.en.md) for your driver.
2. Restart Homey app
3. Check flow card settings: Device Settings → Flow Card Control
4. Ensure relevant capability has data (not null)

**Triggers fire but flows don't execute**:
1. Check flow is enabled (not paused)
2. Verify flow logic conditions
3. Check Homey's flow execution logs
4. Test with simple flow first (just notification)

**Conditions always return false**:
1. Check capability has valid data (not null/0)
2. Verify device is operational (not offline)
3. Check specific condition requirements (e.g., compressor running for COP)
4. Enable debug mode and check logs

### Check readings and notifications

Open the heat pump in Homey and check that the reading your Flow uses is being updated. The local dashboard’s **Live** tab shows values such as power and available COP readings. Test the notification action on its own to check that Homey can send the message.

---

## Best Practices

### Flow Design

**1. Use Appropriate Granularity**:
- Real-time COP: For immediate alerts
- Daily COP: For daily reports
- Monthly COP: For trend analysis

**2. Combine Conditions**:
```
IF: COP below 2.0
  AND Power above 3000W
  AND Running for > 15 minutes
THEN: Investigate (not normal to have low COP with high power)
```

**3. Add Hysteresis in Flows**:
```
WHEN: Power threshold exceeded
THEN: Wait 5 minutes
  AND IF still above threshold
    THEN Take action
```

**4. Log for Analysis**:
```
WHEN: Any efficiency trigger
THEN: Log to Insights with all relevant data
  - Timestamp
  - COP value
  - Outdoor temperature
  - Power consumption
```

### Notification Management

**Prevent Spam**:
- Use rate limiting (built-in for power/fault triggers)
- Add time-based conditions (not between 22:00-08:00)
- Combine multiple checks before notifying

**Choose when to receive a notification**

Send a notification immediately for fault codes you want to see as they occur. Use a summary for readings such as daily consumption or average COP.

---
