# Dashboardcatalogus

[Gebruikershandleidingen](../../README.nl.md) · [Modbus-dashboardhandleiding](../MODBUS_DASHBOARD_GUIDE.nl.md)

Bekijk per driver de schermen van het lokale dashboard. Klik op een tabnaam
om het volledige screenshot te openen.

Open uw eigen dashboard via **Adres live monitoring** in de apparaatinstellingen
van Homey. Daar staat de volledige URL met de dashboardpoort. Wilt u een
andere poort gebruiken, wijzig dan **Poort live monitoring**, sla op en
kopieer de bijgewerkte URL. De tabellen gebruiken paden vanaf dat adres.

Meekijken kan zonder code. Wijzigt u een waarde, dan vraagt het dashboard één
keer per browser om de **Toegangscode live monitoring** uit dezelfde
apparaatinstellingen.

| Driver | Standaardpoort | Screenshots |
| --- | ---: | ---: |
| [Aurora I/II via Tuya](#aurora-i-en-ii-via-tuya) | `8092` | 7 |
| [Aurora I/II via Modbus](#aurora-i-en-ii-via-modbus) | `8090` | 7 |
| [Aurora III via Modbus](#aurora-iii-via-modbus) | `8091` | 6 |

De beelden zijn vastgelegd op 29 november 2026.

## Aurora I en II via Tuya

| Tab | Pad | Wat u ziet |
| --- | --- | --- |
| [Dashboard](dashboard-catalog/images/tuya/01-dashboard.jpg) | `/` | Overzicht van metingen, bedrijfsstatus, energie en rendement. |
| [Interactief](dashboard-catalog/images/tuya/02-interactief.jpg) | `/interactive` | Bediening van de schakelaar, verwarmingsmodus en ondersteunde temperaturen. |
| [Live](dashboard-catalog/images/tuya/03-live.jpg) | `/live` | Actuele apparaatwaarden per categorie. |
| [Expert](dashboard-catalog/images/tuya/04-expert.jpg) | `/expert` | Tuya-datapunten doorzoeken op nummer, functie of eenheid. |
| [Wijzigingen](dashboard-catalog/images/tuya/05-wijzigingen.jpg) | `/changelog` | Vorige en actuele waarden per Tuya-datapunt vergelijken. |
| Grafieken | `/grafieken` | Meetwaarden en gewijzigde instellingen van de laatste 31 dagen, met totalen per periode en per dag. |
| [Stooklijn](dashboard-catalog/images/tuya/06-stooklijn.jpg) | `/heating-curve` | De gerapporteerde Tuya-curve en de lineaire app-stooklijn bekijken. |
| [Processchema](dashboard-catalog/images/tuya/07-processchema.jpg) | `/processchema` | Koudemiddelcircuit en watercircuit met actuele metingen, COP en historie. |

### Grafieken

De pagina werkt zoals beschreven in de
[Modbus-dashboardhandleiding](../MODBUS_DASHBOARD_GUIDE.nl.md#grafieken-aurora-iii-en-aurora-iii).
Via Tuya gelden deze verschillen:

- Hebt u meer warmtepompen, dan kiest u bovenaan welke u ziet. De andere tabs
  tonen de eerste.
- De lijst **Gewijzigde instellingen** volgt 8 instellingen: aan/uit, de modi,
  de ingestelde temperaturen en de gekozen curves.
- De warmtepomp meldt een wijziging op het bedieningspaneel zelf, dus die
  verschijnt meestal binnen een minuut.
- Na een onderbreking van meer dan een minuut blijft een lijn leeg tot de
  warmtepomp die waarde opnieuw meldt.
- De doelfrequentie, de pompsturing en de druk ontbreken: de warmtepomp geeft
  ze niet via Tuya.

### Expert, Wijzigingen en Stooklijn

- **Expert** zoekt ook op waarde en capability. U kunt de datapunten ordenen
  op DPS-nummer, functie of eenheid en filteren op beschrijfbare datapunten.
  Bij DPS 27 (compressorstatus) toont **Ruwe waarde** het signaal van de
  warmtepomp en **Waarde** de status die de app uit de compressorfrequentie
  afleidt. Die twee kunnen verschillen als de compressor stilstaat.
- **Wijzigingen** biedt zoek- en sorteeropties en een filter voor gewijzigde
  datapunten. U kunt het gefilterde overzicht exporteren als JSON of
  Markdown. De app houdt de statistieken bij terwijl de tab gesloten is.
  Na een herstart van de app beginnen de statistieken opnieuw.
- **Stooklijn** toont de gekozen Tuya-curve en, als de parameters beschikbaar
  zijn, de lineaire stooklijn van de app. Voor de Tuya H- en L-curves toont de
  tab de ingestelde keuze.

## Aurora I en II via Modbus

| Tab | Pad | Wat u ziet |
| --- | --- | --- |
| [Dashboard](dashboard-catalog/images/aurora-i-ii/01-dashboard.jpg) | `/` | Overzicht van de actuele Modbus-metingen en bedrijfsstatus. |
| [Interactief](dashboard-catalog/images/aurora-i-ii/02-interactief.jpg) | `/interactive` | Actuele metingen bekijken en ondersteunde standen en doeltemperaturen wijzigen. |
| [Live](dashboard-catalog/images/aurora-i-ii/03-live.jpg) | `/live` | Actuele apparaatwaarden per categorie. |
| [Expert](dashboard-catalog/images/aurora-i-ii/04-expert.jpg) | `/expert` | Registers opzoeken op adres, P- of L-parameter en naam. |
| [Change Log](dashboard-catalog/images/aurora-i-ii/05-change-log.jpg) | `/changelog` | Registerwaarden, wijzigingen en aanbevolen pollgroepen bekijken. |
| Grafieken | `/grafieken` | Meetwaarden en gewijzigde instellingen van de laatste 31 dagen, met totalen per periode en per dag. |
| [Stooklijn](dashboard-catalog/images/aurora-i-ii/06-stooklijn.jpg) | `/heating-curve` | De aangepaste Modbus-stooklijn bekijken en instellen met de editor voor L28 en L29. |
| [Processchema](dashboard-catalog/images/aurora-i-ii/07-processchema.jpg) | `/processchema` | Koudemiddel- en watercircuit met metingen en het actuele stooklijnwerkpunt. |

## Aurora III via Modbus

| Tab | Pad | Wat u ziet |
| --- | --- | --- |
| [Dashboard](dashboard-catalog/images/aurora-iii/01-dashboard.jpg) | `/` | Overzicht van de actuele Modbus-metingen en bedrijfsstatus. |
| [Interactief](dashboard-catalog/images/aurora-iii/02-interactief.jpg) | `/interactive` | Actuele metingen en bedieningsopties voor ruimteverwarming en tapwater. |
| [Live](dashboard-catalog/images/aurora-iii/03-live.jpg) | `/live` | Actuele apparaatwaarden per categorie. |
| [Expert](dashboard-catalog/images/aurora-iii/04-expert.jpg) | `/expert` | De registergroepen van Aurora III opzoeken in de adresweergave. |
| [Change Log](dashboard-catalog/images/aurora-iii/05-change-log.jpg) | `/changelog` | Registerwaarden en wijzigingen bekijken. Dit beeld toont alle waargenomen registers. |
| Grafieken | `/grafieken` | Meetwaarden en gewijzigde instellingen van de laatste 31 dagen, met totalen per periode en per dag. |
| [Processchema](dashboard-catalog/images/aurora-iii/06-processchema.jpg) | `/processchema` | Koudemiddel- en watercircuit met actuele waarden, historie en stooklijnwerkpunt. |
