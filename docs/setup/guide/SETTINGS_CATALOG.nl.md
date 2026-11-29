# Instellingencatalogus

**Nederlands** · [English](SETTINGS_CATALOG.en.md) · [Deutsch](SETTINGS_CATALOG.de.md) · [Français](SETTINGS_CATALOG.fr.md)

[Gebruikershandleidingen](../../README.nl.md) · [Configuratiegids](../advanced-settings/CONFIGURATION_GUIDE.nl.md)

Open in Homey **Apparaten**, kies uw warmtepomp en klik op het tandwiel.
Kies hieronder uw driver en klik op het onderwerp dat u zoekt. In de
tweede kolom leest u welke instellingen op het screenshot staan. De
beelden volgen de scrollvolgorde van Homey.

- [Aurora I/II via Tuya](#aurora-i-en-ii-via-tuya)
- [Aurora I/II via Modbus](#aurora-i-en-ii-via-modbus)
- [Aurora III via Modbus](#aurora-iii-via-modbus)

Lokale adressen, locatiegegevens, het Apparaat-ID en de Lokale
Sleutel zijn afgeschermd. De beelden zijn vastgelegd op 29 november 2026.

## Aurora I en II via Tuya

### Apparaat, verbinding en metingen

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Apparaat in Homey](settings-catalog/images/tuya/01-instellingen.jpg) | Naam, pictogram, statusindicator, snelle actie en zone. |
| [Tuya-verbinding](settings-catalog/images/tuya/02-instellingen.jpg) | Apparaat-ID, Lokale Sleutel, lokaal IP-adres en protocolversie. |
| [Dashboardadres en COP-methode](settings-catalog/images/tuya/03-instellingen.jpg) | Adres en poort voor live monitoring, COP-berekening, keuze van methode en filtering van uitschieters. |
| [COP-grenzen en apparaatbediening](settings-catalog/images/tuya/04-instellingen.jpg) | Onder- en bovengrens voor geldige COP-waarden, stooklijnbediening, interne vermogensmeting en schuifregelaars. |
| [Flow-alarmen voor metingen](settings-catalog/images/tuya/05-instellingen.jpg) | Afhandeling van alarmen voor temperatuur, spanning, stroom, vermogen en pulsstappen. |
| [Flow-alarmen voor status en COP](settings-catalog/images/tuya/06-instellingen.jpg) | Statuswijzigingen, COP- en SCOP-alarmen, expertkaarten en verbindingsdiagnostiek. |

### Regeling, gebouw en weer

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Adaptieve regeling inschakelen](settings-catalog/images/tuya/07-instellingen.jpg) | Regelmodus en laagste en hoogste watertemperatuur in het advies. |
| [App-stooklijn en positionele regeling](settings-catalog/images/tuya/08-instellingen.jpg) | Stooklijn overnemen, watertemperatuur bij −15 °C en +15 °C buiten en begin van de handmatige fijnafstelling. |
| [Klassieke regeling afstellen](settings-catalog/images/tuya/09-instellingen.jpg) | Versterkingen Kp en Ki, dode zone en de schakelaar voor Coast. |
| [Coast en weging](settings-catalog/images/tuya/10-instellingen.jpg) | Drempel, temperatuurverlaging en aandeel van Coast in het advies. Begin van de weging van comfort en efficiëntie. |
| [Regeldoelen en gebouwmodel leren](settings-catalog/images/tuya/11-instellingen.jpg) | Weging van efficiëntie, kosten en het gebouwmodel. Schakelaar en vergeetfactor voor het leren. |
| [Gebouwtype en afgiftesysteem](settings-catalog/images/tuya/12-instellingen.jpg) | Gebouwtype, afgiftesysteem, buffervat, gebouwmodel resetten en dynamische interne warmtewinsten. |
| [Gebouwinzichten en weerprognose](settings-catalog/images/tuya/13-instellingen.jpg) | Inzichten inschakelen, minimale betrouwbaarheid en weersvoorspelling met locatie. |

### Energieprijzen, optimalisatie en diagnose

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Locatie en opbouw energieprijs](settings-catalog/images/tuya/14-instellingen.jpg) | Coördinaten, prijsoptimalisatie, prijsberekening, inkoopvergoeding en energiebelasting. |
| [Btw en prijsdrempels](settings-catalog/images/tuya/15-instellingen.jpg) | Btw-percentage, keuze van drempelmethode en de laagste drie prijsdrempels. |
| [Voorverwarmen en prijsblokken](settings-catalog/images/tuya/16-instellingen.jpg) | Hoge prijsdrempel, maximale voorverwarmingsverhoging, dagelijkse kostenwaarschuwing en duur van prijsblokken. |
| [Prijstrend en COP-doelen](settings-catalog/images/tuya/17-instellingen.jpg) | Venster voor de prijstrend, COP-optimalisatie inschakelen, minimale COP, doel-COP en strategie. |
| [Windcorrectie en zonnepanelen](settings-catalog/images/tuya/18-instellingen.jpg) | Windcorrectie en maximale temperatuurcorrectie. Piekvermogen en efficiëntiefactor van zonnepanelen. |
| [Herverbinden, diagnose en energieteller](settings-catalog/images/tuya/19-instellingen.jpg) | Geforceerde herverbinding, diagnoserapport, logniveau en reset van de totale externe energieteller. |
| [Externe energietellers en appversie](settings-catalog/images/tuya/20-instellingen.jpg) | Reset van de dagelijkse en totale externe energieteller, appversie en app-ID. |
| [Homey-versie en platform](settings-catalog/images/tuya/21-instellingen.jpg) | Naam van de app, Homey-versie en platformversie als gegevens voor diagnose. |
| [Systeemgegevens en vaste vermogens](settings-catalog/images/tuya/22-instellingen.jpg) | Besturingssysteem, architectuur en uptime. Ingesteld vermogen bij aan- en uitstand in Homey Energy. |
| [Homey Energy en apparaatnotitie](settings-catalog/images/tuya/23-instellingen.jpg) | Vaste vermogens bij aan- en uitstand, uitsluiting van Energy en het notitieveld. |

