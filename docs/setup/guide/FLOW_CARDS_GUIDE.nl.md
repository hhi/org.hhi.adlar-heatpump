# Homey Flows voor je warmtepomp

Met Homey Flows kun je een melding krijgen als je warmtepomp een storing meldt of een ingesteld stroomverbruik bereikt. Je kunt ook een meting gebruiken als voorwaarde, bijvoorbeeld om te controleren of het rendement (COP) boven een zelfgekozen waarde ligt.

## Overzicht

- **Als** bepaalt wanneer de Flow start. Bijvoorbeeld als de warmtepomp een storing meldt of het vermogen boven een ingestelde drempel komt.
- **En** bepaalt of de Flow verdergaat. Controleer bijvoorbeeld het dag- of maandgemiddelde van de COP, of het verschil tussen de aanvoer- en retourtemperatuur.
- **Dan** kiest de actie. Laat Homey bijvoorbeeld een melding sturen. De app biedt ook kaarten om waarden uit een tijdschema of curve te berekenen.

Begin bijvoorbeeld met **Als → Storing gedetecteerd** bij je warmtepomp en **Dan → Stuur een melding** in Homey. Voeg de storingscode aan de melding toe om te zien wat je warmtepomp heeft gemeld.

In de [Flow-kaartcatalogus](FLOW_CARDS_CATALOG.nl.md) zie je welke kaarten bij jouw driver horen. De [naslag](FLOW_CARDS_REFERENCE.nl.md) beschrijft de invoervelden en tags per kaart. Voor adaptieve regeling, energieprijzen en weersgegevens is er de [handleiding voor geavanceerde Flow-kaarten](../advanced-control/ADVANCED_FLOWCARDS_GUIDE.nl.md).

## Triggers

### 1. Storing gedetecteerd

Gebruik deze **Als**-kaart als je een melding wilt krijgen bij een bepaalde storing. Neem de code over van het display of uit de storingsinformatie van je warmtepomp.

| Driver | Code invullen |
| --- | --- |
| Aurora I/II via Tuya | Een getal tussen 1 en 100. |
| Aurora I/II via Modbus | De code als tekst, bijvoorbeeld `F1.1`. |
| Aurora III via Modbus | De code als tekst, bijvoorbeeld `E03`. |

1. Kies bij **Als** de warmtepomp en **Storing gedetecteerd**. Vul de code in die je wilt volgen.
2. Kies bij **Dan** **Stuur een melding**. Voeg de tags **Storing code** en **Storing beschrijving** toe aan je melding.
3. Test de meldingsactie met een testbericht om te zien of het bericht aankomt.

---

### 2. Vermogen drempel overschreden

Gebruik deze **Als**-kaart om een melding te krijgen wanneer het gemeten vermogen van je warmtepomp boven een grens komt. Vul de gewenste drempel in op de kaart, van 100 tot 10.000 W in stappen van 100 W.

Bijvoorbeeld: kies **Als → Stroomverbruik overschreed 3500 W** en **Dan → Stuur een melding**. Gebruik de tag **Huidig stroomverbruik** in de melding. Bij meerdere Flows met verschillende drempels werkt elke drempel afzonderlijk.

Een drempel kan opnieuw afgaan wanneer het vermogen eerst meer dan 5% onder die drempel is gezakt en er sinds de vorige melding minstens vijf minuten zijn verstreken. Bij 3500 W moet het vermogen eerst onder 3325 W komen.

---

### 3. Totaalverbruik mijlpaal bereikt

Gebruik deze **Als**-kaart voor een mijlpaal in het opgetelde energieverbruik. Het totaal loopt door van maand tot maand. Kies een waarde van 100 tot 50.000 kWh in stappen van 100 kWh.

Bijvoorbeeld: kies **Als → Totaalverbruik bereikte 300 kWh**. Voeg bij **En** een Logica-kaart toe die controleert of **Mijlpaal waarde** precies 300 is. Kies bij **Dan** een melding met de tag **Totaalverbruik**. De extra voorwaarde selecteert de gewenste mijlpaal als meerdere stappen tegelijk worden bereikt.

