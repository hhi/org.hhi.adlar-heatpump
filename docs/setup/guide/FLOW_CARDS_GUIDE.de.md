# Homey Flows für Ihre Wärmepumpe

Mit Homey Flows können Sie sich benachrichtigen lassen, wenn Ihre Wärmepumpe eine Störung meldet oder einen festgelegten Gesamtverbrauch erreicht. Sie können auch Messwerte als Bedingung verwenden und zum Beispiel prüfen, ob die Effizienz (COP) über einem selbst gewählten Wert liegt.

## Übersicht

- **Wenn** bestimmt, wann der Flow startet. Das kann etwa eine Störungsmeldung sein oder das Überschreiten einer festgelegten Leistungsgrenze.
- **Und** bestimmt, ob der Flow weiterläuft. Prüfen Sie zum Beispiel den täglichen oder monatlichen COP-Mittelwert oder die Temperaturdifferenz zwischen Vor- und Rücklauf.
- **Dann** bestimmt die Aktion. Lassen Sie Homey etwa eine Benachrichtigung senden. Die App bietet auch Karten, die Werte aus einem Zeitplan oder einer Kurve berechnen.

Probieren Sie **Wenn → Störung erkannt** bei Ihrer Wärmepumpe und **Dann → Benachrichtigung senden** in Homey aus. Fügen Sie den Störungscode zur Benachrichtigung hinzu, damit Sie sehen, was die Wärmepumpe gemeldet hat.

Der [Flow-Kartenkatalog](FLOW_CARDS_CATALOG.de.md) zeigt die Karten für Ihren Treiber. Das [Nachschlagewerk](FLOW_CARDS_REFERENCE.de.md) beschreibt die Eingabefelder und Tags jeder Karte. Informationen zu adaptiver Regelung, Energiepreisen und Wetterdaten finden Sie in der [Anleitung für erweiterte Flow-Karten](../advanced-control/ADVANCED_FLOWCARDS_GUIDE.de.md).

## Trigger

### 1. Störung erkannt

Mit dieser **Wenn**-Karte erhalten Sie eine Meldung zu einer bestimmten Störung. Übernehmen Sie den Code vom Display oder aus den Störungsinformationen der Wärmepumpe.

| Treiber | Einzugebender Code |
| --- | --- |
| Aurora I/II über Tuya | Eine Zahl zwischen 1 und 100. |
| Aurora I/II über Modbus | Den Code als Text, zum Beispiel `F1.1`. |
| Aurora III über Modbus | Den Code als Text, zum Beispiel `E03`. |

1. Wählen Sie unter **Wenn** die Wärmepumpe und **Störung erkannt**. Geben Sie den Code ein, den Sie überwachen möchten.
2. Wählen Sie unter **Dann** **Benachrichtigung senden**. Fügen Sie die Tags für Störungscode und Störungsbeschreibung in die Nachricht ein.
3. Testen Sie die Aktion mit einer Beispielnachricht und prüfen Sie, ob sie ankommt.

---

### 2. Leistungs-Schwellenwert überschritten

Mit dieser **Wenn**-Karte erhalten Sie eine Meldung, sobald die gemessene Leistungsaufnahme Ihrer Wärmepumpe einen Grenzwert überschreitet. Geben Sie den Schwellenwert in der Karte ein. Der Bereich beträgt 100 bis 10.000 W in Schritten von 100 W.

Wählen Sie zum Beispiel **Wenn → Leistungsaufnahme überschritt 3500 W** und **Dann → Benachrichtigung senden**. Verwenden Sie den Tag **Aktuelle Leistungsaufnahme**. Bei mehreren Flows mit unterschiedlichen Schwellenwerten wird jeder Schwellenwert separat verfolgt.

Der Schwellenwert kann erneut auslösen, wenn die Leistung zunächst um mehr als 5 % unter ihn fällt und seit der letzten Meldung mindestens fünf Minuten vergangen sind. Bei 3500 W muss die Leistung zuvor unter 3325 W fallen.

---

### 3. Gesamtverbrauchs-Meilenstein erreicht

Verwenden Sie diese **Wenn**-Karte für einen Meilenstein beim gesamten Energieverbrauch. Der Zähler läuft über den Monatswechsel hinweg weiter. Wählen Sie einen Wert zwischen 100 und 50.000 kWh in Schritten von 100 kWh.

