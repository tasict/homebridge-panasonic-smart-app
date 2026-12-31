<p align="center">
  <img src="branding/icon.png" alt="Homebridge Panasonic Smart App Platform icon" width="100">
</p>

<h1 align="center">Homebridge Panasonic Smart App Platform</h1>

<p align="center">
  <a href="https://github.com/homebridge/plugins"><img src="https://badgen.net/badge/homebridge/verified/purple" alt="verified-by-homebridge"></a>
  <a href="https://github.com/tasict/homebridge-panasonic-smart-app"><img src="https://img.shields.io/github/package-json/v/tasict/homebridge-panasonic-smart-app?label=GitHub" alt="GitHub version"></a>
  <a href="https://www.npmjs.com/package/homebridge-panasonic-smart-app"><img src="https://img.shields.io/npm/v/homebridge-panasonic-smart-app?color=%23cb3837&label=npm" alt="npm version"></a>
</p>

<p align="center">
  <b>Website: <a href="https://tasict.github.io/homebridge-panasonic-smart-app/">tasict.github.io/homebridge-panasonic-smart-app</a></b> (English, 繁體中文, 日本語)
</p>

`homebridge-panasonic-smart-app` is a dynamic platform plugin for [Homebridge](https://homebridge.io) that provides HomeKit support, and Matter support in beta, for devices registered in the Panasonic (Taiwan) Smart App, including air conditioners, dehumidifiers, air purifiers, heat exchangers (ERV) and smart switches, plus cycle-done notifications from washing machines and dryers.

Free and open source. If it keeps your home comfortable, you can [buy me a boba](https://tasict.bobaboba.me) (by card, no PayPal account needed) or [tip with PayPal](https://paypal.me/tasict).

Requires Homebridge 1.6 or later (Homebridge 2 is supported) and Node.js 18 or later. [Matter](#matter-beta) needs Homebridge 2.5.1 or later.

## How it works
The plugin discovers your devices through the Panasonic (Taiwan) Smart App cloud service, so your devices must be registered and set up there first. Once discovered, when a device's Wi-Fi module can be reached on your local network the plugin talks to it **directly over the LAN** and only falls back to the cloud when the local path is unavailable — this is faster and avoids the cloud rate limit. See [Local control](#local-control).

By default every supported device on your account appears in your Home app. You can choose which devices to expose from the plugin's settings screen — see [Choosing which devices appear in HomeKit](#choosing-which-devices-appear-in-homekit). Devices can also be published over [Matter](#matter-beta), for home apps other than Apple Home. If you remove a device from your Smart App account, it also disappears from your Home app after you restart Homebridge.

## What you get in HomeKit

| Device | In the Home app |
| --- | --- |
| Air conditioner | Power; Cool, Heat or Auto; target temperature (16–30 °C); room temperature |
| Dehumidifier | Power; target humidity (40–70%); current humidity; fan speed; a full-tank indicator (water level); a switch for each of the unit's own modes (for example laundry drying); switches for nanoe and the button beep |
| Air purifier | Power; fan speed, with Auto/Manual mapped to the purifier's automatic speed; air quality with the PM2.5 reading; a switch for nanoe |
| Heat exchanger (全熱交換器, e.g. FY-ZY) | A fan: power and fan speed (with Auto/Manual on models that have an automatic speed); a switch for each ventilation mode; indoor/outdoor temperature on models that report them |
| Smart switch (智慧開關, e.g. F540107/F540207/F540307) | One switch per circuit. Use *Display As* in the Home app to show a circuit as a light or a fan |
| Washing machine / dryer | Notifications only (see below): a *Done* contact sensor and a *Running* occupancy sensor |

Fan speeds, modes and the codes of model-specific features are read from each model's command list, so models that number their speeds differently behave the same in the Home app.

Other appliances on your account (refrigerators, weight plates and so on) are listed as *not supported* in the settings screen and are not added to HomeKit.

### Washing machines and dryers

Panasonic washers and dryers only accept remote commands after Wi-Fi control is enabled on the machine itself, for safety, so the plugin never controls them. Instead each one gets two sensors:

- **Done** (contact sensor): opens when a cycle finishes, and closes again once the machine leaves that state (lid opened, powered off or a new cycle). To be notified, open the sensor's settings in the Home app and turn on *Status and Notifications*.
- **Running** (occupancy sensor): detected while a cycle runs, for automations.

This needs the model to report its operating status (e.g. `運轉情報` with a `終了` value). Models that don't are skipped with a note in the log; please open an issue with your debug log so they can be added.

Smart switch circuits are addressed individually, which only the cloud API supports, so they are always switched through the cloud.

## Smart App account

Using the same account on your phone and in Homebridge at the same time can sign one of them out. For the plugin to run reliably, create a second Smart App account for Homebridge and share your devices with it from your main account.

The plugin saves its login session in Homebridge's storage directory (`panasonic-smart-app-session.json`) and reuses it across restarts, so it doesn't sign in with your password every time Homebridge starts.

## Homebridge setup
Configure the plugin through the settings UI or directly in the JSON editor:

```json
{
  "platforms": [
    {
      "platform": "Panasonic Smart App Platform",
      "name": "Homebridge Panasonic Smart App Platform",
      "email": "mail@example.com",
      "password": "********",
      "localControl": true,
      "localScanSubnet": true,
      "matterMigrationDevices": [],
      "matterDevices": [],
      "debugMode": false
    }
  ]
}
```

Required:

* `platform` (string):
Tells Homebridge which platform this config belongs to. Leave as is.

* `name` (string):
Will be displayed in the Homebridge log.

* `email` (string):
The username of your Smart App account.

* `password` (string):
The password of your account.

Optional:

* `localControl` (boolean, default `true`):
Prefer talking to devices directly over your local network, falling back to the cloud when a device has no reachable module, a local request fails, or a command isn't supported locally. See [Local control](#local-control).

* `localScanSubnet` (boolean, default `true`):
In addition to SSDP, scan the local subnet (TCP port 57223) to locate modules. Disable if SSDP alone already finds your devices.

* `localDevices` (array):
Optional manual overrides mapping a device `gwid` (its MAC, 12 hex characters) to a LAN `host` (IP address). Use when SSDP is blocked (e.g. the module is on a different VLAN) or DHCP keeps moving a device.

* `excludedDevices` (array):
GWIDs of devices that should **not** be exposed to HomeKit. This is normally managed for you by the settings screen — see [Choosing which devices appear in HomeKit](#choosing-which-devices-appear-in-homekit).

* `matterMigrationDevices` (array):
GWIDs of devices published over both HomeKit and Matter. Normally managed by the settings screen, where it is *Both* — see [Matter](#matter-beta).

* `matterDevices` (array):
GWIDs of devices published over Matter instead of HomeKit. Normally managed by the settings screen, where it is *Matter*. A device in both lists is published over both.

* `debugMode` (boolean):
If `true`, the plugin will print debugging information to the Homebridge log.

## Local control

From v2.0.0, when a device's Panasonic Wi-Fi module (**CZ-T006 / CZ-T007**) is reachable on the same network, the plugin reads status and sends commands **directly over the LAN** using the TaiSEIA protocol, and only falls back to the Panasonic cloud when the local path can't be used. Local control is lower latency and isn't subject to the cloud's rate limit.

* No extra setup is needed — devices are found automatically via SSDP and an optional subnet scan, and matched to your cloud devices by MAC address. LAN address changes (DHCP) are re-discovered automatically.
* Devices are still **discovered** through the cloud, so your account credentials are always required.
* To turn it off and use the cloud exclusively, set `localControl` to `false`.

## Choosing which devices appear in HomeKit

Open the plugin's settings in the Homebridge UI. Every device on your account is shown as a card with its type, model and current status. Supported devices have an **In HomeKit** switch you can turn off to hide a device from HomeKit; unsupported devices are marked accordingly. Changes are saved immediately and take effect after you restart Homebridge. Newly added devices are included by default. While Matter is on, the switch is called **Included**, and a second control on the card sets how the device is published.

## Matter (Beta)

Your devices can be published over Matter as well as, or instead of, HomeKit, so that other home apps that support Matter bridges can use them too. This needs Homebridge 2.5.1 or later.

Matter support is new and in beta. It is off until you turn it on, and nothing changes for your HomeKit setup until then. If something doesn't work as it should, please [open an issue](https://github.com/tasict/homebridge-panasonic-smart-app/issues) with the device's model and the debug log.

1. Open the plugin's settings and turn on **Matter**. Every device that can use Matter is set to *Both*: it stays in HomeKit as it is and is added over Matter.
2. Restart Homebridge.
3. Open the settings again (or leave them open) and scan the code shown there with your home app. You pair once, and all your devices come with it. The app may say the bridge isn't certified; add it anyway.
4. In Apple Home you now have each device twice. Set up the rooms and automations of the Matter ones, then choose **Use Matter only** to remove the HomeKit copies. You can also keep both.

Each device's card has a **HomeKit / Both / Matter** control, so you can also decide per device.

| Device | Over Matter |
| --- | --- |
| Air conditioner | A thermostat: Off, Cool, Heat or Auto; target temperature (16–30 °C); room temperature |
| Air purifier | A fan with its speeds and Auto, an air quality sensor with the PM2.5 reading, and a switch for nanoe |
| Heat exchanger | A fan, a switch for each ventilation mode, and temperature sensors on models that report them |
| Smart switch | One switch per circuit |
| Washing machine / dryer | The *Done* and *Running* sensors |
| **Dehumidifier** | **Not available.** Homebridge has no Matter type for dehumidifiers yet, so they stay on HomeKit |

The settings screen warns you when your account has devices that can't use Matter. Keep the HomeKit bridge for them: home apps that only use Matter won't show them.

Good to know:

* **Child bridge or main bridge:** on a child bridge, the settings screen turns on Matter for the bridge for you. If the plugin runs on the main bridge, first turn Matter on in the Homebridge settings.
* **Air conditioners in Auto** have one target temperature, while Matter uses a range. It is shown as a 2 °C range around the target, and moving either end moves the target. The unit's dry and fan modes are shown as Auto, as in HomeKit.
* **Names** are limited to 32 bytes by Matter (about 10 Chinese characters), so long names are shortened.
* **Going back:** turn Matter off in the settings and restart Homebridge. Devices that were set to *Both* keep their HomeKit accessory with its room and automations. Devices that were set to *Matter* come back as new accessories.
* If Matter isn't available (it is off for the bridge, or Homebridge is too old), devices set to *Matter* stay on HomeKit, with a warning in the log.

## Troubleshooting

- If you have any issues with this plugin, enable the debug mode in the settings (and restart the plugin). This will print additional information to the log. If this doesn't help you resolve the issue, feel free to create a [GitHub issue](https://github.com/tasict/homebridge-panasonic-smart-app/issues) and attach the available debugging information. Your password, session and location are left out of the log since version 2.2.2; don't post a log of an earlier version.

- A device that shows *No Response* in the Home app could not be read twice in a row: it is switched off at the mains, out of reach of the Wi-Fi, or the Panasonic server can't be reached. It comes back by itself within about a minute of responding again.

- If you run into login errors despite using the correct login details, make sure you accepted the latest terms and conditions after logging into the Smart App app.

- If the plugin affects the general responsiveness and reliability of your Homebridge setup, you can run it as an isolated [child bridge](https://github.com/homebridge/homebridge/wiki/Child-Bridges).

## Support

The plugin has no ads and no paid version. If it's useful to you, I'd love it if you bought me a boba:

- **[Buy me a boba](https://tasict.bobaboba.me)**: pay by card, no PayPal account needed
- **[Tip with PayPal](https://paypal.me/tasict)**

## Contributing

You can contribute to this project in the following ways:

* Test/use the plugin and [report issues and share feedback](https://github.com/tasict/homebridge-panasonic-smart-app/issues).

* Review source code changes [before](https://github.com/tasict/homebridge-panasonic-smart-app/pulls) and [after](https://github.com/tasict/homebridge-panasonic-smart-app/commits/master) they are published.

* Contribute with your own bug fixes, code clean-ups, or additional features (pull requests are accepted).

Releases are published by GitHub Actions; see [RELEASING.md](RELEASING.md).

## Acknowledgements
* Thanks to [embee8](https://github.com/embee8) for creating and maintaining [homebridge-panasonic-ac-platform](https://github.com/embee8/homebridge-panasonic-ac-platform), which served as motivation for this platform plugin and proved particularly helpful in determining API request/response payloads.

* Thanks to the team behind Homebridge. Your efforts do not go unnoticed.

* Thanks to [osk2](https://github.com/osk2) for creating and maintaining [panasonic_smart_app](https://github.com/osk2/panasonic_smart_app), which served as motivation for this platform plugin and proved particularly helpful in determining API request/response payloads.


## Disclaimer
This plugin is unofficial and is not affiliated with, endorsed by, or sponsored by Panasonic. All product and company names are trademarks™ or registered® trademarks of their respective holders. Use of them does not imply any affiliation with or endorsement by them.
