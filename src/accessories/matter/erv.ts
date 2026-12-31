import type { MatterAccessory } from 'homebridge';
import type PanasonicPlatform from '../../platform';
import { SmartAppDevice } from '../../types';
import { ErvCommands, resolveErvCommands } from '../erv';
import FanMatterAccessory from './fan';

/**
 * A heat exchanger (全熱交換器, ERV) as a fan, with a switch per ventilation
 * mode and a sensor per temperature reading, like ErvAccessory.
 */
export default class ErvMatterAccessory extends FanMatterAccessory {

  private readonly commands: ErvCommands;
  private readonly modes: { value: string; accessory: MatterAccessory }[] = [];
  private readonly temperatures: { commandType: string; accessory: MatterAccessory }[];

  constructor(platform: PanasonicPlatform, device: SmartAppDevice) {
    super(platform, device);

    this.commands = resolveErvCommands(platform.smartApp, device);
    this.addFan(this.commands.fan);

    const { mode } = this.commands;
    if (mode !== undefined) {
      for (const param of platform.smartApp.getCommandList(device, mode)?.Parameters ?? []) {
        const value = String(param[1]);
        this.modes.push({
          value,
          accessory: this.addSwitch(
            `mode-${value}`, this.roleName(String(param[0])), async (on) => {
              // A mode can only be switched to: off is undone by the next push.
              if (on) {
                await this.send(mode, value);
              }
            }),
        });
      }
    }

    this.temperatures = this.commands.temperatures.map(({ commandType, name }) => ({
      commandType,
      accessory: this.addAccessory(
        `temperature-${commandType}`, this.roleName(name),
        this.matter.deviceTypes.TemperatureSensor,
        { clusters: { temperatureMeasurement: { measuredValue: null } } }),
    }));
  }

  get statusCommandTypes(): string[] {
    return [
      ...super.statusCommandTypes,
      ...(this.commands.mode !== undefined ? [this.commands.mode] : []),
      ...this.commands.temperatures.map(({ commandType }) => commandType),
    ];
  }

  protected pushStatus() {
    super.pushStatus();

    const current = this.commands.mode !== undefined ? this.readRaw(this.commands.mode) : '';
    if (current !== '') {
      this.modes.forEach(({ value, accessory }) =>
        this.updateSwitch(accessory, value === current));
    }

    for (const { commandType, accessory } of this.temperatures) {
      const celsius = this.read(commandType);
      if (celsius !== undefined) {
        this.update(accessory, 'temperatureMeasurement', {
          measuredValue: Math.round(celsius * 100),
        });
      }
    }
  }
}
