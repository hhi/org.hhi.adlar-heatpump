# Katalog der Geräteeinstellungen

[Nederlands](SETTINGS_CATALOG.nl.md) · [English](SETTINGS_CATALOG.en.md) · **Deutsch** · [Français](SETTINGS_CATALOG.fr.md)

[Benutzerhandbücher](../../README.de.md) · [Konfigurationshandbuch](../advanced-settings/CONFIGURATION_GUIDE.de.md)

Öffnen Sie in Homey **Geräte**, wählen Sie Ihre Wärmepumpe und klicken Sie auf das Zahnrad. Wählen Sie unten Ihren Treiber und öffnen Sie das gesuchte Thema. In der zweiten Spalte stehen die sichtbaren Einstellungen. Die Screenshots folgen der Reihenfolge beim Scrollen in Homey.

- [Aurora I und II über Tuya](#aurora-i-und-ii-über-tuya)
- [Aurora I und II über Modbus](#aurora-i-und-ii-über-modbus)
- [Aurora III über Modbus](#aurora-iii-über-modbus)

Die Screenshots zeigen die niederländische Homey-Oberfläche. Lokale Adressen, Standortdaten, die Geräte-ID und der lokale Schlüssel sind unkenntlich gemacht. Die Aufnahmen stammen vom 29. November 2026.

## Aurora I und II über Tuya

### Gerät, Verbindung und Messwerte

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Gerät in Homey](settings-catalog/images/tuya/01-instellingen.jpg) | Name, Symbol, Statusanzeige, Schnellaktion und Zone. |
| [Tuya-Verbindung](settings-catalog/images/tuya/02-instellingen.jpg) | Geräte-ID, lokaler Schlüssel, lokale IP-Adresse und Protokollversion. |
| [Dashboard-Adresse und COP-Methode](settings-catalog/images/tuya/03-instellingen.jpg) | Adresse und Port für Live-Monitoring, COP-Berechnung, Berechnungsmethode und Ausreißererkennung. |
| [COP-Grenzen und Gerätebedienung](settings-catalog/images/tuya/04-instellingen.jpg) | Gültiger COP-Bereich, Heizkurvenbedienung, interne Leistungsmessung und Schieberegler. |
| [Flow-Alarme für Messwerte](settings-catalog/images/tuya/05-instellingen.jpg) | Alarmbehandlung für Temperatur, Spannung, Strom, Leistung und Impulsschritte. |
| [Flow-Alarme für Status und COP](settings-catalog/images/tuya/06-instellingen.jpg) | Statusänderungen, COP- und SCOP-Alarme, Expertenkarten und Verbindungsdiagnose. |

### Regelung, Gebäude und Wetter

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Adaptive Regelung einschalten](settings-catalog/images/tuya/07-instellingen.jpg) | Regelmodus sowie untere und obere Grenze der empfohlenen Wassertemperatur. |
| [App-Heizkurve und positionelle Regelung](settings-catalog/images/tuya/08-instellingen.jpg) | Heizkurve übernehmen, Wassertemperaturen bei −15 °C und +15 °C Außentemperatur und Beginn der manuellen Feinabstimmung. |
| [Klassische Regelung abstimmen](settings-catalog/images/tuya/09-instellingen.jpg) | Verstärkungen Kp und Ki, Totzone und Schalter für Coast. |
| [Coast und Gewichtung](settings-catalog/images/tuya/10-instellingen.jpg) | Startschwelle, Temperaturabsenkung und Anteil von Coast an der Empfehlung. Erste Gewichtungen für Komfort und Effizienz. |
| [Regelziele und Lernen des Gebäudemodells](settings-catalog/images/tuya/11-instellingen.jpg) | Gewichtung von Effizienz, Kosten und Gebäudemodell. Schalter und Vergessensfaktor für das Lernen. |
| [Gebäudetyp und Wärmeabgabe](settings-catalog/images/tuya/12-instellingen.jpg) | Gebäudetyp, Wärmeabgabesystem, Pufferspeicher, Rücksetzen des Gebäudemodells und dynamische interne Wärmegewinne. |
| [Gebäudeeinblicke und Wettervorhersage](settings-catalog/images/tuya/13-instellingen.jpg) | Gebäudeeinblicke einschalten, Mindestzuverlässigkeit sowie Wettervorhersage und Standort einstellen. |

### Energiepreise, Optimierung und Diagnose

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Standort und Bestandteile des Energiepreises](settings-catalog/images/tuya/14-instellingen.jpg) | Koordinaten, Preisoptimierung, Berechnungsmodus, Beschaffungsaufschlag und Energiesteuer. |
| [Mehrwertsteuer und Preisschwellen](settings-catalog/images/tuya/15-instellingen.jpg) | Mehrwertsteuersatz, Schwellenmodus und die drei niedrigsten Preisschwellen. |
| [Vorheizen und Preisblöcke](settings-catalog/images/tuya/16-instellingen.jpg) | Schwelle für hohe Preise, maximale Anhebung beim Vorheizen, Tageskostenwarnung und Dauer der Preisblöcke. |
| [Preistrend und COP-Ziele](settings-catalog/images/tuya/17-instellingen.jpg) | Zeitfenster für den Preistrend, COP-Optimierung einschalten, Mindest-COP, Ziel-COP und Strategie. |
| [Windkorrektur und Solarmodule](settings-catalog/images/tuya/18-instellingen.jpg) | Windkorrektur und maximale Temperaturanpassung. Spitzenleistung und Effizienzfaktor der Solarmodule. |
| [Neu verbinden, diagnostizieren und Energiezähler zurücksetzen](settings-catalog/images/tuya/19-instellingen.jpg) | Erneute Verbindung erzwingen, Diagnosebericht, Protokollstufe und Rücksetzen der gesamten extern erfassten Energie. |
| [Externe Energiezähler und App-Version](settings-catalog/images/tuya/20-instellingen.jpg) | Rücksetzen der täglich und insgesamt extern erfassten Energie, App-Version und App-ID. |
| [Homey-Version und Plattform](settings-catalog/images/tuya/21-instellingen.jpg) | App-Name, Homey-Version und Plattformversion für die Fehlersuche. |
| [Systemdaten und feste Leistungswerte](settings-catalog/images/tuya/22-instellingen.jpg) | Betriebssystem, Architektur und Betriebszeit. Eingestellte Leistung im Ein- und Aus-Zustand in Homey Energy. |
| [Homey Energy und Gerätenotiz](settings-catalog/images/tuya/23-instellingen.jpg) | Feste Leistungswerte im Ein- und Aus-Zustand, Ausschluss von Energy und Notizfeld. |

