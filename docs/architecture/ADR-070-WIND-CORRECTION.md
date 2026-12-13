# ADR-070: Windcorrectie — nulpunt, schaal en instelling

**Status:** Geïmplementeerd; niet getest op een echte Homey
**Datum:** 2026-12-11
**Beslissers:** -
**Versie:** 3.16.0
**Gerelateerd:** [ADR-065](ADR-065-POSITIONAL-PI-HEATING-CURVE.md) (positionele
regeling en stooklijnbasis), ADR-059 W3 (windterm ongewogen na de weging)

**Raakt:** alle drie drivers (Tuya, Aurora II, Aurora III) en de zusterrepo
(`lib/modbus/services/wind-correction-service.ts`, zelfde code).

## 1. Wat ging er mis (in gewone woorden, tot en met 3.15.0)

De windcorrectie moet de warmtepomp iets warmer laten stoken als het hard waait, omdat
een huis dan sneller afkoelt. In de huidige code gebeurt dat in de praktijk niet goed:

1. **De windfactor ligt vast op 0,006.** De leerfunctie `learnAlphaFromResidual()` wordt
   nergens aangeroepen, en de instelling `wind_alpha_manual` die de code leest, bestaat
   niet in de instellingen. `getEffectiveAlpha()` valt daardoor altijd terug op de
   standaardwaarde.
2. **De schaal is te klein.** De correctie is `α × wind (km/h) × ΔT / 100`. Bij 30 km/h
   en ΔT 20 °C is dat 0,036 °C. Dat komt overeen met 0,2 % extra warmteverlies; de
   literatuur wijst op enkele tot tientallen procenten (zie §2.1).
3. **Er is geen nulpunt.** De stooklijn en het gebouwmodel zijn afgestemd op het weer
   zoals het was, dus inclusief de gemiddelde wind. De correctie telt toch vanaf 5 km/h
   op en wordt nooit negatief. Met een realistische factor zou de pomp structureel te
   warm stoken.
4. **In de klassieke modus is het een snelheid.** Daar wordt de windterm elke 5 minuten
   bij de accumulator opgeteld (ADR-059 W1, begrensd op ±2 °C). Elke α betekent daar
   "°C per cyclus" in plaats van een vaste verschuiving.
5. **De documentatie belooft iets anders.** De handleidingen noemen α "geleerd of
   handmatig" en een tabel met 0,03–0,12, een factor 10 hoger dan de code.

**Wat merkt de pomp nu?** In de positionele modus niets van betekenis. In de klassieke
modus een kleine, constante duw omhoog (0,036 °C per cyclus bij 30 km/h), die de
comfortterm weer terugduwt. Dat is toeval, geen windcompensatie (zie §2.2).

## 2. Onderbouwing

### 2.1 Hoe groot is het windeffect

| Bron | Extra verlies bij 30 km/h | Opmerking |
|---|---|---|
| Code nu (α 0,006) | 0,2 % | |
| Literatuur infiltratie | 5 – 15 % (afgeleid) | Infiltratie 10–20 % van het winterverlies in gewone woningen (NIST BMS 45); 13–16 %, tot 50 % bij harde wind en geen beschutting (E3S 2020) |
| Gasunie/KNMI | ≈ 28 % bij ΔT 20 (afgeleid) | *Teff = T − v/1,5* (m/s), woningvoorraad, etmaalgemiddelden; bovengrens |

De rijen "afgeleid" zijn een eigen omrekening, niet aan metingen getoetst. Het verschil
tussen huizen (luchtdichtheid, beschutting) is minstens een factor 3.

### 2.2 Simulatie: maakt windcorrectie verschil?

**Opzet.** De closed-loop simulatie van ADR-065 (`test/simulation/coast-closed-loop.js`),
uitgebreid met wind (`WIND=1`, zie W7):

- woning C 20 kWh/K, UA 0,3 kW/K; de wind verandert UA als
  `UA × (1 + β × (wind − 15 km/h))`;
- windreeks per seed: schommeling rond 15 km/h plus twee stormen (dag 4: 18 uur tot
  +25 km/h, dag 9: 30 uur tot +35 km/h); gemiddeld 17–22 km/h, piek 43–58 km/h;
- de regeling ziet de wind per uur met ±20 % fout (zoals Open-Meteo);
- β 0,002 / 0,004 / 0,01 per km/h: weinig, gemiddeld en sterk windgevoelig
  (6 / 12 / 30 % extra verlies bij 30 km/h boven de referentie);
