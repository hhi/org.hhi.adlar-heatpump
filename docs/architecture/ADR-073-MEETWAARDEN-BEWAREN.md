# ADR-073: Meetwaarden en instellingen van 31 dagen bewaren in eigen bestanden

**Status:** Geïmplementeerd voor de drie drivers, met een pagina in live monitoring
**Datum:** 2026-12-31
**Beslissers:** -
**Versie:** 3.20.0
**Gerelateerd:** [ADR-072](ADR-072-BEREKENDE-WAARDEN.md), [ADR-068](ADR-068-TUYA-DASHBOARD.md)

**Raakt:** Aurora I/II en Aurora III via Modbus, en Aurora I/II via Tuya. Alle drie gebruiken dezelfde indeling.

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

## 5. De pagina met grafieken

`/grafieken` staat in `public/dashboard-charts.html`; `charts-data.js` rekent en `charts.js` tekent. De routes staan
in `lib/shared/history-routes.ts`; de drie dashboards delen ze.

1. **De browser krijgt het hele bestand en rekent zelf** (`GET /api/history`, 2,3 MB). Omzetten naar JSON kost Homey
   ruim twintig keer zoveel tijd als inlezen. `GET /api/history/info` geeft de teksten, de tijdzone en de kolommen.
2. **Alleen lezen.** Er is geen schrijfroute en dus geen toegangscode, net als bij de andere meetwaarden. De
   bestandsnaam gaat niet naar de browser.
3. **De klok van de app telt.** Het antwoord heeft de tijd van Homey in `X-Adlar-Time`. Een regel met een andere
   begintijd dan verwacht hoort bij een vorige ronde en telt niet mee.
4. **Dagen volgen de tijdzone van Homey**, dus een dag kan 23 of 25 uur duren.
5. **COP en gemiddelde prijs** gebruiken alleen de regels waarin beide sommen er zijn. In de lijn staat een COP vanaf
   20 Wh stroom per punt; daaronder zegt het getal niets.
6. **Een reeks die de warmtepomp niet levert, ontbreekt in de keuze.** Een gat blijft een gat, en elke periode
   vermeldt welk deel gemeten is.
7. **Licht en donker volgen de keuze in de balk rechtsboven**, zoals op de andere pagina's. De lijnkleuren hebben
   per stand een eigen waarde, gecontroleerd op contrast en kleurenblindheid; wijzig ze niet los van elkaar.

## 6. Gewijzigde instellingen

`lib/shared/settings-history.ts` bewaart de wijzigingen; `lib/modbus/protocol/recorded-settings.ts` bepaalt welke registers
meedoen en geeft ze een naam, eenheid en schaal.

1. **57 registers:** de 46 bewaakte instellingen, plus de ingestelde temperaturen, de modus, aan/uit, de gekozen stooklijnen
   en de waterregeling (P116). De app leest ze al, elke 30 seconden of elke 5 minuten. Registers die zij alleen bij het
   verbinden leest, doen niet mee: een wijziging valt daar te laat op.
2. **Alleen wijzigingen:** tijd, adres, oude en nieuwe waarde, en herkomst. Daarnaast de huidige waarde met het moment waarop
   zij bekend werd. De waarde op een eerder moment is de oude waarde van de eerstvolgende wijziging, dus een periodieke
   volledige stand is niet nodig.
3. **Herkomst** komt van `withWriteOrigin` bij een eigen schrijfactie. Ziet de app een andere waarde bij het uitlezen, dan is
   de wijziging van buiten de app, tijdens stilstand gedaan of door de warmtepomp aangepast na een eigen schrijfactie.
4. **Automatisch** heet een wijziging door de adaptieve regeling, of van buiten bij een temperatuur die de stooklijn volgt.
   De pagina verbergt die eerst, anders verdwijnen de andere wijzigingen ertussen.
5. **Grenzen:** 31 dagen en 5.000 wijzigingen. Bij meer wijkt de oudste regel van het register met de meeste wijzigingen.
   Een register krijgt hooguit drie regels per 5 minuten; daarna wordt de laatste regel bijgewerkt.
6. **Eigen bestand** (JSON) in dezelfde map, ook met een willekeurige naam. De app schrijft het in zijn geheel naar een
   tijdelijk bestand, dat daarna het oude vervangt. Een losse wijziging gaat er direct in, maar het schrijven gebeurt
   hooguit één keer per minuut. Met een instelling die elke 30 seconden wisselt, is dat 245 in plaats van 490 MB per dag.
   Stopt de app onverwacht binnen die minuut, dan verschijnt de laatste wijziging na de herstart als "buiten de app".
7. **Een leesfout wist niets.** Lukt het lezen bij het starten niet, dan blijft het bestand ongemoeid. De app onthoudt wat
   zij intussen ziet, probeert het elke minuut opnieuw en voegt het dan toe. Alleen een beschadigd bestand wordt opnieuw
   gemaakt.
8. **De pagina** haalt `GET /api/history/settings` elke minuut op, los van de meetwaarden. Mislukt dat, dan blijven de
   grafieken werken. Vóór en na een wijziging zijn even lang: hele uren, hooguit 3 dagen.
