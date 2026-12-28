# Adlar Warmtepomp App - Configuratiegids

Deze gids beschrijft alle configureerbare instellingen van de Adlar Warmtepomp Homey app. Elke instelling wordt uitgelegd met praktische voorbeelden en aanbevelingen.

---

## 🔗 Instellingen Groepen & Afhankelijkheden

| # | Groep | Vereist | Optioneel |
|---|-------|---------|-----------|
| 1 | **Verbindingsinstellingen** | - | - |
| 2 | **COP Instellingen** | - | Vermogensmeting (voor nauwkeurigheid) |
| 3 | **Functie Instellingen** | App herstart | - |
| 4 | **Flow Kaart Afhandeling** | App herstart | - |
| 5 | **Adaptieve regeling** (zes groepen; wegingsfactoren: rij 10) | Binnentemperatuur via flowkaart, Binnentemperatuur gewenst | - |
| 6 | **Gebouwmodel Leren** | - | - |
| 7 | **Gebouw Inzichten** | Gebouwmodel Leren AAN | Min. betrouwbaarheid |
| 8 | **Energieprijs Optimalisatie** | Adaptive Control AAN, Internet | Dynamisch tarief |
| 9 | **COP Optimalisatie** | COP Berekening AAN, Adaptive Control | 1+ week data |
| 10 | **Adaptieve regeling: wegingsfactoren** | Adaptieve regeling aan | - |
| 11 | **Diagnostiek** | - | - |
| 12 | **Energie Beheer** | - | Vermogensmeting |

```
┌──────────────────┐
│ 1. Verbinding    │  Basis - altijd nodig
└────────┬─────────┘
         │
         ▼
┌──────────────────┐     ┌──────────────────┐
│ 2. COP Settings  │────▶│ 9. COP Optimizer │
└──────────────────┘     └──────────────────┘
         │                        ▲
         │                        │
         ▼                        │
┌──────────────────┐              │
│ 5. Adaptive Temp │──────────────┤
│    Control       │              │
└────────┬─────────┘              │
         │                        │
    ┌────┴────┬───────────────────┤
    ▼         ▼                   │
┌────────┐ ┌────────────────┐     │
│ 10.    │ │ 8. Price       │─────┘
│Weights │ │    Optimizer   │
└────────┘ └────────────────┘

┌──────────────────┐     ┌──────────────────┐
│ 6. Building      │────▶│ 7. Building      │
│    Model         │     │    Insights      │
└──────────────────┘     └──────────────────┘
```

---

## 📖 Inhoudsopgave