De app houdt bij welke mijlpalen al zijn gemeld. Bij een bestaand verbruik kan de app ook eerder bereikte mijlpalen doorgeven.

---

## Voorwaarden

### 4. 🎯 COP Efficiëntie Check

**ID**: `cop_efficiency_check` **Categorie**: Prestatiemonitoring **Wanneer waar**: Wanneer huidige COP drempel overschrijdt EN compressor draait

#### Configuratie

```yaml
IF: COP efficiëntie is boven/onder [threshold]
```

**Parameters**:
- `threshold` (1.0-8.0): COP drempelwaarde
  - Standaard: 2.0
  - Typisch bereik: 2.5-4.5 voor warmtepompen
  - Uitstekend: > 4.0, Goed: 3.0-4.0, Slecht: < 2.5

#### Slim Gedrag

**Compressor Status Check**:
- **Retourneert `false` wanneer compressor idle** (zelfs als COP > drempel)
- Waarom? COP=0 tijdens idle is technisch correct maar misleidend in flows
- Voorkomt vals positieven in "IF COP < 2.0" flows

**Real-Time Monitoring**:
- Gebruikt huidige `adlar_cop` capability (elke 30 seconden bijgewerkt)
- Weerspiegelt instantane efficiëntie, geen gemiddeldes

#### Voorbeeld Flows

**Efficiëntie Alarm**:
```
IF: COP efficiëntie is onder 2.5
  AND Apparaat is aan
THEN: Stuur notificatie "Lage efficiëntie: COP {{adlar_cop}}"
  AND Controleer op problemen
```

**Optimalisatie Trigger**:
```
IF: COP efficiëntie is boven 4.0
  AND Buitentemperatuur < 0°C
THEN: Stuur notificatie "Uitstekende efficiëntie ondanks koud weer!"
  AND Log als referentiepunt
```

---

### 5. 📊 Dagelijkse COP Boven Drempel

**ID**: `daily_cop_above_threshold` **Categorie**: Prestatiemonitoring **Wanneer waar**: Wanneer 24-uurs voortschrijdend gemiddelde COP drempel overschrijdt

#### Configuratie

```yaml
IF: Dagelijkse COP is boven/onder [threshold]
```

**Parameters**:
- `threshold` (1.0-8.0): Dagelijkse COP drempel
  - Standaard: 2.5
  - Aanbevolen: 3.0 voor goede dagelijkse prestaties

#### Slim Gedrag

**Data Beschikbaarheid Check**:
- **Retourneert `false` als onvoldoende data** (dailyCOP = 0)
- Vereist minimaal 10 datapunten (~5 minuten operatie)
- Dit voorkomt vals positieven bij opstarten

**Voortschrijdend Gemiddelde**:
- Berekent COP over laatste 24 uur
- Gewogen naar looptijd (idle periodes uitgesloten)
- Stabieler dan real-time COP

---

### 6. 📈 Maandelijkse COP Boven Drempel

**ID**: `monthly_cop_above_threshold` **Categorie**: Lange-Termijn Prestaties **Wanneer waar**: Wanneer 30-dagen voortschrijdend gemiddelde COP drempel overschrijdt

#### Configuratie

```yaml
IF: Maandelijkse COP is boven/onder [threshold]
```

**Parameters**:
- `threshold` (1.0-8.0): Maandelijkse COP drempel
  - Standaard: 3.0
  - Doel: > 3.5 voor uitstekende seizoensprestaties

#### Voorbeeld Flows

**Maandelijks Rapport**:
```
ELKE 1e dag van maand om 09:00:
IF: Maandelijkse COP boven 3.5
THEN: Stuur notificatie "Uitstekende maandelijkse efficiëntie: {{adlar_cop_monthly}}"
  AND Bereken geschatte kosten
  AND Vergelijk met vorige maanden
```

