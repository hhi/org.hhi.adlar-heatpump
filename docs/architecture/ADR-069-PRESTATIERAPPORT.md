# ADR-069: Herziening van het prestatierapport

**Status:** Geïmplementeerd; niet getest op een echte Homey
**Datum:** 2026-12-07
**Beslissers:** -
**Versie:** 3.14.0
**Gerelateerd:** [ADR-004](ADR-004-AURORA3-DRIVER-MERGE.md) (services per
driver)

## Samenvatting voor de eigenaar

- Het rapport is een lijst met signalen met een score. Alleen wat gemeten
  wordt, krijgt een score: efficiëntie, het watercircuit en gezondheid.
- Efficiëntie vergelijkt de COP met de Carnot-grens van aanvoer- en
  buitentemperatuur. Daarmee hangt de beoordeling niet meer af van het weer.
- Gebouw, ontdooiing, energie en prijzen staan erbij ter informatie, zonder
  score. Koudemiddelwaarden zijn informatief: meetpunten en grenzen zijn voor
  deze modellen niet bevestigd.
- Efficiëntie en watercircuit gebruiken de momentopnames van de afgelopen
  24 uur. De uurscore springt daardoor niet meer mee met het aan- en uitgaan
  van de compressor.
- Adviezen noemen alleen een oorzaak die gemeten is. Alle teksten zijn in vier
  talen.
- Tokens en capabilities blijven gelijk; bestaande flows blijven werken.

## 1. Context

Het rapport kwam in v2.9.10 in één keer binnen, zonder ontwerpdocument of bron
voor de grenswaarden. De score wordt elk uur bijgewerkt
(`adlar_performance_score`, voor Insights) en om 23:00 komt de trigger
"Prestatierapport is beschikbaar". Bij de fixes van 3.13.6 bleek:

- Vaste grenzen los van buitentemperatuur, model en afgiftesysteem. Een
  aanvoer onder 35 °C heette "te laag", een lift boven 45 K "stooklijn te
  steil", een drukverschil boven 60 K "mogelijk koudemiddeltekort". Bij vorst
  en bij vloerverwarming gaven die elke dag een melding.
- Telemetrie werd beoordeeld op één moment. Draaide de compressor niet, dan
  telde elke controle als OK ("7/7 checks OK").
- Domeinen zonder meting kregen een score: prijzen vast 75, energie op basis
  van "kWh vandaag / 24", gebouw op de zekerheid van het model.
- Teksten: "is hoog" bij een te klein drukverschil, "bij deze temperatuur"
  zonder temperatuur, en detailteksten in elke taal Nederlands.

Zie ook `todo/prestatierapport-herziening.md` (lokaal) voor de bevindingen
per domein.

## 2. Besluiten

### 2.1 Wat een score krijgt

| Domein | Status | Gewicht |
| --- | --- | --- |
| Efficiëntie | score | 2,0 |
| Telemetrie (watercircuit) | score | 1,5 |
| Gezondheid | score | 1,5 |
| Gebouw, ontdooiing, energie, prijzen | informatief | — |

`totalDomains` is 3. Een domein dat nu niet beoordeeld kan worden (geen
verwarming in 24 uur), staat in de samenvatting als "Niet beoordeeld".

### 2.2 Efficiëntie: COP tegen de Carnot-grens

Per momentopname tijdens verwarmen:

```text
Carnot-COP = (T_aanvoer + 273,15) / (T_aanvoer − T_buiten)
rendement  = COP / Carnot-COP
```

Alleen bij een frequentie boven 0 Hz, ontdooien bekend en uit, een COP boven 0
en een verschil aanvoer − buiten van minstens 10 K. Het gemiddelde rendement
over 24 uur bepaalt de score: ≥ 0,45 → 95, ≥ 0,40 → 85, ≥ 0,35 → 75,
≥ 0,30 → 60, ≥ 0,25 → 45, anders 25. Voor lucht-waterwarmtepompen is 0,35–0,45
met watertemperaturen gebruikelijk; dit is een vuistregel, geen modelwaarde.

### 2.3 Watercircuit

Over de momentopnames tijdens verwarmen:

- ΔT aanvoer − retour: een signaal als in minstens de helft van de opnames
  ΔT boven 7 K ligt (ontwerp-ΔT is meestal ongeveer 5 K). Een lage ΔT is bij
  deellast normaal en geeft geen signaal.
- Debiet: een signaal als in minstens de helft van de opnames geen debiet is
  gemeten. Telt dubbel.

Informatief, op het moment van het rapport en alleen tijdens verwarmen:
aanvoer met de ingestelde doeltemperatuur, lift, persgasoververhitting,
condensatie-approach en druktemperatuurverschil. De controle "ΔT tegenover
compressor" vervalt.

### 2.4 Momentopnames

Elke rapportrun neemt een momentopname (hoogstens één per 50 minuten),
bewaard in de device store (`performance_report_samples`, maximaal 48, 24 uur).
De uurlijkse verversing vult de reeks; flowkaarten en de start na een herstart
voegen niets toe als de laatste opname jonger is dan 50 minuten.

### 2.5 Adviezen

| Advies | Wanneer |
| --- | --- |
| COP hoog / passend / laag | efficiëntiescore ≥ 95 / ≥ 60 / lager |
| Veel ontdooicycli | ≥ 4 in 24 uur en gemiddeld boven 7 °C buiten |
| Groot verschil aanvoer–retour | ΔT-signaal (2.3) |
| Geen debiet | debietsignaal (2.3) |
| Geen verbinding | `adlar_connection_active` is `false` |
| Storingscode actief | `adlar_fault` gevuld |
| Veel verbindingsonderbrekingen | meer dan 5 vandaag |

Adviezen over aanvoertemperatuur, lift, stooklijn, oververhitting,
drukverschil en energieverbruik vervallen.

### 2.6 Drie drivers, één inhoud

De drie services (`lib/tuya`, `lib/modbus`, `lib/aurora3`) zijn gelijk op de
tabel `CAPS` na. Aurora III meet geen hoge en lage druk en geen condensor;
die waarden blijven leeg.

## 3. Gevolgen

- Rapport-JSON: `deltaVsCompressor` en de veldjes `optimal` van de
  koudemiddelwaarden vervallen; `ok` staat alleen nog op controles met een
  score. Domeinen hebben de status `informational`. Flows die het JSON lezen op
  die velden, moeten worden aangepast.
- Na de update begint de reeks momentopnames leeg; het eerste uur heeft
  efficiëntie en telemetrie alleen een score als de compressor dan verwarmt.
- Bij een stilstaande compressor gedurende 24 uur is alleen gezondheid
  beoordeeld.

## 4. Alternatieven

- **Alleen teksten herstellen:** eerlijker, maar dezelfde valse meldingen bij
  vorst en vloerverwarming. Afgewezen.
- **Grenzen per buitentemperatuur:** vraagt meetgegevens per model die er niet
  zijn. De Carnot-vergelijking bereikt hetzelfde voor de COP zonder modeldata.
- **Rapport schrappen:** de score staat in Insights en in flows van
  gebruikers. Afgewezen.

## 5. Verificatie

- `test/unit/performance-report.test.js`: 56 tests over de drie drivers.
- `npm run build`, `npm test`, ESLint, `homey app validate --level publish`.
- Niet gedaan: testen op een echte Homey en vergelijken van de rendementen met
  gemeten installaties.
