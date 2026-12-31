import type { MatterAccessory } from 'homebridge';
import type PanasonicPlatform from '../../platform';
import { SmartAppDevice } from '../../types';
import {
  cacheCircuitState,
  isCircuitOn,
  listCircuits,
  SmartSwitchCommandType,
} from '../smart-switch';
import BaseMatterAccessory from './base';

/** A smart wall switch: one on/off accessory per circuit, like SmartSwitchAccessory. */
export default class SmartSwitchMatterAccessory extends BaseMatterAccessory {

  private readonly circuits: { id: number; accessory: MatterAccessory }[];

  constructor(platform: PanasonicPlatform, device: SmartAppDevice) {
    super(platform, device);

    this.circuits = listCircuits(device).map(({ id, name }) => ({
      id,
      accessory: this.addSwitch(`circuit-${id}`, name, async (on) => {
        await this.send(SmartSwitchCommandType.Power, on ? '1' : '0', id);
        cacheCircuitState(platform.smartApp, device, id, on);
      }),
    }));
  }

  get statusCommandTypes(): string[] {
    return [SmartSwitchCommandType.OperationState, SmartSwitchCommandType.Power];
  }

  // See SmartSwitchAccessory: the circuit bitmask is a cloud-side status.
  get readsStatusLocally(): boolean {
    return this.circuits.length === 1;
  }

  protected pushStatus() {
    if (this.statusCommandTypes.every((commandType) => this.read(commandType) === undefined)) {
      return;
    }
    for (const { id, accessory } of this.circuits) {
      this.updateSwitch(accessory, isCircuitOn(this.platform.smartApp, this.device, id));
    }
  }
}
