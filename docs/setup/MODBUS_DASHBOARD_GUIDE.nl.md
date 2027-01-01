# Modbus Diagnose- en Dashboardhandleiding (Adlar Castra Aurora)

Deze handleiding beschrijft de ingebouwde lokale diagnose- en servicetools van de **Modbus-drivers** in de Adlar Castra Homey-app: de Aurora I/II-driver en de Aurora III-driver.

---

## 1. Overzicht

Beide drivers hebben een eigen dashboard op Homey Pro. U opent het op uw lokale netwerk om metingen te bekijken, ondersteunde instellingen te wijzigen of Modbus-registers te inspecteren.

### Belangrijkste eigenschappen

- **100% lokaal**: Geen externe cloudverbinding vereist.
- **Realtime monitoring**: Live weergave van alle gemeten temperaturen, drukwaarden, ventilatortoerentallen en compressorstatussen.
- **Stooklijneditor** (alleen Aurora I/II): Visuele afstelling van de verwarmingscurve.
- **Registerinspectie**: Gedetailleerd inzicht in Modbus-registers (P- en L-parameters bij Aurora I/II, input- en holdingregisters bij Aurora III).

---

## 2. Toegang en Configuratie

### Het dashboard openen

1. Open uw Modbus-warmtepomp in Homey en klik op het tandwiel.
2. Kopieer onder **Live monitoring** de volledige URL uit **Adres live monitoring**, inclusief de poort.
3. Open de URL in een browser op hetzelfde lokale netwerk als uw Homey Pro.

### Poortinstelling

| Model | Standaardpoort |
| --- | --- |
| Aurora I/II | `8090` |
| Aurora III | `8091` |

Als een poort al in gebruik is, pas dan **Poort live monitoring** aan, sla de instelling op en kopieer de bijgewerkte URL. Gebruik voor Aurora I/II en Aurora III aparte poorten als u beide drivers gebruikt.

---

## 3. Beschikbare Weergaven en Endpoints

| Endpoint | Omschrijving | Doel | Aurora I/II | Aurora III |
|---|---|---|---|---|
| `/` | **Live-overzicht** | Hoofdweergave met realtime status, temperaturen, vermogen en COP. | ✓ | ✓ |
| `/interactive` | **Interactieve bediening** | Direct overzicht met mogelijkheid om doeltemperaturen en werkmodi in te stellen. Bij Aurora III ook tapwaterfunctie, stille modus, bijverwarming en (experimenteel) aan/uit. | ✓ | ✓ |
| `/live` | **Categorieënoverzicht** | Alle actieve Homey capabilities gegroepeerd per categorie. | ✓ | ✓ |
| `/expert` | **Expert Registerweergave** | Overzicht van alle Modbus-registers met lees- en schrijftools. | ✓ | ✓ |
| `/changelog` | **Registerwijzigingen** | Logboek van recente registerwijzigingen en polladviezen. | ✓ | ✓ |
| `/grafieken` | **Grafieken** | Meetwaarden van de laatste 31 dagen met zoomen, totalen per periode en per dag, en opslaan als CSV. | ✓ | ✓ |
| `/heating-curve` | **Stooklijneditor** | Visuele simulator en editor voor een eigen lineaire stooklijn (curve slope & offset). | ✓ | — |

### De balk rechtsboven

Elke pagina heeft rechtsboven dezelfde balk, ook die van Aurora I/II via Tuya:

- **Dark**, **Light** of **Auto**. Auto volgt de stand van uw apparaat. Uw browser onthoudt de keuze per dashboard.
- De verbinding met de warmtepomp: verbonden, hapert of niet verbonden. **Homey niet bereikbaar** betekent dat de app
  zelf niet antwoordt.
- **Bijgewerkt**: de tijd van de laatste meting. Is die ouder dan een minuut, dan staat er **Verouderd**.
- De versie van de app.

Op een smal scherm staan alleen de pictogrammen van Dark, Light en Auto in de balk.

