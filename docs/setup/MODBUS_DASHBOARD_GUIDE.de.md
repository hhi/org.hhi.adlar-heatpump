# Modbus-Diagnose- und Dashboard-Leitfaden (Adlar Castra Aurora)

Dieser Leitfaden beschreibt die integrierten lokalen Diagnose- und Servicewerkzeuge der **Modbus-Treiber** in der Adlar Castra Homey-App: des Aurora I/II-Treibers und des Aurora III-Treibers.

---

## 1. Übersicht

Jeder Treiber hat ein eigenes Dashboard auf Homey Pro. Öffnen Sie es in Ihrem lokalen Netzwerk, um Messwerte anzusehen, unterstützte Einstellungen zu ändern oder Modbus-Register einzusehen.

### Wichtigste Funktionen

- **100 % lokal**: Keine externe Cloud-Verbindung erforderlich.
- **Echtzeit-Überwachung**: Live-Anzeige aller gemessenen Temperaturen, Druckwerte, Lüfterdrehzahlen und Kompressorzustände.
- **Heizkurven-Editor** (nur Aurora I/II): Visuelle Optimierung und Simulation Ihrer Heizkurve.
- **Registerprüfung**: Detaillierter Einblick in Modbus-Register (P- und L-Parameter bei Aurora I/II, Input- und Holding-Register bei Aurora III).

---

## 2. Zugriff und Konfiguration

### Dashboard öffnen

1. Öffnen Sie Ihre Modbus-Wärmepumpe in Homey und klicken Sie auf das Zahnrad.
2. Kopieren Sie unter **Live-Monitoring** die vollständige URL aus **Adresse Live-Monitoring**, einschließlich Port.
3. Öffnen Sie die URL in einem Browser im selben lokalen Netzwerk wie Ihr Homey Pro.

### Port-Konfiguration

| Modell | Standardport |
| --- | --- |
| Aurora I/II | `8090` |
| Aurora III | `8091` |

Wenn ein Port bereits belegt ist, ändern Sie den **Port für Live-Monitoring**, speichern Sie die Einstellung und kopieren Sie die aktualisierte URL. Verwenden Sie unterschiedliche Ports, wenn Sie beide Treiber nutzen.

---

## 3. Verfügbare Ansichten und Endpunkte

| Endpunkt | Beschreibung | Zweck | Aurora I/II | Aurora III |
|---|---|---|---|---|
| `/` | **Live-Übersicht** | Hauptübersicht mit Echtzeitstatus, Temperaturen, Leistung und COP. | ✓ | ✓ |
| `/interactive` | **Interaktive Steuerung** | Übersicht mit direkter Anpassung von Sollwerten und Betriebsmodi. Bei Aurora III auch Warmwasserfunktion, Leisemodus, Zusatzheizung und (experimentell) Ein/Aus. | ✓ | ✓ |
| `/live` | **Capabilities nach Kategorie** | Alle aktiven Homey-Capabilities nach Kategorien gegliedert. | ✓ | ✓ |
| `/expert` | **Experten-Registeransicht** | Vollständige Modbus-Registertabelle mit Lese- und Schreibwerkzeugen. | ✓ | ✓ |
| `/changelog` | **Registeränderungen** | Echtzeit-Protokoll der Registeränderungen und Polling-Empfehlungen. | ✓ | ✓ |
| `/grafieken` | **Diagramme** | Messwerte der letzten 31 Tage mit Zoom, Summen je Zeitraum und je Tag sowie Speichern als CSV. | ✓ | ✓ |
| `/heating-curve` | **Heizkurven-Editor** | Visueller Simulator und Editor für individuelle Heizkurven. | ✓ | — |

### Die Leiste oben rechts

Jede Seite hat oben rechts dieselbe Leiste, auch die von Aurora I/II über Tuya:

- **Dark**, **Light** oder **Auto**. Auto folgt der Darstellung Ihres Geräts. Ihr Browser merkt sich die Wahl pro
  Dashboard.
- Die Verbindung mit der Wärmepumpe: verbunden, instabil oder nicht verbunden. **Homey nicht erreichbar** bedeutet, dass
  die App selbst nicht antwortet.
- **Aktualisiert**: die Zeit der letzten Messung. Ist sie älter als eine Minute, steht dort **Veraltet**.
- Die Version der App.

Auf einem schmalen Bildschirm zeigt die Leiste nur die Symbole von Dark, Light und Auto.

### Diagramme (Aurora I/II und Aurora III)

