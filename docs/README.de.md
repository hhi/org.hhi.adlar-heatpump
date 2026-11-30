# Benutzerhandbücher zur Adlar-Wärmepumpe

[Nederlands](README.nl.md) · [English](README.en.md) · **Deutsch** · [Français](README.fr.md) · [Alle Anleitungen nach Sprache](TRANSLATIONS.md)

## Beginnen Sie mit Ihrem Treiber

Diese App unterstützt drei Treiber. Wählen Sie die Anleitung für Ihr Modell und Ihren Anschluss. Tuya und Modbus benötigen unterschiedliche Kopplungsdaten.

| Treiber | Installation | Standardport des Dashboards |
| --- | --- | --- |
| Aurora I/II über Tuya | [Lokaler Schlüssel und Gerätedaten](setup/Tuya_LocalKey_Homey_Guide_DE.pdf), [Protokollversion](setup/PROTOCOL_VERSION_GUIDE.de.md) | `8092` |
| Aurora I/II über Modbus | [RS485 und Modbus-TCP-Gateway](setup/modbus-elfin-ew11-setup.md) (Niederländisch), Einstellungen für Aurora I/II verwenden | `8090` |
| Aurora III über Modbus | [RS485 und Modbus-TCP-Gateway](setup/modbus-elfin-ew11-setup.md) (Niederländisch), Einstellungen für Aurora III verwenden | `8091` |

## Wärmepumpe koppeln und Verbindung prüfen

1. **Installieren Sie die App** aus dem [Homey App Store](https://homey.app/a/org.hhi.adlar-heatpump).
2. **Bereiten Sie die Verbindung vor.** Nutzen Sie die Installationsanleitung für Ihren Treiber. Für Tuya benötigen Sie Geräte-ID, lokalen Schlüssel, lokale IP-Adresse und Protokollversion. Schließen Sie für Modbus das Gateway an und notieren Sie seine IP-Adresse, den TCP-Port und die Modbus Unit ID.
3. **Fügen Sie die Wärmepumpe in Homey hinzu.** Fügen Sie unter **Geräte** ein Gerät hinzu, wählen Sie Ihren Treiber und geben Sie die Kopplungsdaten ein.
4. **Prüfen Sie die Verbindung.** Öffnen Sie das Gerät und prüfen Sie, ob Messwerte wie Wasser- oder Außentemperatur angezeigt werden. Falls Werte fehlen, nutzen Sie die [Tuya-Fehlerbehebung](setup/USER_QUICK_FIX.de.md) oder die [Modbus-Diagnose](setup/MODBUS_DASHBOARD_GUIDE.de.md).
5. **Öffnen Sie das Dashboard.** Öffnen Sie über das Zahnrad die Geräteeinstellungen und kopieren Sie die vollständige **Adresse Live-Monitoring** einschließlich Port. Öffnen Sie die URL in einem Browser in Ihrem Heimnetz. Ändern Sie bei Bedarf den **Port für Live-Monitoring**, speichern Sie und kopieren Sie die neue URL.
6. **Binden Sie bei Bedarf externe Daten ein.** Die [Anleitung für externe Quellen](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (Niederländisch) enthält Beispiele mit Leistungsmessern, Wetterdaten oder Energiepreisen für Tuya und Aurora I/II Modbus.

## Finden Sie die passende Anleitung

| Ihre Frage | Dokumentation |
| --- | --- |
| Geräteeinstellungen | [Screenshots je Treiber](setup/guide/SETTINGS_CATALOG.de.md) · [Konfigurationshandbuch](setup/advanced-settings/CONFIGURATION_GUIDE.de.md) |
| Lokales Dashboard | [Dashboard-Katalog je Treiber](setup/guide/DASHBOARD_CATALOG.nl.md) (Niederländisch) · [Modbus-Dashboard-Leitfaden](setup/MODBUS_DASHBOARD_GUIDE.de.md) |
| Homey Flow-Karten | [Kartenkatalog je Treiber](setup/guide/FLOW_CARDS_CATALOG.de.md) · [Nachschlagewerk für Adlar-Karten](setup/guide/FLOW_CARDS_REFERENCE.de.md) · [Flow-Anleitung](setup/guide/FLOW_CARDS_GUIDE.de.md) · [erweiterte Flow-Karten](setup/advanced-control/ADVANCED_FLOWCARDS_GUIDE.de.md) |
| Externe Datenquellen verbinden | [Einrichtung und Flow-Beispiele für Tuya und Aurora I/II Modbus](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (Niederländisch) |
| Heizkurven und adaptive Regelung | [Regelmodus und Heizkurve einstellen](setup/guide/CONTROL_SETTINGS_GUIDE.de.md) · [Erweiterte Funktionen](setup/advanced-control/Advanced_Features_Intro.de.md), [Regelungsübersicht](ADAPTIVE_CONTROL_OVERVIEW.de.md), [praktische Anleitung](setup/guide/ADAPTIVE_CONTROL_GUIDE.de.md) |
| COP, SCOP und Gebäudeeinblicke | [COP einrichten](setup/COP%20flow-card-setup.de.md), [Berechnungsmethoden](COP%20calculation/), [Gebäudemodell](BUILDINGMODEL_INSIGHTS_OVERVIEW.de.md), [Gebäudeeinblicke nutzen](setup/guide/BUILDING_INSIGHTS_GUIDE.de.md) |
| Probleme oder Umstieg | [Tuya-Fehlerbehebung](setup/USER_QUICK_FIX.de.md), [Modbus-Diagnose](setup/MODBUS_DASHBOARD_GUIDE.de.md), [Aurora-III-Migration](setup/MIGRATION_AURORA3.de.md) |

Der Katalog zeigt, welche Karten Homey für Ihren Treiber anbietet. Im Nachschlagewerk finden Sie Argumente und Tags der von der App bereitgestellten Karten.
