# Flow card catalog

[Nederlands](FLOW_CARDS_CATALOG.nl.md) · **English** · [Deutsch](FLOW_CARDS_CATALOG.de.md) · [Français](FLOW_CARDS_CATALOG.fr.md)

[User guides](../../README.en.md) · [Adlar Flow card reference](FLOW_CARDS_REFERENCE.en.md)

Choose your driver and select **When** for triggers, **And** for conditions, or **Then** for actions. Each card links to its screenshot in the Dutch Homey interface.

[Searchable HTML catalog (Dutch)](flow-catalog/index.html). Open the HTML file from a local checkout to search by card name or capability ID.

| Driver | When | And | Then |
| --- | ---: | ---: | ---: |
| Intelligent Heat Pump (Tuya) | [124](flow-catalog/tuya.en.md#when) | [203](flow-catalog/tuya.en.md#and) | [29](flow-catalog/tuya.en.md#then) |
| Aurora I/II Modbus | [198](flow-catalog/aurora-i-ii.en.md#when) | [262](flow-catalog/aurora-i-ii.en.md#and) | [32](flow-catalog/aurora-i-ii.en.md#then) |
| Aurora III Modbus | [158](flow-catalog/aurora-iii.en.md#when) | [228](flow-catalog/aurora-iii.en.md#and) | [27](flow-catalog/aurora-iii.en.md#then) |

## Examples

**When** · Defrost is active for a set duration

![Defrost is active for a set duration](flow-catalog/images/als-ontdooien-actief.jpg)

**And** · Compare the number of defrost cycles in the last 24 hours

![Compare the number of defrost cycles in the last 24 hours](flow-catalog/images/en-ontdooicycli.jpg)

**Then** · Set the operating mode

![Set the operating mode](flow-catalog/images/dan-bedrijfsmodus.jpg)

## Source and availability

- The catalog contains 1,261 cards captured in Homey for the three drivers on 29 November 2026. Availability can vary by Homey version and device.
- Adlar card names, descriptions, and choices use the app definitions for this catalog. Homey and Homey Logic entries use the driver and Homey capability definitions.
- **Homey Logic** compares a tag for the selected device. For **Defrost cycles (24h)** the tag is `adlar_defrost_count_24h`.
- **Visibility filter** identifies capabilities required to display an Adlar card. A dash indicates that no mapping was identified.
