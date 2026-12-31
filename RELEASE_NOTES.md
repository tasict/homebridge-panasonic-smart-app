# v2.2.2

This version fixes a number of problems, one of them about security. Updating is recommended. No
configuration changes are needed.

## Highlights

### Passwords in the debug log
With debug mode on, the log contained the Smart App password when a login failed, along with session
tokens and the location of the devices. They are now left out. **If you posted a debug log of an
earlier version, for example in an issue, remove it and change your Smart App password.**

### Dehumidifiers: target humidity
Setting the target humidity sent the wrong value for everything but 40%. All steps from 40% to 70% now
arrive as chosen.

### HomeKit shows what the devices really do
- The mode and activity of air conditioners and the activity of dehumidifiers follow the device, also
  when they are changed with the remote or the Smart App.
- Changes no longer jump back for a moment, and restarting Homebridge no longer makes devices look
  switched off, which could trigger automations.
- Names given in the Home app stay after a restart.
- A device that is offline now shows *No Response* instead of its last state.

### A steadier connection
- After a power cut, the plugin keeps trying until the internet connection is back.
- A Wi-Fi module that breaks off in the middle of a reply no longer stops the updates of its device.
- A command given while the session has expired is no longer lost.

**Full changelog:** see [CHANGELOG.md](CHANGELOG.md).
