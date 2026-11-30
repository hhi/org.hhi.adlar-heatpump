# Adlar Heat Pump User Guides

[Nederlands](README.nl.md) · **English** · [Deutsch](README.de.md) · [Français](README.fr.md) · [All guides by language](TRANSLATIONS.md)

## Start with your driver

This app supports three drivers. Choose the instructions for your model and connection. Tuya and Modbus require different pairing details.

| Driver | Installation | Default dashboard port |
| --- | --- | --- |
| Aurora I/II via Tuya | [Local Key and device details](setup/Tuya_LocalKey_Homey_Guide_EN.pdf), [protocol version](setup/PROTOCOL_VERSION_GUIDE.en.md) | `8092` |
| Aurora I/II via Modbus | [RS485 and Modbus TCP gateway](setup/modbus-elfin-ew11-setup.md) (Dutch), follow the Aurora I/II settings | `8090` |
| Aurora III via Modbus | [RS485 and Modbus TCP gateway](setup/modbus-elfin-ew11-setup.md) (Dutch), follow the Aurora III settings | `8091` |

## Pair and check your heat pump

1. **Install the app** from the [Homey App Store](https://homey.app/a/org.hhi.adlar-heatpump).
2. **Prepare the connection.** Use the installation guide for your driver. For Tuya, find the Device ID, Local Key, local IP address, and protocol version. For Modbus, connect the gateway and note its IP address, TCP port, and Modbus Unit ID.
3. **Add the heat pump in Homey.** In **Devices**, add a device, select your driver, and enter the pairing details.
4. **Check the connection.** Open the device and look for readings such as water or outdoor temperature. If no readings come in, use [Tuya troubleshooting](setup/USER_QUICK_FIX.en.md) or [Modbus diagnostics](setup/MODBUS_DASHBOARD_GUIDE.en.md).
5. **Open the dashboard.** Select the gear icon on the device and copy the full URL, including the port, from **Live monitoring address**. Open it in a browser on your home network. To change the port, edit **Live monitoring port**, save, and copy the updated URL.
6. **Add external data if needed.** The [external source setup guide](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (Dutch) shows examples with a power meter, weather data, or energy prices for Tuya and Aurora I/II Modbus.

## Find the right guide

| Your question | Documentation |
| --- | --- |
| Device settings | [Settings screenshots by driver](setup/guide/SETTINGS_CATALOG.en.md) · [Configuration guide](setup/advanced-settings/CONFIGURATION_GUIDE.en.md) |
| Local dashboard | [Dashboard catalog by driver](setup/guide/DASHBOARD_CATALOG.nl.md) (Dutch) · [Modbus dashboard guide](setup/MODBUS_DASHBOARD_GUIDE.en.md) |
| Homey Flow cards | [Card catalog by driver](setup/guide/FLOW_CARDS_CATALOG.en.md) · [Adlar card reference](setup/guide/FLOW_CARDS_REFERENCE.en.md) · [Flow guide](setup/guide/FLOW_CARDS_GUIDE.en.md) · [advanced Flow cards](setup/advanced-control/ADVANCED_FLOWCARDS_GUIDE.en.md) |
| Connect external sources | [Setup steps and Flow examples for Tuya and Aurora I/II Modbus](setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (Dutch) |
| Heating curves and adaptive control | [Choose a control mode and heating curve](setup/guide/CONTROL_SETTINGS_GUIDE.en.md) · [Advanced features](setup/advanced-control/Advanced_Features_Intro.en.md), [control overview](ADAPTIVE_CONTROL_OVERVIEW.en.md), [practical guide](setup/guide/ADAPTIVE_CONTROL_GUIDE.en.md) |
| COP, SCOP and building insights | [COP setup](setup/COP%20flow-card-setup.en.md), [calculation methods](COP%20calculation/), [building model](BUILDINGMODEL_INSIGHTS_OVERVIEW.en.md), [using building insights](setup/guide/BUILDING_INSIGHTS_GUIDE.en.md) |
| Problems or migration | [Tuya troubleshooting](setup/USER_QUICK_FIX.en.md), [Modbus diagnostics](setup/MODBUS_DASHBOARD_GUIDE.en.md), [Aurora III migration](setup/MIGRATION_AURORA3.en.md) |

Use the catalog to see which cards appear in Homey for your driver. Use the reference to look up the arguments and tags for cards provided by the app.