## Aurora I und II über Modbus

### Gerät, Verbindung und Messwerte

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Gerät in Homey](settings-catalog/images/aurora-i-ii/01-instellingen.jpg) | Name, Symbol, Statusanzeige, Schnellaktion und Zone. |
| [Modbus-Verbindung](settings-catalog/images/aurora-i-ii/02-instellingen.jpg) | Gateway-IP, TCP-Port und Modbus Unit ID. Unten steht der separate Dashboard-Port. |
| [Dashboard-Adresse und kürzeste Abfrageintervalle](settings-catalog/images/aurora-i-ii/03-instellingen.jpg) | Vollständige URL und Port für Live-Monitoring sowie superschnelles und schnelles Modbus-Abfrageintervall. |
| [Abfrageintervalle, COP und Leistung](settings-catalog/images/aurora-i-ii/04-instellingen.jpg) | Schnelle, mittlere und langsame Abfrageintervalle, COP-Berechnung und interne Leistungsmessung. |

### Regelung, Gebäude und Wetter

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Adaptive Regelung einschalten](settings-catalog/images/aurora-i-ii/05-instellingen.jpg) | Regelmodus sowie untere und obere Grenze der empfohlenen Wassertemperatur. |
| [Grundlage der Heizkurvenempfehlung](settings-catalog/images/aurora-i-ii/06-instellingen.jpg) | Quelle für die positionelle Empfehlung, Übernahme der Heizkurve und Wassertemperaturen bei −15 °C und +15 °C Außentemperatur. |
| [Positionelle und klassische Regelung abstimmen](settings-catalog/images/aurora-i-ii/07-instellingen.jpg) | Verstärkung und Integrationszeit für die positionelle Regelung. Kp, Ki und Totzone für die klassische Regelung. |
| [Coast abstimmen](settings-catalog/images/aurora-i-ii/08-instellingen.jpg) | Einschalten, Temperaturabsenkung, Startschwelle, Anteil an der Empfehlung und maximale Dauer. |
| [Komfort, Effizienz und Kosten gewichten](settings-catalog/images/aurora-i-ii/09-instellingen.jpg) | Gewichtung von Komfort, Effizienz, Kosten und Gebäudemodell in der Empfehlung. |
| [Lernen des Gebäudemodells](settings-catalog/images/aurora-i-ii/10-instellingen.jpg) | Einschalten, Vergessensfaktor, Gebäudetyp, Wärmeabgabesystem und Pufferspeicher. |
| [Gebäudeeinblicke und Lerndaten](settings-catalog/images/aurora-i-ii/11-instellingen.jpg) | Rücksetzen des Gebäudemodells, interne Wärmegewinne und Mindestzuverlässigkeit für Gebäudeeinblicke. |
| [Wettervorhersage und Preisoptimierung](settings-catalog/images/aurora-i-ii/12-instellingen.jpg) | Wettervorhersage und Standort, Preisoptimierung einschalten und Berechnungsmodus. |