### Grafieken (Aurora I/II en Aurora III)

De pagina `/grafieken` toont wat de app zelf heeft opgenomen, met een punt per 5 minuten.

- De opname begint bij de installatie van versie 3.20.0. Oudere waarden uit Homey Insights staan er niet in.
- Sleep over de grafiek om in te zoomen. Met **Terug** gaat u stap voor stap naar de vorige periode.
- Klik of tik in de grafiek om moment A vast te leggen, en daarna moment B. Onder de grafiek staan de meetwaarden en
  instellingen van beide momenten naast elkaar.
- De knoppen boven de grafiek zijn gewijzigde instellingen. Kies er een om de periode ervoor en erna te vergelijken:
  even lange periodes van hooguit 3 dagen.
- De lijst **Gewijzigde instellingen** noemt de oude en nieuwe waarde en wie de wijziging deed. De app volgt de
  instellingen die zij regelmatig leest: 57 bij Aurora I/II en 16 bij Aurora III. De overige P-waarden staan niet in de
  lijst.
- De tijd in de lijst is het moment waarop de app de wijziging zag. Een wijziging op het bedieningspaneel verschijnt
  binnen ongeveer 5 minuten, een wijziging terwijl de app uit stond zodra er weer verbinding is.
- Automatische aanpassingen van de ingestelde temperatuur zijn eerst verborgen; met een vinkje maakt u ze zichtbaar.
- **Huidige instellingen** toont elke instelling die de app volgt, met de waarde, de naam van de fabrikant, het adres, het
  toegestane bereik als dat bekend is, en de laatste wijziging. Zoek op nummer, naam of adres. Klik op een instelling om
  haar verloop onder de grafieken te zien, hooguit vier tegelijk. Wijzigen doet u op de pagina **Expert**.
- Onder **Zelf reeksen kiezen** staan alleen de meetwaarden die uw warmtepomp levert.
- Aurora III geeft de ventilator in toeren per minuut en de druk in kPa. De schaal van de druk is nog niet met een
  meting bevestigd: gebruik die lijnen voor het verloop, niet voor de precieze waarde.
- De COP van een periode is de som van de warmte gedeeld door de som van de stroom. In de lijn staat alleen een COP
  als er in dat punt minstens 20 Wh stroom is gebruikt.
- Stond Homey of de app uit, dan blijft er een gat. **Gemeten** geeft aan welk deel van de tijd is gemeten.
- De tijden volgen de tijdzone van Homey, ook in het CSV-bestand.
- Met de instelling **Meetwaarden bewaren** zet u de opname uit. De app wist dan de bewaarde waarden en wijzigingen.

---

## 4. Veiligheidsinstructies voor Expert-tools

> [!WARNING]
> **Voorzichtigheid geboden bij registerschrijfopdrachten** Het handmatig wijzigen van Modbus-registers via de `/expert` weergave beïnvloedt direct de interne werking van de warmtepompcontroller.
>
> - Wijzig registers uitsluitend als u bekend bent met de fabrikantspecificaties van Adlar.
> - Noteer altijd de oorspronkelijke registerwaarde vóórdat u een wijziging doorvoert.
> - De Aurora I/II-driver is standaard geoptimaliseerd voor de R32-registermap.

<!-- aparte callouts -->

> [!IMPORTANT]
> **Toegangscode voor wijzigen** Meekijken kan zonder aanmelding vanaf ieder apparaat op uw lokale netwerk. Voor het wijzigen van waarden vraagt het dashboard één keer per browser om de toegangscode. U vindt die in Homey bij de instellingen van de warmtepomp, onder **Toegangscode live monitoring**. Met **Nieuwe toegangscode maken** vervalt de oude code in alle browsers. Na vijf onjuiste codes wacht het dashboard een minuut. Gebruik de dashboards alleen op een vertrouwd netwerk en stel ze niet open naar internet.
