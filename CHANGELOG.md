# Changelog

All notable changes to this project are documented here. This project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), and the format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.2.2] - 2026-12-31

### Security
- The debug log contained the account's email and password (when a login failed), the session tokens
  and the location of the devices. All of that is now left out. **If you posted a debug log of an
  earlier version, remove it and change your Smart App password.**
- `axios` is updated to a version without known vulnerabilities.

### Fixed
- **Dehumidifiers:** setting the target humidity sent the wrong value for everything but 40%, e.g. 65%
  for 45%.
- **State in HomeKit:** the mode and activity of an air conditioner and the activity of a dehumidifier
  only changed when the Home app asked for them, so automations could miss them. They now follow the
  device with every status, about once a minute.
- A change made in HomeKit could jump back for up to a minute when it crossed a status that was still
  being read. HomeKit and Matter now wait for the result of all changes on their way.
- Switching off the active mode of a dehumidifier or heat exchanger left its switch off although the
  mode was still active.
- **After a restart of Homebridge** devices were shown as off, and washers as not done, until their
  first status was read, which could trigger automations. They now keep their last known state.
- Names given to switches and sensors in the Home app are no longer reset when Homebridge restarts.
- **Devices that are offline** now show *No Response* in the Home app, after two failed readings in a
  row. Before, they looked fine and kept showing their last state. They are read again every minute,
  no longer at ever longer intervals, so they are back soon after they respond.
- **Local control:** when a Wi-Fi module broke off in the middle of a reply, its device was not updated
  any more until Homebridge was restarted.
- Local control now finds devices with its network scan when a VPN is the first network interface of
  the computer Homebridge runs on.
- **When Homebridge starts without an internet connection**, e.g. after a power cut, it keeps trying to
  log in instead of giving up after half an hour.
- When the session has expired, a command is sent again after logging in instead of being lost.
- One device that can't be set up no longer keeps the ones after it from starting.
- Air purifiers and heat exchangers in *Auto* no longer show a fan speed of 0%.
- **Settings screen:** a connection problem or the rate limit is no longer reported as a wrong
  password, and devices are loaded for the right account after changing the email address.

## [2.2.1] - 2026-12-31

### Fixed
- Air conditioners in HomeKit: the target temperature now follows the unit when it is changed with
  the remote, the Panasonic Smart App or Matter. Before, HomeKit kept showing the temperature last
  set in HomeKit. If a change can't be sent to the unit, it goes back to the real one.
- In Auto, moving one end of the temperature range could be undone at once by the other end. Both
  ends now show the unit's single target temperature, and moving either one sets it.
- The heating temperature is set in whole degrees, like the cooling one: that is what the unit takes.

## [2.2.0] - 2026-12-31

### Added
- **Matter support (Beta)**, with Homebridge 2.5.1 or later. Air conditioners, air purifiers, heat exchangers,
  smart switches and washer/dryer sensors can be published over Matter as well as, or instead of,
  HomeKit. Turn it on in the plugin settings, which show the pairing code and lead through the
  move, and choose *HomeKit*, *Both* or *Matter* for each device. It is off by default.
- The settings warn about devices that can't use Matter. Homebridge has no Matter type for
  dehumidifiers yet, so they stay on HomeKit.
- Config options `matterDevices` and `matterMigrationDevices`, managed by the settings screen.

## [2.1.2] - 2026-10-14

### Fixed
- When fetching the device list failed at startup (a temporary cloud error, the rate limit, or a
  saved session the server no longer accepts), devices stayed in the Home app but couldn't be
  controlled until Homebridge was restarted. The fetch is now retried every minute until it
  succeeds. Reported in [#2](https://github.com/tasict/homebridge-panasonic-smart-app/pull/2).

## [2.1.1] - 2026-09-25

### Fixed
- Settings screen: *Load devices* failed with "not a valid selector" when the account has a
  device whose GWID isn't a MAC address (newer built-in Wi-Fi models use ids with `+`, `/` and
  `=`). Such devices now list, show their status and can be included or excluded like any other.
- Local control only matches devices whose GWID is a MAC address, so such an id can never be
  mistaken for a module found on the network.

## [2.1.0] - 2026-09-25

### Added
- **Heat exchangers (全熱交換器, ERV)**, e.g. the FY-ZY series, as a fan: power and fan speed
  (Auto/Manual on models with an automatic speed), a switch for each ventilation mode, and indoor
  and outdoor temperature sensors on models that report them.
