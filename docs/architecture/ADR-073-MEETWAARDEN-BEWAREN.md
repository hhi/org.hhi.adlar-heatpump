# ADR-073: Meetwaarden van 31 dagen bewaren in een eigen bestand

**Status:** Geïmplementeerd voor Aurora I/II via Modbus; er is nog geen pagina die de waarden toont
**Datum:** 2026-12-31
**Beslissers:** -
**Versie:** 3.20.0
**Gerelateerd:** [ADR-072](ADR-072-BEREKENDE-WAARDEN.md)

**Raakt:** Aurora I/II via Modbus. Aurora III en Tuya volgen later met dezelfde indeling.

## 1. Aanleiding

Grafieken in live monitoring hebben een geschiedenis nodig. Een app kan Homey Insights niet teruglezen, en de store van
het apparaat is ongeschikt: elke `setStoreValue` kost processortijd voor de hele store.

## 2. Besluit

1. **Eén bestand per warmtepomp** met een vaste grootte van 2,3 MB, in `/userdata/.history/`. Per 5 minuten één regel van
   256 bytes; na 31 dagen wordt de oudste overschreven.
2. **Meetwaarden** krijgen per regel de laagste, de gemiddelde en de hoogste waarde. Het gemiddelde weegt naar tijd, want
   de app meet niet altijd even vaak.
3. **Energie, warmte, kosten, starts en draaitijd zijn sommen.** Ze komen van dezelfde plek als de bestaande tellers. De
   COP over een periode is de som van de warmte gedeeld door de som van de stroom.
4. **Een gat blijft leeg.** Een meting geldt hooguit een minuut, of drie keer het ingestelde interval als dat langer is.
   De binnentemperatuur komt van een sensor of Flow buiten de app, en Homey houdt de laatste waarde vast. Verandert die
   24 uur niet, dan volgt een gat. Dat is dezelfde grens als in de regeling (ADR-067). De eerste 24 uur na uitval van de
   sensor staan dus nog wel als vlakke lijn in de opname.
5. **De lopende regel wordt elke minuut geschreven.** Homey roept `onUninit` niet aan bij een update of herstart (Homey Pro
   2026, gemeten op 2026-12-31); dan ontbreekt hooguit één minuut. De app gaat daarna verder in dezelfde regel.
6. **Een fout met het bestand raakt de warmtepomp niet.** Er komt één waarschuwing in het log. Bij de volgende regel
   probeert de app het opnieuw. Een beschadigd of verdwenen bestand wordt opnieuw gemaakt; de oude waarden zijn dan weg.
7. **De instelling "Meetwaarden bewaren" staat standaard aan.** Uitzetten of de warmtepomp verwijderen wist het bestand.

## 3. Privacy

Homey geeft bestanden in `/userdata` aan iedereen die de naam kent, ook via internet en zonder aanmelding. Bestanden in een
map die met een punt begint, geeft Homey niet; dat is op een Homey Pro (2026) nagegaan. Als tweede beveiliging is de naam
willekeurig. Die staat alleen in de store van het apparaat en mag nooit in het log komen.

## 4. Indeling van het bestand

Alle getallen zijn little-endian. De plaats van een regel is `floor(tijd / 300) mod 8928`, met de tijd in seconden UTC.

| Deel | Inhoud |
|---|---|
| Kop, 64 bytes | `ADLH`, versie (uint16), bytes per regel (uint16), aantal regels (uint32), seconden per regel (uint32) |
| Regel, byte 0–3 | begin van de 5 minuten (uint32, seconden UTC); een andere tijd betekent: geen waarde |
| Regel, byte 4–5 | gemeten seconden (uint16) |
| Regel, vanaf byte 16 | 40 kolommen van 6 bytes |
| Kolom met meetwaarde | laagste, gemiddelde, hoogste (int16); −32768 is geen waarde |
| Kolom met som | int32; −2147483648 is geen waarde |

De kolommen en factoren staan in `HISTORY_VALUES` en `HISTORY_TOTALS` in `lib/shared/measurement-history.ts`. Een plaats
verandert nooit; een nieuwe reeks krijgt een vrije kolom. Een andere versie in de kop betekent opnieuw beginnen.

## 5. Gevolgen

- Geen extra verkeer met de warmtepomp en geen nieuwe capabilities.
- Zomer- en wintertijd hebben geen invloed, want de tijd is UTC.
- Een waarde die niet in de kolom past, telt als niet gemeten.
- Springt de klok terug, dan overschrijven nieuwe metingen de regels van die minuten.