Wählen Sie zum Beispiel **Wenn → Gesamtverbrauch erreichte 300 kWh**. Fügen Sie unter **Und** eine Logik-Karte hinzu, die prüft, ob **Meilenstein-Wert** genau 300 ist. Senden Sie unter **Dann** eine Benachrichtigung mit dem Tag **Gesamtverbrauch**. So wählen Sie den gewünschten Meilenstein aus, wenn mehrere Schritte gleichzeitig erreicht werden.

Die App merkt sich, welche Meilensteine sie schon gemeldet hat. Liegt bereits ein Gesamtverbrauch vor, kann die App frühere Meilensteine melden.

---

## Bedingungen

### 4. 🎯 COP-Effizienzprüfung

**ID**: `cop_efficiency_check` **Kategorie**: Leistungsüberwachung **Wann es wahr ist**: Wenn aktueller COP den Schwellenwert überschreitet UND Kompressor läuft

#### Konfiguration

```yaml
WENN: COP-Effizienz ist über/unter [threshold]
```

**Parameter**:
- `threshold` (1.0-8.0): COP-Schwellenwert
  - Standard: 2.0
  - Typischer Bereich: 2.5-4.5 für Wärmepumpen
  - Ausgezeichnet: > 4.0, Gut: 3.0-4.0, Schlecht: < 2.5

#### Intelligentes Verhalten

**Kompressorzustandsprüfung**:
- **Gibt `false` zurück, wenn Kompressor im Leerlauf** (auch wenn COP > Schwelle)
- Warum? COP=0 im Leerlauf ist technisch korrekt, aber irreführend in Flows
- Verhindert Fehlalarme in "WENN COP < 2.0" Flows

**Echtzeit-Überwachung**:
- Verwendet die aktuelle `adlar_cop` Capability (alle 30 Sekunden aktualisiert)
- Spiegelt momentane Effizienz wider, keine Durchschnittswerte

#### Beispiel-Flows

**Effizienz-Alarm**:
```
WENN: COP-Effizienz ist unter 2.5
  UND Gerät ist an
DANN: Benachrichtigung senden "Niedrige Effizienz: COP {{adlar_cop}}"
  UND Auf Probleme prüfen
```

**Optimierungs-Trigger**:
```
WENN: COP-Effizienz ist über 4.0
  UND Außentemperatur < 0°C
DANN: Benachrichtigung senden "Ausgezeichnete Effizienz trotz Kälte!"
  UND Als Referenzpunkt protokollieren
```

---

### 5. 📊 Tages-COP über Schwelle

**ID**: `daily_cop_above_threshold` **Kategorie**: Leistungsüberwachung **Wann es wahr ist**: Wenn der rollierende 24-Stunden-Durchschnitts-COP den Schwellenwert überschreitet

#### Konfiguration

```yaml
WENN: Tages-COP ist über/unter [threshold]
```

**Parameter**:
- `threshold` (1.0-8.0): Tages-COP-Schwelle
  - Standard: 2.5
  - Empfohlen: 3.0 für gute Tagesleistung

#### Intelligentes Verhalten

**Datenverfügbarkeitsprüfung**:
- **Gibt `false` zurück, wenn unzureichende Daten vorhanden** (dailyCOP = 0)
- Erfordert mindestens 10 Datenpunkte (~5 Minuten Betrieb)
- Verhindert Fehlalarme beim Start

**Gleitender Durchschnitt**:
- Berechnet COP über die letzten 24 Stunden
- Gewichtet nach Laufzeit (Leerlaufzeiten ausgeschlossen)
- Stabiler als Echtzeit-COP

---

### 6. 📈 Monats-COP über Schwelle

**ID**: `monthly_cop_above_threshold` **Kategorie**: Langzeitleistung **Wann es wahr ist**: Wenn der rollierende 30-Tage-Durchschnitts-COP den Schwellenwert überschreitet

#### Konfiguration

```yaml
WENN: Monats-COP ist über/unter [threshold]
```

**Parameter**:
- `threshold` (1.0-8.0): Monats-COP-Schwelle
  - Standard: 3.0
  - Ziel: > 3.5 für ausgezeichnete saisonale Leistung

#### Beispiel-Flows

**Monatlicher Bericht**:
```
JEDEN 1. Tag des Monats um 09:00:
WENN: Monats-COP über 3.5
DANN: Benachrichtigung senden "Ausgezeichnete monatliche Effizienz: {{adlar_cop_monthly}}"
  UND Geschätzte Kosten berechnen
  UND Mit vorherigen Monaten vergleichen
```

