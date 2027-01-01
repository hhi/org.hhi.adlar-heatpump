# Modbus Diagnostics & Dashboard Guide (Adlar Castra Aurora)

This guide describes the built-in local diagnostic and service tools of the **Modbus drivers** in the Adlar Castra Homey app: the Aurora I/II driver and the Aurora III driver.

---

## 1. Overview

Each driver has its own dashboard on Homey Pro. Open it on your local network to view readings, change supported settings, or inspect Modbus registers.

### Key Highlights

- **100% Local**: No external cloud connection required.
- **Real-time Monitoring**: Live display of all measured temperatures, pressure levels, fan speeds, and compressor states.
- **Heating Curve Editor** (Aurora I/II only): Visual fine-tuning and simulation of your heating curve.
- **Register Inspection**: Detailed insight into Modbus registers (P and L parameters on Aurora I/II, input and holding registers on Aurora III).

---

## 2. Access and Configuration

### Opening the Dashboard

1. Open your Modbus heat pump in Homey and select the gear icon.
2. Under **Live monitoring**, copy the full URL from **Live monitoring address**, including the port.
3. Open the URL in a browser on the same local network as your Homey Pro.

### Port Configuration

| Model | Default port |
| --- | --- |
| Aurora I/II | `8090` |
| Aurora III | `8091` |

If a port is already in use, change **Live monitoring port**, save the setting, and copy the updated URL. Use separate ports for Aurora I/II and Aurora III when you use both drivers.

---

## 3. Available Views and Endpoints

| Endpoint | Description | Purpose | Aurora I/II | Aurora III |
|---|---|---|---|---|
| `/` | **Live Overview** | Main dashboard with real-time status, temperatures, power, and COP. | ✓ | ✓ |
| `/interactive` | **Interactive Controls** | Direct overview with setpoint controls and operational mode toggles. On Aurora III also hot water function, silent mode, backup heater and (experimental) on/off. | ✓ | ✓ |
| `/live` | **Capability Groups** | All active Homey capabilities organized by category. | ✓ | ✓ |
| `/expert` | **Expert Registers** | Complete Modbus register inspection table with direct read and write tools. | ✓ | ✓ |
| `/changelog` | **Register Changelog** | Real-time register change log and polling optimization advice. | ✓ | ✓ |
| `/grafieken` | **Charts** | Measured values of the last 31 days with zooming, totals per period and per day, and saving as CSV. | ✓ | ✓ |
| `/heating-curve` | **Heating Curve Editor** | Visual simulator and configuration tool for custom heating curves. | ✓ | — |

### The Bar at the Top Right

Every page has the same bar at the top right, including those of Aurora I/II via Tuya:

- **Dark**, **Light** or **Auto**. Auto follows the setting of your device. Your browser remembers the choice per
  dashboard.
- The connection with the heat pump: connected, unstable or not connected. **Homey not reachable** means that the app
  itself does not answer.
- **Updated**: the time of the last reading. When that is more than a minute old, it says **Outdated**.
- The version of the app.

On a narrow screen the bar only shows the icons of Dark, Light and Auto.

### Charts (Aurora I/II and Aurora III)

The page `/grafieken` shows what the app has recorded itself, with one point per 5 minutes.

- The recording starts when version 3.20.0 is installed. Older values from Homey Insights are not included.
- Drag across the chart to zoom in. **Back** returns step by step to the previous period.
- Click or tap in the chart to mark moment A, and then moment B. Below the chart, the measured values and settings of
  both moments are next to each other.
- The buttons above the chart are changed settings. Choose one to compare the period before and after it: periods of
  the same length, 3 days at most.
- The list **Changed settings** shows the old and new value and who made the change. The app follows the settings
  that it reads regularly: 57 for Aurora I/II and 16 for Aurora III. The other P values are not in the list.
- The time in the list is the moment the app saw the change. A change on the control panel appears within about 5
  minutes, a change while the app was off as soon as it is connected again.
- Automatic adjustments of the set temperature are hidden at first; a checkbox shows them.
- **Current settings** shows every setting that the app follows, with its value, the name used by the manufacturer, the
  address, the allowed range if it is known, and the last change. Search by number, name or address. Click a setting to
  see its course below the charts, four at most. To change a setting, use the page **Expert**.
- **Choose series** only lists the measured values that your heat pump delivers.
- Aurora III reports the fan in revolutions per minute and the pressure in kPa. The scale of the pressure has not been
  confirmed by a measurement yet: use those lines for the trend, not for the exact value.
- The COP of a period is the sum of the heat divided by the sum of the electricity. The line only shows a COP when at
  least 20 Wh of electricity was used in that point.
- If Homey or the app was off, there is a gap. **Measured** shows which part of the time was measured.
- Times follow the time zone of Homey, also in the CSV file.
- The setting **Record measured values** turns the recording off. The app then deletes the stored values and changes.

---

## 4. Safety Instructions for Expert Tools

> [!WARNING]
> **Exercise Caution When Writing Registers** Manually writing Modbus registers via the `/expert` view directly alters the heat pump controller firmware state.
>
> - Only modify registers if you understand Adlar's technical documentation and register specifications.
> - Always record the original register value before applying any changes.
> - The Aurora I/II driver register mapping is primarily optimized for the R32 series.

<!-- aparte callouts -->

> [!IMPORTANT]
> **Access code for changes** Any device on your local network can view the dashboards without signing in. To change values, the dashboard asks once per browser for the access code. You can find it in Homey, in the settings of the heat pump, under **Live monitoring access code**. **Create a new access code** ends the old code in all browsers. After five incorrect codes the dashboard waits one minute. Use the dashboards only on a trusted network and do not expose them to the internet.