**Voorspellend Onderhoud**:
```
ELKE MAAND:
IF: Maandelijkse COP gedaald met > 10% vs vorige maand
THEN: Stuur alarm "Efficiëntie daalt"
  AND Aanbeveel filtercontrole
  AND Plan professionele inspectie
```

---

### 7. ✅ Temperatuurverschil

**ID**: `temperature_differential` **Categorie**: Systeemgezondheid

#### Configuratie

```yaml
IF: Temperatuurverschil is boven/onder [differential]°C
```

**Parameters**:
- `differential` (1-50°C): Temperatuurverschil drempel
  - Typisch: 5-10°C voor efficiënte operatie
  - Te laag (< 3°C): Slechte warmteoverdracht
  - Te hoog (> 15°C): Mogelijke debietproblemen

#### Voorbeeld Flows

**Warmteoverdracht Efficiëntie**:
```
IF: Temperatuurverschil onder 3°C
  AND Compressor draait
THEN: Stuur notificatie "Slechte warmteoverdracht gedetecteerd"
  AND Controleer waterdebiet
  AND Verifieer pompwerking
```

**Debiet Probleem Detectie**:
```
IF: Temperatuurverschil boven 15°C
  AND Waterdebiet onder 20 L/min
THEN: Stuur alarm "Mogelijke debietbeperking"
  AND Aanbeveel filtercontrole
```

---

## Acties

### 8. 🕐 Bereken Waarde van Tijdschema

**ID**: `calculate_time_based_value` **Categorie**: Tijdgebaseerde Automatisering **Doel**: Evalueer huidige tijd tegen dagelijkse schema's om outputwaarden te berekenen

#### Overzicht

De tijdschema calculator maakt **tijd-van-dag programmering** mogelijk voor geautomatiseerde temperatuurschema's, tijd-van-gebruik optimalisatie en dagelijkse routines.

#### Configuratie

```yaml
ACTION: Bereken waarde van tijdschema
  Tijdschema: 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  Retourneert: {{result_value}}
```

**Parameters**:
- `schedule` (tekst): Tijdschema definitiestring (komma of newline gescheiden)

**Retourneert**:
- `result_value` (nummer): Berekende outputwaarde gebaseerd op huidige tijd

#### Schema Formaat

**Syntax**: `UU:MM-UU:MM: output_waarde`

**Functies**:
- Ondersteunt **overnight bereiken** (bijv. `23:00-06:00` overspant middernacht)
- Maximum **30 tijdbereiken** per schema
- **Default fallback** ondersteuning (`default: waarde`)
- Komma of newline gescheiden invoer

#### Voorbeeld Flows

**Dagelijkse Temperatuur Programmering**:
```
ELKE 5 MINUTEN:
THEN: Bereken waarde van tijdschema
      Schema: 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  AND Stel doeltemperatuur in op {{result_value}}
```

**Tijd-van-Gebruik Optimalisatie**:
```
ELK UUR:
THEN: Bereken waarde van tijdschema
      Schema: 17:00-21:00: 2500, default: 4000
  AND Stel maximum vermogenslimiet in op {{result_value}}W
```

---

### 9. 🌡️ Ontvang Seizoensmodus

**ID**: `get_seasonal_mode` **Categorie**: Seizoensgebonden Automatisering **Doel**: Automatisch verwarming/koeling seizoen detecteren op basis van huidige datum

#### Overzicht

De seizoensmodus calculator biedt **automatische seizoensdetectie** afgestemd op de EN 14825 SCOP standaard. Perfect voor schakelen tussen winter en zomer schema's zonder handmatige interventie.

#### Configuratie

```yaml
ACTION: Ontvang seizoensmodus
  Retourneert 4 tokens:
    - {{mode}} - "heating" of "cooling"
    - {{is_heating_season}} - true/false
    - {{is_cooling_season}} - true/false
    - {{days_until_season_change}} - nummer
```

**Parameters**: Geen (gebruikt huidige datum)