**Vorausschauende Wartung**:
```
JEDEN MONAT:
WENN: Monats-COP um > 10% gegenüber dem Vormonat gesunken
DANN: Alarm senden "Effizienz sinkt"
  UND Filterprüfung empfehlen
  UND Professionelle Inspektion planen
```

---

### 7. ✅ Temperaturdifferenz

**ID**: `temperature_differential` **Kategorie**: Systemzustand

#### Konfiguration

```yaml
WENN: Temperaturdifferenz ist über/unter [differential]°C
```

**Parameter**:
- `differential` (1-50°C): Temperaturdifferenzschwelle
  - Typisch: 5-10°C für effizienten Betrieb
  - Zu niedrig (< 3°C): Schlechte Wärmeübertragung
  - Zu hoch (> 15°C): Mögliche Durchflussprobleme

#### Beispiel-Flows

**Wärmeübertragungs-Effizienz**:
```
WENN: Temperaturdifferenz unter 3°C
  UND Kompressor läuft
DANN: Benachrichtigung senden "Schlechte Wärmeübertragung erkannt"
  UND Wasserdurchfluss prüfen
  UND Pumpenfunktion verifizieren
```

**Durchflussproblem-Erkennung**:
```
WENN: Temperaturdifferenz über 15°C
  UND Wasserdurchfluss unter 20 L/min
DANN: Alarm senden "Mögliche Durchflussbeschränkung"
  UND Filterprüfung empfehlen
```

---

## Aktionen

### 8. 🕐 Wert aus Zeitplan berechnen

**ID**: `calculate_time_based_value` **Kategorie**: Zeitbasierte Automatisierung **Zweck**: Aktuelle Zeit gegen Tagespläne auswerten, um Ausgabewerte zu berechnen

#### Übersicht

Der Zeitplan-Rechner ermöglicht **Zeit-des-Tages-Programmierung** für automatisierte Temperaturschemata, Zeit-der-Nutzung-Optimierung und tägliche Routinen.

#### Konfiguration

```yaml
AKTION: Wert aus Zeitplan berechnen
  Zeitplan: 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  Rückgabe: {{result_value}}
```

**Parameter**:

- `schedule` (text): Zeitplan-Definitionsstring (Komma oder Zeilenumbruch getrennt)

**Rückgabe**:

- `result_value` (number): Berechneter Ausgabewert basierend auf aktueller Zeit

#### Zeitplan-Format

**Syntax**: `HH:MM-HH:MM: ausgabe_wert`

**Funktionen**:
- Unterstützt **Übernacht-Bereiche** (z.B. `23:00-06:00` überspannt Mitternacht)
- Maximum **30 Zeitbereiche** pro Zeitplan
- **Standard-Fallback**-Unterstützung (`default: wert`)
- Komma- oder Zeilenumbruch-getrennte Eingaben

#### Beispiel-Flows

**Tägliche Temperaturprogrammierung**:
```
ALLE 5 MINUTEN:
DANN: Wert aus Zeitplan berechnen
      Zeitplan: 06:00-09:00: 22, 09:00-17:00: 19, 17:00-23:00: 21, 23:00-06:00: 18
  UND Zieltemperatur auf {{result_value}} setzen
```

**Zeit-der-Nutzung-Optimierung**:
```
JEDEN STUNDE:
DANN: Wert aus Zeitplan berechnen
      Zeitplan: 17:00-21:00: 2500, default: 4000
  UND Maximales Leistungslimit auf {{result_value}}W setzen
```

---

### 9. 🌡️ Saisonmodus abrufen

**ID**: `get_seasonal_mode` **Kategorie**: Saisonale Automatisierung **Zweck**: Automatische Erkennung der Heiz-/Kühlsaison basierend auf aktuellem Datum

#### Übersicht

Der Saisonmodus-Rechner bietet **automatische Saisondetektion** abgestimmt auf den EN 14825 SCOP Standard. Perfekt für das Umschalten zwischen Winter- und Sommerzeitplänen ohne manuelle Eingriffe.

#### Konfiguration

```yaml
AKTION: Saisonmodus abrufen
  Rückgabe 4 Tokens:
    - {{mode}} - "heating" oder "cooling"
    - {{is_heating_season}} - true/false
    - {{is_cooling_season}} - true/false
    - {{days_until_season_change}} - Zahl
```

