# Externe bronnen aansluiten

[Gebruikershandleidingen](../../README.nl.md) ·
[Uitgebreide uitleg](../advanced-control/Advanced_Features_Intro.nl.md#deel-1-externe-data-koppelen-setup)

Gebruik Homey Flows om meetwaarden van andere apparaten of apps aan uw
warmtepomp door te geven. De voorbeelden hieronder zijn voor **Aurora I/II via
Tuya** en **Aurora I/II via Modbus**. Elke rij is een afzonderlijke koppeling.
Voeg de bronnen toe die u wilt gebruiken.

## Een bron koppelen

1. Voeg de bron toe in Homey. Controleer of het bronapparaat de gewenste
   meetwaarde of prijzen toont.
2. Maak een Flow. Kies bij **Als** de kaart die afgaat wanneer de bron een
   nieuwe waarde heeft. Kies bij **Dan** uw warmtepomp en de actie uit de tabel.
3. Plaats de tag uit de Als-kaart in het invoerveld van de Dan-kaart. Sla de
   Flow op en controleer bij de volgende update of de externe waarde verschijnt
   onder **Live** op het dashboard of bij de sensoren van de warmtepomp.

U kunt ook één Advanced Flow maken met een aparte tak per bron. Verbind in
elke tak de trigger rechtstreeks met de bijbehorende actie.

## Zeven koppelingen met Tuya-voorbeelden

| Bron | Als en tag | Dan bij de warmtepomp | Voorbeeld |
| --- | --- | --- | --- |
| Vermogensmeter van de warmtepomp | Het vermogen is veranderd · **Vermogen** in W | Stuur vermogen in **W** voor COP-berekening | [01 · Extern vermogen](external-sources/images/tuya/01-cop-externe-stroomvoorziening.jpg) |
| KNMI of buitensensor | Huidige temperatuur is veranderd · temperatuur in °C | Stuur buitentemperatuur in **°C** voor COP en thermische massa | [02 · Buitentemperatuur](external-sources/images/tuya/02-knmi-virtueel-buitentemp.jpg) |
| KNMI of stralingssensor | Stralingsintensiteit is veranderd · stralingsintensiteit in W/m² | Stuur zonnestraling in **W/m²** | [03 · Zonnestraling](external-sources/images/tuya/03-knmi-stralingsintensiteit.jpg) |
| KNMI of weerstation | Windsnelheid is veranderd · windsnelheid in km/u | Stuur windsnelheid in **km/u** | [04 · Windsnelheid](external-sources/images/tuya/04-knmi-windsnelheid.jpg) |
| Netatmo of kamersensor | De temperatuur verandert · **Temperatuur** in °C | Stuur binnentemperatuur in **°C** voor adaptieve regeling | [05 · Binnentemperatuur](external-sources/images/tuya/05-netatmo-woonkamer-binnentemp.jpg) |
| Dynamische prijsapp, bijvoorbeeld PBTH | Nieuwe prijzen ontvangen voor **Komende uren** · **Prijzen** | Stuur externe energieprijzen voor prijsoptimalisatie | [06 · Energieprijzen](external-sources/images/tuya/06-pbth-nieuwe-dynamische-uurprijzen.jpg) |
| SolarEdge of andere omvormer | Het solar vermogen is veranderd · **Vermogen** in W | Stuur zonnepaneel vermogen in **W** | [07 · PV-vermogen](external-sources/images/tuya/07-solaredge-vermogen.jpg) |

Stuurt u het vermogen van uw zonnepanelen? Vul dan in de instellingen van de
warmtepomp ook **Zonnepaneel systeem grootte (Wp)** in. Staat die op 0, dan
gebruikt het gebouwmodel dit vermogen niet.

## Aurora I/II Modbus

Kies **Aurora I/II Modbus** bij de Dan-kaarten. De
[voorbeeldflow met zeven takken](external-sources/images/aurora-i-ii/externe-bronnen-fetch.jpg)
laat zien hoe u de bronnen in één Advanced Flow groepeert.

> [!IMPORTANT]
> Vermogen van zonnepanelen (**W**) en zonnestraling (**W/m²**) hebben elk een
> eigen actie. Kies bij de omvormer **Stuur zonnepaneel vermogen … W naar
> warmtepomp** en bij KNMI **Stuur zonnestraling … W/m² naar warmtepomp**.

De Tijdlijn-kaarten in twee Tuya-voorbeelden zijn optionele meldingen. De
warmtepomp ontvangt de meting via de Dan-kaart van het apparaat.
