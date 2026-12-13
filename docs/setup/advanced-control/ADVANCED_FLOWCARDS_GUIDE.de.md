# 🔧 Flow Cards Dokumentation: Erweiterte Funktionen

> **Version**: 2.7.x  
> **Zweck**: Flow Cards für adaptive Regelung, Gebäudemodell, Energieoptimierer, COP-Optimierer, Gebäudeeinblicke und Wind-/Sonnenstrahlungsdaten

---

## 📊 Übersicht pro Modul

| Modul | Triggers | Conditions | Actions | Gesamt |
|-------|----------|------------|---------|--------|
| Adaptive Regelung | 3 | 2 | 2 | **7** |
| Gebäudemodell | 1 | 1 | 0 | **2** |
| Energie/Preis-Optimierer | 2 | 3 | 1 | **6** |
| COP-Optimierer | 5 | 5 | 0 | **10** |
| Gebäudeeinblicke | 2 | 1 | 2 | **5** |
| Wind & Sonnenstrahlung (v2.7.0) | 0 | 0 | 3 | **3** |

---

## 1️⃣ Adaptive Temperaturregelung

### 🔵 TRIGGERS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `adaptive_simulation_update` ⭐ | Simulierte Temperatur aktualisiert | Zentraler Trigger (alle 5 Min) mit vollständiger Aufschlüsselung |
| `temperature_adjustment_recommended` ⭐ | Empfohlene Temperaturanpassung | Trigger für Flow-assisted Modus mit Empfehlung |
| `adaptive_status_change` | Adaptive Steuerung Status geändert | Statusänderung (ein/aus/Fehler) |

#### `temperature_adjustment_recommended` - Tokens
| Token | Typ | Beschreibung |
|-------|-----|--------------|
| `current_temperature` | number | Aktuelle Zieltemperatur (°C) |
| `recommended_temperature` | number | Empfohlene Zieltemperatur (°C) |
| `adjustment` | number | Temperaturanpassung (°C) |
| `reason` | string | Anpassungsgrund |
| `controller` | string | Controller-Typ (weighted) |
| `building_model_confidence` | number | Gebäudemodell-Vertrauen (%) |

#### `adaptive_simulation_update` - Tokens
| Token | Typ | Beschreibung |
|-------|-----|--------------|
| `simulated_target` | number | Simulierte Zieltemperatur (°C) |
| `actual_target` | number | Tatsächliches Ziel (°C) |
| `delta` | number | Differenz (°C) |
| `adjustment` | number | Vorgeschlagene Anpassung (°C) |
| `comfort_component` | number | Komfort-Beitrag (°C) |
| `efficiency_component` | number | COP-Beitrag (°C) |
| `cost_component` | number | Kosten-Beitrag (°C) |
| `thermal_component` | number | Beitrag thermisches Modell (°C) |
| `building_model_confidence` | number | Gebäudemodell-Vertrauen (%) |
| `cop_confidence` | number | COP-Vertrauen (%) |
| `reasoning` | string | Berechnungserklärung |

---

### 🟢 ACTIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `receive_external_indoor_temperature` ⭐ | Raumtemperatur an Wärmepumpe senden | **WESENTLICH** - Externen Sensor verbinden |
| `receive_external_ambient_data` | Außentemperatur senden | Externe Außentemperatur |

#### `receive_external_indoor_temperature` - Parameter
| Parameter | Typ | Beschreibung |
|-----------|-----|--------------|
| `temperature_value` | text | Temperatur in °C |

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `confidence_above` | Modellvertrauen über Schwelle | Qualitätsgate |

---

## 2️⃣ Gebäudemodell-Lernen

> **Hinweis**: Gebäudemodell-Diagnostik wird automatisch auf die `building_model_diagnostics` Fähigkeit aktualisiert.

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `confidence_above` | Modellvertrauen über Schwelle | Vertrauensniveau prüfen |

---

## 3️⃣ Energie/Preis-Optimierer

### 🔵 TRIGGERS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `price_trend_changed` ⭐ | Preistrend geändert | rising → falling → stable |
| `price_threshold_crossed` | Preisschwelle überschritten | Kategorie geändert |

#### `price_trend_changed` - Tokens
| Token | Typ | Beschreibung |
|-------|-----|--------------|
| `old_trend` | string | Vorheriger Trend |
| `new_trend` | string | Neuer Trend |
| `hours_analyzed` | number | Analysierte Stunden |

---