**Parameter**: Keine (verwendet aktuelles Datum)

**Rückgabe**:
- `mode` (string): Aktueller Saisonmodus ("heating" oder "cooling")
- `is_heating_season` (boolean): True wenn 1. Okt - 15. Mai
- `is_cooling_season` (boolean): True wenn 16. Mai - 30. Sep
- `days_until_season_change` (number): Tage bis zur nächsten Saison

#### Saison-Definitionen

**Heizsaison**: 1. Oktober - 15. Mai (227 Tage)
- Ausgerichtet am **EN 14825 SCOP Standard**
- Entspricht dem bestehenden SCOP-Berechnungszeitraum
- Typische europäische Heizsaison

**Kühlsaison**: 16. Mai - 30. September (138 Tage)
- Übergangszeit + Sommer
- Zeitraum mit reduziertem Heizbedarf

#### Beispiel-Flows

**Automatische Zeitplanumschaltung**:
```
JEDEN TAG um 00:00:
DANN: Saisonmodus abrufen
  UND WENN {{is_heating_season}} wahr ist
    DANN: Winterzeitplan aktivieren (hohe Temperaturen)
    SONST: Sommerzeitplan aktivieren (niedrigere Temperaturen)
```

**Saisonwechsel-Benachrichtigung**:
```
JEDEN TAG um 09:00:
DANN: Saisonmodus abrufen
  UND WENN {{days_until_season_change}} < 7
    DANN: Benachrichtigung senden "Saison wechselt in {{days_until_season_change}} Tagen"
```

---

### 10. 📊 Wert aus Kurve berechnen

**ID**: `calculate_curve_value` **Kategorie**: Dynamische Optimierung **Zweck**: Ausgabewerte basierend auf Eingabebedingungen mit konfigurierbaren Kurven berechnen

#### Übersicht

Der Kurvenrechner ist ein leistungsstarkes Werkzeug für dynamische Wertberechnungen. Primär für **witterungsgeführte Heizung** (Außentemperatur → Heizungssollwert) konzipiert, ist er vielseitig genug für jedes Eingabe-Ausgabe-Mapping-Szenario.

#### Konfiguration

```yaml
AKTION: Wert aus Kurve berechnen
  Eingabewert: {{outdoor_temperature}}
  Kurvendefinition: < 0 : 55, < 5 : 50, < 10 : 45, default : 35
  Rückgabe: {{result_value}}
```

**Parameter**:

- `input_value` (Zahl oder Ausdruck): Der zu bewertende Eingabewert
- `curve` (text): Kurvendefinitionsstring (Komma oder Zeilenumbruch getrennt)

**Rückgabe**:

- `result_value` (number): Berechneter Ausgabewert basierend auf Kurve

#### Kurvenformat

**Syntax**: `[operator] schwelle : ausgabe_wert`

**Unterstützte Operatoren**:

- `>` - Größer als
- `>=` - Größer oder gleich
- `<` - Kleiner als
- `<=` - Kleiner oder gleich
- `==` - Gleich
- `!=` - Ungleich
- `default` oder `*` - Fallback-Wert (immer passend, als letzte Zeile verwenden)

**Auswertungsregeln**:
1. Wird **von oben nach unten** ausgewertet
2. Gibt die **erste passende** Bedingung zurück
3. Fällt auf `default` zurück, wenn keine Übereinstimmung (empfohlen immer anzugeben)
4. Maximum 50 Einträge pro Kurve

#### Beispiel-Flows

**Witterungsgeführte Heizung** (Hauptanwendungsfall):
```
WENN: Außentemperatur geändert
DANN: Wert aus Kurve berechnen
      Eingabe: {{outdoor_temperature}}
      Kurve: < -5 : 60, < 0 : 55, < 5 : 50, < 10 : 45, < 15 : 40, default : 35
  UND Zieltemperatur auf {{result_value}} setzen
```

**COP-basierte dynamische Anpassung**:
```
WENN: COP geändert
DANN: Wert aus Kurve berechnen
      Eingabe: {{adlar_cop}}
      Kurve: < 2.0 : -5, < 2.5 : -3, >= 3.5 : +2, default : 0
  UND Zieltemperatur um {{result_value}}°C anpassen
```

