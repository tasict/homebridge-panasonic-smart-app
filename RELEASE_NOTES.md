# v2.2.1

A fix for air conditioners in HomeKit. No configuration changes are needed.

## Highlights

### The target temperature stays in sync
HomeKit now shows the temperature the unit is really set to, also when it was changed with the
remote, the Panasonic Smart App or Matter. Before, it kept showing the temperature last set in
HomeKit. A change made elsewhere shows up within about a minute; one made over Matter right away.

- **Auto:** the unit has one target temperature, so both ends of the range in the Home app now show
  it, and moving either one sets it. Before, the other end could undo the change at once.
- **Heating** is set in whole degrees, like cooling: that is what the unit takes.

**Full changelog:** see [CHANGELOG.md](CHANGELOG.md).
