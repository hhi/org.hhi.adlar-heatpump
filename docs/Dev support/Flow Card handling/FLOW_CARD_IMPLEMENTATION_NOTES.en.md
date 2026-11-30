# Flow card implementation notes

Historical technical notes. File names and line numbers refer to earlier code.

[NL](FLOW_CARD_IMPLEMENTATION_NOTES.nl.md) · [EN](FLOW_CARD_IMPLEMENTATION_NOTES.en.md) · [DE](FLOW_CARD_IMPLEMENTATION_NOTES.de.md) · [FR](FLOW_CARD_IMPLEMENTATION_NOTES.fr.md)

## 📁 Source Code Locations

### JSON Definitions
```
.homeycompose/flow/
├── triggers/   → Flow trigger definitions
├── conditions/ → Flow condition definitions
└── actions/    → Flow action definitions
```

### Code Implementation Reference

> **Legend**: Trigger = where flow is invoked | RunListener = where filtering/args are processed

#### TRIGGERS

| Flow ID | Trigger Location | RunListener Location |
|---------|------------------|----------------------|
| `adaptive_simulation_update` | `adaptive-control-service.ts:945` | - |
| `temperature_adjustment_recommended` | `adaptive-control-service.ts:907` | - |
| `adaptive_status_change` | `adaptive-control-service.ts:882` | - |
| `building_insight_detected` | `building-insights-service.ts:748` | - |
| `price_trend_changed` | `adaptive-control-service.ts:1919` | - |
| `price_threshold_crossed` | `adaptive-control-service.ts:1678` | - |
| `cop_efficiency_changed` | `device.ts:2043` | `app.ts:988` |
| `cop_outlier_detected` | `device.ts:2019` | - |
| `cop_trend_detected` | `rolling-cop-calculator.ts:586` | - |
| `daily_cop_efficiency_changed` | `rolling-cop-calculator.ts:618` | `app.ts:1022` |
| `monthly_cop_efficiency_changed` | `rolling-cop-calculator.ts:636` | `app.ts:1056` |

#### ACTIONS

| Flow ID | Handler Location |
|---------|------------------|
| `receive_external_indoor_temperature` | `flow-card-manager-service.ts:988` |
| `receive_external_energy_prices` | `flow-card-manager-service.ts:1021` |
| `receive_external_power_data` | `flow-card-manager-service.ts:945` |
| `receive_external_flow_data` | `flow-card-manager-service.ts:964` |
| `receive_external_ambient_data` | `flow-card-manager-service.ts:976` |
| `force_insight_analysis` | `flow-card-manager-service.ts:745` |
| `receive_external_wind_data` | `flow-card-manager-service.ts:984` |
| `receive_external_solar_power` | `flow-card-manager-service.ts:996` |
| `receive_external_solar_radiation` | `flow-card-manager-service.ts:1008` |

#### CONDITIONS

| Flow ID | Handler Location |
|---------|------------------|
| `confidence_above` | `flow-card-manager-service.ts:814` |
| `insight_is_active` | `flow-card-manager-service.ts:798` |
| `price_in_cheapest_hours` | `flow-card-manager-service.ts:506` |
| `price_vs_daily_average` | `flow-card-manager-service.ts:629` |
| `price_trend_is` | `flow-card-manager-service.ts:563` |
| `savings_above` (deprecated since 3.4.2) | `flow-card-manager-service.ts` |

## Service Architecture Integration (v0.99.23+)

### How External Data Flows Through Services

1. **Flow Trigger**: External device (power meter, flow sensor) triggers Homey flow
2. **Flow Action**: User's flow executes "Send [data type] to heat pump" action card
3. **EnergyTrackingService**: Receives and validates external data (range checks, null validation)
4. **Data Caching**: EnergyTrackingService stores data with timestamp (5-minute TTL)
5. **COPCalculator Request**: When COP calculation runs, queries EnergyTrackingService for fresh data
6. **Method Selection**: COPCalculator automatically upgrades to higher accuracy method if external data available
7. **COP Calculation**: Uses external data in Direct Thermal method (±5% accuracy)
8. **Event Emission**: COPCalculator emits `cop-calculated` event with result
9. **RollingCOPCalculator**: Subscribes to event, adds data point to time-series buffer
10. **Device Publish**: Updated COP values published to Homey capabilities

**Service Coordination Benefits**:

- **Automatic Method Selection**: COPCalculator service automatically chooses best method based on available data
- **Data Validation**: EnergyTrackingService validates external data before use
- **Service Isolation**: External data handling isolated from calculation logic
- **Event-Driven**: Services communicate via events, no tight coupling

## Diagnostic Commands

**Check capability values**:
```javascript
// In Homey Developer Tools → Device Capabilities
adlar_cop // Should show current COP
adlar_fault // Should show 0 (no fault) or fault code
measure_power // Should show current power in watts
meter_power.electric_total // Should show cumulative kWh
```

**Check triggered milestones**:
```javascript
// In Homey Developer Tools → Device Storage
triggered_energy_milestones // Array of triggered milestones
```
