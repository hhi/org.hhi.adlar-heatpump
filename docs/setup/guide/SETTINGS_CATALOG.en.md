# Device settings catalog

[Nederlands](SETTINGS_CATALOG.nl.md) · **English** · [Deutsch](SETTINGS_CATALOG.de.md) · [Français](SETTINGS_CATALOG.fr.md)

[User guides](../../README.en.md) · [Configuration guide](../advanced-settings/CONFIGURATION_GUIDE.en.md)

In Homey, open **Devices**, select your heat pump, and click the gear icon. Choose your driver below and open the topic you want. The second column lists the settings shown. Screenshots follow the order of the settings as you scroll down in Homey.

- [Aurora I and II via Tuya](#aurora-i-and-ii-via-tuya)
- [Aurora I and II via Modbus](#aurora-i-and-ii-via-modbus)
- [Aurora III via Modbus](#aurora-iii-via-modbus)

The screenshots show the Dutch Homey interface. Local addresses, location data, the Device ID, and the Local Key are masked. The screenshots were captured on 29 November 2026.

## Aurora I and II via Tuya

### Device, connection, and readings

| Open screenshot | Settings shown |
| --- | --- |
| [Device in Homey](settings-catalog/images/tuya/01-instellingen.jpg) | Name, icon, status indicator, quick action, and zone. |
| [Tuya connection](settings-catalog/images/tuya/02-instellingen.jpg) | Device ID, Local Key, local IP address, and protocol version. |
| [Dashboard address and COP method](settings-catalog/images/tuya/03-instellingen.jpg) | Live monitoring address and port, plus COP calculation, method, and outlier detection. |
| [COP limits and device controls](settings-catalog/images/tuya/04-instellingen.jpg) | Valid COP range, heating-curve controls, internal power measurement, and sliders. |
| [Flow alerts for readings](settings-catalog/images/tuya/05-instellingen.jpg) | Alert handling for temperature, voltage, current, power, and pulse steps. |
| [Flow alerts for status and COP](settings-catalog/images/tuya/06-instellingen.jpg) | Status changes, COP and SCOP alerts, expert Flow cards, and connection diagnostics. |

### Control, building, and weather

| Open screenshot | Settings shown |
| --- | --- |
| [Enable adaptive control](settings-catalog/images/tuya/07-instellingen.jpg) | Control mode and the lowest and highest recommended water temperatures. |
| [App heating curve and Positional control](settings-catalog/images/tuya/08-instellingen.jpg) | Import the heating curve, set water temperatures for outdoor temperatures of −15 °C and +15 °C, and start manual tuning. |
| [Tune Classic control](settings-catalog/images/tuya/09-instellingen.jpg) | Kp and Ki gains, dead zone, and the Coast toggle. |
| [Coast and control weights](settings-catalog/images/tuya/10-instellingen.jpg) | Coast activation threshold, temperature setback, and share of the recommendation. Initial comfort and efficiency weights. |
| [Control priorities and building model learning](settings-catalog/images/tuya/11-instellingen.jpg) | Weights for efficiency, costs, and the building model. Learning toggle and forgetting factor. |
| [Building type and heat emitters](settings-catalog/images/tuya/12-instellingen.jpg) | Building type, heat emitters, buffer tank, model reset, and dynamic internal heat gains. |
| [Building insights and weather forecast](settings-catalog/images/tuya/13-instellingen.jpg) | Enable building insights, set a minimum confidence level, and configure the forecast and location. |

### Energy prices, optimisation, and diagnostics

| Open screenshot | Settings shown |
| --- | --- |
| [Location and energy price components](settings-catalog/images/tuya/14-instellingen.jpg) | Coordinates, price optimisation, pricing mode, supplier fee, and energy tax. |
| [VAT and price thresholds](settings-catalog/images/tuya/15-instellingen.jpg) | VAT rate, threshold mode, and the three lowest price thresholds. |
| [Preheating and price blocks](settings-catalog/images/tuya/16-instellingen.jpg) | High-price threshold, maximum preheating offset, daily cost alert, and price block timing. |
| [Price trend and COP targets](settings-catalog/images/tuya/17-instellingen.jpg) | Price trend window, COP optimisation toggle, minimum COP, target COP, and strategy. |
| [Wind correction and solar panels](settings-catalog/images/tuya/18-instellingen.jpg) | Wind correction and its maximum temperature adjustment. Peak power and efficiency factor of solar panels. |
| [Reconnect, diagnose, and reset the energy meter](settings-catalog/images/tuya/19-instellingen.jpg) | Forced reconnection, diagnostics report, log level, and reset for total external energy. |
| [External energy counters and app version](settings-catalog/images/tuya/20-instellingen.jpg) | Reset for daily and total external energy, app version, and app ID. |
| [Homey version and platform](settings-catalog/images/tuya/21-instellingen.jpg) | App name, Homey version, and platform version for troubleshooting. |
| [System details and fixed power values](settings-catalog/images/tuya/22-instellingen.jpg) | Operating system, architecture, and uptime. Configured on and off power values in Homey Energy. |
| [Homey Energy and device note](settings-catalog/images/tuya/23-instellingen.jpg) | Fixed on and off power values, exclusion from Energy, and the device note field. |

## Aurora I and II via Modbus

### Device, connection, and readings

| Open screenshot | Settings shown |
| --- | --- |
| [Device in Homey](settings-catalog/images/aurora-i-ii/01-instellingen.jpg) | Name, icon, status indicator, quick action, and zone. |
| [Modbus connection](settings-catalog/images/aurora-i-ii/02-instellingen.jpg) | Gateway IP, TCP port, and Modbus Unit ID. The separate dashboard port is at the bottom. |
| [Dashboard address and fastest polling intervals](settings-catalog/images/aurora-i-ii/03-instellingen.jpg) | Full live monitoring URL and port, plus super-fast and fast Modbus polling intervals. |
| [Polling intervals, COP, and power](settings-catalog/images/aurora-i-ii/04-instellingen.jpg) | Fast, medium, and slow polling intervals, COP calculation, and internal power measurement. |

### Control, building, and weather

| Open screenshot | Settings shown |
| --- | --- |
| [Enable adaptive control](settings-catalog/images/aurora-i-ii/05-instellingen.jpg) | Control mode and the lowest and highest recommended water temperatures. |
| [Heating curve used for recommendations](settings-catalog/images/aurora-i-ii/06-instellingen.jpg) | Source for Positional recommendations, heating curve import, and water temperatures at −15 °C and +15 °C outdoors. |
| [Tune Positional and Classic control](settings-catalog/images/aurora-i-ii/07-instellingen.jpg) | Gain and integral time for Positional control. Kp, Ki, and dead zone for Classic control. |
| [Tune Coast](settings-catalog/images/aurora-i-ii/08-instellingen.jpg) | Enable Coast and set the temperature setback, activation threshold, share of the recommendation, and maximum duration. |
| [Balance comfort, efficiency, and costs](settings-catalog/images/aurora-i-ii/09-instellingen.jpg) | Weights for comfort, efficiency, costs, and the building model in recommendations. |
| [Building model learning](settings-catalog/images/aurora-i-ii/10-instellingen.jpg) | Learning toggle, forgetting factor, building type, heat emitters, and buffer tank. |
| [Building insights and learned data](settings-catalog/images/aurora-i-ii/11-instellingen.jpg) | Building model reset, internal heat gains, and minimum confidence for building insights. |
| [Weather forecast and price optimisation](settings-catalog/images/aurora-i-ii/12-instellingen.jpg) | Weather forecast and location, price optimisation toggle, and pricing mode. |

### Energy prices, optimisation, and diagnostics

| Open screenshot | Settings shown |
| --- | --- |
| [Energy price components](settings-catalog/images/aurora-i-ii/13-instellingen.jpg) | Supplier fee, energy tax, VAT, and price threshold mode. |
| [Price thresholds and preheating](settings-catalog/images/aurora-i-ii/14-instellingen.jpg) | Four price thresholds, maximum preheating offset, and cost alert threshold. |
| [Price blocks and alerts](settings-catalog/images/aurora-i-ii/15-instellingen.jpg) | Block size, alert lead time, price trend window, and COP optimisation toggle. |
| [COP targets and wind correction](settings-catalog/images/aurora-i-ii/16-instellingen.jpg) | Minimum COP, target COP, and strategy. Wind correction toggle and maximum temperature adjustment. |
| [Solar panels and log level](settings-catalog/images/aurora-i-ii/17-instellingen.jpg) | Peak power and efficiency factor of solar panels, diagnostics log level, and exclusion from Homey Energy. |
| [Homey Energy and device note](settings-catalog/images/aurora-i-ii/18-instellingen.jpg) | Exclusion from Energy and the note field at the bottom of the device settings. |

## Aurora III via Modbus

### Device, connection, and readings

| Open screenshot | Settings shown |
| --- | --- |
| [Device in Homey](settings-catalog/images/aurora-iii/01-instellingen.jpg) | Name, icon, status indicator, quick action, and zone. |
| [Modbus connection and TCP timeout](settings-catalog/images/aurora-iii/02-instellingen.jpg) | Gateway IP, TCP port, Modbus Unit ID, and time to wait for a TCP response. |
| [Dashboard address and super-fast polling interval](settings-catalog/images/aurora-iii/03-instellingen.jpg) | Full live monitoring URL and port. The super-fast Modbus polling interval is at the bottom. |
| [Polling intervals and COP](settings-catalog/images/aurora-iii/04-instellingen.jpg) | Adaptive super-fast polling, standard polling intervals, and the COP calculation toggle. |

### Control, building, and weather

| Open screenshot | Settings shown |
| --- | --- |
| [Power measurement and adaptive control](settings-catalog/images/aurora-iii/05-instellingen.jpg) | Internal power measurement, adaptive control toggle, control mode, and minimum recommended water temperature. |
| [Water temperatures and the app heating curve](settings-catalog/images/aurora-iii/06-instellingen.jpg) | Minimum and maximum recommendations, their source, and water temperatures at −15 °C and +15 °C outdoors. |
| [Tune Positional and Classic control](settings-catalog/images/aurora-iii/07-instellingen.jpg) | Gain and integral time for Positional control. Kp and Ki for Classic control. |
| [Dead zone and Coast settings](settings-catalog/images/aurora-iii/08-instellingen.jpg) | Dead zone, Coast toggle, temperature setback, activation threshold, and share of the recommendation. |
| [Coast duration and control weights](settings-catalog/images/aurora-iii/09-instellingen.jpg) | Maximum Coast duration and weights for comfort, efficiency, and costs. |
| [Building model learning](settings-catalog/images/aurora-iii/10-instellingen.jpg) | Model weight in Classic control, learning toggle, forgetting factor, building type, and heat emitters. |
| [Buffer tank, heat gains, and building insights](settings-catalog/images/aurora-iii/11-instellingen.jpg) | Buffer tank, building model reset, internal heat gains, and the building insights toggle. |
| [Building insights and weather forecast](settings-catalog/images/aurora-iii/12-instellingen.jpg) | Minimum confidence for building insights, weather forecast, and location fields. |

### Energy prices, optimisation, and diagnostics

| Open screenshot | Settings shown |
| --- | --- |
| [Energy price components](settings-catalog/images/aurora-iii/13-instellingen.jpg) | Price optimisation toggle, pricing mode, supplier fee, energy tax, and VAT. |
| [Low and high price thresholds](settings-catalog/images/aurora-iii/14-instellingen.jpg) | Threshold mode and all four price thresholds. |
| [Preheating, costs, and price blocks](settings-catalog/images/aurora-iii/15-instellingen.jpg) | Maximum preheating offset, cost alert, block size, alert lead time, and price trend window. |
| [COP optimisation and targets](settings-catalog/images/aurora-iii/16-instellingen.jpg) | Optimisation toggle, minimum COP, target COP, and strategy. |
| [Wind correction and solar panels](settings-catalog/images/aurora-iii/17-instellingen.jpg) | Wind correction, maximum temperature adjustment, peak solar panel power, and efficiency factor. |
| [Experimental zone control and log level](settings-catalog/images/aurora-iii/18-instellingen.jpg) | Zone-based on/off control, diagnostics log level, and exclusion from Homey Energy. |
| [Homey Energy and device note](settings-catalog/images/aurora-iii/19-instellingen.jpg) | Exclusion from Energy and the note field at the bottom of the device settings. |
