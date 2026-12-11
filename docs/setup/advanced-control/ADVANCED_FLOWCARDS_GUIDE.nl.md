# 🔧 Flow Cards Documentatie: Geavanceerde Functies

> **Versie**: 2.7.x  
> **Doel**: Flow cards voor adaptieve regeling, building model, energy optimizer, COP optimizer, building insights en wind/zonnestraling data

---

## 📊 Overzicht per Module

| Module | Triggers | Conditions | Actions | Totaal |
|--------|----------|------------|---------|--------|
| Adaptieve Regeling | 3 | 2 | 2 | **7** |
| Building Model | 1 | 1 | 0 | **2** |
| Energy/Price Optimizer | 2 | 3 | 1 | **6** |
| COP Optimizer | 5 | 5 | 0 | **10** |
| Building Insights | 2 | 1 | 2 | **5** |
| Wind & Zonnestraling (v2.7.0) | 0 | 0 | 3 | **3** |

---

## 1️⃣ Adaptieve Temperatuurregeling

### 🔵 TRIGGERS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `adaptive_simulation_update` ⭐ | Simulated temperature updated | Centrale trigger (elke 5 min) met volledige breakdown |
| `temperature_adjustment_recommended` ⭐ | Aanbevolen temperatuur aanpassing | Trigger voor flow-assisted modus met aanbeveling |
| `adaptive_status_change` | Adaptive control status changed | Status verandering (aan/uit/fout) |

#### `temperature_adjustment_recommended` - Tokens
| Token | Type | Beschrijving |
|-------|------|--------------|
| `current_temperature` | number | Huidige doeltemperatuur (°C) |
| `recommended_temperature` | number | Aanbevolen doeltemperatuur (°C) |
| `adjustment` | number | Temperatuur aanpassing (°C) |
| `reason` | string | Reden voor aanpassing |
| `controller` | string | Controller type (weighted) |
| `building_model_confidence` | number | Gebouwmodel betrouwbaarheid (%) |

#### `adaptive_simulation_update` - Tokens
| Token | Type | Beschrijving |
|-------|------|--------------|
| `simulated_target` | number | Gesimuleerde doeltemperatuur (°C) |
| `actual_target` | number | Werkelijke doel (°C) |
| `delta` | number | Verschil (°C) |
| `adjustment` | number | Voorgestelde aanpassing (°C) |
| `comfort_component` | number | Bijdrage comfort (°C) |
| `efficiency_component` | number | Bijdrage COP (°C) |
| `cost_component` | number | Bijdrage prijs (°C) |
| `thermal_component` | number | Bijdrage thermisch model (°C) |
| `building_model_confidence` | number | Gebouwmodel betrouwbaarheid (%) |
| `cop_confidence` | number | COP betrouwbaarheid (%) |
| `reasoning` | string | Uitleg berekening |

---

### 🟢 ACTIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `receive_external_indoor_temperature` ⭐ | Stuur binnentemperatuur naar warmtepomp | **ESSENTIEEL** - Externe sensor koppelen |
| `receive_external_ambient_data` | Stuur buitentemperatuur | Externe buitentemperatuur |

#### `receive_external_indoor_temperature` - Parameters
| Parameter | Type | Beschrijving |
|-----------|------|--------------|
| `temperature_value` | text | Temperatuur in °C |

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `confidence_above` | Model betrouwbaarheid boven drempel | Kwaliteitspoort |

---

## 2️⃣ Building Model Learning

> **Opmerking**: Building model diagnostics worden automatisch bijgewerkt naar de `building_model_diagnostics` capability.

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `confidence_above` | Model betrouwbaarheid boven drempel | Check confidence level |

---

## 3️⃣ Energy/Price Optimizer

### 🔵 TRIGGERS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `price_trend_changed` ⭐ | Prijstrend veranderd | rising → falling → stable |
| `price_threshold_crossed` | Prijs drempel overschreden | Categorie veranderd |

#### `price_trend_changed` - Tokens
| Token | Type | Beschrijving |
|-------|------|--------------|
| `old_trend` | string | Vorige trend |
| `new_trend` | string | Nieuwe trend |
| `hours_analyzed` | number | Uren in analyse |

---