- 14 dagen, 5 seeds, mild (gemeten reeks) en koud (−8 K), radiatoren en vloerverwarming,
  positioneel (preset Kp 3, Ti 3 of 6 uur) en klassiek.

**Varianten:** geen correctie; code nu; code met α × 50 (0,3); dit voorstel (§3) met β
juist, × 2 en × 0,5.

**Positioneel, koud (−8 K)** — RMSE binnentemperatuur (°C) / uren per dag > 0,5 °C boven doel:

| β | Zonder wind | Geen correctie | Code nu | Code α 0,3 | Voorstel | Voorstel β × 2 | Voorstel β × 0,5 |
|---|---|---|---|---|---|---|---|
| Radiator 0,004 | 0,168 / 0,34 | 0,193 / 0,59 | 0,193 / 0,59 | 0,177 / 0,51 | 0,171 / 0,35 | 0,170 / 0,31 | 0,176 / 0,44 |
| Radiator 0,01 | 0,168 / 0,34 | 0,285 / 1,43 | 0,284 / 1,42 | 0,257 / 1,15 | 0,202 / 0,66 | 0,195 / 0,57 | 0,226 / 0,84 |
| Vloer 0,004 | 0,157 / 0,22 | 0,163 / 0,22 | 0,162 / 0,22 | 0,170 / 0,26 | 0,159 / 0,16 | 0,171 / 0,18 | 0,158 / 0,21 |
| Vloer 0,01 | 0,157 / 0,22 | 0,249 / 0,85 | 0,248 / 0,85 | 0,231 / 0,74 | 0,210 / 0,48 | 0,220 / 0,49 | 0,220 / 0,60 |

**Klassiek** — wind verandert de RMSE nauwelijks (0,35–0,64 °C met en zonder wind). Met
α × 50 stijgt de RMSE naar 0,44–0,78 °C met 7–14 uur per dag te warm. Het voorstel
(alleen de verandering van de windterm in de accumulator) is neutraal (±0,025 °C).

**Wanneer te warm** (positioneel, koud, β 0,01, uren > 0,5 °C boven doel op de dag na
de tweede storm, gemiddeld over 5 seeds): radiator zonder wind 0,0, zonder correctie
8,9, met het voorstel 3,4; vloer 0,0 / 5,6 / 3,3. Tijdens de stormen zelf koelt de
woning niet merkbaar af (uren > 0,5 °C onder doel blijven ≈ 0).

**Referentiewind** (positioneel, koud, β 0,01, radiator): geen correctie 0,285; referentie
10 / 15 / 20 / 25 km/h geeft 0,221 / 0,202 / 0,196 / 0,200. Het beste resultaat ligt
bij de werkelijke gemiddelde wind (≈ 19 km/h); elke referentie tussen 10 en 25 km/h is
beter dan geen correctie.

**Energie:** met het voorstel stijgt het verbruik met 0,1–1,2 %. De correctie verschuift
vooral warmte in de tijd.

### 2.3 Conclusie: realistisch en nuttig?

- **Beschut of luchtdicht huis (β ≤ 0,004):** de positionele PI met integraal vangt wind
  zelf op. Correctie scheelt hooguit 0,02 °C RMSE: niet merkbaar.
- **Windgevoelig huis (β ≈ 0,01) bij kou:** zonder correctie loopt de RMSE op van
  0,16–0,17 naar 0,25–0,29 °C, met 0,6–1,1 uur per dag extra meer dan 0,5 °C te warm.
  Dat te warm komt *na* de storm: de integraal is tijdens de storm opgelopen en zakt
  langzaam terug. Met de juiste β haalt de correctie 40–70 % van die verslechtering weg,
  met een β die een factor 2 mis zit nog een derde tot de helft.
- **Klassieke modus:** windcorrectie levert niets op en kan met een grotere factor
  flink schaden. De huidige kleine winst in de klassieke modus komt van een opwaartse
  duw, niet van windcompensatie.
- **Code nu:** doet in de positionele modus niets en in de klassieke modus iets wat niet
  bedoeld is.

Windcorrectie heeft dus alleen zin in de positionele modus en alleen voor windgevoelige
woningen. Het effect is bescheiden maar echt: minder naschieten na een storm.

## 3. Besluiten

### W1 — Nulpunt: correctie ten opzichte van de gemiddelde wind

De correctie rekent met `wind − referentiewind`. De referentie is het gemiddelde van de
uurgemiddelden van de wind die de service toch al ziet (flowkaart of Open-Meteo), over
de laatste 168 uren met gegevens, bewaard in de store (`wind_reference_hours`). Tot er
24 uurgemiddelden zijn, geldt 15 km/h. De wind wordt ook in de klassieke modus
verzameld, zodat de referentie klaar is bij een wisseling van modus.

