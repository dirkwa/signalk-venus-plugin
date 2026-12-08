# venus-signalk

> **dirkwa fork.** This is a fork of
> [sbender9/signalk-venus-plugin](https://github.com/sbender9/signalk-venus-plugin), rebuilt as an
> ESM plugin in strict TypeScript, with open upstream pull requests merged. It is not published to
> npm: it ships in the `ghcr.io/dirkwa/signalk-server:dirkwa` image, where it replaces the App Store
> version. Report problems with it here, not upstream.

This code is a [Signal K Node Server](https://github.com/SignalK/signalk-server-node) plugin. It
reads data from a Victron GX-device, such as the
[Cerbo GX](https://www.victronenergy.com/panel-systems-remote-monitoring/cerbo-gx) into signalk-server.

![A GX device connected to the Victron system and to Signal K](./docs/screenshots/connections.png)

Besides using the Cerbo GX, or any of the other commercially available GX devices, it is also
possible to run [Venus OS](https://github.com/victronenergy/venus/wiki) on a
[RaspberryPi2 or 3](https://github.com/victronenergy/venus/wiki/raspberrypi-install-venus-image),
for example.

Know that there is also a version of Venus OS with signalk-server, and this plug-in pre-installed.
In which case you don't need to self install or configure this plugin. See
[Venus OS large](https://www.victronenergy.com/live/venus-os:large).

## Support

Use the #victron channel on [Discord](https://discord.gg/uuZrwz4dCS).

## Plugin installation & configuration

This fork comes with the `ghcr.io/dirkwa/signalk-server:dirkwa` image; run that image and the
plugin is there. The Signal K App Store installs the upstream plugin instead, and its updates are
greyed out in the image so they cannot replace this one.

Then there are two settings. The first is how to connect to Venus OS. Choose between these:

- A. Connect to localhost via dbus
- B. Connect to a GX-device over tcp using MQTT (Plain text)
- C. Connect to a GX-device over tcp using MQTT (SSL)
- D. Connect via VRM

Use option A when signalk-server is installed on the GX-device itself.

Use option B or C in case signalk-server is a separate device, for example a raspberrypi running
Raspbian, in which case the plugin needs to connect to the GX-device
on the ethernet/wifi network. You should use SSL if GX-device is not on the local network.

When using option B or C go enter the hostname or ipaddress of the Venus device in the plugin configuration.

Also ensure that MQTT is turned on in the GX-devices Services Settings.

Option D is mostly usefull for developer testing/debugging with other peoples systems, but could also be used if running signalk in a different location or network that the GC device

## Tanks

A tank is published under `tanks.<group>.<instance>`, the group from the fluid type set on the GX:

| Venus fluid type       | Signal K group |
| ---------------------- | -------------- |
| Fuel, Gasoline, Diesel | `fuel`         |
| Fresh water            | `freshWater`   |
| Waste water            | `wasteWater`   |
| Black water            | `blackWater`   |
| Live well              | `liveWell`     |
| Oil                    | `lubrication`  |
| LPG, LNG               | `gas`          |
| Hydraulic oil          | `hydraulicOil` |
| Raw water              | `rawWater`     |

Tanks of type Gasoline, Diesel, LPG, LNG, Hydraulic oil and Raw water were published under
`tanks.unknown` before; dashboards that read them there need the new group. Two tanks of one group
need different instances: give them different Signal K ids in the instance mappings.

## Battery cell voltages

If a battery is driven by a BMS that publishes per-cell data on dbus — most
commonly [dbus-serialbattery](https://github.com/mr-manuel/venus-os_dbus-serialbattery),
which supports JK, JBD/Xiaoxiang, Daly, ANT, Seplos and many other BMSs — the
individual cell voltages and balancing state are exposed under the battery
instance:

```
electrical.batteries.<instance>.cellVoltages.<n>.voltage     # volts
electrical.batteries.<instance>.cellVoltages.<n>.balancing   # 0 = idle, 1 = balancing
```

`<n>` is the 1-based cell number, matching the dbus paths and the convention
used by the `signalk-bms-ble` plugin. Any pack size and any number of battery
instances are handled automatically.

This requires the BMS driver to actually publish cell data. For
dbus-serialbattery that means its `BATTERY_CELL_DATA_FORMAT` is left at the
default (`1`) or set to `2`/`3`; with `0` no per-cell data is placed on dbus and
nothing can be mapped. Balancing is only available when that setting includes
bit 0 (values `1` and `3`). Managed/native batteries that only publish the
min/max cell summary rather than a full per-cell list will not produce these
paths.

## Custom mappings

Custom Mappings let you bring extra Venus MQTT values into Signal K without changing the plugin source code. This is intended for read-only mappings, for example when Node-RED on a Cerbo GX publishes custom values into the Venus MQTT tree and you want them to appear in Signal K.

You configure these in the plugin settings under `Custom Mappings`.

For each custom mapping, the fields are:

- `Venus Path`
  Enter the Venus path part that appears after the device section of the MQTT topic.
- `Interpret Venus Path As Regex`
  Leave this off for a normal exact match. Turn it on only when you want one mapping to match multiple similar Venus paths.
- `D-Bus Sender Filter`
  Optional. Use this when the same Venus path may appear under multiple devices and you only want one class of device. Leave blank for no restriction.
- `D-Bus Sender Match Mode`
  If you filled in `D-Bus Sender Filter`, choose whether it should be treated as a `Prefix` or `Exact` match.
- `Signal K Path`
  The Signal K path to write to.
- `Units`
  Optional Signal K units metadata.
- `Conversion`
  Optional value conversion.

The `Signal K Path` field supports these placeholders:

- `${instanceName}`
- `${venusName}`
- `${senderName}`

### How to choose the Venus Path

If the MQTT topic is:

`N/<portalId>/settings/0/Settings/SystemSetup/MaxChargeCurrent`

then the `Venus Path` value is:

`/Settings/SystemSetup/MaxChargeCurrent`

If the MQTT topic is:

`N/<portalId>/vebus/288/Dc/0/MaxChargeCurrent`

then the `Venus Path` value is:

`/Dc/0/MaxChargeCurrent`

### Example: exact match for one system setting

Suppose you want this MQTT topic:

`N/<portalId>/settings/0/Settings/SystemSetup/MaxChargeCurrent`

to appear in Signal K as:

`electrical.venus.maxChargeCurrent`

Fill out the custom mapping like this:

- `Venus Path`: `/Settings/SystemSetup/MaxChargeCurrent`
- `Interpret Venus Path As Regex`: off
- `D-Bus Sender Filter`: leave blank
- `Signal K Path`: `electrical.${venusName}.maxChargeCurrent`
- `Units`: `A`
- `Conversion`: `None`

### Example: match all VE.Bus devices with one rule

Suppose you have topics like:

- `N/<portalId>/vebus/276/Dc/0/MaxChargeCurrent`
- `N/<portalId>/vebus/288/Dc/0/MaxChargeCurrent`

and you want them to appear as:

- `electrical.chargers.276.maxChargeCurrent`
- `electrical.chargers.288.maxChargeCurrent`

Fill out the custom mapping like this:

- `Venus Path`: `^/Dc/0/MaxChargeCurrent$`
- `Interpret Venus Path As Regex`: on
- `D-Bus Sender Filter`: `com.victronenergy.vebus`
- `D-Bus Sender Match Mode`: `Prefix`
- `Signal K Path`: `electrical.chargers.${instanceName}.maxChargeCurrent`
- `Units`: `A`
- `Conversion`: `None`

The sender filter is useful because `/Dc/0/...` style paths are common in Venus. Without a sender filter, you might match more than just VE.Bus devices.

### Example: exact sender match

If you want a mapping to apply only to one specific D-Bus sender, use an exact match.

For example, for:

`N/<portalId>/settings/0/Settings/SystemSetup/MaxChargeCurrent`

you could fill out:

- `Venus Path`: `/Settings/SystemSetup/MaxChargeCurrent`
- `Interpret Venus Path As Regex`: off
- `D-Bus Sender Filter`: `com.victronenergy.settings.0`
- `D-Bus Sender Match Mode`: `Exact`
- `Signal K Path`: `electrical.${venusName}.maxChargeCurrent`
- `Units`: `A`

### Notes

- Use `Interpret Venus Path As Regex` only when you need it. Most mappings should be exact path matches.
- Exact mappings are checked before regex mappings, so a regex mapping never applies to a Venus path
  the plugin maps exactly itself. To publish such a path somewhere else too, use an exact match:
  exact custom mappings are added to the built-in ones.
- Custom regex mappings are checked before the plugin's own regex mappings. A custom regex that
  matches, for example, `/Voltages/Cell1` replaces the built-in cell voltage mapping for it.
- Leave `D-Bus Sender Filter` blank when the Venus path is specific enough by itself.
- Use `Prefix` sender matching when you want one rule to apply to a whole device family such as `com.victronenergy.vebus`.

## Development

Node 24 or newer.

- `npm run format`: prettier and eslint --fix
- `npm run ci-lint`: lint and format check, as CI runs it
- `npm run typecheck`: tsc over `src/` and `test/`
- `npm run build`: Vite builds `plugin/index.js`; a type error fails the build
- `npm test`: vitest
- `npm run build:all`: all of the above, before every commit

Releases are cut by release-please from conventional commit titles. Nothing is published to npm.
