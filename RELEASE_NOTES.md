# v2.2.0

Your devices can now be published over Matter as well as HomeKit, so other home apps that support
Matter bridges can use them too. Matter support is in beta and off by default: if you don't turn it
on, nothing changes. No configuration changes are needed.

## Highlights

### Matter (Beta)
Turn on **Matter** in the plugin settings, restart Homebridge and scan the code shown there with
your home app. Your devices stay in HomeKit and are added over Matter; when you are ready, you can
remove the HomeKit copies, or keep both. Each device can also be set to *HomeKit*, *Both* or
*Matter* on its own card.

- **Air conditioners** are thermostats; **air purifiers** and **heat exchangers** are fans with
  their sensors and switches; **smart switches** have a switch per circuit; **washers and dryers**
  have their *Done* and *Running* sensors.
- **Dehumidifiers stay on HomeKit**, because Homebridge has no Matter type for them yet. The
  settings warn you if you have one.
- Matter needs Homebridge 2.5.1 or later. The plugin itself still works with Homebridge 1.6 or later.

If something doesn't work as it should over Matter, please open an issue with the device's model and
the debug log.

**Full changelog:** see [CHANGELOG.md](CHANGELOG.md).