Bij minder wind dan gemiddeld wordt de correctie negatief (iets lager stoken). Dat is
natuurkundig juist: de stooklijn is op gemiddelde wind afgestemd.

### W2 — Schaal en vorm: stooklijn bij een effectieve buitentemperatuur

```text
T_eff     = T_buiten − β × (wind − referentiewind) × (T_doel − T_buiten)
correctie = basis(T_eff) − basis(T_buiten)            begrensd op ± wind_max_correctie
```

Gebouwd als `correctie = helling × (T_buiten − T_eff)`, met de helling van de app-stooklijn
(`appCurveSlope()`, 0–3), dezelfde helling die de meekoppeling van de kamerdoelverschuiving
gebruikt (ADR-065 O16). Voor de app-stooklijn is dat precies `basis(T_eff) − basis(T_buiten)`.
Bij de eigen stooklijn van de warmtepomp als basis is het een benadering: die stooklijn
wordt niet opnieuw bij `T_eff` uitgelezen. `T_doel` is de gewenste binnentemperatuur. De
vorm met `× (T_doel − T_buiten)` past bij infiltratie (luchtstroom × ΔT).

### W3 — Alleen in de positionele modus

In de klassieke modus doet de windcorrectie niets. De hint bij de instelling zegt dat.
Bij een vlakke basis (`flat`, geen stooklijn bekend) is de correctie 0.

### W4 — Instelling: windgevoeligheid in drie standen

`wind_correction_enabled` blijft. Erbij komt een keuzelijst `wind_sensitivity`:

| Stand | β per km/h | Extra verlies bij 30 km/h boven gemiddeld | Voor |
|---|---|---|---|
| Beschut (`low`) | 0,002 | ≈ 6 % | Tussenwoning, luchtdicht, nieuwbouw |
| Gemiddeld (`medium`, standaard) | 0,004 | ≈ 12 % | Gewone woning |
| Onbeschut (`high`) | 0,01 | ≈ 30 % | Vrijstaand, open ligging, tochtig |

Drie standen in plaats van een getal, omdat een gebruiker β niet kan meten en de
simulatie laat zien dat een factor 2 mis nog steeds beter is dan geen correctie. `wind_max_correction` blijft
(0,5–5 °C) en begrenst nu in beide richtingen.

### W5 — Leren en dode code weg

`learnAlphaFromResidual()`, `learnedAlpha`, `learningCount`, het lezen van
`wind_alpha_manual` en de store-sleutels `wind_learned_alpha` / `wind_learning_count`
vervallen. De sleutels worden bij het starten eenmalig verwijderd (`unsetStoreValue`).
Ook `getLookupTable()`, `getWindDataHealth()` en `getDiagnostics()` vervallen als ze
nog steeds nergens worden aangeroepen.

### W6 — Documentatie rechtzetten

De α-tabel en "geleerd of handmatig" verdwijnen. In plaats daarvan komen de drie standen,
de beperking tot de positionele modus en het nulpunt.

### W7 — Simulatie in de repo

De windvariant uit §2.2 staat als `WIND=1`, `WINDREF=1` en `WINDDAYS=1` in
`test/simulation/coast-closed-loop.js`, zodat de resultaten herhaalbaar zijn. De
simulatie gebruikt een vaste referentiewind, de app het gemiddelde van 7 dagen.

## 4. Afwegingen en zwaktes

| Punt | Zwakte | Alternatief |
|---|---|---|
| Eén gesimuleerde woning | De getallen in §2.2 gelden voor één huis en een verzonnen windreeks; niet aan meetdata getoetst | Toetsen op meetdata zodra er een stormperiode in de logboeken zit (O2) |
| Referentie 7 dagen | Extra toestand om bij te houden en te bewaren; na een herstart zonder store 24 uur op 15 km/h | Vaste 15 km/h: eenvoudiger, maar op een winderige plek (kust, open land) structureel te laag. De simulatie toont dat een referentie 5–10 km/h naast het werkelijke gemiddelde nog steeds beter is dan geen correctie |
| Negatieve correctie | Bij windstil weer stookt de pomp iets lager; de gebruiker kan dat als "kouder" ervaren | Alleen positieve correctie: dan schuift het gemiddelde weer omhoog (punt 3 van §1) |
| Klassieke modus zonder wind | Wie nu klassiek met windcorrectie draait, verliest de kleine duw omhoog en kan het iets kouder krijgen | De verandering van de windterm in de accumulator zetten (getest: neutraal); voegt code toe zonder winst |
| Drie standen | Grof; een tochtig huis aan zee kan boven 0,01 zitten | Getal-instelling (0,000–0,020): fijner, maar niemand weet welk getal |
| Geen leren | β per huis blijft een gok van de gebruiker | Wind als vijfde invoer van het gebouwmodel (RLS), zie O1 |
| Wind zonder richting | Windrichting en beschutting per gevel tellen niet mee | Buiten scope |
| Helemaal niets bouwen | — | De windcorrectie schrappen (instellingen, service, flowkaarten). Eerlijk en eenvoudig, maar dan valt de winst voor windgevoelige huizen weg en verdwijnen flowkaarten die gebruikers in flows kunnen hebben |