**Retourneert**:
- `mode` (tekst): Huidige seizoensmodus ("heating" of "cooling")
- `is_heating_season` (boolean): True als 1 okt - 15 mei
- `is_cooling_season` (boolean): True als 16 mei - 30 sep
- `days_until_season_change` (nummer): Dagen tot volgend seizoen begint

#### Seizoen Definities

**Verwarmingsseizoen**: 1 oktober - 15 mei (227 dagen)
- Afgestemd op **EN 14825 SCOP standaard**
- Komt overeen met bestaande SCOP berekeningsperiode
- Typisch Europees verwarmingsseizoen

**Koelseizoen**: 16 mei - 30 september (138 dagen)
- Schouderseizoen + zomer
- Verminderde verwarmingsvraag periode

#### Voorbeeld Flows

**Automatisch Schema Schakelen**:
```
ELKE DAG om 00:00:
THEN: Ontvang seizoensmodus
  AND IF {{is_heating_season}} is true
    THEN: Schakel winterschema in (hoge temperaturen)
    ELSE: Schakel zomerschema in (lagere temperaturen)
```

**Seizoenswissel Notificatie**:
```
ELKE DAG om 09:00:
THEN: Ontvang seizoensmodus
  AND IF {{days_until_season_change}} < 7
    THEN: Stuur notificatie "Seizoen wisselt over {{days_until_season_change}} dagen"
```

---

### 10. 📊 Bereken Waarde van Curve

**ID**: `calculate_curve_value` **Categorie**: Dynamische Optimalisatie **Doel**: Bereken outputwaarden op basis van inputcondities met configureerbare curves

#### Overzicht

De curve calculator is een krachtige utility voor dynamische waardeberekeningen. Hoewel primair ontworpen voor **weersgecompenseerde verwarming** (buitentemperatuur → verwarming setpoint), is het veelzijdig genoeg voor elke input-output mapping scenario's.

#### Configuratie

```yaml
ACTION: Bereken waarde van curve
  Input Waarde: {{outdoor_temperature}}
  Curve Definitie: < 0 : 55, < 5 : 50, < 10 : 45, default : 35
  Retourneert: {{result_value}}
```

**Parameters**:
- `input_value` (nummer of expressie): De inputwaarde om te evalueren
- `curve` (tekst): Curve definitiestring (komma of newline gescheiden)

**Retourneert**:
- `result_value` (nummer): Berekende outputwaarde gebaseerd op curve

#### Curve Formaat

**Syntax**: `[operator] drempel : output_waarde`

**Ondersteunde Operators**:
- `>` - Groter dan
- `>=` - Groter dan of gelijk
- `<` - Kleiner dan
- `<=` - Kleiner dan of gelijk
- `==` - Gelijk aan
- `!=` - Niet gelijk aan
- `default` of `*` - Fallback waarde (komt altijd overeen, gebruik als laatste regel)

**Evaluatie Regels**:
1. Evalueert van **boven naar beneden**
2. Retourneert **eerste overeenkomende** conditie
3. Valt terug naar `default` als geen match (aanbevolen om altijd te includeren)
4. Maximum 50 invoeren per curve

#### Voorbeeld Flows

**Weersgecompenseerde Verwarming** (Primair Gebruik):
```
WHEN: Buitentemperatuur veranderd
THEN: Bereken waarde van curve
      Input: {{outdoor_temperature}}
      Curve: < -5 : 60, < 0 : 55, < 5 : 50, < 10 : 45, < 15 : 40, default : 35
  AND Stel doeltemperatuur in op {{result_value}}
```

**COP-Gebaseerde Dynamische Aanpassing**:
```
WHEN: COP veranderd
THEN: Bereken waarde van curve
      Input: {{adlar_cop}}
      Curve: < 2.0 : -5, < 2.5 : -3, >= 3.5 : +2, default : 0
  AND Pas doeltemperatuur aan met {{result_value}}°C
```