## Aurora I en II via Modbus

### Apparaat, verbinding en metingen

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Apparaat in Homey](settings-catalog/images/aurora-i-ii/01-instellingen.jpg) | Naam, pictogram, statusindicator, snelle actie en zone. |
| [Modbus-verbinding](settings-catalog/images/aurora-i-ii/02-instellingen.jpg) | Gateway-IP, TCP-poort en Modbus Unit ID. Onderaan staat de aparte dashboardpoort. |
| [Dashboardadres en snelste meetintervallen](settings-catalog/images/aurora-i-ii/03-instellingen.jpg) | Volledige URL en poort voor live monitoring, plus de supersnelle en snelle Modbus-meetintervallen. |
| [Meetintervallen, COP en vermogen](settings-catalog/images/aurora-i-ii/04-instellingen.jpg) | Snelle, gemiddelde en langzame meetintervallen, COP-berekening en interne vermogensmeting. |

### Regeling, gebouw en weer

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Adaptieve regeling inschakelen](settings-catalog/images/aurora-i-ii/05-instellingen.jpg) | Regelmodus en laagste en hoogste watertemperatuur in het advies. |
| [Basis van het stooklijnadvies](settings-catalog/images/aurora-i-ii/06-instellingen.jpg) | Bron voor het positionele advies, stooklijn overnemen en watertemperaturen bij −15 °C en +15 °C buiten. |
| [Positionele en klassieke regeling afstellen](settings-catalog/images/aurora-i-ii/07-instellingen.jpg) | Versterking en integratietijd voor positionele regeling. Kp, Ki en dode zone voor klassieke regeling. |
| [Coast afstellen](settings-catalog/images/aurora-i-ii/08-instellingen.jpg) | Inschakelen, temperatuurverlaging, startdrempel, aandeel in het advies en maximale duur. |
| [Comfort, efficiëntie en kosten afwegen](settings-catalog/images/aurora-i-ii/09-instellingen.jpg) | Weging van comfort, efficiëntie, kosten en het gebouwmodel in het advies. |
| [Gebouwmodel leren](settings-catalog/images/aurora-i-ii/10-instellingen.jpg) | Inschakelen, vergeetfactor, gebouwtype, afgiftesysteem en buffervat. |
| [Gebouwinzichten en leergegevens](settings-catalog/images/aurora-i-ii/11-instellingen.jpg) | Gebouwmodel resetten, interne warmtewinsten en minimale betrouwbaarheid voor gebouwinzichten. |
| [Weerprognose en prijsoptimalisatie](settings-catalog/images/aurora-i-ii/12-instellingen.jpg) | Weersvoorspelling, locatie, prijsoptimalisatie inschakelen en prijsberekeningsmodus. |

### Energieprijzen, optimalisatie en diagnose

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Opbouw energieprijs](settings-catalog/images/aurora-i-ii/13-instellingen.jpg) | Inkoopvergoeding, energiebelasting, btw en keuze hoe de prijsdrempels worden bepaald. |
| [Prijsdrempels en voorverwarmen](settings-catalog/images/aurora-i-ii/14-instellingen.jpg) | De vier prijsdrempels, maximale voorverwarmingsverhoging en grens voor de kostenwaarschuwing. |
| [Prijsblokken en waarschuwingen](settings-catalog/images/aurora-i-ii/15-instellingen.jpg) | Grootte van prijsblokken, waarschuwingstijd, venster voor de prijstrend en COP-optimalisatie inschakelen. |
| [COP-doelen en windcorrectie](settings-catalog/images/aurora-i-ii/16-instellingen.jpg) | Minimale COP, doel-COP en strategie. Schakelaar en maximale correctie voor wind. |
| [Zonnepanelen en logniveau](settings-catalog/images/aurora-i-ii/17-instellingen.jpg) | Piekvermogen en efficiëntiefactor van zonnepanelen, logniveau voor diagnose en uitsluiting van Homey Energy. |
| [Homey Energy en apparaatnotitie](settings-catalog/images/aurora-i-ii/18-instellingen.jpg) | Uitsluiting van Energy en het notitieveld onderaan het instellingenscherm. |

