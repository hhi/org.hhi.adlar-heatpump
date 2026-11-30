# Externe metingen gebruiken voor COP

De COP geeft aan hoeveel warmte de warmtepomp levert per hoeveelheid gebruikte elektriciteit. Met een vermogensmeter die alleen de warmtepomp meet, kan de app het actuele elektrische vermogen meenemen. Welke COP-berekening beschikbaar is, hangt ook af van de driver en de overige metingen.

## Vermogensmeter koppelen

1. Voeg de vermogensmeter toe aan Homey. Controleer of die het actuele vermogen in watt (W) toont.
2. Maak een Flow en kies bij **Als** op de meter **Het vermogen is veranderd**.
3. Kies bij **Dan** jouw warmtepomp en zoek **Stuur vermogen**. Kies de kaart die vermogen in W doorgeeft voor de COP-berekening. Voeg de tag **Vermogen** uit de Als-kaart toe aan het invoerveld en sla de Flow op.
4. Wacht op een nieuwe meting. Kijk onder **Live** op het dashboard bij **Externe Vermogen Meting** of het vermogen binnenkomt.

## Andere externe metingen

| Meting | Wat stuur je naar de warmtepomp? |
| --- | --- |
| Waterdoorstroming | Het actuele debiet in liter per minuut (L/min). |
| Buitentemperatuur | De actuele buitentemperatuur in graden Celsius (°C). |

Als de buitentemperatuur lang gelijk blijft, geeft een kaart als **De temperatuur is veranderd** geen nieuwe waarde door. Laat een tijdtrigger daarom ook regelmatig de actuele waarde sturen, bijvoorbeeld elke 15 minuten. Zie [Buitentemperatuur bij adaptieve regeling](guide/CONTROL_SETTINGS_GUIDE.nl.md#buitentemperatuur) voor de keuze van de bron.

## Als er geen waarde verschijnt

- Controleer of de bron een actuele meting toont en of de Flow is ingeschakeld.
- Controleer of je bij **Dan** de juiste warmtepomp en meettag hebt gekozen. Gebruik het actuele vermogen in W voor de vermogenskaart. Een kWh-teller toont het opgebouwde energieverbruik.
- Komt de externe meting wel binnen, maar blijft de COP leeg? Controleer of er tijdens het verwarmen ook actuele metingen voor het waterdebiet en de aanvoer- en retourtemperatuur zijn.

Zie de [gids voor externe bronnen](guide/EXTERNAL_SOURCES_SETUP.nl.md) voor voorbeelden met screenshots en de [Flow-kaartcatalogus](guide/FLOW_CARDS_CATALOG.nl.md) voor kaarten per driver.
