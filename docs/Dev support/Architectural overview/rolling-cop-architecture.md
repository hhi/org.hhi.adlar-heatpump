# Average COP (daily, weekly, monthly)

`RollingCOPCalculator` in `lib/shared/services/rolling-cop-calculator.ts` keeps the average COP over the last 24 hours,
7 days and 30 days, and the trend. All three drivers use the same class. The reasons behind the design are in
[ADR-071](../../architecture/ADR-071-AVERAGE-COP.md).

## Calculation

The average is total heat divided by total electricity. It is not an average of COP values.

- Every measurement counts until the next one, for at most 60 seconds. With a longer reading interval set by the user,
  the Modbus drivers use twice that interval as the maximum. A gap is not filled in.
- Heat and electricity are added up per clock hour. A period is the current clock hour and the ones before it.
- Only the time the compressor runs counts.

`toCOPSample()` decides what a COP calculation adds:

| Situation | Added |
|---|---|
| Heating or hot water, power and flow known | Heat and electricity |
| Defrosting, or cold water just after a start | Negative or little heat, and electricity |
| Power or flow unknown | The estimated COP, weighted by time |
| Cooling: COP below the minimum in a mode that can cool, without a defrost signal | Nothing |
| Compressor off, no connection, no usable data | Nothing |
| COP above the maximum, or more than 40 kW of heat | Nothing (sensor error) |

If at least half of the compressor time in a period was measured, only the measurements count. Otherwise the period uses
the estimates.

## When a value is unknown

The capability is `null` (shown as `-`), not 0, when there is no average:

- `adlar_cop_daily`: less than 30 minutes of compressor time in the last 24 hours.
- `adlar_cop_weekly`: the same over 7 days, or less than 3 days since the first measurement.
- `adlar_cop_monthly`: the same over 30 days, or less than 14 days since the first measurement.
- `adlar_cop_trend`: too few hours with compressor time (6, or 3 for a period below 12 hours).

Aurora III shows 0 and `disabled` when the COP calculation is switched off in the settings.

## Trend

`getTrendAnalysis(hours)` compares the COP of the first and last third of the hours with compressor time. A change above
15 % is `improving` or `degrading`; above 30 % it is described as strong. The totals are per hour, so a period below
3 hours is read as 3 hours.

## Data flow

| | Tuya | Aurora I/II Modbus | Aurora III |
|---|---|---|---|
| Called from | `calculateAndUpdateCOP()` in `device.ts` | `ModbusCOPService.processSnapshot()` | `ModbusCOPService.processSnapshot()` |
| Measurement | Every 30 seconds | Every reading (5 seconds by default) | Every reading (5 seconds by default) |
| Capabilities updated | Every 5 minutes | Every 5 minutes | Every 5 minutes |

The capabilities are also updated during standstill, so that old hours drop out of the averages.

## Storage

The store key is `rolling_cop_data`:

```json
{ "version": 2, "recordingSince": 1766480400000, "hours": [[490689, 4000, 1000, 3600, 0, 0]] }
```

An hour holds: hours since 1970 (UTC), heat (Wh), electricity (Wh), measured seconds, estimated seconds, and estimated
COP times seconds. There are at most 721 hours, which is below 40 kB. The data is written every 5 minutes when something
was added, and on shutdown. Data of versions before 3.18.0 (`dataPoints`) is ignored.

## Flow cards

| Card | Fires or checks |
|---|---|
| `daily_cop_efficiency_changed` | Daily COP changed by 0.2 or more since the last time the card fired; tokens: current and previous daily COP, change |
| `monthly_cop_efficiency_changed` | Monthly COP changed by 0.2 or more since the last time the card fired; tokens: current and previous monthly COP, change |
| `cop_trend_detected` | 24-hour trend changed direction |
| `daily_cop_above_threshold`, `monthly_cop_above_threshold` | The capability value against a threshold |
| `cop_trend_analysis` | `getTrendAnalysis()` over 1 to 168 hours |

## Tests

- `test/unit/rolling-cop-calculator.test.js`: calculation, trend and `toCOPSample()`.
- `test/unit/rolling-cop-persistence.test.js`: export, import and old data.
- `test/unit/rolling-cop-modbus.test.js`: from reading to capability, for both Modbus drivers.
- `test/unit/tuya-cop-persistence.test.js`: the Tuya device.