## Aurora III via Modbus

### Apparaat, verbinding en metingen

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Apparaat in Homey](settings-catalog/images/aurora-iii/01-instellingen.jpg) | Naam, pictogram, statusindicator, snelle actie en zone. |
| [Modbus-verbinding en TCP-timeout](settings-catalog/images/aurora-iii/02-instellingen.jpg) | Gateway-IP, TCP-poort, Modbus Unit ID en wachttijd voor een TCP-antwoord. |
| [Dashboardadres en supersnel meetinterval](settings-catalog/images/aurora-iii/03-instellingen.jpg) | Volledige URL en poort voor live monitoring. Onderaan staat het supersnelle Modbus-meetinterval. |
| [Meetintervallen en COP](settings-catalog/images/aurora-iii/04-instellingen.jpg) | Adaptief supersnel pollen, gewone meetintervallen en COP-berekening inschakelen. |

### Regeling, gebouw en weer

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Vermogensmeting en adaptieve regeling](settings-catalog/images/aurora-iii/05-instellingen.jpg) | Interne vermogensmeting, adaptieve regeling inschakelen, regelmodus en ondergrens voor de watertemperatuur. |
| [Watertemperaturen en app-stooklijn](settings-catalog/images/aurora-iii/06-instellingen.jpg) | Boven- en ondergrens voor het advies, basis van het advies en watertemperaturen bij −15 °C en +15 °C buiten. |
| [Positionele en klassieke regeling afstellen](settings-catalog/images/aurora-iii/07-instellingen.jpg) | Versterking en integratietijd voor positionele regeling. Kp en Ki voor klassieke regeling. |
| [Dode zone en Coast-instellingen](settings-catalog/images/aurora-iii/08-instellingen.jpg) | Dode zone, Coast inschakelen, temperatuurverlaging, startdrempel en aandeel in het advies. |
| [Coast-duur en wegingsfactoren](settings-catalog/images/aurora-iii/09-instellingen.jpg) | Maximale duur van Coast en weging van comfort, efficiëntie en kosten. |
| [Gebouwmodel leren](settings-catalog/images/aurora-iii/10-instellingen.jpg) | Gewicht van het gebouwmodel in de klassieke regeling, inschakelen, vergeetfactor, gebouwtype en afgiftesysteem. |
| [Buffervat, warmtewinsten en gebouwinzichten](settings-catalog/images/aurora-iii/11-instellingen.jpg) | Buffervat, gebouwmodel resetten, interne warmtewinsten en gebouwinzichten inschakelen. |
| [Gebouwinzichten en weerprognose](settings-catalog/images/aurora-iii/12-instellingen.jpg) | Minimale betrouwbaarheid voor gebouwinzichten, weersvoorspelling en locatievelden. |

### Energieprijzen, optimalisatie en diagnose

| Open screenshot | Instellingen in beeld |
| --- | --- |
| [Opbouw energieprijs](settings-catalog/images/aurora-iii/13-instellingen.jpg) | Prijsoptimalisatie inschakelen, prijsberekeningsmodus, inkoopvergoeding, energiebelasting en btw. |
| [Drempels voor lage en hoge prijzen](settings-catalog/images/aurora-iii/14-instellingen.jpg) | Keuze van drempelmethode en de vier prijsdrempels. |
| [Voorverwarmen, kosten en prijsblokken](settings-catalog/images/aurora-iii/15-instellingen.jpg) | Maximale voorverwarmingsverhoging, kostenwaarschuwing, blokgrootte, waarschuwingstijd en venster voor de prijstrend. |
| [COP-optimalisatie en doelen](settings-catalog/images/aurora-iii/16-instellingen.jpg) | Inschakelen, minimale COP, doel-COP en optimalisatiestrategie. |
| [Windcorrectie en zonnepanelen](settings-catalog/images/aurora-iii/17-instellingen.jpg) | Windcorrectie, maximale temperatuurcorrectie, piekvermogen van zonnepanelen en efficiëntiefactor. |
| [Experimentele zonebesturing en logniveau](settings-catalog/images/aurora-iii/18-instellingen.jpg) | Aan/uit via zonebesturing, logniveau voor diagnose en uitsluiting van Homey Energy. |
| [Homey Energy en apparaatnotitie](settings-catalog/images/aurora-iii/19-instellingen.jpg) | Uitsluiting van Energy en het notitieveld onderaan het instellingenscherm. |
