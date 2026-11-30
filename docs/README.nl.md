# Gebruikershandleidingen voor de Adlar-warmtepomp

**Nederlands** · [English](README.en.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Alle handleidingen per taal](TRANSLATIONS.md)

## Begin bij uw driver

Deze app ondersteunt drie drivers. Kies de handleiding die past bij uw model en aansluiting. Tuya en Modbus gebruiken verschillende koppelgegevens.

| Driver | Installatie | Standaardpoort dashboard |
| --- | --- | --- |
| Aurora I/II via Tuya | [Local Key en apparaatgegevens](setup/Tuya_LocalKey_Homey_Guide_NL.pdf), [protocolversie](setup/PROTOCOL_VERSION_GUIDE.nl.md) | `8092` |
| Aurora I/II via Modbus | [RS485 en Modbus TCP-gateway](setup/modbus-elfin-ew11-setup.md), volg de Aurora I/II-instellingen | `8090` |
| Aurora III via Modbus | [RS485 en Modbus TCP-gateway](setup/modbus-elfin-ew11-setup.md), volg de Aurora III-instellingen | `8091` |

## Koppelen en controleren

1. **Installeer de app** vanuit de [Homey App Store](https://homey.app/a/org.hhi.adlar-heatpump).
2. **Bereid de verbinding voor.** Gebruik de installatiegids bij uw driver. Zoek voor Tuya het Apparaat-ID, de Lokale Sleutel, het lokale IP-adres en de protocolversie op. Sluit voor Modbus de gateway aan en noteer het gateway-IP, de TCP-poort en de Modbus Unit ID.
3. **Voeg de warmtepomp toe in Homey.** Ga naar **Apparaten**, voeg een apparaat toe, kies uw driver en vul de koppelgegevens in.
4. **Controleer de verbinding.** Open het apparaat en kijk of er waarden binnenkomen, bijvoorbeeld een water- of buitentemperatuur. Gebruik bij verbindingsproblemen de [Tuya-probleemoplossing](setup/USER_QUICK_FIX.nl.md) of de [Modbus-diagnose](setup/MODBUS_DASHBOARD_GUIDE.nl.md).
5. **Open het dashboard.** Open het tandwiel bij uw warmtepomp en kopieer de volledige URL bij **Adres live monitoring**, inclusief poort. Open die op uw thuisnetwerk. Wilt u een andere poort, pas dan **Poort live monitoring** aan, sla op en kopieer de nieuwe URL.
6. **Voeg desgewenst externe gegevens toe.** Gebruik de [setupgids voor externe bronnen](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) voor Flow-voorbeelden met een vermogensmeter, weersgegevens of energieprijzen op Tuya en Aurora I/II Modbus.

## Vind de juiste handleiding

| Uw vraag | Documentatie |
| --- | --- |
| Apparaatinstellingen | [Screenshots per driver](setup/guide/SETTINGS_CATALOG.nl.md) · [Configuratiegids](setup/advanced-settings/CONFIGURATION_GUIDE.nl.md) |
| Lokaal dashboard | [Dashboardcatalogus per driver](setup/guide/DASHBOARD_CATALOG.nl.md) · [Modbus-dashboardhandleiding](setup/MODBUS_DASHBOARD_GUIDE.nl.md) |
| Homey Flow-kaarten | [Kaartcatalogus per driver](setup/guide/FLOW_CARDS_CATALOG.nl.md) · [Naslag van Adlar-kaarten](setup/guide/FLOW_CARDS_REFERENCE.nl.md) · [Flow-handleiding](setup/guide/FLOW_CARDS_GUIDE.nl.md) · [geavanceerde Flow-kaarten](setup/advanced-control/ADVANCED_FLOWCARDS_GUIDE.nl.md) |
| Externe bronnen aansluiten | [Stappen en Flow-voorbeelden voor Tuya en Aurora I/II Modbus](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) |
| Stooklijnen en adaptieve regeling | [Regelmodus en stooklijn instellen](setup/guide/CONTROL_SETTINGS_GUIDE.nl.md) · [Geavanceerde functies](setup/advanced-control/Advanced_Features_Intro.nl.md), [overzicht regeling](ADAPTIVE_CONTROL_OVERVIEW.nl.md), [praktische handleiding](setup/guide/ADAPTIVE_CONTROL_GUIDE.nl.md) |
| COP, SCOP en gebouwinzichten | [COP instellen](setup/COP%20flow-card-setup.nl.md), [berekeningsmethoden](COP%20calculation/), [gebouwmodel](BUILDINGMODEL_INSIGHTS_OVERVIEW.nl.md), [gebouwinzichten gebruiken](setup/guide/BUILDING_INSIGHTS_GUIDE.nl.md) |
| Problemen of overstappen | [Tuya-probleemoplossing](setup/USER_QUICK_FIX.nl.md), [Modbus-diagnose](setup/MODBUS_DASHBOARD_GUIDE.nl.md), [Aurora III-migratie](setup/MIGRATION_AURORA3.nl.md) |

In de catalogus ziet u welke kaarten in Homey bij uw driver verschijnen. In de naslag vindt u de argumenten en tags van de kaarten die de app levert.
