# Implementierungsnotizen zu Flow-Karten

Historische technische Notizen. Dateinamen und Zeilennummern beziehen sich auf früheren Code.

[NL](FLOW_CARD_IMPLEMENTATION_NOTES.nl.md) · [EN](FLOW_CARD_IMPLEMENTATION_NOTES.en.md) · [DE](FLOW_CARD_IMPLEMENTATION_NOTES.de.md) · [FR](FLOW_CARD_IMPLEMENTATION_NOTES.fr.md)

## 📁 Quellcode-Speicherorte

### JSON-Definitionen
```
.homeycompose/flow/
├── triggers/   → Flow-Trigger-Definitionen
├── conditions/ → Flow-Condition-Definitionen
└── actions/    → Flow-Action-Definitionen
```

### Code-Implementierungsreferenz

> **Legende**: Trigger = wo Flow aufgerufen wird | RunListener = wo Filterung/Args verarbeitet werden

#### TRIGGERS

| Flow ID | Trigger-Speicherort | RunListener-Speicherort |
|---------|---------------------|-------------------------|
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

| Flow ID | Handler-Speicherort |
|---------|---------------------|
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

| Flow ID | Handler-Speicherort |
|---------|---------------------|
| `confidence_above` | `flow-card-manager-service.ts:814` |
| `insight_is_active` | `flow-card-manager-service.ts:798` |
| `price_in_cheapest_hours` | `flow-card-manager-service.ts:506` |
| `price_vs_daily_average` | `flow-card-manager-service.ts:629` |
| `price_trend_is` | `flow-card-manager-service.ts:563` |
| `savings_above` (veraltet seit 3.4.2) | `flow-card-manager-service.ts` |

## Service-Architektur-Integration (v0.99.23+)

### Wie externe Daten durch Services fließen

1. **Flow-Auslöser**: Externes Gerät (Stromzähler, Durchflusssensor) löst Homey-Flow aus
2. **Flow-Aktion**: Benutzer-Flow führt "Sende [Datentyp] an Wärmepumpe"-Aktionskarte aus
3. **EnergyTrackingService**: Empfängt und validiert externe Daten (Bereichsprüfungen, Null-Validierung)
4. **Datenzwischenspeicherung**: EnergyTrackingService speichert Daten mit Zeitstempel (5 Minuten TTL)
5. **COPCalculator-Anfrage**: Wenn COP-Berechnung läuft, fragt nach aktuellen Daten von EnergyTrackingService
6. **Methodenauswahl**: COPCalculator aktualisiert automatisch auf Methode mit höherer Genauigkeit, wenn externe Daten verfügbar
7. **COP-Berechnung**: Verwendet externe Daten in Direct Thermal-Methode (±5% Genauigkeit)
8. **Event-Emission**: COPCalculator sendet `cop-calculated`-Event mit Ergebnis
9. **RollingCOPCalculator**: Abonniert Event, fügt Datenpunkt zum Zeitreihen-Puffer hinzu
10. **Gerät-Veröffentlichung**: Aktualisierte COP-Werte werden an Homey-Capabilities veröffentlicht

**Service-Koordinationsvorteile**:

- **Automatische Methodenauswahl**: COPCalculator-Service wählt automatisch beste Methode basierend auf verfügbaren Daten
- **Datenvalidierung**: EnergyTrackingService validiert externe Daten vor Verwendung
- **Service-Isolation**: Externe Datenhandhabung isoliert von Berechnungslogik
- **Event-getrieben**: Services kommunizieren über Events, keine enge Kopplung

## Diagnostische Kommandos

**Capability-Werte prüfen**:
```javascript
// In Homey Developer Tools → Device Capabilities
adlar_cop // Sollte aktuellen COP anzeigen
adlar_fault // Sollte 0 (keine Störung) oder Störungscode anzeigen
measure_power // Sollte aktuelle Leistung in Watt anzeigen
meter_power.electric_total // Sollte kumulative kWh anzeigen
```

**Getriggerte Meilensteine prüfen**:
```javascript
// In Homey Developer Tools → Device Storage
triggered_energy_milestones // Array der getriggerten Meilensteine
```
