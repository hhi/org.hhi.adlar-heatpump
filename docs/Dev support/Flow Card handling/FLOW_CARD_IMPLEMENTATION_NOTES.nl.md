# Implementatienotities bij Flow-kaarten

Historische technische notities. Bestandsnamen en regelnummers verwijzen naar oudere code.

[NL](FLOW_CARD_IMPLEMENTATION_NOTES.nl.md) · [EN](FLOW_CARD_IMPLEMENTATION_NOTES.en.md) · [DE](FLOW_CARD_IMPLEMENTATION_NOTES.de.md) · [FR](FLOW_CARD_IMPLEMENTATION_NOTES.fr.md)

## 📁 Source Code Locaties

### JSON Definities
```
.homeycompose/flow/
├── triggers/   → Flow trigger definities
├── conditions/ → Flow condition definities
└── actions/    → Flow action definities
```

### Code Implementatie Referentie

> **Legenda**: Trigger = waar de flow wordt aangeroepen | RunListener = waar filtering/args worden verwerkt

#### TRIGGERS

| Flow ID | Trigger Locatie | RunListener Locatie |
|---------|-----------------|---------------------|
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

| Flow ID | Handler Locatie |
|---------|-----------------|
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

| Flow ID | Handler Locatie |
|---------|-----------------|
| `confidence_above` | `flow-card-manager-service.ts:814` |
| `insight_is_active` | `flow-card-manager-service.ts:798` |
| `price_in_cheapest_hours` | `flow-card-manager-service.ts:506` |
| `price_vs_daily_average` | `flow-card-manager-service.ts:629` |
| `price_trend_is` | `flow-card-manager-service.ts:563` |
| `savings_above` (verouderd sinds 3.4.2) | `flow-card-manager-service.ts` |

## Service Architectuur Integratie (v0.99.23+)

### Hoe Externe Data Door Services Stroomt

1. **Flow Trigger**: Extern apparaat (vermogensmeter, debietsensor) triggert Homey flow
2. **Flow Actie**: Gebruikersflow voert "Verstuur [datatype] naar warmtepomp" actiekaart uit
3. **EnergyTrackingService**: Ontvangt en valideert externe data (bereikcontroles, null validatie)
4. **Data Caching**: EnergyTrackingService bewaart data met timestamp (5 minuten TTL)
5. **COPCalculator Verzoek**: Wanneer COP berekening draait, vraagt EnergyTrackingService om verse data
6. **Methode Selectie**: COPCalculator upgradet automatisch naar hogere nauwkeurigheidsmethode indien externe data beschikbaar
7. **COP Berekening**: Gebruikt externe data in Direct Thermal methode (±5% nauwkeurigheid)
8. **Event Emissie**: COPCalculator emit `cop-calculated` event met resultaat
9. **RollingCOPCalculator**: Abonneert op event, voegt datapunt toe aan tijdreeks buffer
10. **Device Publicatie**: Bijgewerkte COP waarden gepubliceerd naar Homey capabilities

**Voordelen Service Coördinatie**:

- **Automatische Methode Selectie**: COPCalculator service kiest automatisch beste methode op basis van beschikbare data
- **Data Validatie**: EnergyTrackingService valideert externe data voor gebruik
- **Service Isolatie**: Externe data afhandeling geïsoleerd van berekeningslogica
- **Event-Driven**: Services communiceren via events, geen strakke koppeling

## Diagnostische Commando's

**Controleer capability waarden**:
```javascript
// In Homey Developer Tools → Device Capabilities
adlar_cop // Zou huidige COP moeten tonen
adlar_fault // Zou 0 (geen storing) of storingscode moeten tonen
measure_power // Zou huidig vermogen in watts moeten tonen
meter_power.electric_total // Zou cumulatieve kWh moeten tonen
```

**Controleer getriggerde mijlpalen**:
```javascript
// In Homey Developer Tools → Device Storage
triggered_energy_milestones // Array van getriggerde mijlpalen
```
