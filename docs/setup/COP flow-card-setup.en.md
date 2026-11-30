# Using external readings for COP

COP shows how much heat the heat pump supplies for the electricity it uses. A power meter that measures just the heat pump can supply its current electrical power to the app. The available COP calculation also depends on the driver and the other readings it receives.

## Connect a power meter

1. Add the power meter to Homey. Check that it reports current power in watts (W).
2. Create a Flow and select **When → The power changed** on the meter.
3. Under **Then**, choose your heat pump and search for **Send power**. Select the card that sends power in W for the COP calculation. Add the **Power** tag from the When card to the input and save the Flow.
4. Wait for an updated reading. On the dashboard’s **Live** tab, check **External Power Measurement** to see whether the reading came through.

## Other external readings

| Reading | What to send to the heat pump |
| --- | --- |
| Water flow | Current flow in litres per minute (L/min). |
| Outdoor temperature | Current outdoor temperature in degrees Celsius (°C). |

When the outdoor temperature is steady, a card such as **The temperature changes** sends no update. Add a time trigger to send the current reading regularly, for example every 15 minutes. See [Outdoor temperature for adaptive control](guide/CONTROL_SETTINGS_GUIDE.en.md#outdoor-temperature) for choosing a source.

## If a reading is missing

- Check that the source reports a current reading and the Flow is enabled.
- Check that the Then card uses the correct heat pump and measurement tag. Use current power in W for the power card. A kWh counter reports accumulated energy use.
- If the external reading arrives but COP stays blank, check for current water-flow, supply-temperature, and return-temperature readings while the heat pump is heating.

See the [external source setup guide](guide/EXTERNAL_SOURCES_SETUP.nl.md) (Dutch) for examples with screenshots and the [Flow card catalog](guide/FLOW_CARDS_CATALOG.en.md) for your driver.