- **Smart switches (智慧開關)**, e.g. F540107 / F540207 / F540307: one switch per circuit, which the
  Home app can show as a light or a fan. Circuits are switched through the cloud.
- **Washing machines and dryers**, as notifications only: a *Done* contact sensor that opens when a
  cycle finishes (turn on its notifications in the Home app) and a *Running* occupancy sensor. The
  plugin never controls them, since Panasonic requires Wi-Fi control to be enabled on the machine.
  Models that don't report a finished cycle are skipped.
- Air purifier: the Home app's Auto / Manual now switches the purifier's automatic fan speed.

### Fixed
- Air purifiers that describe their features as 0x01 風量, 0x07 nanoeX and 0x50 PM2.5 (the current
  Taiwanese models) showed the off timer as PM2.5 and couldn't set the fan speed or nanoe. The codes
  are now read from each model's command list; models without one keep the previous codes.
- Dehumidifier fan speed was reversed on most models: they number their speeds 1 quiet to 3 fast,
  the plugin assumed the opposite. Speeds are now ordered by their names in the model's command
  list, and the speed slider snaps to the speed actually set.
- A module that answers on the LAN but reports none of the requested values no longer leaves the
  accessory without a status; that read falls back to the cloud.

## [2.0.1] - 2026-09-25

### Added
- **Project website** in English, Traditional Chinese and Japanese:
  [tasict.github.io/homebridge-panasonic-smart-app](https://tasict.github.io/homebridge-panasonic-smart-app/).
  It is now the plugin's homepage in the Homebridge UI.
- You can now support the plugin by buying me a boba (paid by card, no PayPal account needed) as
  well as with PayPal: from the bottom of the plugin settings, the donate link in the Homebridge UI,
  the README or GitHub's Sponsor button.

### Fixed
- Settings screen: the **In HomeKit** switch and the *Not supported* badge now render correctly on
  current Homebridge UI versions, device icons are drawn inline instead of relying on an icon
  font, long device names no longer squeeze the card, and secondary text stays readable in dark
  mode.

### Changed
- The npm package now contains only what the plugin needs to run. Earlier versions also shipped the
  TypeScript sources, development notes and a sample API response.
- README: new *What you get in HomeKit* and *Support* sections, and a clearer explanation of why a
  second Smart App account is recommended.

## [2.0.0] - 2026-07-24

### Added
- **Local (LAN) control.** When a device's Panasonic Wi-Fi module (CZ-T006 / CZ-T007) is
  reachable on the network, status reads and commands now go directly over the LAN using the
  TaiSEIA protocol, falling back to the cloud only when the local path is unavailable. This is
  lower latency and is not subject to the cloud rate limit. Enabled by default; disable with
  `localControl: false`.
  - Automatic discovery via SSDP plus an optional subnet scan (`localScanSubnet`), matched to
    your cloud devices by MAC address, with automatic re-discovery after DHCP address changes.
  - Optional manual `localDevices` overrides (GWID → LAN IP) for blocked SSDP or cross-VLAN setups.
- **Custom settings screen.** The configuration page now lists every device on your account as a
  card showing its type, model and live status. Supported devices have an "In HomeKit" toggle to
  include or exclude them; unsupported devices are marked. Backed by the new `excludedDevices`
  list (default: every supported device is included).
- **Persistent session token.** The login token is saved to disk and reused across Homebridge
  restarts (validated and refreshed when older than three days), so the plugin no longer logs in
  with your email and password on every restart.
- **Accessory information.** The Wi-Fi module model and firmware version (from the device's
  `device.xml`) are shown as Hardware Revision and Firmware Revision in the Home app.

### Changed
- Reachable devices are served over the LAN in preference to the cloud by default. This is a
  behaviour change; set `localControl: false` to keep cloud-only operation.

### Dependencies
- Added `@homebridge/plugin-ui-utils` for the custom settings screen.

[2.1.2]: https://github.com/tasict/homebridge-panasonic-smart-app/releases/tag/v2.1.2
[2.1.1]: https://github.com/tasict/homebridge-panasonic-smart-app/releases/tag/v2.1.1
[2.1.0]: https://github.com/tasict/homebridge-panasonic-smart-app/releases/tag/v2.1.0
[2.0.1]: https://github.com/tasict/homebridge-panasonic-smart-app/releases/tag/v2.0.1
[2.0.0]: https://github.com/tasict/homebridge-panasonic-smart-app/releases/tag/v2.0.0
