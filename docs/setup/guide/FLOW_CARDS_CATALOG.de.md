# Flow-Kartenkatalog

[Nederlands](FLOW_CARDS_CATALOG.nl.md) · [English](FLOW_CARDS_CATALOG.en.md) · **Deutsch** · [Français](FLOW_CARDS_CATALOG.fr.md)

[Benutzerhandbücher](../../README.de.md) · [Nachschlagewerk für Adlar-Flow-Karten](FLOW_CARDS_REFERENCE.de.md)

Wählen Sie Ihren Treiber und öffnen Sie **Wenn** für Auslöser, **Und** für Bedingungen oder **Dann** für Aktionen. Jede Karte verlinkt auf einen Screenshot der niederländischen Homey-Oberfläche.

[Durchsuchbarer HTML-Katalog (Niederländisch)](flow-catalog/index.html). Öffnen Sie die HTML-Datei aus einer lokalen Kopie, um nach Kartennamen oder Capability-ID zu suchen.

| Treiber | Wenn | Und | Dann |
| --- | ---: | ---: | ---: |
| Intelligent Heat Pump (Tuya) | [124](flow-catalog/tuya.de.md#wenn) | [203](flow-catalog/tuya.de.md#und) | [29](flow-catalog/tuya.de.md#dann) |
| Aurora I/II Modbus | [198](flow-catalog/aurora-i-ii.de.md#wenn) | [262](flow-catalog/aurora-i-ii.de.md#und) | [32](flow-catalog/aurora-i-ii.de.md#dann) |
| Aurora III Modbus | [158](flow-catalog/aurora-iii.de.md#wenn) | [228](flow-catalog/aurora-iii.de.md#und) | [27](flow-catalog/aurora-iii.de.md#dann) |

## Beispiele

**Wenn** · Abtauung ist für eine eingestellte Dauer aktiv

![Abtauung ist für eine eingestellte Dauer aktiv](flow-catalog/images/als-ontdooien-actief.jpg)

**Und** · Anzahl der Abtauzyklen der letzten 24 Stunden vergleichen

![Anzahl der Abtauzyklen der letzten 24 Stunden vergleichen](flow-catalog/images/en-ontdooicycli.jpg)

**Dann** · Betriebsmodus einstellen

![Betriebsmodus einstellen](flow-catalog/images/dan-bedrijfsmodus.jpg)

## Herkunft und Verfügbarkeit

- Der Katalog enthält 1.261 Karten, die am 29. November 2026 für die drei Treiber in Homey aufgenommen wurden. Die Verfügbarkeit hängt von der Homey-Version und vom Gerät ab.
- Namen, Beschreibungen und Optionen der Adlar-Karten stammen aus den App-Definitionen für diesen Katalog. Die Einträge für Homey und Homey Logic verwenden Definitionen des Treibers und von Homey.
- **Homey Logic** vergleicht einen Tag des ausgewählten Geräts. Für **Abtauzyklen (24h)** ist dies `adlar_defrost_count_24h`.
- **Sichtbarkeitsfilter** nennt die Capabilities, die zur Anzeige einer Adlar-Karte erforderlich sind. Ein Strich steht für eine nicht ermittelte Zuordnung.