## 5. Uitvoering (3.16.0)

| Stap | Code-delta | Flowkaarten |
|---|---|---|
| W1, W2, W5 | `lib/tuya/services/wind-correction-service.ts` en `lib/modbus/services/wind-correction-service.ts` (ook Aurora III), nu gelijk: `windCorrectionFor()`, referentiewind per uur, `calculateCorrection()` met doel, buitentemperatuur, basis en app-stooklijn; leren, handmatige α, `getLookupTable()`, `getWindDataHealth()`, `getDiagnostics()` en `isConfigured()` weg; oude store-sleutels verwijderd | `receive_external_wind_data`, `_modbus`, `_aurora3`: ongewijzigd |
| W3 | `lib/{tuya,modbus,aurora3}/services/adaptive-control-service.ts`: windterm alleen bij een stooklijnbasis (positioneel), ook negatief | Geen |
| W4 | `drivers/{intelligent-heat-pump,intelligent-heatpump-modbus,intelligent-heatpump-aurora3}/driver.settings.compose.json`: `wind_sensitivity` (vier talen), nieuwe hints | Geen |
| W6 | `ADVANCED_FLOWCARDS_GUIDE`, `Advanced_Features_Intro`, `ADAPTIVE_CONTROL_OVERVIEW`, `ADAPTIVE_CONTROL_GUIDE`, `BUILDING_INSIGHTS_GUIDE`, `BUILDINGMODEL_INSIGHTS_OVERVIEW`, `ADAPTIVE_CONTROL_COMPONENTS` (alle talen), store-persistentie-matrix, adaptive-control-architecture | — |
| W7 | `test/simulation/coast-closed-loop.js`; unittests `test/unit/wind-correction.test.js` | — |

Geen nieuwe capability. Migratie: de nieuwe instelling (`medium` als die ontbreekt) en het
eenmalig verwijderen van `wind_learned_alpha` en `wind_learning_count`.

## 6. Open punten

- **O1 — β leren per huis.** Wat het is: het gebouwmodel krijgt wind als vijfde invoer,
  zodat het zelf schat hoeveel wind het verlies verhoogt. Wat het beoogt: geen gok meer
  van de gebruiker. Waar het op wacht: of wind en de andere invoer (zon, interne warmte)
  in echte data uit elkaar te houden zijn. Eerst O2.
- **O2 — Toetsen op meetdata.** Wat het is: de binnentemperatuur, de I-term en de wind
  rond een echte storm naast elkaar leggen. Wat het beoogt: nagaan of het naschieten na
  een storm uit §2.2 ook in een echte woning optreedt. Waar het op wacht: een stormperiode
  in de stookperiode met de positionele modus aan.

## Bronnen

- [KNMI – graaddagen gasjaar 2021 (Teff = T − V/1,5)](https://www.knmi.nl/over-het-knmi/nieuws/graaddagen-in-gasjaar-2021)
- [KNMI-publicatie 219 – Effectieve temperatuur en graaddagen](https://www.knmi.nl/research/publications/effectieve-temperatuur-en-graaddagen-klimatologie-en-klimaatscenario-s)
- [NIST BMS 45 – wind en warmteverlies van woningen](https://nvlpubs.nist.gov/nistpubs/Legacy/BMS/nbsbuildingmaterialsstructures45.pdf)
- [E3S Web of Conferences (2020) – aandeel infiltratie in warmteverlies](https://doaj.org/article/d157f87958084104b2d03f3fb0965270)
- [LBL – Wind and infiltration interaction for small buildings](https://eta-publications.lbl.gov/sites/default/files/wind_and_infiltration_interaction_for_small_buildings.pdf)