Die Seite `/grafieken` zeigt, was die App selbst aufgezeichnet hat, mit einem Punkt je 5 Minuten.

- Die Aufzeichnung beginnt mit der Installation von Version 3.20.0. Ältere Werte aus Homey Insights sind nicht
  enthalten.
- Ziehen Sie über das Diagramm, um hineinzuzoomen. Mit **Zurück** gehen Sie schrittweise zum vorherigen Zeitraum.
- Klicken oder tippen Sie in das Diagramm, um Zeitpunkt A und danach Zeitpunkt B zu markieren. Unter dem Diagramm
  stehen die Messwerte und Einstellungen beider Zeitpunkte nebeneinander.
- Die Schaltflächen über dem Diagramm sind geänderte Einstellungen. Wählen Sie eine, um den Zeitraum davor und danach
  zu vergleichen: gleich lange Zeiträume von höchstens 3 Tagen.
- Die Liste **Geänderte Einstellungen** nennt den alten und neuen Wert und wer die Änderung vorgenommen hat. Die App
  verfolgt die Einstellungen, die sie regelmäßig liest: 57 bei Aurora I/II und 16 bei Aurora III. Die übrigen P-Werte
  stehen nicht in der Liste.
- Die Zeit in der Liste ist der Moment, in dem die App die Änderung bemerkt hat. Eine Änderung am Bedienfeld erscheint
  innerhalb von etwa 5 Minuten, eine Änderung bei ausgeschalteter App, sobald wieder eine Verbindung besteht.
- Automatische Anpassungen der Solltemperatur sind zunächst ausgeblendet; mit einem Häkchen zeigen Sie sie an.
- **Aktuelle Einstellungen** zeigt jede Einstellung, die die App verfolgt, mit dem Wert, dem Namen des Herstellers, der
  Adresse, dem zulässigen Bereich, falls er bekannt ist, und der letzten Änderung. Suchen Sie nach Nummer, Name oder
  Adresse. Klicken Sie auf eine Einstellung, um ihren Verlauf unter den Diagrammen zu sehen, höchstens vier
  gleichzeitig. Ändern können Sie sie auf der Seite **Expert**.
- Unter **Reihen selbst wählen** stehen nur die Messwerte, die Ihre Wärmepumpe liefert.
- Aurora III meldet den Lüfter in Umdrehungen pro Minute und den Druck in kPa. Die Skalierung des Drucks ist noch nicht
  durch eine Messung bestätigt: Nutzen Sie diese Linien für den Verlauf, nicht für den genauen Wert.
- Der COP eines Zeitraums ist die Summe der Wärme geteilt durch die Summe des Stroms. Die Linie zeigt nur dann einen
  COP, wenn in diesem Punkt mindestens 20 Wh Strom verbraucht wurden.
- War Homey oder die App ausgeschaltet, bleibt eine Lücke. **Gemessen** zeigt, welcher Teil der Zeit gemessen wurde.
- Die Zeiten folgen der Zeitzone von Homey, auch in der CSV-Datei.
- Mit der Einstellung **Messwerte aufzeichnen** schalten Sie die Aufzeichnung aus. Die App löscht dann die
  gespeicherten Werte und Änderungen.

---

## 4. Sicherheitshinweise für Experten-Werkzeuge

> [!WARNING]
> **Vorsicht beim Schreiben von Registern** Das manuelle Ändern von Modbus-Registern über die `/expert`-Ansicht beeinflusst direkt das Verhalten der Wärmepumpensteuerung.
>
> - Ändern Sie Register nur, wenn Sie mit der technischen Dokumentation von Adlar vertraut sind.
> - Notieren Sie vor jeder Änderung stets den ursprünglichen Registerwert.
> - Das Registermapping des Aurora I/II-Treibers ist primär für die R32-Serie optimiert.

<!-- aparte callouts -->

> [!IMPORTANT]
> **Zugangscode für Änderungen** Ansehen ist ohne Anmeldung von jedem Gerät in Ihrem lokalen Netzwerk möglich. Zum Ändern von Werten fragt das Dashboard einmal pro Browser nach dem Zugangscode. Sie finden ihn in Homey in den Einstellungen der Wärmepumpe unter **Zugangscode Live-Monitoring**. Mit **Neuen Zugangscode erstellen** wird der alte Code in allen Browsern ungültig. Nach fünf falschen Codes wartet das Dashboard eine Minute. Verwenden Sie die Dashboards nur in einem vertrauenswürdigen Netzwerk und machen Sie sie nicht aus dem Internet erreichbar.
