# Adlar Heat Pump Developer Guide

[![Validate](https://img.shields.io/github/actions/workflow/status/hhi/org.hhi.adlar-heatpump/homey-app-validate.yml?branch=main&label=validate)](https://github.com/hhi/org.hhi.adlar-heatpump/actions/workflows/homey-app-validate.yml)

[Project README](../README.md) · [User guides](README.en.md)

## Run and validate the app

From the repository root, install the dependencies, build the app and run the
checks.

```sh
npm install
npm run build
npm run lint
homey app validate
```

Run `homey app run` for local development on a paired Homey Pro.
See the [contributing guide](../CONTRIBUTING.md) and the
[repository guidelines](../AGENTS.md) before opening a pull request.

## Architecture and design decisions

- [Service architecture](architecture/SERVICE_ARCHITECTURE.md)
- [Historical adaptive control components](architecture/ADAPTIVE_CONTROL_COMPONENTS.en.md)
- [Architecture decision records](architecture/)
- [Tuya dashboard design (ADR-068)](architecture/ADR-068-TUYA-DASHBOARD.md)
- [Performance report (ADR-069)](architecture/ADR-069-PRESTATIERAPPORT.md)
- [Tuya datapoint mapping](architecture/DPS_MAPPING.md)
- [Error handling](architecture/ERROR_HANDLING.md) and
  [heartbeat mechanism](architecture/HEARTBEAT_MECHANISM.md)
- [Implementation patterns](architecture/KEY_PATTERNS.md)

## Drivers, capabilities and Flow cards

| Driver | Device code | Driver services |
| --- | --- | --- |
| Aurora I/II via Tuya | [`intelligent-heat-pump`](../drivers/intelligent-heat-pump/) | [Tuya services](../lib/tuya/) |
| Aurora I/II via Modbus | [`intelligent-heatpump-modbus`](../drivers/intelligent-heatpump-modbus/) | [Aurora I/II Modbus services](../lib/modbus/) |
| Aurora III via Modbus | [`intelligent-heatpump-aurora3`](../drivers/intelligent-heatpump-aurora3/) | [Aurora III Modbus services](../lib/aurora3/) |

- [Device specifications, register and capability mappings](Heatpump%20specs/)
- [Elfin EW11A gateway reference](Heatpump%20specs/modbus/Elfin%20EW11A/)
- [Flow card implementation notes](Dev%20support/Flow%20Card%20handling/)
- [Historical Flow card and COP implementation notes](Dev%20support/Flow%20Card%20handling/FLOW_CARD_IMPLEMENTATION_NOTES.en.md)
- [How to check or regenerate the Adlar Flow card reference](../scripts/docs/flow-reference.js)

## Verification and development resources

- [Verification and test scenarios](testing/)
- [Position-based control test protocol for 3.5.2 (Dutch)](testing/TESTPROTOCOL_3.5.nl.md)
- [Developer resources](Dev%20support/)
- [Image and icon sources](Dev%20support/Image%20design/)