**Multi-Stage Verwarmingscurve**:
```
WHEN: Buitentemperatuur veranderd
THEN: Bereken waarde van curve
      Input: {{outdoor_temperature}}
      Curve:
        < -10 : 65
        < -5  : 60
        < 0   : 55
        < 5   : 50
        < 10  : 45
        < 15  : 40
        default : 35
  AND Stel verwarming setpoint in op {{result_value}}
```

#### Best Practices

**✅ DOE**:
- Voeg altijd `default : <waarde>` toe als laatste regel (voorkomt fouten)
- Gebruik newlines of komma's om regels te scheiden (beide ondersteund)
- Test je curve met verschillende inputs voor deployment
- Houd curves simpel (onder 20 invoeren aanbevolen)
- Documenteer je curve logica in flow beschrijving

**⚠️ DOE NIET**:
- Overschrijd 50 invoeren (harde limiet)
- Vergeet de default fallback (veroorzaakt fouten bij geen match)
- Mix verwarming/koeling logica in dezelfde curve (gebruik aparte flows)
- Negeer evaluatie volgorde (boven naar beneden is belangrijk!)

#### Foutmeldingen

| Foutmelding | Oorzaak | Oplossing |
|-------------|---------|-----------|
| `"Input value must be a valid number"` | Ongeldige input tag of null waarde | Controleer je input token/variabele |
| `"No matching curve condition found"` | Geen conditie matched en geen default | Voeg `default : <waarde>` toe als laatste regel |
| `"Invalid curve syntax at line N"` | Misvormde conditie | Check formaat: `operator drempel : waarde` |
| `"Curve exceeds maximum allowed entries (50)"` | Te veel regels in curve | Vereenvoudig curve of splits in meerdere flows |

---

## Modbus-modellen: Aurora I/II en Aurora III

De app heeft per model een eigen Modbus-driver. Veel flowkaarten bestaan **per driver één keer** met dezelfde titel: in de Flow-editor ziet u de kaarten van de driver van het gekozen apparaat. Een flow die voor een Aurora I/II-apparaat is gemaakt, werkt daarom niet voor een Aurora III-apparaat; bouw hem opnieuw op met de kaart van het Aurora III-apparaat.

Kaart 11 tot en met 15 hieronder zijn **alleen voor Aurora III**. Kaart 16 werkt bij Aurora I/II en Aurora III.

### 11. 🔥 Geforceerde Bijverwarming Schakelen (Aurora III)

**ID**: `set_backup_heater` **Type**: Actie

```yaml
THEN: Geforceerde bijverwarming [aan/uit] schakelen
```

**Parameters**:

- `state` (aan/uit): forceert de elektrische bijverwarming of geeft deze weer vrij

### 12. 🚿 Tapwaterfunctie Schakelen (Aurora III)

**ID**: `set_dhw_function` **Type**: Actie

```yaml
THEN: Tapwaterfunctie [aan/uit] schakelen
```

**Parameters**:

- `state` (aan/uit): schakelt de tapwaterverwarming aan of uit

### 13. 🤫 Stille Modus Instellen (Aurora III)

**ID**: `set_silent_mode` **Type**: Actie

```yaml
THEN: Stille modus instellen op [Uit/Niveau 1/Niveau 2]
```

**Parameters**:

- `level` (Uit, Niveau 1, Niveau 2): niveau van de stille modus. Niveau 2 is alleen beschikbaar op R290-warmtepompen.

### 14. 🚿 Tapwater Wordt Verwarmd (Aurora III)

**ID**: `dhw_heating_active` **Type**: Voorwaarde

```yaml
IF: Tapwater wordt wel/niet verwarmd
```

### 15. 🤫 Stille Modus Is (Aurora III)

**ID**: `silent_mode_is` **Type**: Voorwaarde

```yaml
IF: Stille modus is (niet) [Uit/Niveau 1/Niveau 2]
```

#### Voorbeeldflow

**Stil 's nachts**:

```text
WHEN: Het is 22:00
THEN: Stille modus instellen op Niveau 1
WHEN: Het is 07:00
THEN: Stille modus instellen op Uit
```