1. [Verbindingsinstellingen](#1-verbindingsinstellingen)
2. [COP (Prestatiecoëfficiënt) Instellingen](#2-cop-prestatiecoëfficiënt-instellingen)
3. [Functie Instellingen](#3-functie-instellingen)
4. [Flow Kaart Afhandeling](#4-flow-kaart-afhandeling)
5. [Adaptieve regeling](#5-adaptieve-regeling)
6. [Gebouwmodel Leren](#6-gebouwmodel-leren)
7. [Gebouw Inzichten & Aanbevelingen](#7-gebouw-inzichten--aanbevelingen)
8. [Energieprijs Optimalisatie](#8-energieprijs-optimalisatie)
9. [COP Optimalisatie](#9-cop-optimalisatie)
10. [Adaptieve regeling: wegingsfactoren](#10-adaptieve-regeling-wegingsfactoren)
11. [Diagnostiek](#11-diagnostiek)
12. [Energie Beheer](#12-energie-beheer)

---

## 1. Verbindingsinstellingen

Deze instellingen zijn nodig om verbinding te maken met je Adlar warmtepomp via het lokale Tuya protocol.

### Device ID (Apparaat ID)
- **Functie**: Unieke identificatie van je warmtepomp
- **Formaat**: Alfanumerieke code (bijv. `bf1234567890abcdef`)
- **Hoe verkrijgen**: Via Tuya IoT Platform of tijdens pairing proces
- **Let op**: Wijzigen triggert automatisch een herverbinding

### Local Key (Lokale Sleutel)
- **Functie**: Beveiligingssleutel voor versleutelde communicatie
- **Formaat**: Hexadecimale string (bijv. `a1b2c3d4e5f6g7h8`)
- **Hoe verkrijgen**: Via Tuya IoT Platform of tijdens pairing proces
- **Beveiliging**: Wordt versleuteld opgeslagen in Homey

### IP Address (IP-adres)
- **Functie**: Lokaal netwerkadres van je warmtepomp
- **Waarde**: IPv4 formaat (bijv. `192.168.1.100`)
- **Aanbeveling**: Stel een vast IP-adres in via je router (DHCP reservering)
- **Waarom vast IP**: Voorkomt verbindingsproblemen na router herstart

### Protocol Version (Protocolversie)
- **Functie**: Tuya communicatie protocol versie
- **Opties**:
  - **3.3** (standaard) - Meest gangbaar voor oudere apparaten
  - **3.4** - Nieuwere apparaten vanaf 2020
  - **3.5** - Nieuwste protocol met verbeterde beveiliging
- **Hoe kiezen**: Controleer in Tuya IoT Platform of gebruik 3.3 als default
- **Automatische herverbinding**: Apparaat maakt automatisch opnieuw verbinding na wijziging

---

## 2. COP (Prestatiecoëfficiënt) Instellingen

COP (Coefficient of Performance) meet de efficiëntie van je warmtepomp: hoeveel warmte (kW) je krijgt per verbruikte elektriciteit (kW). Bijvoorbeeld: COP 4.0 betekent 4 kW warmte uit 1 kW elektriciteit.

### COP Berekening Inschakelen
- **Standaard**: Ingeschakeld
- **Functie**: Berekent automatisch de efficiëntie van je warmtepomp
- **Waarom nuttig**:
  - Inzicht in prestaties
  - Vroeg detecteren van problemen (COP < 2.0 kan op storing wijzen)
  - Basis voor optimalisatie algoritmes
- **Aanbeveling**: Altijd ingeschakeld laten

### COP Berekenings Methode

**Aurora I/II via Tuya.** Deze driver biedt het keuzeveld voor de COP-berekeningsmethode. Bij Aurora I/II via Modbus en Aurora III via Modbus kun je de COP-berekening in- of uitschakelen.

De app ondersteunt 6 verschillende berekeningsmethoden met verschillende nauwkeurigheid:

| Methode | Nauwkeurigheid | Vereiste Sensoren | Wanneer Gebruiken |
|---------|---------------|-------------------|-------------------|
| **Auto** (aanbevolen) | Beste beschikbaar | Automatisch | Standaard - kiest beste methode |
| Direct thermisch | ±5% | Thermische vermogen sensor | Meest accuraat, indien beschikbaar |
| Vermogen module | ±8% | Externe vermogensmeter | Met slimme stekker of kWh-meter |
| Koelmiddel circuit | ±12% | Temperatuur + druk sensoren | Standaard interne sensoren |
| Carnot schatting | ±15% | In/uit temperaturen | Theoretische benadering |
| Klep correlatie | ±20% | Klep posities | Op basis van systeemgedrag |
| Temperatuur verschil | ±30% | Alleen temperaturen | Minst accuraat, basis schatting |

### COP Outlier Detectie
- **Standaard**: Ingeschakeld
- **Functie**: Detecteert onrealistische COP waarden die wijzen op:
  - Sensor storingen
  - Verkeerde metingen
  - Tijdelijke systeem afwijkingen
- **Waarom belangrijk**: Voorkomt dat foutieve data je gemiddeldes en optimalisaties verstoort

### Minimale Geldige COP
- **Standaard**: 0.5
- **Bereik**: 0.1 - 2.0
- **Functie**: Waarden onder deze drempel worden als outlier gemarkeerd

### Maximale Geldige COP
- **Standaard**: 8.0
- **Bereik**: 4.0 - 15.0
- **Functie**: Waarden boven deze drempel worden als outlier gemarkeerd

---

## 3. Functie Instellingen

Deze instellingen bepalen welke functies zichtbaar zijn in de Homey app interface. **Let op: Wijzigingen vereisen app herstart en afsluiten.**

### Curve Instelbediening Tonen
- **Standaard**: Uitgeschakeld
- **Functie**: Toont/verbergt instelknoppen voor verwarmings- en warmwatercurves
- **Flow kaarten**: Werken altijd, ongeacht deze instelling

### Interne Vermogingsmeting Capabilities
- **Standaard**: Uitgeschakeld
- **Functie**: Toont/verbergt 9 DPS vermogingsmetingen (stroomverbruik, spanning, stroomsterkte)
- **Wanneer inschakelen**: Je warmtepomp heeft ingebouwde vermogensmeting

### Slider Management Capabilities
- **Standaard**: Uitgeschakeld
- **Functie**: Toont/verbergt 3 schuifbalken (warmwater temperatuur, water modus, volume)

### Intelligente Energie Tracking
- **Standaard**: Ingeschakeld
- **Functie**: Slimme selectie van vermogensmeting bron
- **Hoe het werkt**:
  1. **Prioriteit 1**: Externe vermogensmeting (via flow kaart)
  2. **Prioriteit 2**: Interne sensoren (indien beschikbaar)
- **Homey Energy Dashboard**: Apparaat verschijnt automatisch met accurate data

### Compressortellers: startwaarden (v3.18.0+)

De warmtepomp geeft zelf niet door hoe vaak de compressor startte en hoelang hij draaide. De app telt daarom mee vanaf het moment dat de sensoren **Compressorstarts (totaal)** en **Draaiuren compressor (totaal)** erbij kwamen. Beide sensoren staan ook in Insights.

- **Compressorstarts vóór de app** en **Draaiuren compressor vóór de app**: vul in wat de warmtepomp daarvoor al had gedaan
- **Standaard**: 0
- **Weet je het totaal van nu?** Vul dat totaal in min wat de app zelf al heeft geteld
- **Corrigeren**: kan altijd; de eigen telling van de app verandert niet
- **Insights**: de verhoging is te zien als een eenmalige sprong
- **Geen verbinding**: tijd zonder metingen telt niet mee als draaitijd, dus de app kan iets lager uitkomen dan de warmtepomp zelf

---

## 4. Flow Kaart Afhandeling

Bepaalt welke flow kaarten zichtbaar zijn in de Homey Flow editor. **Herstart aanbevolen na wijzigingen.**

### Algemene Opties (voor alle categorieën):
- **Disabled (Uitgeschakeld)**: Flow kaarten altijd verborgen
- **Auto** (aanbevolen): Toon alleen als relevante sensoren beschikbaar zijn
- **Force enabled (Geforceerd)**: Altijd tonen, ook zonder sensoren

### Beschikbare Categorieën:
| Categorie | Standaard | Beschrijving |
|-----------|-----------|--------------|
| Temperatuur gerelateerde alarmen | Auto | Triggers voor temperatuur drempels |
| Spanning gerelateerde alarmen | Auto | Triggers voor spanningsafwijkingen |
| Stroom gerelateerde alarmen | Auto | Triggers voor stroomafwijkingen |
| Vermogen gerelateerde alarmen | Auto | Triggers voor vermogensafwijkingen |
| Pulse-stappen gerelateerde alarmen | Auto | Triggers voor klep/compressor posities |
| Status wijziging alarmen | Auto | Triggers voor operationele status wijzigingen |
| Efficiëntie (S)COP alarmen | Auto | Triggers voor COP en SCOP efficiency |

### Expert HVAC Functie Kaarten
- **Standaard**: Ingeschakeld
- **Functie**: Geavanceerde diagnose triggers (compressor, fan motor, water flow)
- **Doelgroep**: HVAC professionals, geavanceerde gebruikers

### Dagelijkse Disconnect Telling
- **Standaard**: Uitgeschakeld
- **Functie**: Telt aantal keer dat verbinding verbroken werd
- **Capability**: Bij inschakelen wordt de `adlar_daily_disconnect_count` sensor toegevoegd aan je apparaat
- **Persistentie**: Instelling blijft behouden na app updates en Homey herstarts
- **Normale waarde**: 0-2 per dag
- **Problematisch**: > 5 per dag → WiFi signaal verbeteren of vaste IP instellen

---

## 5. Adaptieve regeling

Berekent elke 5 minuten een advies voor de watertemperatuur (Gesimuleerde
Doeltemperatuur). De app past het setpoint niet zelf aan: alleen een flow met de
kaart **Adaptieve regeling beveelt temperatuur aanpassing aan** voert het advies
uit. Een stap-voor-stap uitleg staat in de
[handleiding regelinstellingen](../guide/CONTROL_SETTINGS_GUIDE.nl.md).

Sinds 3.6.2 staan de instellingen in zes groepen. Homey toont ze altijd allemaal;
de groepstitel zegt bij welke regelmodus ze tellen.

| Groep | Instellingen | Telt bij |
| --- | --- | --- |
| Adaptieve regeling | Adaptieve regeling aan, regelmodus, laagste en hoogste watertemperatuur | Alle modi |
| Adaptieve regeling: stooklijn (Positioneel) | Basis van het advies, eenmalig overnemen, water bij −15 °C en +15 °C | Positioneel |
| Adaptieve regeling: fijnafstelling (Positioneel – Handmatig) | Kp, Ti | Positioneel – Handmatig |
| Adaptieve regeling: fijnafstelling (Klassiek) | Kp, Ki, dode zone | Klassiek |
| Adaptieve regeling: coast (Klassiek, Positioneel – Handmatig) | Coast aan, advies onder de watertemperatuur, startdrempel, aandeel, maximale duur | Klassiek, Positioneel – Handmatig |
| Adaptieve regeling: wegingsfactoren | Zie [sectie 10](#10-adaptieve-regeling-wegingsfactoren) | Zie per factor |

### Adaptieve regeling aan

- **Standaard**: Uitgeschakeld
- **Functie**: Zet de berekening van het advies aan
- **Vereisten**:
  - Binnentemperatuur via de kaart **Stuur binnentemperatuur naar warmtepomp**
  - Een waarde bij **Binnentemperatuur gewenst**; zonder die waarde slaat de
    regeling elke cyclus over (alleen zichtbaar in de debuglog)
  - Een flow die het advies uitvoert, als de app echt moet regelen
- **Gebouwmodel**: heeft een eigen schakelaar en leert ook als de regeling uit
  staat

### Fijnafstelling (Klassiek)

Groep **Adaptieve regeling: fijnafstelling (Klassiek)**. Telt alleen bij de
regelmodus Klassiek.

#### Kp: proportionele versterking

- **Standaard**: 5.0
- **Bereik**: 0.5 - 10.0
- **Functie**: Bepaalt hoe snel systeem reageert op huidige fout
- **Hogere waarde**: Snellere correctie, risico op overshoot
- **Lagere waarde**: Stabielere regeling, langzamere correctie

#### Ki: integrale versterking

- **Standaard**: 1.5
- **Bereik**: 0.1 - 5.0
- **Functie**: Elimineert blijvende afwijkingen (steady-state error)

#### Dode zone

- **Standaard**: 0.3°C
- **Bereik**: 0.1 - 1.0°C
- **Functie**: Tolerantie voordat aanpassingen worden gemaakt
- **Wanneer**: Telt alleen als het gebouwmodel uit staat; met het gebouwmodel
  aan berekent de app de dode zone uit het warmteverlies (0,3–0,8 °C).

### Laagste en hoogste watertemperatuur in het advies (v3.4.3+)

Groep **Adaptieve regeling**. Telt bij alle regelmodi.


- **Minimum — standaard**: 18°C, **bereik**: 15 - 30°C
- **Maximum — standaard**: 60°C (Tuya: 65°C), **bereik**: 25 - 60°C (Tuya: 25 -
  65°C)
- **Functie**: Laagste en hoogste watertemperatuur die de adaptieve regeling kan
  aanbevelen
- **Regel**: Het maximum moet minstens 2°C boven het minimum liggen; anders
  wordt de wijziging geweigerd
- **Grenzen warmtepomp (v3.4.4+)**: Het advies blijft ook binnen de
  verwarmingsgrenzen die in de warmtepomp zijn ingesteld (Aurora I/II:
  P110/P111, Aurora III: grenzen van zone 1). De diagnostiek van de adaptieve
  regeling toont welke grens geldt
- **Vloerverwarming**: Stel beide in rond het bereik van uw eigen stooklijn
  (bijv. 2°C eronder en 3°C erboven) en laat ruimte voor koud weer

### Regelmodus en stooklijn (v3.5.0+)

- **Regelmodus — standaard**: Klassiek
  - **Klassiek**: elke cyclus een kleine stap omhoog of omlaag; de stappen
    tellen op (bestaand gedrag)
  - **Positioneel – Radiatoren** (experimenteel): Kp 3, Ti 3 u, coast uit
  - **Positioneel – Vloerverwarming** (experimenteel): Kp 3, Ti 6 u, coast uit
  - **Positioneel – Handmatig** (experimenteel): Kp en Ti uit de groep
    fijnafstelling (Positioneel – Handmatig) en de schakelaar **Coast aan**
  - Positioneel: advies = stooklijn + PI-correctie met een echte integraal,
    zonder brede dode zone; het setpoint blijft rustig, ook met een flow die elk
    advies uitvoert
- **Coast**: bij Klassiek en Positioneel – Handmatig geldt de schakelaar **Coast aan**;
  Radiatoren en Vloerverwarming zetten coast uit
- **Basis van het advies — standaard**: App-stooklijn
  - **App-stooklijn**: watertemperatuur bij −15 °C en bij +15 °C buiten.
    Startwaarden: Radiatoren 50 / 35, Vloerverwarming 35 / 27, anders 45 / 30;
    voorgevuld bij de keuze van de regelmodus, zolang u ze niet zelf heeft
    aangepast
  - **Stooklijn van de warmtepomp (steeds gevolgd)** (Aurora I/II: DIY-stooklijn, alleen als
    DIY aan staat; Aurora III: klimaatcurve): alleen als u die zelf heeft
    ingesteld; staat DIY uit of is hij niet bruikbaar, dan geldt de
    app-stooklijn. Tuya heeft deze keuze niet
- **Diagnostiek**: `adaptive_control_diagnostics` toont de modus, het
  afgiftesysteem, Kp en Ti met hun bron, de basis met zijn bron en de P- en
  I-term

#### Stooklijn bijstellen

| Wat u merkt | Aanpassing |
| --- | --- |
| Te koud bij vorst, goed bij zacht weer | Waarde bij −15 °C +1–2 |
| Te koud bij zacht weer | Waarde bij +15 °C +1–2 |
| Overal iets te koud | Beide waarden +1 |
| Te warm | Omgekeerd: verlagen |

- Pas één waarde per keer aan en wacht een dag (vloerverwarming: twee dagen). In
  de diagnostiek wijst een I-term die structureel boven 0 ligt op een te lage
  stooklijn, onder 0 op een te hoge

#### Overstappen van een vaste curve

Gebruikte u een vaste curve van de warmtepomp (Aurora I/II: stooklijnkeuze
HH1–HH8 of HL1–HL8; Tuya: verwarmingscurve H1–H8 of L1–L8)? Noteer die curve en
kies hem bij **Eenmalig overnemen in de app-stooklijn**: na het opslaan
vult de app de twee waarden uit de tabel in. Zet daarna de stooklijnkeuze op
OFF. Na OFF kan de app de curve niet meer uitlezen.

| Curve | −15 °C | +15 °C | Curve | −15 °C | +15 °C |
| --- | --- | --- | --- | --- | --- |
| HH1 | 54 | 51 | HL1 | 37 | 33 |
| HH2 | 54 | 46 | HL2 | 34 | 31 |
| HH3 | 53 | 42 | HL3 | 32 | 30 |
| HH4 | 49 | 46 | HL4 | 34 | 29 |
| HH5 | 49 | 41 | HL5 | 32 | 29 |
| HH6 | 44 | 41 | HL6 | 30 | 27 |
| HH7 | 44 | 36 | HL7 | 28 | 27 |
| HH8 | 39 | 36 | HL8 | 28 | 25 |

- Elke curve is een trap met treden van 1 °C; de waarden volgen het midden van
  die trap uit de grafieken in de handleiding van de warmtepomp, afgerond op
  hele graden
- De nieuwe waarden zijn pas zichtbaar als u de instellingen opnieuw opent
- Aurora I/II met een DIY-stooklijn: kies **DIY-stooklijn van de warmtepomp
  (L28/L29)**. De app neemt L29 over als waarde bij −15 °C en L29 + 30 × L28 als
  waarde bij +15 °C (bijv. L28 = −0,5 en L29 = 55 geeft 55 / 40). Een helling
  die niet negatief is, of waarden buiten de app-stooklijn, worden geweigerd

**Welke regelmodus kies ik?**

| Situatie | Keuze |
| --- | --- |
| Geen flow die het advies uitvoert | Maakt niet uit: alleen advies |
| De huidige regeling werkt goed | Klassiek |
| Setpoint kruipt weg of slingert, radiatoren | Positioneel – Radiatoren |
| Setpoint kruipt weg, vloerverwarming | Positioneel – Vloerverwarming |
| Gemengd: vloer en radiatoren | Zie hieronder |
| Ventilatorconvectoren | Positioneel – Radiatoren |
| Stooklijn onbekend | Startwaarden, daarna bijstellen |

- **Gemengd of ventilatorconvectoren**: niet getoetst. Bij gemengd
  Positioneel – Vloerverwarming als de vloer de grootste of traagste afgifte is,
  anders Positioneel – Radiatoren
- **Aurora I/II en Tuya**: de warmtepomp houdt een nieuw setpoint alleen vast
  als de stooklijnkeuze (Tuya: verwarmingscurve) op OFF staat; anders voert geen
  van beide modi het advies uit. De app rekent de stooklijn dan zelf uit
- **Stooklijn van de warmtepomp** alleen bij een eigen DIY-stooklijn: staat DIY
  uit, dan rekent de app met de app-stooklijn. Een vaste curve neemt u over met
  de tabel hierboven
- **Veilig proberen**: zet de flow die het advies uitvoert uit, kies een
  positionele regelmodus en vergelijk een dag het gesimuleerde doel
  (`adlar_simulated_target`) met de stooklijn
- **Terugzetten** kan altijd; de integraal en de opgetelde correctie beginnen
  dan op 0
- **Nachtverlaging en thermostaatprogramma**: een warmtepomp heeft uren nodig om
  de woning weer op te warmen, in elke regelmodus. Laat het programma bij
  radiatoren 2–4 uur vóór het gewenste moment omhooggaan. Houd het bij
  vloerverwarming constant of verlaag hooguit 1 °C; Positioneel warmt anders in
  de ochtend op, met meer compressorstarts
- **Optimizers** (prijs, COP): verschuiven in Positioneel het kamerdoel, met
  hooguit 1,5 °C; de stooklijn schuift mee. Met de COP-optimalisatie aan kan het
  huis gemiddeld iets onder het kamerdoel blijven. De thermische component van
  het gebouwmodel doet in Positioneel niet mee
- **Experimenteel**: Positioneel is nog weinig in de praktijk getest

### Fijnafstelling (Positioneel – Handmatig)

Groep **Adaptieve regeling: fijnafstelling (Positioneel – Handmatig)**. Telt
alleen bij Positioneel – Handmatig; Radiatoren en Vloerverwarming gebruiken
vaste waarden.

#### Kp: graden water per graad binnen

- **Standaard**: 3, **bereik**: 1 - 8
- **Functie**: Zoveel graden gaat het advies omhoog per graad dat het binnen te
  koud is

#### Ti: integratietijd

- **Standaard**: 3 uur, **bereik**: 1 - 12 uur
- **Functie**: Hoe snel een blijvende afwijking binnen wordt weggewerkt; korter
  is sneller

### Coast (Klassiek, Positioneel – Handmatig)

Groep **Adaptieve regeling: coast (Klassiek, Positioneel – Handmatig)**.
Radiatoren en Vloerverwarming gebruiken geen coast.

#### Coast aan

- **Standaard**: Aan
- **Functie**: Is het binnen te warm, dan zet coast het advies onder de huidige
  watertemperatuur, zodat de compressor stil blijft en het huis zelf afkoelt

#### Coast: advies onder de watertemperatuur (v2.8.0+)

- **Standaard**: 1.0°C
- **Bereik**: 0.5 - 5.0°C
- **Functie**: Graden onder uitlaattemperatuur voor coast-doelwaarde
- **Lager**: Eerder stoppen van compressor, minder verwarming
- **Hoger**: Voorzichtiger coast, meer marge

#### Coast: startdrempel boven gewenst (v2.8.0+)

- **Standaard**: 0.3°C
- **Bereik**: 0.1 - 1.0°C
- **Functie**: Overshoot-marge boven setpoint voor activatie coast-modus

#### Coast: aandeel in het advies (v2.8.0+)

- **Standaard**: 0.80
- **Bereik**: 0.60 - 0.95
- **Functie**: Gewichtsaandeel van coast in gewogen beslissing (dominant bij activatie)

#### Coast: maximale duur (Aurora)

- **Standaard**: 24 cycli van 5 minuten (2 uur), **bereik**: 6 - 48
- **Functie**: Coast stopt uiterlijk na dit aantal cycli, ook als het binnen nog
  te warm is. Tuya heeft deze instelling niet

---

## 6. Gebouwmodel Leren

Machine learning algoritme dat de thermische eigenschappen van je woning leert.

### Gebouwmodel Leren Inschakelen
- **Standaard**: Uitgeschakeld
- **Functie**: Leert 4 thermische parameters (C, UA, g, P_int)
- **Leertijd**: 24-72 uur voor basismodel, 2-4 weken voor nauwkeurig model
- **Algoritme**: Recursive Least Squares (RLS) met forgetting factor

### Vergeetfactor (Expert Instelling)
- **Standaard**: 0.999
- **Bereik**: 0.9985 - 0.9995
- **Functie**: Hoe snel model zich aanpast aan veranderingen. Hoger = stabieler, betere betrouwbaarheid (~75%). Lager = snellere aanpassing aan seizoensveranderingen.
- **Werking**: Werkt direct (v3.5.0+); het geleerde model blijft behouden
- **Migratie (v3.6.2)**: Een waarde onder 0.9985 uit een oudere versie zet de
  app op 0.999. Zo'n waarde blokkeerde sinds v3.4.2 het opslaan van elke
  instelling op dat apparaat

### Gebouwtype
- **Standaard**: Gemiddeld (typisch NL huis)
- **Opties**:
  - **Licht**: Hout/prefab, basis isolatie, snelle temp wisselingen
  - **Gemiddeld**: Baksteen, spouwmuur, dubbel glas (typisch NL huis)
  - **Zwaar**: Beton/steen, goede isolatie, HR++ glas, stabiel
  - **Passief**: Passiefhuis, HR+++ glas, luchtdicht, WTW
- **Wijzigen**: Werkt direct; het leren gaat verder vanaf de waarden van het nieuwe profiel, met de helft van de verzamelde samples

### Afgiftesysteem en buffervat (v3.7.0+)

- **Functie**: Startwaarde voor de afgiftevertraging, de tijd tussen de warmte
  die de warmtepomp levert en de warmte die de kamer bereikt. Zonder die
  vertraging ziet het model de warmte van een buffervat of vloer pas later
  terug, en maakt het de thermische massa (C), het warmteverlies (UA) en de
  interne winst te groot
- **Afgiftesysteem**: Automatisch (standaard), Radiatoren / convectoren of
  Vloerverwarming. Radiatoren beginnen bij 30 min, vloerverwarming bij 180 min.
  Automatisch neemt de regelmodus (Positioneel – Radiatoren/Vloerverwarming),
  anders de modus van de warmtepomp als die vloer en radiatoren onderscheidt;
  anders 60 min
- **Buffervat**: Inhoud in liter (0–2000, standaard 0). Vul de inhoud in liters
  alleen in als het warme water vanaf de warmtepomp eerst door het buffervat
  gaat en daarna pas naar de radiatoren of vloerverwarming. Bij een zoneregeling
  is dat vaak zo. Laat 0 staan als het water eerst naar de radiatoren of
  vloerverwarming gaat, als je geen buffervat hebt of als je het niet weet.

  ```text
  Liters invullen:  warmtepomp → buffervat → radiatoren of vloer → terug
  0 laten staan:    warmtepomp → radiatoren of vloer → buffervat → terug
  ```

  Met een vat ertussen duurt het langer voordat de warmte in de kamer is. De app
  rekent eerst met 1 minuut extra per liter. Staat 'Gebouwmodel leren
  inschakelen' aan, dan leert de app de werkelijke tijd daarna zelf.
- **Voorbeeld**: Radiatoren en een vat van 120 liter waar het warme water eerst
  doorheen gaat: 30 + 120 = 150 min. Gaat het water eerst naar de radiatoren,
  dan blijft het 30 min
- **Leren**: Staat 'Gebouwmodel leren inschakelen' aan, dan kiest het model na
  ongeveer 3 dagen met verwarming zelf de vertraging die de metingen het best
  verklaart (15–360 min). Past de startwaarde
  even goed bij de metingen, dan blijft die staan. Zie "ML Afgiftevertraging"; de titel zegt of de waarde
  geleerd is of de startwaarde
- **Wijzigen**: Werkt direct; de app beoordeelt de nieuwe startwaarde meteen met de
  metingen van de laatste 7 dagen. Verandert de vertraging 60 minuten of meer, dan begint het
  gebouwmodel opnieuw vanaf het gekozen gebouwtype (met de helft van de samples)
- **Bij de update naar 3.7.0**: Een model dat vastzit (thermische massa tegen
  40 kWh/°C, tijdsconstante boven 500 uur of interne winst boven 1 kW) begint
  opnieuw vanaf het gebouwtype. Vul het buffervat in vóór de update; dan blijft
  het bij één herstart

### Reset Gebouwmodel Leren
- **Standaard**: Uitgeschakeld
- **Type**: Eenmalige actie (checkbox)
- **Functie**: Reset alle geleerde gebouwparameters (C, UA, τ, g, P_int) en de geleerde afgiftevertraging, en start opnieuw met het geselecteerde gebouwprofiel
- **Automatische reset**: Schakelt automatisch uit na reset
- **Wanneer gebruiken**: Diagnostics tonen corrupte state (negatieve waarden, 0% confidence met veel samples)

### Dynamische Interne Warmtewinsten
- **Standaard**: Ingeschakeld
- **Functie**: Houdt rekening met variërende warmte van mensen/apparaten per tijdstip
- **Dag Patroon** (tijden in de tijdzone van de Homey, v3.5.0+):
  - Nacht (23:00-06:00): 40% (slapen)
  - Dag (06:00-18:00): 100% (normaal)
  - Avond (18:00-23:00): 180% (koken, TV)
- **Nauwkeurigheid verbetering**: ~10-15%
- **Werking**: Werkt direct (v3.5.0+); het leren gaat verder vanaf de waarden van
  het gebouwprofiel, met de helft van de verzamelde samples

---

## 7. Gebouw Inzichten & Aanbevelingen

Geautomatiseerde analyse van het thermische gebouwmodel met energie-besparende aanbevelingen en ROI-schattingen.

### Gebouw Inzichten Inschakelen
- **Standaard**: Uitgeschakeld
- **Functie**: Analyseer thermisch gebouwmodel en geef energie-besparende aanbevelingen
- **Leertijd**: Inzichten verschijnen na ongeveer 1–2 dagen leren
- **Vereisten**: Gebouwmodel leren moet ingeschakeld zijn

### Minimale Betrouwbaarheid
- **Standaard**: 70%
- **Bereik**: 50% - 90%
- **Functie**: Toon alleen inzichten wanneer gebouwmodel betrouwbaarheid deze drempel overschrijdt
- **70%**: ongeveer 1–2 dagen leren
- **Lagere waarden**: Eerdere inzichten, minder nauwkeurigheid

---

## 8. Energieprijs Optimalisatie

Automatische optimalisatie op basis van day-ahead energieprijzen (dynamisch contract vereist).

### Prijsoptimalisatie Inschakelen
- **Standaard**: Uitgeschakeld
- **Functie**: Benut lage prijzen, vermijd hoge prijzen
- **Data bron**: EnergyZero API (gratis, geen account nodig)

### Aangeleverde prijzen
- **Tijdvak**: Per uur (standaard) of per kwartier; kwartieren middelt de app per uur
- **Soort**: Kale marktprijs (standaard) of all-in (inclusief BTW, inkoopvergoeding en energiebelasting)
- **All-in**: De app haalt eerst de toeslagen hieronder eraf, zodat ze niet dubbel tellen
- **Eerste prijs**: Hoort bij het begin van het huidige uur; laat voorbije uren weg
- **Melding**: Verschijnt als het aantal prijzen niet bij het gekozen tijdvak past; de prijzen worden wel gebruikt

### Prijsberekening Modus
- **Standaard**: All-in prijs (complete kosten)
- **Opties**:
  - **Marktprijs**: Spotprijs + BTW
  - **Marktprijs+**: Spotprijs + leveranciersopslag + BTW
  - **All-in prijs**: Complete kosten inclusief energiebelasting

### Leveranciersopslag (€/kWh incl. BTW)
- **Standaard**: €0.0182/kWh
- **Bereik**: €0 - €0.50/kWh
- **Functie**: Jouw leveranciersopslag per kWh, inclusief BTW
- **Tip**: Controleer uw energiecontract voor deze waarde

### Energiebelasting (€/kWh incl. BTW)
- **Standaard**: €0.11085/kWh
- **Bereik**: €0 - €0.50/kWh
- **Functie**: Energiebelasting per kWh, inclusief BTW
- **Nederland 2024**: ~€0.11085

### BTW-percentage
- **Standaard**: 21%
- **Bereik**: 0 - 30%
- **Functie**: BTW-percentage toegepast op marktprijs
- **Nederland**: 21% (standaard), 9% (verlaagd tarief)

### Prijsdrempels

De drempels zijn gebaseerd op percentielen van 2024 spotprijzen:

| Drempel | Standaard | Percentiel | Actie |
|---------|-----------|------------|-------|
| Zeer Laag | €0.04/kWh | P10 | Maximum voorverwarmen (+1.5°C) |
| Laag | €0.06/kWh | P30 | Matig voorverwarmen (+0.75°C) |
| Normaal | €0.10/kWh | P70 | Handhaven (0°C aanpassing) |
| Hoog | €0.12/kWh | P90 | Lichte verlaging (-0.5°C) |

> [!NOTE]
> Prijzen boven de "Hoge" drempel triggeren "Zeer hoog" actie met -1.0°C reductie.

### Maximum Voorverwarm Offset
- **Standaard**: 1.5°C
- **Bereik**: 0.0 - 3.0°C
- **Functie**: Beperkt hoeveel warmer dan gewenst tijdens zeer lage prijs periodes

### Dagelijkse Kosten Waarschuwings Drempel
- **Standaard**: €10/dag
- **Bereik**: €1 - €50/dag
- **Functie**: Trigger flow kaart bij overschrijding

### Prijsblok Grootte
- **Standaard**: 4 uren
- **Bereik**: 1 - 12 uren
- **Functie**: Grootte van goedkoopste/duurste blokken voor dag-vooruit planning
- **Gebruikt door**: 'Goedkoopste blok gestart' trigger en blok detectie

### Duur Blok Waarschuwingstijd
- **Standaard**: 2 uren
- **Bereik**: 1 - 4 uren
- **Functie**: Trigger 'dure periode nadert' flow N uur voor duur blok begint
- **Gebruik**: Om gebouw voor te verwarmen

### Prijstrend Analyse Venster
- **Standaard**: 6 uren
- **Bereik**: 3 - 24 uren
- **Functie**: Aantal toekomstige uren om te analyseren voor prijstrend detectie (stijgend/dalend/stabiel)
- **Gebruikt door**: 'Prijstrend veranderd' trigger

---

## 9. COP Optimalisatie

Automatische optimalisatie van aanvoertemperatuur voor maximale efficiency.

### COP Optimalisatie Inschakelen
- **Standaard**: Uitgeschakeld
- **Functie**: Leert optimale aanvoertemperatuur per buitentemperatuur
- **Vereisten**:
  - COP berekening actief
  - Minimaal 1 week data
  - Adaptive control ingeschakeld
- **Leertijd**: 2-4 weken voor betrouwbare optimalisatie

### Minimaal Acceptabele COP
- **Standaard**: 2.5
- **Bereik**: 1.5 - 4.0
- **Functie**: Trigger voor optimalisatie actie wanneer COP onder waarde komt

### Doel COP
- **Standaard**: 3.5
- **Bereik**: 2.0 - 5.0
- **Functie**: Streefwaarde voor optimalisatie algoritme

### Optimalisatie Strategie
- **Standaard**: Gebalanceerd (aanbevolen)
- **Opties**:
  - **Conservatief**: Langzaam, veilig - kleine stappen, lange observatie
  - **Gebalanceerd**: Matige stappen, normale observatie (aanbevolen)
  - **Agressief**: Snel, experimenteel - grote stappen, snelle iteratie

---

## 10. Adaptieve regeling: wegingsfactoren

Deze vier wegingsfactoren bepalen samen hoe de regeling beslissingen maakt. **Waarden worden automatisch genormaliseerd naar totaal 100%.** Gebouwmodel telt alleen bij Klassiek. Efficiëntie en Kosten verschuiven bij Positioneel alleen het kamerdoel, samen hooguit 1,5 °C; Comfort bepaalt daar hoeveel ruimte ze daarvoor krijgen. Bij actieve coast-modus domineert de coast-component (80% standaard).

### Comfort

- **Standaard**: 50%
- **Bereik**: 0 - 100%
- **Functie**: Gewicht voor PI temperatuurregeling
- **Hoog comfort** (70-80%): Temperatuur altijd stabiel binnen ±0.3°C
- **Bij Positioneel**: bepaalt hoeveel ruimte Efficiëntie en Kosten krijgen om het kamerdoel te verschuiven; een lagere waarde geeft ze meer ruimte (50/15/15 → 37,5%, 100/15/15 → 23%)

### Efficiëntie

- **Standaard**: 15%
- **Bereik**: 0 - 100%
- **Functie**: Gewicht voor COP optimalisatie
- **Hoge efficiency** (30-40%): Focus op maximale COP

### Kosten

- **Standaard**: 15%
- **Bereik**: 0 - 100%
- **Functie**: Gewicht voor prijsoptimalisatie
- **Dynamische multiplier** (v2.6.0):
  - Bij HOGE prijzen (reduce): gewicht ×2.0 tot ×3.0
  - Bij LAGE prijzen (preheat): gewicht ×1.2 tot ×1.5
- **Hoge cost** (25-35%): Maximale besparing op energiekosten

### Gebouwmodel — alleen Klassiek

- **Standaard**: 20%
- **Bereik**: 0 - 50%
- **Functie**: Gewicht voor thermische voorspellingen (τ/C/UA)
- **Vereisten**: Gebouwmodel confidence ≥50%
- **0%**: Uitgeschakeld (geen influence van building model)

**Praktijk Profielen**:

| Profiel | Comfort | Efficiency | Cost | Thermal | Use Case |
|---------|---------|------------|------|---------|----------|
| Gezin met Baby | 80% | 5% | 5% | 10% | Max comfort |
| Thuiswerker | 50% | 15% | 15% | 20% | Balanced (default) |
| Budget Focus | 35% | 10% | 35% | 20% | Dynamisch contract |
| Vaak Afwezig | 30% | 40% | 10% | 20% | Max rendement |

---

## 11. Diagnostiek

Tools voor probleemoplossing en systeem analyse.

### Forceer Herverbinding
- **Type**: Eenmalige actie (checkbox)
- **Functie**: Immediate reconnect naar Tuya apparaat
- **Wanneer gebruiken**:
  - Status toont "Disconnected"
  - Na WiFi router herstart
  - Na firmware update warmtepomp

### Genereer Capability Diagnostiek Rapport
- **Type**: Eenmalige actie (checkbox)
- **Functie**: Gedetailleerd overzicht van alle capabilities status
- **Output**: Gelogd in Homey app logs

### Log Niveau
- **Standaard**: ERROR (aanbevolen productie)
- **Opties**:
  - **ERROR**: Alleen kritieke fouten (aanbevolen)
  - **WARN**: Fouten + waarschuwingen
  - **INFO**: Fouten + waarschuwingen + belangrijke gebeurtenissen
  - **DEBUG**: Alle logs (probleemoplossing) - tijdelijk gebruiken!

---

## 12. Energie Beheer

Beheer van energie tellers voor tracking en rapportage.

### Reset Externe Energie Totaal Teller
- **Type**: Eenmalige actie (checkbox)
- **Functie**: Zet de cumulatieve energie teller op nul
- **Data bron**: Metingen via flow kaart "Voer externe vermogensmeting in"
- **Let op**: Actie is onomkeerbaar, data verdwijnt

### Reset Externe Energie Dagelijkse Teller
- **Type**: Eenmalige actie (checkbox)
- **Functie**: Zet de dagelijkse energie teller op nul
- **Automatische reset**: Gebeurt normaal automatisch om 00:00 uur

---

## 💡 Veelgestelde Configuratie Scenario's

### Scenario 1: "Ik wil gewoon een stabiele kamertemperatuur"
```
✅ Adaptieve Temperatuur Regeling: AAN
   - Kp: 5.0, Ki: 1.5, Deadband: 0.3°C
✅ Gebouwmodel Leren: AAN
   - Building type: Average (of jouw type)
   - Dynamic P_int: AAN
   - Seasonal g: AAN
❌ Prijsoptimalisatie: UIT (eerst comfort onder controle)
❌ COP Optimalisatie: UIT (eerst systeem laten stabiliseren)

Prioriteiten:
- Comfort: 80%
- Efficiency: 5%
- Cost: 5%
- Thermal: 10%
```

### Scenario 2: "Maximale besparing, heb dynamisch contract"
```
✅ Adaptieve Temperatuur Regeling: AAN
✅ Gebouwmodel Leren: AAN
✅ Prijsoptimalisatie: AAN
   - Prijsberekening modus: All-in prijs
   - Drempels: Check jouw contract percentages
   - Max preheat: 1.5°C
✅ COP Optimalisatie: AAN (na 2 weken)
   - Min COP: 2.5
   - Target: 3.5
   - Strategy: Balanced

Prioriteiten:
- Comfort: 35%
- Efficiency: 10%
- Cost: 35%
- Thermal: 20%
```

### Scenario 3: "Passiefhuis, vooral efficiency belangrijk"
```
✅ Adaptieve Temperatuur Regeling: AAN
   - Kp: 2.0 (lager voor trage massa)
   - Ki: 1.0
   - Deadband: 0.5°C (meer tolerantie)
✅ Gebouwmodel Leren: AAN
   - Building type: Passive
   - Forgetting factor: 0.999 (langzame aanpassing)
✅ COP Optimalisatie: AAN
   - Strategy: Aggressive (passiefhuis tolereert experimenten)

Prioriteiten:
- Comfort: 25%
- Efficiency: 40%
- Cost: 10%
- Thermal: 25%
```

### Scenario 4: "Vaak weg, minimaal toezicht"
```
✅ Energietracking: altijd actief, externe meting krijgt voorrang
✅ COP berekening: AAN
   - Outlier detection: AAN
✅ Gebouwmodel: AAN (voor insights)
❌ Alle optimalisatie: UIT (set-and-forget)
✅ Flow alerts: Auto
✅ Daily cost threshold: €10 (notificatie bij hoge kosten)

Gebruik flows voor:
- Notificatie bij COP < 2.0 (mogelijk probleem)
- Notificatie bij disconnect > 5/dag
- Notificatie bij dagkosten > €10
```

---
