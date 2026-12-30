# ADR-072: Berekende waarden die kloppen met de werkelijkheid

**Status:** Geïmplementeerd; niet getest op een echte Homey
**Datum:** 2026-12-30
**Beslissers:** -
**Versie:** 3.19.3
**Gerelateerd:** [ADR-071](ADR-071-AVERAGE-COP.md)

**Raakt:** alle drie drivers (Tuya, Aurora I/II via Modbus, Aurora III).

## 1. Wat ging er mis (tot en met 3.19.2)

Alle getoonde waarden zijn nagerekend met ruwe metingen van een warmtepomp. Zeven klopten niet.

1. **COP-optimizer.** Hij koos de aanvoertemperatuur met de hoogste gemiddelde losse COP. Metingen van vlak na de start
   telden mee, en één uitschieter won van honderden metingen. Hij kon ook een hogere temperatuur adviseren. Het advies
   hing aan de COP van één moment, die aan het begin en het einde van elke run laag is.
2. **Besparingspotentieel.** Altijd 6 % van het verbruik sinds middernacht keer de gemiddelde prijs, ook bij gelijke prijzen.
3. **Gebouwmodel.** Het warmteverlies schommelde in een week tussen 0,077 en 0,185 kW/K, ver onder en boven de warmtebalans van het huis (0,150).
4. **Voorverwarmtijd.** Eén zin noemde ~24 uur uit een vaste tabel en ~7 uur uit de berekening.
5. **Uurkosten.** De waarde telt op binnen het lopende uur; de tekst zei vermogen × prijs, in euro per uur.
6. **Prestatierapport.** Bij stilstand stond er `COP 0.0`.
7. **Zonnestraling.** De app nam 471 tot 523 W/m² over bij zonsopkomst.

## 2. Besluit

1. **De optimizer leert van hele compressorruns.** De COP van een run is warmte gedeeld door stroom.
   - Een run telt vanaf 20 minuten, alleen als het begin gezien is en er geen gat van meer dan 16 minuten in zit.
   - Een run langer dan 4 uur telt als meerdere.
   - Ligt het water gemiddeld meer dan 10 °C boven de ingestelde temperatuur, dan is het tapwater en telt de run niet.
   - Er wordt vergeleken op de **ingestelde** temperatuur, want die verandert het advies.
   - Er zijn 5 runs nodig per buitentemperatuur en per ingestelde temperatuur. Een hogere temperatuur adviseert hij nooit.
   - Het advies volgt uit de COP van de laatste hele run (hooguit 24 uur oud) en geeft hooguit één stap per run omlaag.
     Het doel ligt vast tot de volgende run, zodat het advies niet elke regelcyclus verder zakt.
2. **Voordeel per kWh in het goedkoopste blok** = gemiddelde prijs van vandaag − gemiddelde prijs van het goedkoopste blok
   van vandaag, in €/kWh. De bloklengte komt uit `adaptive_price_block_hours`. Uren die voorbij zijn, tellen mee; die van
   morgen niet. Het verbruik is vooraf niet bekend en telt daarom niet mee. Is minder dan driekwart van de dag bekend,
   dan staat er 0.
3. **De app toont de mediaan van het gebouwmodel over 7 dagen**, in de sensoren, de diagnose en de inzichten. De leerder
   en de regeling veranderen niet. De voorverwarmtijd blijft rekenen met het gemiddelde van een dag, net als de
   Flow-kaart. Zolang er minder dan 18 uur bekend is, geldt de momentane waarde.
4. **Alleen de berekende voorverwarmtijd** staat in het inzicht, met erbij dat die bij vol vermogen geldt: ze gaat uit van
   het hoogste uurvermogen van de week. De tabel geldt nog zolang er niets te berekenen valt.
5. **De uurkosten** heten "Energiekosten dit uur", in euro. De waarde verandert niet.
6. **Het rapport laat de actuele COP weg** als de compressor stilstaat. De dag-COP blijft staan.
7. **Zonnestraling wordt begrensd** tot wat bij heldere hemel op dat moment kan. Voor zonnepanelen ligt de grens hoger,
   omdat ze schuin staan.