### 🟢 ACTIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `receive_external_energy_prices` ⭐ | Energiepreise an Wärmepumpe senden | JSON-Format `{"0":0.11,...}` |

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `price_in_cheapest_hours` | Preis in günstigsten Stunden | Prüft ob aktuelle Stunde in günstigsten X Stunden |
| `price_vs_daily_average` | Preis vs Tagesdurchschnitt | Über/unter X% des Durchschnitts |
| `price_trend_is` | Preistrend ist | rising/falling/stable |

---

## 4️⃣ COP-Optimierer

### 🔵 TRIGGERS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `cop_efficiency_changed` | COP-Effizienz geändert | Aktueller COP geändert |
| `cop_outlier_detected` | COP-Ausreißer erkannt | Wert < 0.5 oder > 8.0 |
| `cop_trend_detected` | COP-Trend erkannt | Trendklassifikation |
| `daily_cop_efficiency_changed` | Täglicher COP geändert | 24-Stunden-Durchschnitt |
| `monthly_cop_efficiency_changed` | Monatlicher COP geändert | 30-Tage-Durchschnitt |

---

> **Hinweis**: COP-Optimierer-Diagnostik wird automatisch auf die `cop_optimizer_diagnostics` Fähigkeit aktualisiert.

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `cop_efficiency_check` | COP über/unter Schwelle | Schwellenprüfung |
| `cop_calculation_method_is` | COP-Methode ist | auto, direct_thermal, etc. |
| `cop_trend_analysis` | COP-Trend ist | Trendklassifikation |
| `daily_cop_above_threshold` | Täglicher COP über Schwelle | 24-Stunden-Prüfung |
| `monthly_cop_above_threshold` | Monatlicher COP über Schwelle | 30-Tage-Prüfung |

---

## 5️⃣ Gebäudeeinblicke

### 🔵 TRIGGERS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `building_insight_detected` ⭐ | Neue Gebäudeerkenntnis | Triggert bei ≥70% Vertrauen |
| `pre_heat_recommendation` ⭐ | Vorheiz-Empfehlung | Triggert wenn ΔT > 1.5°C (v2.6.0) |

#### `building_insight_detected` - Tokens
| Token | Typ | Beschreibung |
|-------|-----|--------------|
| `category` | string | Kategorie (thermal_storage, etc.) |
| `insight` | string | Erkenntnisbeschreibung |
| `recommendation` | string | Empfehlung |
| `priority` | number | Priorität (0-100) |
| `confidence` | number | Vertrauen (%) |
| `estimated_savings_eur_month` | number | Nicht mehr berechnet (immer 0, seit 3.4.2) |

#### `pre_heat_recommendation` - Tokens (v2.6.0)
| Token | Typ | Beschreibung |
|-------|-----|--------------|
| `duration_hours` | number | Vorheiz-Dauer in Stunden |
| `temp_rise` | number | Benötigte Temperaturerhöhung (°C) |
| `current_temp` | number | Aktuelle Innentemperatur (°C) |
| `target_temp` | number | Zieltemperatur (°C) |
| `confidence` | number | Modellvertrauen (%) |

**Trigger-Bedingungen:**
- ΔT (Ziel - innen) > 1.5°C
- Modellvertrauen ≥ 70%
- Max 1x pro 4 Stunden (Ermüdungsverhinderung)

---

### 🟢 ACTIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `force_insight_analysis` | Erkenntnisanalyse erzwingen | Sofort auswerten (Tokens: insights_detected, confidence) |
| `calculate_preheat_time` ⭐ | Vorheiz-Startzeit berechnen | Berechnet, wann das Heizen beginnen muss, um eine Innentemperatur zu einer Uhrzeit zu erreichen (v2.6.0); ab 3.6.0 mit Außentemperatur und gemessener Leistung |

#### `calculate_preheat_time` - Parameter & Rückgabe
| Parameter | Typ | Beschreibung |
|-----------|-----|--------------|
| `target_indoor_temp` | number | Ziel-Innentemperatur in °C (16–28, Schritt 0,5) |
| `target_clock_time` | text | Fertig um, als HH:MM (z. B. 07:00); eine heute schon vergangene Uhrzeit gilt für morgen |

| Rückgabe-Token | Typ | Beschreibung |
|----------------|-----|--------------|
| `start_time` | string | Startzeit als HH:MM, oder `Now`, wenn die Temperatur schon erreicht ist |
| `duration_hours` | number | Vorheiz-Dauer in Stunden (höchstens 48) |
| `suggested_setpoint_boost` | number | Vorgeschlagene Sollwerterhöhung (1–3 °C) |
| `confidence` | number | Modellvertrauen (%) |