### 🟢 ACTIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `receive_external_energy_prices` ⭐ | Stuur energieprijzen naar warmtepomp | JSON formaat `{"0":0.11,...}` |

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `price_in_cheapest_hours` | Prijs in goedkoopste uren | Check of huidig uur in goedkoopste X uren |
| `price_vs_daily_average` | Prijs vs daggemiddelde | Boven/onder X% van gemiddelde |
| `price_trend_is` | Prijstrend is | rising/falling/stable |

---

## 4️⃣ COP Optimizer

### 🔵 TRIGGERS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `cop_efficiency_changed` | COP efficiëntie veranderd | Huidige COP veranderd |
| `cop_outlier_detected` | COP outlier gedetecteerd | Waarde < 0.5 of > 8.0 |
| `cop_trend_detected` | COP trend gedetecteerd | Trend classificatie |
| `daily_cop_efficiency_changed` | Dagelijkse COP veranderd | 24-uurs gemiddelde |
| `monthly_cop_efficiency_changed` | Maandelijkse COP veranderd | 30-dagen gemiddelde |

---

> **Opmerking**: COP optimizer diagnostics worden automatisch bijgewerkt naar de `cop_optimizer_diagnostics` capability.

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `cop_efficiency_check` | COP boven/onder drempel | Threshold check |
| `cop_calculation_method_is` | COP methode is | auto, direct_thermal, etc. |
| `cop_trend_analysis` | COP trend is | Trend classificatie |
| `daily_cop_above_threshold` | Dagelijkse COP boven drempel | 24-uurs check |
| `monthly_cop_above_threshold` | Maandelijkse COP boven drempel | 30-dagen check |

---

## 5️⃣ Building Insights

### 🔵 TRIGGERS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `building_insight_detected` ⭐ | Nieuw gebouw inzicht | Triggert bij ≥70% confidence |
| `pre_heat_recommendation` ⭐ | Voorverwarmen aanbeveling | Triggert wanneer ΔT > 1.5°C (v2.6.0) |

#### `building_insight_detected` - Tokens
| Token | Type | Beschrijving |
|-------|------|--------------|
| `category` | string | Categorie (thermal_storage, etc.) |
| `insight` | string | Beschrijving inzicht |
| `recommendation` | string | Aanbeveling |
| `priority` | number | Prioriteit (0-100) |
| `confidence` | number | Betrouwbaarheid (%) |
| `estimated_savings_eur_month` | number | Niet meer berekend (altijd 0, sinds 3.4.2) |

#### `pre_heat_recommendation` - Tokens (v2.6.0)
| Token | Type | Beschrijving |
|-------|------|--------------|
| `duration_hours` | number | Voorverwarmen duur in uren |
| `temp_rise` | number | Benodigde temperatuurstijging (°C) |
| `current_temp` | number | Huidige binnentemperatuur (°C) |
| `target_temp` | number | Doeltemperatuur (°C) |
| `confidence` | number | Model betrouwbaarheid (%) |

**Trigger condities:**
- ΔT (doel - binnen) > 1.5°C
- Model confidence ≥ 70%
- Max 1x per 4 uur (fatigue prevention)

---

### 🟢 ACTIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `force_insight_analysis` | Forceer inzicht analyse | Direct evalueren (tokens: insights_detected, confidence) |
| `calculate_preheat_time` ⭐ | Bereken voorverwarm starttijd | Berekent wanneer het verwarmen moet beginnen om een binnentemperatuur op een tijdstip te halen (v2.6.0); vanaf 3.6.0 met buitentemperatuur en gemeten vermogen |

#### `calculate_preheat_time` - Parameters & Returns
| Parameter | Type | Beschrijving |
|-----------|------|--------------|
| `target_indoor_temp` | number | Gewenste binnentemperatuur in °C (16–28, stap 0,5) |
| `target_clock_time` | text | Klaar om, als UU:MM (bijv. 07:00); een tijdstip dat vandaag al voorbij is, geldt voor morgen |

| Return Token | Type | Beschrijving |
|--------------|------|--------------|
| `start_time` | string | Starttijd als UU:MM, of `Now` als de temperatuur al gehaald is |
| `duration_hours` | number | Voorverwarmduur in uren (maximaal 48) |
| `suggested_setpoint_boost` | number | Voorgestelde verhoging van het setpoint (1–3 °C) |
| `confidence` | number | Model betrouwbaarheid (%) |