## 3. Onderbouwing van de mediaan

Simulatie van tien huizen van vijf weken met een bekend warmteverlies van 0,16 kW/K en gewone storingen zoals koken en
een open raam. Tussen haakjes staat het bereik van 90 % van de waarden.

| Waarde | Momentaan | Mediaan over 7 dagen |
|---|---|---|
| Warmteverlies (kW/K) | 0,111–0,221 | 0,136–0,184 (gemiddeld 0,161) |
| Tijdconstante (uur), werkelijk 75 | 58–113 | 68–92 |
| Tijd om een echte verandering te volgen | 2 dagen | 6 tot 8 dagen |

Metingen van 21 tot en met 29 december: de warmtebalans (warmte ÷ uren ÷ temperatuurverschil) geeft 0,150, het gemiddelde
van het model 0,150, het model per moment 0,06 tot 0,28 en de mediaan over 7 dagen 0,151 tot 0,153.

## 4. Simulatie van de COP-optimizer

Veertien dagen, vijf reeksen met zon en ruis, zoals `COP=1 node test/simulation/coast-closed-loop.js`. De tabel toont
radiatoren bij koud weer (gemiddeld 8 °C kouder dan de gemeten week), korte runs met een lage COP aan het begin en de
strategie "balanced". "Oud" is 3.19.2.

| Regeling | Optimizer | Gemiddeld binnen (°C) | Uren meer dan 0,5 °C te koud per dag | Stroom (kWh/dag) |
|---|---|---|---|---|
| Klassiek | uit | 20,96 | 1,1 | 42,6 |
| Klassiek | oud | 20,72 | 0,1 | 39,0 |
| Klassiek | nieuw | 20,92 | 0,6 | 41,0 |
| Positioneel | uit | 21,01 | 0 | 40,1 |
| Positioneel | oud | 20,90 | 0 | 39,3 |
| Positioneel | nieuw | 21,00 | 0 | 40,0 |

- De nieuwe versie is voorzichtiger: ze bespaart minder dan de oude, en het huis blijft dichter bij de gewenste temperatuur.
- Met een slechte warmtepomp (COP rond 2,4) en de positionele regeling was het met de oude versie 8,1 uur per dag meer dan
  0,5 °C te koud, met de nieuwe 1,0 uur.
- Bij zacht weer en bij vloerverwarming doen beide vrijwel niets: de COP ligt dan al boven het doel.
- In de simulatie is het water ongeveer zo warm als ingesteld. Daardoor laat ze de fout van de oude versie niet zien: op een
  echte warmtepomp ligt het water boven de ingestelde temperatuur, en gaf de oude versie in 48 uur 45 keer het advies
  "warmer" en 6 keer "koeler".

## 5. Gevolgen

- De optimizer begint opnieuw met leren. Losse metingen van oudere versies vervallen; er zijn geen runs van te maken.
- Met een vaste ingestelde temperatuur valt er niets te vergelijken en leert hij geen betere.
- De getoonde waarden volgen een echte verandering, zoals nieuwe isolatie, trager. Een reset of ander profiel wist de week.
- `preheat_model_history` bevat nu een week, met de zonfactor erbij. De prijzen van voorbije uren blijven 25 uur bewaard.
- De instelling van de COP-optimizer noemt geen besparingsbedrag meer: € 200–300 per jaar was nergens onderbouwd.
- De capability `adlar_price_savings_potential` krijgt een andere naam en eenheid (€/kWh). Een Flow die een bedrag per dag
  vergelijkt, moet worden aangepast.
- Gelijk gebleven: de ID's van capabilities, flowkaarten en instellingen.

## 6. Tests

De tests rekenen de uitkomst na in plaats van de regel: welke temperatuur werkelijk het zuinigst was, een echte run,
het bedrag van twee echte dagen op papier, een huis waarvan het warmteverlies bekend is, en de zonnestand volgens een almanak.