**Beispiel-Flow:**
```
WHEN Uhrzeit ist 21:00
THEN
  1. Vorheiz-Startzeit berechnen (21 °C, fertig um 07:00)
  2. Benachrichtigung: "Beginnen um {{start_time}} ({{duration_hours}} h)"
```

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `insight_is_active` | Erkenntnis ist aktiv | Prüft ob Kategorie aktiv ist |

---

## 6️⃣ Wind- & Sonnenstrahlungsdaten (v2.7.0)

> **Neu in v2.7.0**: Externe Wind- und Solarstrahlungsdaten für ein genaueres Gebäudemodell und Windkorrektur.

### 🟢 ACTIONS

| Flow ID | Titel | Beschreibung |
|---------|-------|--------------|
| `receive_external_wind_data` ⭐ | Windgeschwindigkeit an Wärmepumpe senden | Winddaten für Wärmeverlustkorrektur |
| `receive_external_solar_power` ⭐ | Solarleistung an Wärmepumpe senden | Solar-Panel-Ausgang (W) |
| `receive_external_solar_radiation` | Solarstrahlung an Wärmepumpe senden | Direkte Strahlung (W/m²) |

#### `receive_external_wind_data` - Parameter
| Parameter | Typ | Bereich | Beschreibung |
|-----------|-----|--------|--------------|
| `wind_speed` | number | 0-200 km/h | Windgeschwindigkeit in Kilometern pro Stunde |

**Windkorrektur (v3.16.0):** nur im positionellen Regelmodus mit Heizkurve. Wind
lässt es draußen kälter erscheinen; die Heizkurve liefert dann eine höhere
Vorlauftemperatur:
```
T_eff     = T_außen − β × (Wind − mittlerer Wind) × (T_Ziel − T_außen)
Korrektur = Steigung Heizkurve × (T_außen − T_eff)
           begrenzt auf ± maximale Korrektur
```

* `mittlerer Wind` = Mittel der letzten 7 Tage (15 km/h, solange weniger als 24
  Stunden bekannt sind). Bei weniger Wind als üblich ist die Korrektur negativ.
* `β` = Einstellung **Windempfindlichkeit des Hauses**:

| Stufe | β pro km/h | Zusätzlicher Wärmeverlust bei 30 km/h über dem Mittel | Typisches Haus |
|-------|-----------|--------------------------------------------------------|----------------|
| Geschützt | 0,002 | ≈ 6 % | Reihenmittelhaus, luftdicht, Neubau |
| Mittel | 0,004 | ≈ 12 % | Gewöhnliches Haus |
| Exponiert | 0,01 | ≈ 30 % | Freistehend, offene Lage, zugig |

Im klassischen Modus bewirkt die Windkorrektur nichts.

**Beispiel-Flow:**
```
WHEN Windgeschwindigkeit geändert (weather app)
THEN Windgeschwindigkeit an Wärmepumpe senden ({{wind_speed}})
```

---

#### `receive_external_solar_power` - Parameter
| Parameter | Typ | Bereich | Beschreibung |
|-----------|-----|--------|--------------|
| `power_value` | number | 0-50000 W | Aktuelle Solar-Panel-Leistung in Watt |

**Umrechnung in Strahlung:**
```
radiation = P_panel / Wp × 1000 W/m²
```
* `Wp` = Peak-Solarleistung (Einstellung: solar_panel_wp)

**Beispiel-Flow:**
```
WHEN Solar-Panel-Leistung geändert (SolarEdge/Enphase app)
THEN Solarleistung an Wärmepumpe senden ({{current_power}})
```

> [!TIP]
> Konfiguriere `solar_panel_wp` in den Geräteeinstellungen für eine genaue Umrechnung.

---

#### `receive_external_solar_radiation` - Parameter
| Parameter | Typ | Bereich | Beschreibung |
|-----------|-----|--------|--------------|
| `radiation_value` | number | 0-1500 W/m² | Direkte Solarstrahlung in W/m² |

**Beispiel-Flow:**
```
WHEN Solarstrahlung geändert (weather station/KNMI app)
THEN Solarstrahlung an Wärmepumpe senden ({{radiation}})
```

**Prioritätskaskade:** Wenn sowohl Solarleistung als auch Strahlung empfangen werden, hat Solarleistung Priorität (genauer).

---

*Siehe: [Configuration Guide](../advanced-settings/CONFIGURATION_GUIDE.de.md) für alle Einstellungen*
