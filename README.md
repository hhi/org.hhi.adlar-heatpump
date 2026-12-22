# Adlar Castra Heatpump

[![Release](https://img.shields.io/github/v/release/hhi/org.hhi.adlar-heatpump)](https://github.com/hhi/org.hhi.adlar-heatpump/releases/latest)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)
[![Homey App Store](https://img.shields.io/badge/Homey-App%20Store-00a7e1)](https://homey.app/a/org.hhi.adlar-heatpump)

Local control and monitoring for Adlar Castra Aurora heat pumps on Homey Pro.

## For Users

[Install from the Homey App Store](https://homey.app/a/org.hhi.adlar-heatpump) ·
[Installation](#installation) · [Device settings](#device-settings) ·
[Dashboards](#local-dashboards) ·
[Connect external sources](#connect-external-sources) ·
[Homey Flows](#homey-flows) · [Help](#support)

**User guides:** [English](docs/README.en.md) · [Nederlands](docs/README.nl.md) ·
[Deutsch](docs/README.de.md) · [Français](docs/README.fr.md)

**Screenshot catalogs** · [Device settings](docs/setup/guide/SETTINGS_CATALOG.en.md) ·
[Dashboards](docs/setup/guide/DASHBOARD_CATALOG.nl.md) (Dutch) ·
[Flow cards](docs/setup/guide/FLOW_CARDS_CATALOG.en.md)

Choose the driver that matches your heat-pump model and connection.

| Driver | Connection | When to choose it |
| --- | --- | --- |
| **Aurora I/II via Tuya** | Tuya Local API over the local network | Your heat pump is connected to Wi-Fi and you have its Device ID and Local Key. |
| **Aurora I/II via Modbus** | RS485 through a Modbus TCP gateway | Aurora I/II model with Modbus/RS485 and a gateway such as an Elfin EW11A (`9600 8N1`). |
| **Aurora III via Modbus** | RS485 through a Modbus TCP gateway | Aurora III / PRO model with Modbus/RS485 and a gateway such as an Elfin EW11A (`9600 8N2`). |

All drivers operate locally. For Modbus, match the driver to the model on the
heat pump's type plate.

## Requirements

- Homey Pro with firmware `12.3.0` or newer
- An Adlar Castra Aurora-series heat pump on the same local network as Homey
- For the Tuya driver: Device ID, Local Key, IP address and the correct Tuya protocol version
- For the Modbus drivers: a wired RS485/Modbus connection and a reachable Modbus TCP gateway

## Installation

1. [Install the app from the Homey App Store](https://homey.app/a/org.hhi.adlar-heatpump).
2. In Homey, add a device and select the driver matching the connection method
   above.
3. Complete the driver-specific pairing steps below.

### Tuya Local API

1. Select **Aurora I/II via Tuya**.
2. Enter the heat pump's Device ID, Local Key and local IP address.
3. Select the Tuya protocol version. Start with `3.3`. Try `3.4` or `3.5` if
   the device cannot connect.

The [Tuya LocalKey guide](docs/setup/Tuya_LocalKey_Homey_Guide_EN.pdf) explains
how to obtain the credentials. For connection problems, use the
[protocol version guide](docs/setup/PROTOCOL_VERSION_GUIDE.en.md) and the
[quick-fix guide](docs/setup/USER_QUICK_FIX.en.md).

### Modbus TCP Gateway

1. Connect the heat pump's RS485/Modbus bus to an Elfin EW11A or equivalent
   Modbus TCP gateway.
2. Ensure that the gateway is reachable from Homey on the local network.
3. Select **Aurora I/II via Modbus** or **Aurora III via Modbus**, matching
   your model. Each driver uses its model's register map.
4. Enter the gateway IP address, TCP port and Modbus Unit ID.
5. Adjust the polling intervals only when necessary.

The usual defaults are TCP port `502` and Modbus Unit ID `1`. Give the gateway
a fixed DHCP lease or static IP address to prevent avoidable reconnect issues.
The [gateway setup guide](docs/setup/modbus-elfin-ew11-setup.md) (Dutch) covers
both models. The Aurora I/II Modbus driver uses the R32 register map and
warns if it detects a different refrigerant.

Moving from the separate Aurora III app? See the
[migration guide](docs/setup/MIGRATION_AURORA3.en.md).

## What the App Provides

- Local readout of temperatures, operating state, defrost, antifreeze,
  sterilization and decoded fault information
- Power, energy, voltage, current, compressor frequency, fan speed, valve
  position, pump PWM and water-flow measurements when the connected heat pump
  supplies them
- Control of main on/off, operating mode, heating, cooling and DHW setpoints,
  plus supported heating and hot-water curve settings
- COP calculation based on available power, water-temperature difference and
  flow. Missing power or flow data can reduce accuracy or prevent calculation.
  [External sources](#connect-external-sources) can supply additional measurements.
- Flow cards for thresholds, alerts, faults, setpoints, external data and
  advanced curve calculations
- Optional adaptive temperature control, building-model learning, COP and
  energy-price optimisation, and weather-based advice
- English, Dutch, German and French user interface strings

Available measurements and controls vary by driver and heat-pump firmware.

## Device Settings

In Homey, open the heat pump under **Devices** and select the gear icon.
The [device settings catalog](docs/setup/guide/SETTINGS_CATALOG.en.md)
shows the settings from top to bottom for each of the three drivers.
See the [configuration guide](docs/setup/advanced-settings/CONFIGURATION_GUIDE.en.md)
for descriptions of the settings.

## Local Dashboards

1. Open the heat pump's settings in Homey.
2. Copy the full URL, including the port, from **Live monitoring address**.
3. Open the URL in a browser on the same local network.

To change the port, edit **Live monitoring port**, save the settings and copy
the updated URL.

| Driver | Default dashboard port | Screenshots |
| --- | --- | --- |
| Aurora I/II via Tuya | `8092` | [Tuya dashboard tabs](docs/setup/guide/DASHBOARD_CATALOG.nl.md#aurora-i-en-ii-via-tuya) |
| Aurora I/II via Modbus | `8090` | [Aurora I/II Modbus dashboard tabs](docs/setup/guide/DASHBOARD_CATALOG.nl.md#aurora-i-en-ii-via-modbus) |
| Aurora III via Modbus | `8091` | [Aurora III Modbus dashboard tabs](docs/setup/guide/DASHBOARD_CATALOG.nl.md#aurora-iii-via-modbus) |

See the [dashboard catalog](docs/setup/guide/DASHBOARD_CATALOG.nl.md) (Dutch) for
the available tabs and the [Modbus dashboard guide](docs/setup/MODBUS_DASHBOARD_GUIDE.en.md)
for Modbus-specific instructions.

> Anyone on the local network can view the dashboards. Changing a value requires
> the access code from the device settings. Check each setting and record its
> original value before changing it.

## Connect External Sources

After pairing the heat pump, use Homey Flows to send readings from devices
and apps already connected to Homey. External sources can provide power,
room and outdoor temperature, wind speed, solar irradiance, PV output and
dynamic electricity prices.

- [Setup steps and seven Flow examples](docs/setup/guide/EXTERNAL_SOURCES_SETUP.nl.md) (Dutch),
  with screenshots for Tuya and Aurora I/II Modbus.
- [Connecting external data](docs/setup/advanced-control/Advanced_Features_Intro.en.md#part-1-connecting-external-data-setup)
  explains how the readings are used.

## Homey Flows

- [Flow card catalog by driver](docs/setup/guide/FLOW_CARDS_CATALOG.en.md)
  to see the cards in Homey, including Homey-generated cards and Logic
  conditions. The screenshots show Homey in Dutch.
- [Adlar Flow card reference](docs/setup/guide/FLOW_CARDS_REFERENCE.en.md) to
  look up arguments, tags and examples for the cards provided by the app.
- [Flow guide](docs/setup/guide/FLOW_CARDS_GUIDE.en.md) to build your first Flows.
- [Searchable HTML catalog](docs/setup/guide/flow-catalog/index.html)
  (Dutch) for use in a browser from a local checkout.

Direct Modbus write actions can change heat-pump settings. Check the purpose
of the register and record the original value before writing.

## Support

Start with [Tuya troubleshooting](docs/setup/USER_QUICK_FIX.en.md) or
[Modbus diagnostics](docs/setup/MODBUS_DASHBOARD_GUIDE.en.md).
When you [report an issue](https://github.com/hhi/org.hhi.adlar-heatpump/issues),
include the driver, heat-pump model, app version and steps to reproduce it.

## For Developers

The [developer guide](docs/DEVELOPMENT.md) covers local setup, validation,
architecture, design decisions and driver internals.

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
