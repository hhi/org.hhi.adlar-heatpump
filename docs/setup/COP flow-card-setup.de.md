# Externe Messwerte für den COP nutzen

Der COP gibt an, wie viel Wärme die Wärmepumpe im Verhältnis zum Stromverbrauch liefert. Ein Leistungsmesser, der nur die Wärmepumpe misst, liefert der App die aktuelle elektrische Leistung. Welche COP-Berechnung verfügbar ist, hängt auch vom Treiber und den übrigen Messwerten ab.

## Leistungsmesser verbinden

1. Fügen Sie den Leistungsmesser zu Homey hinzu. Prüfen Sie, ob er die aktuelle Leistung in Watt (W) anzeigt.
2. Erstellen Sie einen Flow. Wählen Sie unter **Wenn** die Karte für eine Leistungsänderung am Leistungsmesser.
3. Wählen Sie unter **Dann** Ihre Wärmepumpe. Suchen Sie nach **Leistung** und wählen Sie die Karte, die Leistung in W für die COP-Berechnung übermittelt. Fügen Sie den Leistungs-Tag der Wenn-Karte in das Eingabefeld ein und speichern Sie den Flow.
4. Warten Sie auf einen neuen Messwert. Prüfen Sie im Dashboard unter **Live** bei **Externe Leistungsmessung**, ob der Wert angekommen ist.

## Weitere externe Messwerte

| Messwert | Wert für die Wärmepumpe |
| --- | --- |
| Wasserdurchfluss | Aktueller Durchfluss in Litern pro Minute (L/min). |
| Außentemperatur | Aktuelle Außentemperatur in Grad Celsius (°C). |

Bei gleichbleibender Außentemperatur sendet ein Auslöser für Temperaturänderungen keinen neuen Wert. Senden Sie den aktuellen Messwert daher zusätzlich über einen Zeittrigger, zum Beispiel alle 15 Minuten. Informationen zur Wahl der Quelle finden Sie unter [Außentemperatur für die adaptive Regelung](guide/CONTROL_SETTINGS_GUIDE.de.md#außentemperatur).

## Falls ein Messwert fehlt

- Prüfen Sie, ob die Quelle einen aktuellen Messwert anzeigt und der Flow aktiviert ist.
- Prüfen Sie, ob die Dann-Karte die richtige Wärmepumpe und den richtigen Messwert-Tag verwendet. Für die Leistungskarte brauchen Sie die aktuelle Leistung in W. Ein kWh-Zähler zeigt den aufgelaufenen Energieverbrauch.
- Kommt der externe Wert an und fehlt der COP weiterhin? Prüfen Sie die aktuellen Messwerte für den Wasserdurchfluss sowie die Vorlauf- und Rücklauftemperatur, während die Wärmepumpe heizt.

Beispiele mit Screenshots finden Sie in der [Anleitung für externe Quellen](guide/EXTERNAL_SOURCES_SETUP.nl.md) (Niederländisch). Die Karten für Ihren Treiber stehen im [Flow-Kartenkatalog](guide/FLOW_CARDS_CATALOG.de.md).