### Energiepreise, Optimierung und Diagnose

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Bestandteile des Energiepreises](settings-catalog/images/aurora-i-ii/13-instellingen.jpg) | Beschaffungsaufschlag, Energiesteuer, Mehrwertsteuer und Modus für die Preisschwellen. |
| [Preisschwellen und Vorheizen](settings-catalog/images/aurora-i-ii/14-instellingen.jpg) | Vier Preisschwellen, maximale Anhebung beim Vorheizen und Grenze für die Kostenwarnung. |
| [Preisblöcke und Warnungen](settings-catalog/images/aurora-i-ii/15-instellingen.jpg) | Größe der Preisblöcke, Vorwarnzeit, Zeitfenster für den Preistrend und Schalter für die COP-Optimierung. |
| [COP-Ziele und Windkorrektur](settings-catalog/images/aurora-i-ii/16-instellingen.jpg) | Mindest-COP, Ziel-COP und Strategie. Schalter für Windkorrektur und maximale Temperaturanpassung. |
| [Solarmodule und Protokollstufe](settings-catalog/images/aurora-i-ii/17-instellingen.jpg) | Spitzenleistung und Effizienzfaktor der Solarmodule, Protokollstufe für die Diagnose und Ausschluss von Homey Energy. |
| [Homey Energy und Gerätenotiz](settings-catalog/images/aurora-i-ii/18-instellingen.jpg) | Ausschluss von Energy und Notizfeld unten in den Geräteeinstellungen. |

## Aurora III über Modbus

### Gerät, Verbindung und Messwerte

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Gerät in Homey](settings-catalog/images/aurora-iii/01-instellingen.jpg) | Name, Symbol, Statusanzeige, Schnellaktion und Zone. |
| [Modbus-Verbindung und TCP-Zeitlimit](settings-catalog/images/aurora-iii/02-instellingen.jpg) | Gateway-IP, TCP-Port, Modbus Unit ID und Wartezeit für eine TCP-Antwort. |
| [Dashboard-Adresse und superschnelles Abfrageintervall](settings-catalog/images/aurora-iii/03-instellingen.jpg) | Vollständige URL und Port für Live-Monitoring. Unten steht das superschnelle Modbus-Abfrageintervall. |
| [Abfrageintervalle und COP](settings-catalog/images/aurora-iii/04-instellingen.jpg) | Adaptive superschnelle Abfrage, reguläre Abfrageintervalle und Schalter für die COP-Berechnung. |