---

### 16. 🛢️ Olieretour (Aurora I/II en Aurora III)

**ID**: `oil_return_started`, `oil_return_stopped` **Type**: Trigger

**ID**: `oil_return_active_modbus`, `oil_return_active_aurora3` **Type**: Voorwaarde

Af en toe voert de warmtepomp olie terug naar de compressor. Hij kan dan hard draaien zonder dat het huis om warmte vraagt. Met deze kaarten reageert een Flow daarop.

```yaml
WHEN: Olieretour is gestart
WHEN: Olieretour is gestopt
IF: Olieretour is wel/niet bezig
```

#### Voorbeeldflow

**Ventilatoren uit tijdens een olieretour**:

```text
WHEN: Olieretour is gestart
THEN: Zet de ventilatoren uit
WHEN: Olieretour is gestopt
THEN: Zet de ventilatoren aan
```

Na een herstart van de app of een onderbreking van meer dan een minuut wordt de sensor bijgewerkt zonder deze Flows te starten. Stopt een olieretour in de tussentijd, dan start *Olieretour is gestopt* dus niet.

---

## Probleemoplossingsgids

### Algemene Problemen

**Flow cards niet zichtbaar in Homey app**:
1. Kijk in de [Flow-kaartcatalogus](FLOW_CARDS_CATALOG.nl.md) of de kaart bij jouw driver hoort.
2. Herstart Homey app
3. Check flow card instellingen: Apparaatinstellingen → Flow Card Control
4. Verzeker dat relevante capability data heeft (niet null)

**Triggers vuren maar flows voeren niet uit**:
1. Controleer flow is ingeschakeld (niet gepauzeerd)
2. Verifieer flow logica condities
3. Check Homey's flow uitvoerings logs
4. Test met simpele flow eerst (alleen notificatie)

**Voorwaarden retourneren altijd false**:
1. Controleer capability heeft geldige data (niet null/0)
2. Verifieer apparaat is operationeel (niet offline)
3. Check specifieke voorwaarde vereisten (bijv. compressor draait voor COP)
4. Schakel debug modus in en controleer logs

### Metingen en meldingen controleren

Controleer bij je warmtepomp in Homey of de meting die je in de Flow gebruikt wordt bijgewerkt. Op het lokale dashboard kun je onder **Live** bijvoorbeeld het vermogen en de beschikbare COP-waarden bekijken. Test de meldingsactie los van de trigger als je wilt weten of Homey het bericht kan sturen.

---

## Best Practices

### Flow Ontwerp

**1. Gebruik Gepaste Granulariteit**:
- Real-time COP: Voor directe alarmen
- Dagelijkse COP: Voor dagelijkse rapporten
- Maandelijkse COP: Voor trendanalyse

**2. Combineer Voorwaarden**:
```
IF: COP onder 2.0
  AND Vermogen boven 3000W
  AND Draait > 15 minuten
THEN: Onderzoek (niet normaal om lage COP met hoog vermogen te hebben)
```

**3. Voeg Hysterese toe in Flows**:
```
WHEN: Vermogensdrempel overschreden
THEN: Wacht 5 minuten
  AND IF nog steeds boven drempel
    THEN Neem actie
```

**4. Log voor Analyse**:
```
WHEN: Elke efficiëntie trigger
THEN: Log naar Insights met alle relevante data
  - Timestamp
  - COP waarde
  - Buitentemperatuur
  - Vermogensverbruik
```

### Notificatie Beheer

**Voorkom Spam**:
- Gebruik rate limiting (ingebouwd voor vermogen/storing triggers)
- Voeg tijdgebaseerde condities toe (niet tussen 22:00-08:00)
- Combineer meerdere checks voor notificeren

**Kies wanneer je een melding krijgt**

Laat een melding meteen sturen voor een storingscode die je direct wilt zien. Neem waarden zoals het dagelijkse verbruik of de gemiddelde COP desgewenst op in een overzicht.

---
