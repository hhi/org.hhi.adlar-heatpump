# ADR-072: Berekende waarden die kloppen met de werkelijkheid

**Status:** Geïmplementeerd; niet getest op een echte Homey
**Datum:** 2026-12-29
**Beslissers:** -
**Versie:** 3.19.2
**Gerelateerd:** [ADR-071](ADR-071-AVERAGE-COP.md)

**Raakt:** alle drie drivers (Tuya, Aurora I/II via Modbus, Aurora III).

## 1. Wat ging er mis (tot en met 3.19.1)

Alle getoonde waarden zijn nagerekend met ruwe metingen van een warmtepomp. Zeven klopten niet.

1. **COP-optimizer.** Hij koos de aanvoertemperatuur met de hoogste gemiddelde losse COP. Metingen van vlak na de start
   telden mee, en één uitschieter won van honderden metingen. Hij kon ook een hogere temperatuur adviseren.
2. **Besparingspotentieel.** Altijd 6 % van het verbruik sinds middernacht keer de gemiddelde prijs, ook bij gelijke prijzen.
3. **Gebouwmodel.** Het warmteverlies schommelde in een week tussen 0,077 en 0,185 kW/K, met 100 % zekerheid erbij.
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
2. **Besparingspotentieel** = 20 % van de stroom in de afgelopen 24 uur × (gemiddelde prijs − prijs van het goedkoopste
   blok). Met minder dan 6 uur aan meterstanden telt het verbruik van vandaag.
3. **De app toont en gebruikt de mediaan van het gebouwmodel over 7 dagen.** De leerder zelf verandert niet. Zolang er
   minder dan 18 uur bekend is, geldt de momentane waarde. De spreiding verlaagt de getoonde zekerheid.
4. **Alleen de berekende voorverwarmtijd** staat in het inzicht. De tabel geldt nog zolang er niets te berekenen valt.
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

De voorspelde onzekerheid was gemiddeld 9 %, de werkelijke afwijking 8 %.

## 4. Gevolgen

- De optimizer begint opnieuw met leren. Losse metingen van oudere versies vervallen; er zijn geen runs van te maken.
- Met een vaste ingestelde temperatuur valt er niets te vergelijken en leert hij geen betere.
- Het gebouwmodel volgt een echte verandering, zoals nieuwe isolatie, trager. Een reset of ander profiel wist de week.
- De getoonde zekerheid ligt lager dan voorheen.
- Nieuwe store-sleutel: `energy_last_24h`. `preheat_model_history` bevat nu een week, met de zonfactor erbij.
- Gelijk gebleven: de ID's van capabilities, flowkaarten en instellingen.

## 5. Tests

De tests rekenen de uitkomst na in plaats van de regel: welke temperatuur werkelijk het zuinigst was, het bedrag op
papier, een huis waarvan het warmteverlies bekend is, en de zonnestand volgens een almanak.