### Regelung, Gebäude und Wetter

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Leistungsmessung und adaptive Regelung](settings-catalog/images/aurora-iii/05-instellingen.jpg) | Interne Leistungsmessung, Schalter für die adaptive Regelung, Regelmodus und untere Grenze der empfohlenen Wassertemperatur. |
| [Wassertemperaturen und App-Heizkurve](settings-catalog/images/aurora-iii/06-instellingen.jpg) | Untere und obere Grenze der Empfehlung, Grundlage der Empfehlung und Wassertemperaturen bei −15 °C und +15 °C Außentemperatur. |
| [Positionelle und klassische Regelung abstimmen](settings-catalog/images/aurora-iii/07-instellingen.jpg) | Verstärkung und Integrationszeit für die positionelle Regelung. Kp und Ki für die klassische Regelung. |
| [Totzone und Coast-Einstellungen](settings-catalog/images/aurora-iii/08-instellingen.jpg) | Totzone, Schalter für Coast, Temperaturabsenkung, Startschwelle und Anteil an der Empfehlung. |
| [Coast-Dauer und Gewichtung](settings-catalog/images/aurora-iii/09-instellingen.jpg) | Maximale Coast-Dauer und Gewichtung von Komfort, Effizienz und Kosten. |
| [Lernen des Gebäudemodells](settings-catalog/images/aurora-iii/10-instellingen.jpg) | Gewicht des Gebäudemodells in der klassischen Regelung, Einschalten des Lernens, Vergessensfaktor, Gebäudetyp und Wärmeabgabesystem. |
| [Pufferspeicher, Wärmegewinne und Gebäudeeinblicke](settings-catalog/images/aurora-iii/11-instellingen.jpg) | Pufferspeicher, Rücksetzen des Gebäudemodells, interne Wärmegewinne und Schalter für Gebäudeeinblicke. |
| [Gebäudeeinblicke und Wettervorhersage](settings-catalog/images/aurora-iii/12-instellingen.jpg) | Mindestzuverlässigkeit für Gebäudeeinblicke, Wettervorhersage und Standortfelder. |

### Energiepreise, Optimierung und Diagnose

| Screenshot öffnen | Sichtbare Einstellungen |
| --- | --- |
| [Bestandteile des Energiepreises](settings-catalog/images/aurora-iii/13-instellingen.jpg) | Schalter für Preisoptimierung, Berechnungsmodus, Beschaffungsaufschlag, Energiesteuer und Mehrwertsteuer. |
| [Schwellen für niedrige und hohe Preise](settings-catalog/images/aurora-iii/14-instellingen.jpg) | Schwellenmodus und die vier Preisschwellen. |
| [Vorheizen, Kosten und Preisblöcke](settings-catalog/images/aurora-iii/15-instellingen.jpg) | Maximale Anhebung beim Vorheizen, Kostenwarnung, Blockgröße, Vorwarnzeit und Zeitfenster für den Preistrend. |
| [COP-Optimierung und Ziele](settings-catalog/images/aurora-iii/16-instellingen.jpg) | Einschalten, Mindest-COP, Ziel-COP und Strategie. |
| [Windkorrektur und Solarmodule](settings-catalog/images/aurora-iii/17-instellingen.jpg) | Windkorrektur, maximale Temperaturanpassung, Spitzenleistung und Effizienzfaktor der Solarmodule. |
| [Experimentelle Zonensteuerung und Protokollstufe](settings-catalog/images/aurora-iii/18-instellingen.jpg) | Ein- und Ausschalten über die Zone, Protokollstufe für die Diagnose und Ausschluss von Homey Energy. |
| [Homey Energy und Gerätenotiz](settings-catalog/images/aurora-iii/19-instellingen.jpg) | Ausschluss von Energy und Notizfeld unten in den Geräteeinstellungen. |