**Mehrstufige Heizkurve**:
```
WENN: Außentemperatur geändert
DANN: Wert aus Kurve berechnen
      Eingabe: {{outdoor_temperature}}
      Kurve:
        < -10 : 65
        < -5  : 60
        < 0   : 55
        < 5   : 50
        < 10  : 45
        < 15  : 40
        default : 35
  UND Heizungs-Sollwert auf {{result_value}} setzen
```

#### Best Practices

**✅ TUN**:
- Immer `default : <wert>` als letzte Zeile hinzufügen (verhindert Fehler)
- Zeilenumbrüche oder Kommas zur Trennung von Regeln verwenden
- Kurve mit verschiedenen Eingaben testen vor dem Einsatz
- Kurven einfach halten (unter 20 Einträge empfohlen)
- Kurvenlogik in der Flow-Beschreibung dokumentieren

**⚠️ NICHT TUN**:
- 50 Einträge überschreiten (harte Grenze)
- Standard-Fallback vergessen (verursacht Fehler bei keiner Übereinstimmung)
- Heiz-/Kühllogik in derselben Kurve mischen (separate Flows verwenden)
- Auswertungsreihenfolge ignorieren (oben nach unten ist wichtig!)

#### Fehlermeldungen

| Fehlermeldung | Ursache | Lösung |
|---------------|---------|--------|
| `"Input value must be a valid number"` | Ungültiger Eingabe-Tag oder Null-Wert | Eingabe-Token/Variable prüfen |
| `"No matching curve condition found"` | Keine Bedingung passte und kein Standard | `default : <wert>` als letzte Zeile hinzufügen |
| `"Invalid curve syntax at line N"` | Fehlerhafte Bedingung | Format prüfen: `operator schwelle : wert` |
| `"Curve exceeds maximum allowed entries (50)"` | Zu viele Zeilen in der Kurve | Kurve vereinfachen oder in mehrere Flows aufteilen |

---

## Modbus-Modelle: Aurora I/II und Aurora III

Die App hat für jedes Modell einen eigenen Modbus-Treiber. Viele Flow-Karten gibt es **einmal pro Treiber** mit demselben Titel: Im Flow-Editor sehen Sie die Karten des Treibers des gewählten Geräts. Ein Flow, der für ein Aurora I/II-Gerät erstellt wurde, funktioniert daher nicht für ein Aurora III-Gerät; erstellen Sie ihn mit der Karte des Aurora III-Geräts neu.

Die Karten 11 bis 15 gibt es **nur für Aurora III**. Karte 16 funktioniert bei Aurora I/II und Aurora III.

### 11. 🔥 Erzwungene Zusatzheizung Schalten (Aurora III)

**ID**: `set_backup_heater` **Typ**: Aktion

```yaml
THEN: Erzwungene Zusatzheizung [ein/aus] schalten
```

**Parameter**:

- `state` (ein/aus): erzwingt die elektrische Zusatzheizung oder gibt sie wieder frei

### 12. 🚿 Warmwasserfunktion Schalten (Aurora III)

**ID**: `set_dhw_function` **Typ**: Aktion

```yaml
THEN: Warmwasserfunktion [ein/aus] schalten
```

**Parameter**:

- `state` (ein/aus): schaltet die Warmwasserbereitung ein oder aus

### 13. 🤫 Leisemodus Einstellen (Aurora III)

**ID**: `set_silent_mode` **Typ**: Aktion

```yaml
THEN: Leisemodus einstellen auf [Aus/Stufe 1/Stufe 2]
```

**Parameter**:

- `level` (Aus, Stufe 1, Stufe 2): Stufe des Leisemodus. Stufe 2 ist nur bei R290-Wärmepumpen verfügbar.

### 14. 🚿 Warmwasser Wird Bereitet (Aurora III)

**ID**: `dhw_heating_active` **Typ**: Bedingung

```yaml
IF: Warmwasser wird (nicht) bereitet
```

### 15. 🤫 Leisemodus Ist (Aurora III)

**ID**: `silent_mode_is` **Typ**: Bedingung

```yaml
IF: Leisemodus ist (nicht) [Aus/Stufe 1/Stufe 2]
```

#### Beispiel-Flow

**Nachts leise**:

```text
WHEN: Es ist 22:00
THEN: Leisemodus einstellen auf Stufe 1
WHEN: Es ist 07:00
THEN: Leisemodus einstellen auf Aus
```

---

### 16. 🛢️ Ölrückführung (Aurora I/II und Aurora III)

