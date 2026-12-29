# ADR-071: Gemiddelde COP als totale warmte gedeeld door totale stroom

**Status:** Geïmplementeerd; niet getest op een echte Homey
**Datum:** 2026-12-23
**Beslissers:** -
**Versie:** 3.18.0
**Gerelateerd:** [rolling-cop-architecture.md](../Dev%20support/Architectural%20overview/rolling-cop-architecture.md)

**Raakt:** alle drie drivers (Tuya, Aurora I/II via Modbus, Aurora III).

## 1. Wat ging er mis (tot en met 3.16.9)

De dag-, week- en maand-COP waren een gemiddelde van losse COP-waarden.

1. **Te weinig geschiedenis.** Er pasten 72 punten in de buffer, berekend op één punt per 30 minuten. De
   Tuya-driver voegde elke 30 seconden een punt toe en keek dus ongeveer 36 minuten terug.
2. **Week en maand bestonden niet.** Alles ouder dan 48 uur werd verwijderd. De drie gemiddelden waren daardoor
   vrijwel gelijk.
3. **Momentopnamen.** De Modbus-drivers bewaarden één meting per 30 minuten; wat daartussen gebeurde, telde niet.
4. **Stilstand telde als COP 0 (Tuya).** Een pomp met een constante COP van 4 zakte in een simulatie naar 3,44 na
   16 uur stilstand en naar 0 na 24 uur.
5. **Verkeerde weging (Tuya).** De looptijd van de compressor kwam op 0 uit als die langer dan 30 minuten
   onafgebroken draaide.
6. **Ontdooien ontbrak.** De COP is dan negatief en werd als meetfout weggelaten, waardoor het gemiddelde te
   gunstig was.

## 2. Besluit

- De gemiddelde COP is de **totale warmte gedeeld door de totale stroom** in de afgelopen 24 uur, 7 dagen of 30 dagen.
- De totalen worden **per klokuur** opgeteld en 30 dagen bewaard. Een periode begint midden in een klokuur; dat oudste
  uur telt voor het deel dat nog binnen de periode valt. Zo verdwijnt een verwarmingsrun niet in één keer te vroeg.
- De **geleverde warmte** (`adlar_heat_total`) staat los van de COP: `HeatMeter` in `lib/shared/water-heat.ts` telt
  waterstroom × temperatuurverschil op. Ze loopt dus ook zonder stroommeting en met de COP-berekening uit.
- Elke meting telt **tot de volgende meting, met een maximum van 60 seconden**. Bij de Modbus-drivers groeit dat
  maximum mee met een ingestelde langere uitleestijd (twee keer die tijd). Een onderbreking wordt niet aangevuld.
- Alleen de tijd dat de **compressor draait** telt.

| Situatie | Telt mee | Hoe |
|---|---|---|
| Verwarmen, warm water | Ja | warmte en stroom |
| Ontdooien | Ja | warmte gaat eraf, stroom komt erbij |
| Net na het starten, met koud water | Ja | als bij ontdooien |
| Koelen | Nee | COP onder de ondergrens in een stand die kan koelen, zonder ontdooisignaal |
| Stilstand, geen verbinding | Nee | ook het sluipverbruik niet |
| COP boven de bovengrens, of meer dan 40 kW warmte | Nee | meetfout |

- **Geen vermogen of waterstroom gemeten:** dan telt de geschatte COP, gewogen naar tijd. Is minstens de helft van
  de looptijd in de periode gemeten, dan tellen alleen de metingen.
- **Onbekend in plaats van nul.** Onder een half uur looptijd is er geen gemiddelde. Een dag zonder compressor geeft
  dus geen dag-COP. De week-COP verschijnt na 3 dagen, de maand-COP na 14 dagen.
- **De trend** vergelijkt het eerste en het laatste derde deel van de draaiuren in de gekozen periode, met dezelfde
  grens van 15 % als voorheen. Een periode korter dan 3 uur wordt als 3 uur gelezen.
- **Opslaan** gebeurt elke 5 minuten als er iets bij is gekomen, en bij het afsluiten.

## 3. Gevolgen

- De waarden zijn anders dan in 3.16.9, meestal lager omdat ontdooien meetelt. Week en maand beginnen leeg: de oude
  losse COP-waarden in `rolling_cop_data` bevatten geen bruikbare totalen en worden genegeerd.
- Bij een onverwachte stop gaat hooguit 5 minuten aan metingen verloren.
- De opslag blijft onder 40 kB per warmtepomp.
- De SCOP gebruikt sinds 3.19.2 dezelfde warmte en stroom: per uur de gemiddelde COP, gewogen naar draaitijd. Daarvoor
  telde de eerste COP van het uur, na een stilstand die van vlak na de start. Uren waarvan het gemiddelde nog bekend is
  (30 dagen), worden gecorrigeerd; oudere uren blijven zoals ze waren.
- Gelijk gebleven: de actuele COP en de ID's van capabilities, flowkaarten en de store-sleutel.
- De adaptieve regeling en het prestatierapport lezen `adlar_cop_daily` en krijgen dus de nieuwe waarde. Zonder
  dag-COP gebruikt de regeling de actuele COP, zoals voorheen.

## 4. Bewust niet gedaan

- **Externe meterwaarde korter geldig maken.** Een waarde uit een flow blijft maximaal 1 uur geldig, zoals bij de
  actuele COP. Een kortere grens zou ook meters treffen die alleen een verandering melden.
- **Sluipverbruik meetellen.** Dat hoort bij het energieverbruik, niet bij het rendement van de compressor.
- **Koelrendement (EER).** Daarvoor is een eigen waarde nodig.