**Voorbeeld flow:**
```
WHEN Tijd is 21:00
THEN
  1. Bereken voorverwarm starttijd (21 °C, klaar om 07:00)
  2. Notificatie: "Begin om {{start_time}} ({{duration_hours}} u)"
```

---

### 🟡 CONDITIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `insight_is_active` | Inzicht is actief | Check of categorie actief is |

---

## 6️⃣ Wind & Zonnestraling Data (v2.7.0)

> **Nieuw in v2.7.0**: Externe wind- en zonnestralingsdata voor nauwkeuriger gebouwmodel en windcorrectie.

### 🟢 ACTIONS

| Flow ID | Titel | Beschrijving |
|---------|-------|--------------|
| `receive_external_wind_data` ⭐ | Stuur windsnelheid naar warmtepomp | Wind data voor warmteverlies correctie |
| `receive_external_solar_power` ⭐ | Stuur zonnestroom naar warmtepomp | Zonnepaneel vermogen (W) |
| `receive_external_solar_radiation` | Stuur zonnestraling naar warmtepomp | Directe straling (W/m²) |

#### `receive_external_wind_data` - Parameters
| Parameter | Type | Bereik | Beschrijving |
|-----------|------|--------|--------------|
| `wind_speed` | number | 0-200 km/h | Windsnelheid in kilometers per uur |

**Windcorrectie (v3.16.0):** alleen in de positionele regelmodus met een
stooklijn. De wind laat het buiten kouder lijken; de stooklijn geeft dan een
hogere aanvoertemperatuur:
```
T_eff     = T_buiten − β × (wind − gemiddelde wind) × (T_doel − T_buiten)
correctie = helling stooklijn × (T_buiten − T_eff)
           begrensd op ± maximale correctie
```

* `gemiddelde wind` = gemiddelde van de afgelopen 7 dagen (15 km/h zolang er
  minder dan 24 uur bekend is). Bij minder wind dan gemiddeld is de correctie
  negatief.
* `β` = instelling **Windgevoeligheid van de woning**:

| Stand | β per km/h | Extra warmteverlies bij 30 km/h boven gemiddeld | Typische woning |
|-------|-----------|-------------------------------------------------|-----------------|
| Beschut | 0,002 | ≈ 6 % | Tussenwoning, luchtdicht, nieuwbouw |
| Gemiddeld | 0,004 | ≈ 12 % | Gewone woning |
| Onbeschut | 0,01 | ≈ 30 % | Vrijstaand, open ligging, tochtig |

In de klassieke modus doet de windcorrectie niets.

**Voorbeeld flow:**
```
WHEN Windsnelheid veranderd (weather app)
THEN Stuur windsnelheid naar warmtepomp ({{wind_speed}})
```

---

#### `receive_external_solar_power` - Parameters
| Parameter | Type | Bereik | Beschrijving |
|-----------|------|--------|--------------|
| `power_value` | number | 0-50000 W | Huidig zonnepaneel vermogen in Watt |

**Omrekening naar straling:**
```
straling = P_panel / Wp × 1000 W/m²
```
* `Wp` = Piekvermogen zonnepanelen (instelling: solar_panel_wp)

**Voorbeeld flow:**
```
WHEN Zonnepaneel vermogen veranderd (SolarEdge/Enphase app)
THEN Stuur zonnestroom naar warmtepomp ({{current_power}})
```

> [!TIP]
> Configureer `solar_panel_wp` in apparaatinstellingen voor nauwkeurige omrekening.

---

#### `receive_external_solar_radiation` - Parameters
| Parameter | Type | Bereik | Beschrijving |
|-----------|------|--------|--------------|
| `radiation_value` | number | 0-1500 W/m² | Directe zonnestraling in W/m² |

**Voorbeeld flow:**
```
WHEN Zonnestraling veranderd (KNMI app / weerstation)
THEN Stuur zonnestraling naar warmtepomp ({{radiation}})
```

**Prioriteit cascade:** Wanneer zowel zonnestroom als straling ontvangen worden, heeft zonnestroom prioriteit (meer nauwkeurig).

---

*Zie: [Configuration Guide](../advanced-settings/CONFIGURATION_GUIDE.nl.md) voor alle instellingen*