**ID**: `oil_return_started`, `oil_return_stopped` **Typ**: Trigger

**ID**: `oil_return_active_modbus`, `oil_return_active_aurora3` **Typ**: Bedingung

Von Zeit zu Zeit führt die Wärmepumpe Öl zum Kompressor zurück. Sie kann dann stark arbeiten, ohne dass das Haus Wärme anfordert. Mit diesen Karten reagiert ein Flow darauf.

```yaml
WHEN: Ölrückführung gestartet
WHEN: Ölrückführung beendet
IF: Ölrückführung ist (nicht) aktiv
```

#### Beispiel-Flow

**Ventilatoren während einer Ölrückführung aus**:

```text
WHEN: Ölrückführung gestartet
THEN: Ventilatoren ausschalten
WHEN: Ölrückführung beendet
THEN: Ventilatoren einschalten
```

Nach einem Neustart der App oder einer Unterbrechung von mehr als einer Minute wird der Sensor aktualisiert, ohne diese Flows zu starten. Endet eine Ölrückführung in der Zwischenzeit, startet *Ölrückführung beendet* also nicht.

---

## Fehlerbehebungsleitfaden

### Allgemeine Probleme

**Flow-Karten nicht sichtbar in Homey App**:
1. Prüfen Sie im [Flow-Kartenkatalog](FLOW_CARDS_CATALOG.de.md), ob die Karte zu Ihrem Treiber gehört.
2. Homey App neu starten
3. Flow-Karten-Einstellungen prüfen: Geräteeinstellungen → Flow-Karten-Steuerung
4. Sicherstellen, dass relevante Capability Daten hat (nicht null)

**Trigger löst aus, aber Flows werden nicht ausgeführt**:
1. Prüfen, ob Flow aktiviert ist (nicht pausiert)
2. Flow-Logikbedingungen verifizieren
3. Homeys Flow-Ausführungsprotokolle prüfen
4. Mit einfachem Flow zuerst testen (nur Benachrichtigung)

**Bedingungen geben immer false zurück**:
1. Prüfen, ob Capability gültige Daten hat (nicht null/0)
2. Verifizieren, dass Gerät betriebsbereit ist (nicht offline)
3. Spezifische Bedingungsanforderungen prüfen (z.B. Kompressor läuft für COP)
4. Debug-Modus aktivieren und Protokolle prüfen

### Messwerte und Benachrichtigungen prüfen

Öffnen Sie die Wärmepumpe in Homey und prüfen Sie, ob sich der Messwert für Ihren Flow aktualisiert. Im lokalen Dashboard sehen Sie unter **Live** zum Beispiel die Leistung und die verfügbaren COP-Werte. Testen Sie die Benachrichtigungsaktion einzeln, um zu prüfen, ob Homey die Nachricht senden kann.

---

## Best Practices

### Flow-Design

**1. Angemessene Granularität verwenden**:
- Echtzeit-COP: Für sofortige Warnungen
- Tages-COP: Für Tagesberichte
- Monats-COP: Für Trendanalyse

**2. Bedingungen kombinieren**:
```
WENN: COP unter 2.0
  UND Leistung über 3000W
  UND Läuft seit > 15 Minuten
DANN: Untersuchen (nicht normal, niedrigen COP mit hoher Leistung zu haben)
```

**3. Hysterese in Flows hinzufügen**:
```
WENN: Leistungsschwelle überschritten
DANN: 5 Minuten warten
  UND WENN noch über Schwelle
    DANN Maßnahme ergreifen
```

**4. Für Analyse protokollieren**:
```
WENN: Jeder Effizienz-Trigger
DANN: In Insights mit allen relevanten Daten protokollieren
  - Zeitstempel
  - COP-Wert
  - Außentemperatur
  - Leistungsaufnahme
```

### Benachrichtigungsverwaltung

**Spam verhindern**:
- Ratenbegrenzung verwenden (eingebaut für Leistungs-/Störungstrigger)
- Zeitbasierte Bedingungen hinzufügen (nicht zwischen 22:00-08:00)
- Mehrere Prüfungen vor dem Benachrichtigen kombinieren

**Zeitpunkt für Benachrichtigungen wählen**

Lassen Sie sich sofort über Störungscodes benachrichtigen, die Sie direkt sehen möchten. Werte wie Tagesverbrauch oder durchschnittlichen COP können Sie in einer Übersicht sammeln.