9. **De lijst met huidige instellingen** komt uit hetzelfde antwoord en vraagt dus geen extra verkeer. De driver bepaalt de
   groepen en hun volgorde, en geeft de naam van de fabrikant mee (`factoryName`). Het bereik staat er alleen bij getallen
   waarvan de documentatie beide grenzen geeft; niet bij Aurora III, want die grenzen zijn van Aurora II overgenomen en niet
   bevestigd. Standaardwaarden ontbreken, want voor de meeste registers zijn die niet bekend.
10. **Stand van de lijst:** het einde van het laatste gemeten punt, of de laatste wijziging als die later is. Zonder
    verbinding blijft die tijd staan.

## 7. Aurora III

De indeling, de pagina en de regels hierboven gelden ook voor Aurora III. Dit verschilt:

1. **Meetwaarden:** hoge en lage druk in kPa in plaats van de verzadigingstemperaturen, elk in een eigen kolom. De schaal is
   nog niet op een echte warmtepomp nagegaan; de pagina meldt dat. Het debiet komt in m³/h en wordt opgeslagen in L/min.
2. **Ventilator:** toeren per minuut in plaats van Hz, dus een eigen grafiek. `/api/history/info` geeft de eenheid door in
   `fanUnit`. De kolom is dezelfde.
3. **Instellingen:** 16, uit de bedieningsregisters 4-2100 tot en met 4-2114, behalve het gereserveerde 4-2104
   (`lib/aurora3/protocol/recorded-settings.ts`). De app leest ze elke 30 seconden. Register 4-2103 bevat drie instellingen in
   zijn bits: het bestand bewaart het register, de pagina toont alleen de instellingen die echt wijzigden.
4. **Herkomst:** de app onthoudt nu ook bij Aurora III wie een register schreef. Dat dient alleen de geschiedenis; de
   wijzigingslog in live monitoring is niet veranderd.
5. **Stooklijn:** Aurora III heeft geen pagina daarvoor, dus die link ontbreekt bij de grafieken. Haar eigen klimaatcurve staat
   in uitvoerregisters en past de ingestelde temperaturen niet aan; geen enkele wijziging van buiten telt dus als automatisch.

Alles is alleen met een nagebootste Aurora III gecontroleerd.

## 8. Aurora I/II via Tuya

De indeling, de pagina en de regels hierboven gelden ook voor Tuya. Dit verschilt:

1. **Alleen wijzigingen komen binnen.** De laatste melding van een datapunt (DPS) geldt zolang er verbinding is. De app neemt
   op bij elke melding en elke 30 seconden. Duurt een onderbreking langer dan een minuut, dan vervallen de oude waarden en
   begint elke reeks pas weer bij een nieuwe melding. Kortere onderbrekingen, die bij Tuya vaak voorkomen, geven geen gat.
2. **Meetwaarden:** geen doelfrequentie, pompsturing of druk, want de warmtepomp geeft die niet via Tuya. Het vermogen is de
   externe meting als die er is, anders DPS 104.
3. **Instellingen:** de 8 datapunten die de app kan wijzigen (`lib/tuya/definitions/recorded-settings.ts`). Modi en curves zijn
   teksten; het bestand bewaart hun plaats in een vaste lijst, dus een nieuwe tekst komt altijd achteraan. Een tekst die de app
   niet kent, wordt niet bewaard. De betekenis van DPS 10 is niet bevestigd; de pagina toont daar het kale getal.
4. **Herkomst:** Tuya meldt niet wie iets wijzigde. De app onthoudt wat zij stuurt en vergelijkt dat met de eerstvolgende andere
   melding binnen 10 minuten. Dezelfde waarde krijgt de eigen herkomst; een andere waarde heet door de warmtepomp aangepast.
   De rest is van buiten de app, of tijdens een onderbreking gewijzigd. Meldt de warmtepomp na een onderbreking nog de oude
   waarde, dan is de opdracht verloren gegaan en telt ze niet meer. De adaptieve regeling schrijft bij Tuya niet.
5. **Automatisch:** staat er een stooklijn aan (DPS 13), dan telt een wijziging van DPS 4 van buiten de app als automatisch. Of de
   warmtepomp die waarde dan echt zelf wijzigt, is niet vastgesteld.
6. **Meer warmtepompen in één dashboard:** elke heeft eigen bestanden. De keuze staat in het adres (`?device=`); zonder keuze
   is het de eerste. Een onbekende keuze geeft geen gegevens, nooit die van een andere warmtepomp. De andere pagina's tonen nog
   altijd alleen de eerste.
7. **Taal:** de keuze in live monitoring gaat mee (`?language=`). Duits en Frans bestaan alleen voor de grafieken; de namen van de
   andere pagina's zijn dan Engels.

Alles is alleen met een nagebootste Tuya-warmtepomp gecontroleerd.

## 9. Gevolgen

- Geen extra verkeer met de warmtepomp en geen nieuwe capabilities.
- Zomer- en wintertijd hebben geen invloed, want de tijd is UTC.
- Een waarde die niet in de kolom past, telt als niet gemeten.
- Springt de klok terug, dan overschrijven nieuwe metingen de regels van die minuten.
